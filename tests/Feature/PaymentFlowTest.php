<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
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

    public function test_staff_requests_use_the_normal_session(): void
    {
        $admin = User::factory()->unverified()->create(['payment_admin' => true]);
        $this->asPaymentUser($admin)->get('/admin/payments')->assertOk();
        $this->asPaymentUser(User::factory()->create())->get('/admin/payments')->assertForbidden();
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
        $decision = array_merge($this->approval('BANK-ONE'), ['credited_date' => '2026-11-30']);
        $this->post("/admin/payments/{$ids[0]}", $decision)->assertRedirect(route('filament.staff.resources.payments.index'));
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
        $this->get('/launch')->assertRedirect('/workspace/premium#/workspace');
        $decision = array_merge($this->approval('FIXTURE-17', 'anz-malvin'), ['credited_date' => '2026-11-30']);
        $this->post("/admin/payments/$id", $decision)->assertForbidden();
        $this->asPaymentAdmin($admin);
        $this->post("/admin/payments/$id", $decision)->assertRedirect(route('filament.staff.resources.payments.index'));
        $this->post("/admin/payments/$id", $decision)->assertRedirect(route('filament.staff.resources.payments.index'));
        $this->assertDatabaseCount('access_grants', 1);
        $period = DB::table('premium_access')->first();
        $this->assertSame(31968000, strtotime($period->expires_at.' UTC') - strtotime($period->starts_at.' UTC'));
        $this->asPaymentUser($customer)->get('/launch')->assertRedirect('/workspace/premium#/workspace');
    }
}
