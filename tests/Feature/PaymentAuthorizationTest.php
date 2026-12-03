<?php

namespace Tests\Feature;

use App\Http\Controllers\PaperFormaController;
use App\Models\User;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class PaymentAuthorizationTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Fixture']);
    }

    public static function revocations(): array
    {
        return [
            'role' => ['payment_admin', false],
            'suspension' => ['suspended', true],
            'email verification' => ['email_verified_at', null],
            'MFA confirmation' => ['two_factor_confirmed_at', null],
            'MFA secret without observer' => ['two_factor_secret', 'changed encrypted secret'],
            'security stamp' => ['security_stamp', 'f1b83248-f158-431e-84ca-f68ff5157e46'],
        ];
    }

    #[DataProvider('revocations')]
    public function test_review_revalidates_actor_after_middleware(string $field, mixed $value): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin);
        $revoke = true;
        DB::listen(function (QueryExecuted $query) use (&$revoke, $field, $value, $admin) {
            if ($revoke && str_starts_with(strtolower($query->sql), 'select')
                && str_contains($query->sql, 'payment_orders')) {
                // The owner lookup occurs after route middleware but before the
                // transaction's actor lock. Use a raw write to keep the cached user stale.
                $revoke = false;
                DB::table('users')->where('id', $admin->id)->update([$field => $value]);
            }
        });

        $this->post("/admin/payments/$id", $this->approval())->assertForbidden();
        $this->assertFalse($revoke, 'The between-middleware-and-transaction barrier was not reached.');
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'status' => 'PENDING_REVIEW']);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
        $this->assertDatabaseCount('jobs', 0);
        $this->assertDatabaseMissing('payment_events', ['order_id' => $id, 'status' => 'APPROVED']);
    }

    public function test_admin_cannot_review_own_order(): void
    {
        $admin = $this->paymentAdmin();
        $id = $this->pendingPayment($admin);
        $this->asPaymentAdmin($admin)->post("/admin/payments/$id", $this->approval())->assertForbidden();
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
    }

    public function test_old_or_foreign_factor_proof_is_not_accepted(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin)->withSession(['payment_admin_verified' => [$admin->id, now()->timestamp]])
            ->post("/admin/payments/$id", $this->approval())->assertRedirect(route('pf.verify'));
        $this->asPaymentAdmin($admin);
        $proof = session('payment_admin_verified');
        $proof['security_stamp'] = (string) Str::uuid();
        $this->withSession(['payment_admin_verified' => $proof])
            ->post("/admin/payments/$id", $this->approval())->assertRedirect(route('pf.verify'));
        $this->assertDatabaseCount('access_grants', 0);
    }

    public function test_factor_expires_at_the_exact_ten_minute_boundary(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin);
        $this->travel(600)->seconds();
        $this->post("/admin/payments/$id", $this->approval())->assertRedirect(route('pf.verify'));
        $this->assertDatabaseCount('access_grants', 0);
    }

    public function test_future_password_confirmation_cannot_bypass_transaction_check(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin)->withSession(['auth.password_confirmed_at' => now()->timestamp + 3600])
            ->post("/admin/payments/$id", $this->approval())->assertForbidden();
        $this->assertDatabaseCount('access_grants', 0);
    }

    public function test_direct_review_call_requires_the_same_session_security_context(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $admin = $this->paymentAdmin();
        $request = Request::create("/admin/payments/$id", 'POST', $this->approval());
        $request->setUserResolver(fn () => $admin);
        try {
            app(PaperFormaController::class)->review($request, $id);
            $this->fail('A review without a session should be denied.');
        } catch (HttpExceptionInterface $error) {
            $this->assertSame(403, $error->getStatusCode());
        }
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
    }

    public static function closedReviewFlags(): array
    {
        return [[false], [null], ['pending'], ['true'], [1]];
    }

    #[DataProvider('closedReviewFlags')]
    public function test_review_pause_fails_closed_without_blocking_paid_claims(mixed $flag): void
    {
        $owner = User::factory()->create();
        $key = (string) Str::uuid();
        $this->asPaymentUser($owner)->post('/orders', ['method' => 'bca-malvin', 'request_key' => $key])->assertRedirect();
        $id = DB::table('payment_orders')->where('request_key', $key)->value('id');
        DB::table('payment_orders')->where('id', $id)->update(['instruction_expires_at' => now('UTC')->subDay()]);

        config(['paperforma.checkout_enabled' => false, 'paperforma.review_enabled' => $flag]);
        $this->post('/orders', ['method' => 'bca-malvin', 'request_key' => (string) Str::uuid()])->assertStatus(503);
        $this->post("/orders/$id/claim", ['transfer_date' => now('UTC')->subDay()->toDateString(), 'sender' => 'Late paid transfer'])
            ->assertRedirect();
        $this->get("/orders/$id")->assertOk();
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin)->post("/admin/payments/$id", $this->approval())->assertStatus(503);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);

        config(['paperforma.review_enabled' => true]);
        $this->post("/admin/payments/$id", $this->approval())->assertRedirect(route('pf.admin'));
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseCount('jobs', 1);
    }
}
