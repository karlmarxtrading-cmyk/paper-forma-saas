<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Laravel\Fortify\Contracts\TwoFactorAuthenticationProvider;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class PaymentFlowTest extends TestCase
{
    use InteractsWithPayments;
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['paperforma.review_enabled' => true]);
    }

    public function test_checkout_rejects_an_unrecognized_release_flag(): void
    {
        config(['paperforma.checkout_enabled' => 'pending', 'paperforma.terms' => 'Fixture']);
        $this->asPaymentUser(User::factory()->create())->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertStatus(503);
        $this->assertDatabaseCount('payment_orders', 0);
    }

    public function test_payment_admin_must_complete_recent_factor_challenge(): void
    {
        $admin = User::factory()->create(['payment_admin' => true, 'two_factor_confirmed_at' => now(), 'two_factor_secret' => encrypt('TESTSECRET')]);
        $this->asPaymentUser($admin)->withSession(['auth.password_confirmed_at' => now()->timestamp])
            ->get('/admin/payments')->assertRedirect(route('pf.verify'));
        $provider = $this->mock(TwoFactorAuthenticationProvider::class);
        $provider->shouldReceive('verify')->once()->with('TESTSECRET', '000000')->andReturn(false);
        $provider->shouldReceive('verify')->once()->with('TESTSECRET', '123456')->andReturn(true);
        $this->post('/admin/verify', ['code' => '000000'])->assertForbidden();
        $this->post('/admin/verify', ['code' => '123456'])->assertRedirect(route('pf.admin'));
        $this->get('/admin/payments')->assertOk();
    }

    public function test_duplicate_statement_rolls_back_second_order(): void
    {
        config(['paperforma.checkout_enabled' => true, 'paperforma.terms' => 'Fixture']);
        $customer = User::factory()->create();
        $admin = User::factory()->create(['payment_admin' => true, 'two_factor_confirmed_at' => now(), 'two_factor_secret' => encrypt('test')]);
        $ids = [];
        foreach ([1, 2] as $index) {
            $key = (string) Str::uuid();
            $this->asPaymentUser($customer)->post('/orders', ['method' => 'bca-malvin', 'request_key' => $key])->assertRedirect();
            $id = DB::table('payment_orders')->where('request_key', $key)->value('id');
            $this->post("/orders/$id/claim", ['transfer_date' => '2026-11-30', 'sender' => 'Fixture'])->assertRedirect();
            $ids[] = $id;
        }
        $this->asPaymentAdmin($admin);
        $decision = $this->approval('BANK-ONE');
        $this->post("/admin/payments/{$ids[0]}", $decision)->assertRedirect(route('pf.admin'));
        $expiry = DB::table('premium_access')->where('user_id', $customer->id)->value('expires_at');
        $this->post("/admin/payments/{$ids[1]}", $decision)->assertStatus(409);
        $this->assertDatabaseHas('payment_orders', ['id' => $ids[1], 'status' => 'PENDING_REVIEW']);
        $this->assertDatabaseMissing('payment_events', ['order_id' => $ids[1], 'status' => 'APPROVED']);
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseHas('premium_access', ['user_id' => $customer->id, 'expires_at' => $expiry]);
    }

    public function test_order_details_and_claim_are_scoped_to_the_owner(): void
    {
        config(['paperforma.checkout_enabled' => true, 'paperforma.terms' => 'Fixture']);
        $this->asPaymentUser(User::factory()->create())->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertRedirect();
        $id = DB::table('payment_orders')->value('id');
        $this->asPaymentUser(User::factory()->create())->get("/orders/$id")->assertNotFound();
        $this->post("/orders/$id/claim", ['transfer_date' => '2026-11-30', 'sender' => 'Fixture'])->assertNotFound();
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'status' => 'CREATED']);
    }

    public function test_verified_claim_requires_separate_admin_settlement_and_replay_is_idempotent(): void
    {
        config(['paperforma.checkout_enabled' => true, 'paperforma.terms' => 'Sandbox only']);
        $customer = User::factory()->create();
        $admin = User::factory()->create(['payment_admin' => true, 'two_factor_confirmed_at' => now(), 'two_factor_secret' => encrypt('test')]);
        $order = ['method' => 'anz-malvin', 'request_key' => (string) Str::uuid()];
        $this->asPaymentUser($customer)->post('/orders', $order)->assertRedirect();
        $id = DB::table('payment_orders')->value('id');
        $this->post('/orders', $order)->assertRedirect();
        $this->assertDatabaseCount('payment_orders', 1);
        $this->post("/orders/$id/claim", ['transfer_date' => '2026-11-30', 'sender' => 'Fixture'])->assertRedirect();
        $this->assertDatabaseCount('access_grants', 0);
        $this->get('/launch')->assertRedirect('/account');
        $decision = $this->approval('FIXTURE-17', 'anz-malvin');
        $this->post("/admin/payments/$id", $decision)->assertForbidden();
        $this->asPaymentAdmin($admin);
        $this->post("/admin/payments/$id", $decision)->assertRedirect(route('pf.admin'));
        $this->post("/admin/payments/$id", $decision)->assertRedirect(route('pf.admin'));
        $this->assertDatabaseCount('access_grants', 1);
        $period = DB::table('premium_access')->first();
        $this->assertSame(31968000, strtotime($period->expires_at.' UTC') - strtotime($period->starts_at.' UTC'));
        $this->asPaymentUser($customer)->get('/launch')->assertRedirect('/account');
    }
}
