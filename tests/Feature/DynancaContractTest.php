<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\PaymentReconciliation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class DynancaContractTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        $this->freezeSecond();
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Synthetic terms']);
    }

    public function test_guest_free_and_unentitled_staff_cannot_enter_the_editor(): void
    {
        $this->get('/workspace/premium')->assertRedirect(route('login'));
        $this->getJson('/workspace/access')->assertUnauthorized();
        foreach ([User::factory()->create(), $this->paymentAdmin(), $this->paymentAdmin(['is_owner' => true])] as $actor) {
            $this->asPaymentUser($actor);
            $this->get('/workspace/premium')->assertRedirect(route('pf.premium'));
            $this->getJson('/workspace/access')->assertForbidden();
            $this->head('/workspace/premium', ['Range' => 'bytes=0-20'])->assertRedirect(route('pf.premium'));
        }
    }

    public function test_premium_shell_uses_session_and_authoritative_utc_expiry(): void
    {
        $user = User::factory()->create();
        $this->asPaymentUser($user);
        DB::table('premium_access')->insert(['user_id' => $user->id, 'starts_at' => now(), 'expires_at' => now()->addMinute()]);
        $version = substr(hash_file('sha256', public_path('portal/paid-session.js')), 0, 12);
        $response = $this->get('/workspace/premium')->assertOk()
            ->assertSee('src="/portal/paid-session.js?v='.$version.'"', false)
            ->assertSee('interaction-guard-v2.js', false);
        $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));
        $this->getJson('/workspace/access')->assertNoContent();
        $this->assertDatabaseCount('studio_credentials', 0);
        $this->travel(60)->seconds();
        $this->get('/workspace/premium')->assertRedirect(route('pf.premium'));
        $this->getJson('/workspace/access')->assertForbidden();
    }

    public function test_settlement_suspension_reactivation_compensation_and_hard_delete_preserve_ledger(): void
    {
        $u = User::factory()->create();
        $admin = $this->paymentAdmin();
        $owner = $this->paymentAdmin(['is_owner' => true]);
        $first = $this->pendingPayment($u);
        $second = $this->pendingPayment($u);
        $this->asPaymentUser($u)->get('/workspace/access')->assertForbidden();
        $this->asPaymentAdmin($admin)->post('/admin/payments/'.$first, $this->approval('isolated-one'))->assertRedirect();
        $this->post('/admin/payments/'.$second, $this->approval('isolated-two'))->assertRedirect();
        $this->assertSame('PASS', app(PaymentReconciliation::class)->report()['result']);
        $this->asPaymentUser($u)->get('/workspace/premium')->assertOk();
        $old = $u->security_stamp;
        $data = ['reason' => 'Synthetic account lifecycle test', 'confirm' => '1'];
        $url = '/admin/users/'.$u->id.'/';
        $this->asPaymentAdmin($admin)->post($url.'suspend', $data)->assertRedirect();
        $this->post($url.'suspend', $data)->assertRedirect();
        $this->assertDatabaseCount('studio_credentials', 0);
        $this->assertDatabaseCount('premium_access', 0);
        $this->assertDatabaseCount('account_actions', 1);
        $this->assertSame(2, DB::table('access_grants')->whereNotNull('revoked_at')->count());
        $this->assertNotEquals($old, $u->fresh()->security_stamp);
        $this->post($url.'unsuspend', $data)->assertRedirect();
        $this->assertFalse($u->fresh()->suspended);
        $this->assertDatabaseCount('premium_access', 0);
        $key = (string) Str::uuid();
        $this->post($url.'compensate', $data + ['request_key' => $key])->assertForbidden();
        $this->asPaymentAdmin($owner)->post($url.'compensate', $data + ['request_key' => $key])->assertRedirect();
        $this->post($url.'compensate', $data + ['request_key' => $key])->assertRedirect();
        $this->assertDatabaseCount('compensation_grants', 1);
        $this->assertDatabaseCount('access_grants', 2);
        $this->assertSame([], app(PaymentReconciliation::class)->report()['issues']);
        $this->post($url.'delete', $data + ['email_confirmation' => 'wrong@example.test'])->assertUnprocessable();
        $this->post($url.'delete', $data + ['email_confirmation' => $u->email])->assertRedirect();
        $this->assertDatabaseMissing('users', ['id' => $u->id]);
        $this->assertSame(2, DB::table('payment_orders')->whereNull('user_id')->whereNotNull('retained_subject')->count());
        $this->assertDatabaseCount('access_grants', 2);
        $this->assertSame([], app(PaymentReconciliation::class)->report()['issues']);
    }

    public function test_only_an_owner_can_grant_their_own_manual_premium_without_settling_a_payment(): void
    {
        $owner = $this->paymentAdmin(['is_owner' => true]);
        $admin = $this->paymentAdmin();
        $order = $this->pendingPayment($owner);
        $form = ['reason' => 'Test Studio access', 'confirm' => '1', 'request_key' => (string) Str::uuid()];
        $path = '/admin/users/'.$owner->id;

        $this->asPaymentAdmin($admin)->post('/admin/users/'.$admin->id.'/compensate', $form)->assertForbidden();
        $this->post($path.'/compensate', $form)->assertForbidden();
        $this->asPaymentAdmin($owner)->get('/admin/payments?lang=en')->assertOk()
            ->assertSeeText(__('staff.manual_link'))->assertDontSee('action="/admin/payments/'.$order.'"', false);
        $this->get('/admin/users?email='.urlencode($owner->email))->assertOk()
            ->assertSee('action="'.$path.'/compensate"', false)->assertDontSee('action="'.$path.'/reset"', false);
        $this->post($path.'/compensate', $form)->assertRedirect('/admin/users')->assertSessionHas('staff_status', __('staff.manual_saved'));
        $this->post($path.'/compensate', $form)->assertRedirect('/admin/users');

        $this->assertDatabaseCount('compensation_grants', 1);
        $this->assertDatabaseHas('account_actions', ['actor_id' => $owner->id, 'target_id' => $owner->id, 'action' => 'compensate']);
        $this->assertDatabaseHas('premium_access', ['user_id' => $owner->id, 'expires_at' => now('UTC')->addDays(370)->toDateTimeString()]);
        $this->assertDatabaseMissing('premium_access', ['user_id' => $admin->id]);
        $this->assertDatabaseHas('payment_orders', ['id' => $order, 'status' => 'PENDING_REVIEW']);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
        $this->assertSame('PASS', app(PaymentReconciliation::class)->report()['result']);
        $this->get('/workspace/premium')->assertOk();
        $this->post($path.'/suspend', $form)->assertForbidden();
    }

    public function test_role_authority_temporary_credentials_and_user_self_actions(): void
    {
        $admin = $this->paymentAdmin();
        $owner = $this->paymentAdmin(['is_owner' => true]);
        $data = ['email' => 'new@example.test', 'name' => 'Synthetic', 'reason' => 'Staff fixture'];
        $this->asPaymentAdmin($admin)->post('/admin/users', $data + ['role' => 'owner'])->assertForbidden();
        $this->post('/admin/users', $data + ['role' => 'admin'])->assertForbidden();
        $response = $this->post('/admin/users', $data)->assertOk();
        $user = User::whereEmail($data['email'])->firstOrFail();
        $secret = $response->viewData('secret');
        $this->assertTrue(Hash::check($secret, $user->password));
        $this->assertDatabaseMissing('account_actions', ['reason' => $secret]);
        $this->assertTrue($user->must_change_password);
        $this->asPaymentUser($user)->get('/dashboard')->assertRedirect('/account/change-password');
        $new = Str::password(24);
        $this->post('/account/change-password', ['current_password' => $secret, 'password' => $new, 'password_confirmation' => $new])->assertRedirect('/login');
        $this->assertFalse($user->fresh()->must_change_password);
        $decision = ['reason' => 'role fixture', 'confirm' => 1];
        $this->asPaymentAdmin($admin)->post('/admin/users/'.$owner->id.'/reset', $decision)->assertForbidden();
        $this->post('/admin/users/'.$user->id.'/reset', $decision)->assertOk();
        $this->asPaymentAdmin($owner)->post('/admin/users/'.$user->id.'/role', $decision + ['role' => 'admin'])->assertRedirect();
        $this->assertSame('admin', $user->fresh()->role);
        $this->post('/admin/users/'.$owner->id.'/delete', $decision + ['email_confirmation' => $owner->email])->assertForbidden();
        $this->get('/admin/users?role=admin')->assertOk()->assertSeeText($user->email);
    }

    public function test_old_entry_does_not_issue_or_accept_a_handoff(): void
    {
        $this->asPaymentUser(User::factory()->create());
        $this->post('/launch')->assertRedirect('/workspace/premium#/workspace');
        $this->post('/workspace/enter', ['ticket' => Str::random(64)])->assertNotFound();
        $this->assertDatabaseCount('studio_credentials', 0);
        $this->get('https://alternate.example.test/workspace/premium')->assertStatus(421);
    }

    public function test_owner_creates_each_role_and_suspended_password_login_is_denied(): void
    {
        $owner = $this->paymentAdmin(['is_owner' => true]);
        foreach (['user', 'admin', 'owner'] as $role) {
            $email = $role.'-created@example.test';
            $response = $this->asPaymentAdmin($owner)->post('/admin/users', ['role' => $role, 'email' => $email, 'name' => 'Synthetic', 'reason' => 'Role fixture'])->assertOk();
            $created = User::whereEmail($email)->firstOrFail();
            $this->assertSame($role, $created->role);
            $this->assertTrue($created->must_change_password);
            $this->assertNull($created->email_verified_at);
        }
        $this->post('/logout');
        $blocked = User::factory()->create(['suspended' => true]);
        $this->post('/login', ['email' => $blocked->email, 'password' => 'password'])->assertSessionHasErrors('email');
        $this->assertGuest();
    }
}
