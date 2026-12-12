<?php

namespace Tests\Feature;

use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

final class SimplePremiumReviewTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Synthetic fixture only']);
    }

    public function test_bank_details_are_prefilled_and_approval_needs_no_date_or_note(): void
    {
        $customer = User::factory()->create();
        $id = $this->pendingPayment($customer, 'anz-malvin');
        $this->asPaymentAdmin($this->paymentAdmin());
        // A Filament page is rendered in this worker. End its Livewire request state with this test.
        $this->beforeApplicationDestroyed(fn () => app('livewire')->flushState());
        $this->get('/admin/payments')->assertOk()
            ->assertSee('name="bank_verified"', false)
            ->assertSee('value="20.00"', false)
            ->assertDontSee('name="credited_date"', false)
            ->assertDontSee('<select required name="settlement_account"', false)
            ->assertDontSee('<select required name="credited_currency"', false);
        $data = $this->approval('SYNTHETIC-BANK-REF', 'anz-malvin');
        unset($data['reason'], $data['credited_date']);
        $this->post('/admin/payments/'.$id, $data)->assertRedirect();
        $access = DB::table('premium_access')->where('user_id', $customer->id)->first();
        $this->assertNotNull($access);
        $this->assertSame(370 * 86400, CarbonImmutable::parse($access->expires_at, 'UTC')->timestamp - CarbonImmutable::parse($access->starts_at, 'UTC')->timestamp);
        $this->post('/admin/payments/'.$id, $data)->assertRedirect();
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseCount('jobs', 1);
        $this->assertDatabaseHas('premium_access', ['user_id' => $customer->id, 'expires_at' => $access->expires_at]);
    }

    public function test_approval_requires_explicit_attestation_and_real_reference_field(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin());
        $data = $this->approval('SYNTHETIC-REF');
        unset($data['reason'], $data['credited_date'], $data['bank_verified']);
        $this->post('/admin/payments/'.$id, $data)->assertSessionHasErrors('bank_verified');
        $this->post('/admin/payments/'.$id, $data + ['bank_verified' => false])->assertSessionHasErrors('bank_verified');
        $data['bank_verified'] = true;
        foreach (['', strtoupper($id)] as $invalid) {
            $data['statement_ref'] = $invalid;
            $this->post('/admin/payments/'.$id, $data)->assertSessionHasErrors('statement_ref');
        }
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
        $this->assertDatabaseCount('jobs', 0);
    }

    public function test_reject_needs_reason_and_never_grants_premium(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post('/admin/payments/'.$id, ['status' => 'REJECTED'])->assertSessionHasErrors('reason');
        $this->post('/admin/payments/'.$id, ['status' => 'REJECTED', 'reason' => 'Synthetic rejection'])->assertRedirect();
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
    }
}
