<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

final class ManualRequestTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    public function test_free_request_survives_retries_and_only_matching_settlement_grants_access(): void
    {
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Manual transfer']);
        $reader = User::factory()->unverified()->create();
        $fields = ['method' => 'anz-malvin', 'request_key' => (string) Str::uuid()];
        $this->asPaymentUser($reader)->post('/premium/requests', $fields)->assertRedirect();
        $order = DB::table('payment_orders')->sole();
        $this->assertSame('PENDING_REVIEW', $order->status);
        $this->post('/premium/requests', $fields)->assertRedirect(route('pf.order', $order->id));
        $fields['request_key'] = (string) Str::uuid();
        $this->post('/premium/requests', $fields)->assertRedirect(route('pf.order', $order->id));
        $this->assertDatabaseCount('payment_orders', 1);
        $this->get('/premium')->assertSee('NZD 20')->assertSee($order->id)->assertSee('https://wa.me/64223079076', false);
        $this->get('/workspace/access')->assertForbidden();

        $this->asPaymentAdmin($this->paymentAdmin(['email_verified_at' => null, 'two_factor_secret' => null]));
        $review = $this->approval('QA-ONLY', 'anz-malvin');
        foreach (['credited_amount' => '20.01', 'credited_currency' => 'IDR'] as $key => $invalid) {
            $this->post('/admin/payments/'.$order->id, array_merge($review, [$key => $invalid]))->assertConflict();
        }
        $this->assertDatabaseCount('access_grants', 0);
        $this->post('/admin/payments/'.$order->id, $review)->assertRedirect();
        $this->assertDatabaseCount('access_grants', 1);
        $this->asPaymentUser($reader)->get('/workspace/access')->assertNoContent();
    }
}
