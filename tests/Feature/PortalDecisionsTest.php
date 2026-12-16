<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\PaymentReconciliation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class PortalDecisionsTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeSecond();
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Fixture only']);
        $this->beforeApplicationDestroyed(fn () => app('livewire')->flushState());
    }

    public function test_storage_scope_matches_access_check_and_changes_with_the_account(): void
    {
        $scopes = [];
        foreach (User::factory()->count(2)->create() as $reader) {
            DB::table('premium_access')->insert(['user_id' => $reader->id, 'starts_at' => now(), 'expires_at' => now()->addDay()]);
            $scope = $this->asPaymentUser($reader)->getJson('/workspace/access')->assertNoContent()->headers->get('X-Studio-Scope');
            $this->assertMatchesRegularExpression('/^[a-f0-9]{64}$/', $scope);
            $this->get('/workspace/premium')->assertOk()->assertSee('data-storage-scope="'.$scope.'"', false)->assertDontSee($reader->email);
            DB::table('premium_access')->where('user_id', $reader->id)->delete();
            $this->getJson('/workspace/access')->assertForbidden()->assertHeader('X-Studio-Scope', $scope);
            $scopes[] = $scope;
        }
        $this->assertNotSame($scopes[0], $scopes[1]);
    }

    public function test_deleted_customer_pending_history_is_read_only_and_reconciles(): void
    {
        $user = User::factory()->create();
        $id = $this->pendingPayment($user);
        $this->asPaymentAdmin($this->paymentAdmin())->post("/admin/users/$user->id/delete", [
            'email_confirmation' => $user->email, 'confirm' => 1, 'reason' => 'Synthetic removal',
        ])->assertRedirect();
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'user_id' => null, 'claim' => null, 'status' => 'PENDING_REVIEW']);
        $this->assertSame('PASS', app(PaymentReconciliation::class)->report()['result']);
        $this->get('/admin/payments')->assertOk()->assertSee($id)
            ->assertDontSee('action="/admin/payments/'.$id.'"', false)->assertSeeText(__('staff.retained'));
        $this->post('/admin/payments/'.$id, $this->approval())->assertConflict()->assertSeeText(__('staff.retained'));
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
    }

    public function test_no_checkout_form_or_payment_prompt_when_policy_blocks_the_post(): void
    {
        $this->asPaymentUser(User::factory()->create());
        $this->app['env'] = 'production';
        config(['paperforma.business_approved' => true, 'paperforma.fee_policy' => 'Synthetic', 'paperforma.policy_version' => 'v1']);
        foreach (['business_approved' => false, 'fee_policy' => '', 'policy_version' => 'review', 'terms' => ' ', 'checkout_enabled' => false] as $key => $blocked) {
            $before = config('paperforma.'.$key);
            config(['paperforma.'.$key => $blocked]);
            $this->get('/premium')->assertOk()->assertDontSee('id="record-request"', false)
                ->assertDontSee('name="method"', false)->assertSeeText(__('New requests are currently paused.'));
            $this->post('/premium/requests', ['_token' => session()->token(), 'method' => 'bca-malvin', 'request_key' => (string) Str::uuid()])->assertStatus(503);
            config(['paperforma.'.$key => $before]);
        }
        $this->get('/premium')->assertOk()->assertSee('id="record-request"', false);
        $this->assertDatabaseCount('payment_orders', 0);
    }

    public function test_existing_request_guides_claim_correction_and_only_active_access_opens_studio(): void
    {
        $user = User::factory()->create();
        $id = $this->pendingPayment($user);
        $path = '/orders/'.$id;
        $this->get('/account')->assertSee(route('pf.order', $id))->assertDontSeeText(__('Activate Premium'));
        $this->get($path)->assertSee('https://wa.me/', false)->assertDontSee('name="sender"', false);
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin)->post('/admin/payments/'.$id, [
            'status' => 'NEEDS_CLARIFICATION', 'reason' => 'Check sender',
        ])->assertRedirect();
        $this->asPaymentUser($user)->get($path)->assertSeeText('Check sender')->assertSee('name="sender"', false);
        $this->post($path.'/claim', ['sender' => 'Updated fixture', 'transfer_date' => now('UTC')->toDateString()])->assertRedirect();
        $this->asPaymentAdmin($admin)->post('/admin/payments/'.$id, $this->approval())->assertRedirect();
        $this->asPaymentUser($user)->get($path)->assertDontSee('?text=', false)
            ->assertDontSee('id="record-request"', false)->assertSee(route('studio.shell').'#/workspace', false);
        $this->get('/premium')->assertDontSee('?text=', false)->assertSee('id="record-request"', false);
        $this->travel(370)->days();
        $this->get($path)->assertDontSee(route('studio.shell').'#/workspace', false);
        $this->get('/account')->assertSeeText(__('Premium expired'))->assertSeeText(__('Perpanjang'));
    }

    public function test_rejected_order_has_no_receipt_or_waiting_prompt(): void
    {
        $user = User::factory()->create();
        $id = $this->pendingPayment($user);
        $this->asPaymentAdmin($this->paymentAdmin())->post('/admin/payments/'.$id, ['status' => 'REJECTED', 'reason' => 'Fixture mismatch'])->assertRedirect();
        $this->asPaymentUser($user)->get('/orders/'.$id)->assertOk()->assertSeeText('Fixture mismatch')
            ->assertDontSee('?text=', false)->assertDontSeeText(__('Periksa kembali halaman ini untuk melihat hasil pemeriksaan.'))
            ->assertDontSee('name="method"', false);
    }

    public function test_effective_tier_filters_match_shell_with_dates_and_account_restrictions(): void
    {
        $now = now('UTC');
        $people = User::factory()->count(5)->create();
        $people[3]->forceFill(['must_change_password' => true])->save();
        $people[4]->forceFill(['suspended' => true])->save();
        foreach ($people as $i => $person) {
            DB::table('premium_access')->insert(['user_id' => $person->id,
                'starts_at' => $i === 1 ? $now->copy()->addSecond() : $now->copy()->subSeconds($i),
                'expires_at' => $i === 2 ? $now : $now->copy()->addDay()]);
        }
        $this->asPaymentUser($people[1])->get('/account')->assertSeeText(__('account.scheduled'))->assertDontSeeText(__('Premium expired'));
        $this->asPaymentAdmin($this->paymentAdmin());
        $paid = $this->get('/admin/users?tier=premium')->assertOk()->assertSeeText($people[0]->email);
        $free = $this->get('/admin/users?tier=free')->assertOk()->assertDontSeeText($people[0]->email);
        foreach ($people->skip(1) as $person) {
            $paid->assertDontSeeText($person->email);
            $free->assertSeeText($person->email);
        }
        $this->get('/admin')->assertSeeInOrder([__('Active Premium'), '<dd>1</dd>'], false);
    }

    public function test_customer_list_filters_paginate_and_keep_the_specific_pending_link(): void
    {
        User::factory()->count(21)->create(['name' => 'Pagination fixture']);
        $reader = User::factory()->create(['name' => 'Pagination fixture']);
        $id = $this->pendingPayment($reader);
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->get('/admin/users?email=Pagination&status=active&sort=newest')->assertOk()
            ->assertSee('rel="next"', false)->assertSee('email=Pagination')
            ->assertSee(route('filament.staff.resources.payments.index', ['q' => $id]));
        $this->get('/admin/users?email=Pagination&status=active&sort=newest&page=2')->assertOk()
            ->assertSee('rel="prev"', false)->assertDontSeeText($reader->email);
    }

    public function test_role_action_records_reviewer_decisions_once_and_keeps_history_owner_only(): void
    {
        $owner = $this->paymentAdmin(['is_owner' => true]);
        $user = User::factory()->create();
        $path = '/admin/users/'.$user->id.'/role';
        $this->asPaymentAdmin($this->paymentAdmin())->get('/admin/decisions')->assertForbidden();
        $this->post($path, ['confirm' => 1, 'reason' => 'Test', 'role' => 'admin'])->assertForbidden();
        $this->asPaymentAdmin($owner)->get('/admin/decisions')->assertOk()->assertDontSee('name="user_id"', false);
        foreach (['admin' => 'grant', 'user' => 'revoke'] as $role => $permission) {
            $stamp = $user->fresh()->security_stamp;
            $this->post($path, ['confirm' => 1, 'reason' => 'Test', 'role' => $role])->assertRedirect();
            $this->assertNotSame($stamp, $user->fresh()->security_stamp);
            $this->assertDatabaseHas('owner_events', ['target_user_id' => $user->id, 'actor_user_id' => $owner->id, 'action' => 'admin-'.$permission]);
        }
        $this->assertDatabaseCount('owner_events', 2);
        $this->assertDatabaseCount('account_actions', 2);
    }
}
