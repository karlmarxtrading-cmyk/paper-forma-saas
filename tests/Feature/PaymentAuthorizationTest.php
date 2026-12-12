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
        $otherId = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($admin)->get('/admin/payments?lang=id')
            ->assertOk()->assertSeeText(__('staff.own_request'))->assertSeeText(__('staff.ask_owner'))
            ->assertSee(route('pf.order', $id))->assertDontSee('action="/admin/payments/'.$id.'"', false)
            ->assertSee('action="/admin/payments/'.$otherId.'"', false);
        $this->post("/admin/payments/$id", $this->approval())->assertForbidden()
            ->assertSeeText(__('staff.own_request'))->assertSee(route('filament.staff.resources.payments.index'));
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'status' => 'PENDING_REVIEW']);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
    }

    public function test_customer_denied_admin_access_can_return_to_their_account(): void
    {
        $this->asPaymentUser(User::factory()->create())->get('/admin/payments?lang=en')
            ->assertForbidden()->assertSeeText(__('staff.permission_help'))->assertSee(route('pf.account'))
            ->assertDontSeeText(__('Premium requests'));
    }

    public function test_unverified_staff_without_mfa_can_review_after_ten_minutes(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $admin = $this->paymentAdmin(['email_verified_at' => null, 'two_factor_secret' => null, 'two_factor_confirmed_at' => null]);
        $this->asPaymentUser($admin);
        $this->travel(11)->minutes();
        $this->get('/admin/payments')->assertOk();
        $this->post("/admin/payments/$id", $this->approval())->assertRedirect();
        $this->assertDatabaseCount('access_grants', 1);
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
        $this->post("/admin/payments/$id", array_merge($this->approval(), ['credited_date' => now('UTC')->subDay()->toDateString()]))->assertRedirect(route('filament.staff.resources.payments.index'));
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseCount('jobs', 1);
    }
}
