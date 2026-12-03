<?php

namespace Tests\Feature;

use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class PaymentBoundaryTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config([
            'paperforma.checkout_enabled' => true,
            'paperforma.review_enabled' => true,
            'paperforma.terms' => 'Isolated fixture terms v2026-12-01',
        ]);
    }

    public static function closedCheckoutFlags(): array
    {
        return [
            'missing' => [true, null],
            'null' => [false, null],
            'false' => [false, false],
            'pending string' => [false, 'pending'],
            'true string' => [false, 'true'],
            'integer one' => [false, 1],
            'array' => [false, [true]],
        ];
    }

    #[DataProvider('closedCheckoutFlags')]
    public function test_checkout_requires_explicit_boolean_true(bool $missing, mixed $flag): void
    {
        $settings = config('paperforma');
        if ($missing) {
            unset($settings['checkout_enabled']);
        } else {
            $settings['checkout_enabled'] = $flag;
        }
        config(['paperforma' => $settings]);
        $before = $this->financialRows();
        $this->asPaymentUser(User::factory()->create())->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertStatus(503);
        $this->assertSame($before, $this->financialRows());
    }

    public static function invalidTerms(): array
    {
        return [
            'null' => [null],
            'empty' => [''],
            'whitespace' => [" \t\n"],
            'boolean' => [false],
            'integer' => [0],
            'array' => [['not versioned text']],
        ];
    }

    #[DataProvider('invalidTerms')]
    public function test_checkout_requires_nonblank_text_terms(mixed $terms): void
    {
        config(['paperforma.terms' => $terms]);
        $before = $this->financialRows();
        $this->asPaymentUser(User::factory()->create())->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertStatus(503);
        $this->assertSame($before, $this->financialRows());
    }

    public static function commercialMethods(): array
    {
        return [
            'BCA Malvin' => ['bca-malvin', 'BCA', '8705485387', 'bca-8705485387', 'Malvin Gandi', 'IDR', 20000000, 'Rp200.000'],
            'ANZ Malvin' => ['anz-malvin', 'ANZ Bank', '06-0323-0820265-00', 'anz-060323082026500', 'Malvin Gandi', 'NZD', 2000, 'NZD 20'],
            'BCA Mursofi' => ['bca-mursofi', 'BCA', '553-088-7962', 'bca-5530887962', 'Mursofi', 'IDR', 20000000, 'Rp200.000'],
        ];
    }

    #[DataProvider('commercialMethods')]
    public function test_server_snapshot_ignores_forged_fields_and_binds_request_key_to_method(
        string $method, string $bank, string $account, string $receiver, string $recipient,
        string $currency, int $amount, string $label
    ): void {
        $owner = User::factory()->create();
        $other = User::factory()->create();
        $key = (string) Str::uuid();
        $forged = [
            'method' => $method, 'request_key' => $key,
            'id' => (string) Str::uuid(), 'user_id' => $other->id,
            'amount' => 1, 'amount_scale' => 0, 'currency' => 'USD',
            'bank' => 'Forged', 'account' => '000', 'recipient' => 'Attacker',
            'settlement_account' => 'forged', 'label' => 'Free', 'plan' => 'forever',
            'days' => 99999, 'version' => 99, 'terms' => 'Forged terms',
            'status' => 'APPROVED', 'snapshot' => '{"days":99999}',
            'starts_at' => '2000-01-01', 'expires_at' => '2100-01-01',
        ];
        $this->asPaymentUser($owner)->post('/orders', $forged)->assertRedirect();
        $order = DB::table('payment_orders')->first();
        $this->assertNotSame($forged['id'], $order->id);
        $this->assertSame((int) $owner->id, (int) $order->user_id);
        $this->assertSame('CREATED', $order->status);
        $this->assertSame($method, $order->method);
        $this->assertSame(now('UTC')->format('Y-m-d'), substr(json_decode($order->snapshot, true)['issued_at_utc'], 0, 10));
        $expectedSnapshot = [
            'issued_at_utc' => CarbonImmutable::parse($order->created_at, 'UTC')->toIso8601String(), 'fee_policy' => config('paperforma.fee_policy'), 'policy_version' => config('paperforma.policy_version'),
            'bank' => $bank, 'account' => $account, 'settlement_account' => $receiver,
            'recipient' => $recipient, 'currency' => $currency, 'amount' => $amount,
            'label' => $label, 'plan' => 'paperforma-premium-370', 'version' => 2,
            'days' => 370, 'amount_scale' => 2, 'terms' => 'Isolated fixture terms v2026-12-01',
        ];
        $snapshot = json_decode($order->snapshot, true, 512, JSON_THROW_ON_ERROR);
        // JSON objects have no key order; MySQL canonicalizes their storage.
        // Preserve strict key/value/type equality after normalizing object order.
        ksort($expectedSnapshot);
        ksort($snapshot);
        $this->assertSame($expectedSnapshot, $snapshot);
        $before = $this->financialRows();
        $this->post('/orders', $forged)->assertRedirect(route('pf.order', $order->id));
        $this->assertSame($before, $this->financialRows());
        $forged['method'] = $method === 'anz-malvin' ? 'bca-malvin' : 'anz-malvin';
        $this->post('/orders', $forged)->assertStatus(409);
        $this->assertSame($before, $this->financialRows());
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
    }

    public static function unauthorizedOwners(): array
    {
        return [['anonymous'], ['unverified']];
    }

    #[DataProvider('unauthorizedOwners')]
    public function test_anonymous_and_unverified_users_cannot_enter_payment_routes(string $kind): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $before = $this->financialRows();
        if ($kind === 'anonymous') {
            Auth::logout();
            $this->flushSession();
            $this->assertGuest();
            $destination = route('login');
        } else {
            $this->asPaymentUser(User::factory()->unverified()->create());
            $destination = route('verification.notice');
        }
        $account = $this->get('/account');
        if ($kind === 'anonymous') {
            $account->assertRedirect($destination);
        } else {
            $account->assertOk()->assertViewHas('active', false)
                ->assertDontSee($id)->assertDontSee('href="/studio/#/workspace"', false);
        }
        foreach (['/upgrade', "/orders/$id", '/admin/payments'] as $url) {
            $this->get($url)->assertRedirect($destination);
        }
        $this->post('/orders', ['method' => 'anz-malvin', 'request_key' => (string) Str::uuid()])->assertRedirect($destination);
        $this->post("/orders/$id/claim", ['transfer_date' => '2026-12-01', 'sender' => 'Fixture'])->assertRedirect($destination);
        $this->post("/admin/payments/$id", $this->approval())->assertRedirect($destination);
        $this->get('/launch')->assertRedirect($kind === 'anonymous' ? route('login') : '/account');
        $this->post('/launch')->assertStatus($kind === 'anonymous' ? 302 : 403);
        $this->assertSame($before, $this->financialRows());
    }

    public function test_reads_and_forged_claim_fields_never_grant_entitlement(): void
    {
        $owner = User::factory()->create();
        $this->asPaymentUser($owner)->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertRedirect();
        $id = DB::table('payment_orders')->value('id');
        $before = $this->financialRows();
        foreach (["/orders/$id?status=APPROVED", '/account?expires_at=2100-01-01', '/upgrade', '/support'] as $url) {
            $this->get($url)->assertOk();
        }
        $this->assertSame($before, $this->financialRows());
        $claim = ['transfer_date' => '2026-12-01', 'sender' => 'Known fixture sender', 'reference' => 'CLAIM-ONLY'];
        $this->post("/orders/$id/claim", $claim + [
            'status' => 'APPROVED', 'statement_ref' => 'UNVERIFIED', 'days' => 9999,
            'user_id' => User::factory()->create()->id, 'expires_at' => '2100-01-01',
        ])->assertRedirect();
        $order = DB::table('payment_orders')->where('id', $id)->first();
        $this->assertSame('PENDING_REVIEW', $order->status);
        $this->assertSame((int) $owner->id, (int) $order->user_id);
        $storedClaim = json_decode($order->claim, true, 512, JSON_THROW_ON_ERROR);
        ksort($claim);
        ksort($storedClaim);
        $this->assertSame($claim, $storedClaim);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
        $this->assertDatabaseCount('jobs', 0);
        $this->assertDatabaseMissing('payment_events', ['status' => 'APPROVED']);
    }

    public function test_clarification_resubmission_rejection_and_claim_replays_preserve_the_state_machine(): void
    {
        $owner = User::factory()->create();
        $admin = $this->paymentAdmin();
        $this->asPaymentUser($owner)->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertRedirect();
        $id = DB::table('payment_orders')->value('id');
        $before = $this->financialRows();
        $this->asPaymentAdmin($admin)->post("/admin/payments/$id", $this->approval())->assertStatus(409);
        $this->assertSame($before, $this->financialRows());

        $claim = ['transfer_date' => '2026-12-01', 'sender' => 'Fixture', 'reference' => 'FIRST'];
        $this->asPaymentUser($owner)->post("/orders/$id/claim", $claim)->assertRedirect();
        $pending = $this->financialRows();
        $this->post("/orders/$id/claim", $claim)->assertRedirect();
        $this->assertSame($pending, $this->financialRows());
        $claim['reference'] = 'CORRECTED';
        $this->post("/orders/$id/claim", $claim)->assertStatus(409);
        $this->assertSame($pending, $this->financialRows());

        $clarification = ['status' => 'NEEDS_CLARIFICATION', 'reason' => 'Fixture statement needs a corrected reference'];
        $this->asPaymentAdmin($admin)->post("/admin/payments/$id", $clarification)->assertRedirect();
        $this->assertDatabaseHas('payment_events', [
            'order_id' => $id, 'previous' => 'PENDING_REVIEW',
            'status' => 'NEEDS_CLARIFICATION', 'reason' => $clarification['reason'],
        ]);
        $this->assertDatabaseCount('jobs', 1);
        $clarified = $this->financialRows();
        $this->post("/admin/payments/$id", $clarification)->assertStatus(409);
        $this->assertSame($clarified, $this->financialRows());

        $this->asPaymentUser($owner)->post("/orders/$id/claim", $claim)->assertRedirect();
        $this->assertDatabaseHas('payment_events', ['order_id' => $id, 'previous' => 'NEEDS_CLARIFICATION', 'status' => 'PENDING_REVIEW']);
        $rejection = ['status' => 'REJECTED', 'reason' => 'Fixture statement does not match this order'];
        $this->asPaymentAdmin($admin)->post("/admin/payments/$id", $rejection)->assertRedirect();
        $this->assertDatabaseHas('payment_events', [
            'order_id' => $id, 'previous' => 'PENDING_REVIEW',
            'status' => 'REJECTED', 'reason' => $rejection['reason'],
        ]);
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'status' => 'REJECTED', 'review_note' => $rejection['reason']]);
        $this->assertDatabaseCount('jobs', 2);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
        $rejected = $this->financialRows();
        $this->post("/admin/payments/$id", $this->approval())->assertStatus(409);
        $this->asPaymentUser($owner)->post("/orders/$id/claim", $claim)->assertStatus(409);
        $this->assertSame($rejected, $this->financialRows());
        $this->assertSame(['CREATED', 'PENDING_REVIEW', 'NEEDS_CLARIFICATION', 'PENDING_REVIEW', 'REJECTED'],
            DB::table('payment_events')->where('order_id', $id)->orderBy('id')->pluck('status')->all());
    }

    public static function invalidClaims(): array
    {
        return [
            'sender too long' => ['sender', str_repeat('x', 101)],
            'reference too long' => ['reference', str_repeat('x', 129)],
            'impossible date' => ['transfer_date', '2026-02-30'],
            'sender array' => ['sender', ['not text']],
        ];
    }

    #[DataProvider('invalidClaims')]
    public function test_invalid_claims_do_not_mutate_the_ledger(string $field, mixed $value): void
    {
        $this->asPaymentUser(User::factory()->create())->post('/orders', [
            'method' => 'bca-malvin', 'request_key' => (string) Str::uuid(),
        ])->assertRedirect();
        $id = DB::table('payment_orders')->value('id');
        $before = $this->financialRows();
        $claim = ['transfer_date' => '2026-12-01', 'sender' => 'Fixture', 'reference' => 'REFERENCE'];
        $claim[$field] = $value;
        $this->post("/orders/$id/claim", $claim)->assertSessionHasErrors([$field]);
        $this->assertSame($before, $this->financialRows());
    }

    public static function invalidReviewStatuses(): array
    {
        return [['CREATED'], ['PENDING_REVIEW'], ['refunded'], [['APPROVED']]];
    }

    #[DataProvider('invalidReviewStatuses')]
    public function test_invalid_review_status_is_rejected_without_mutation(mixed $status): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $before = $this->financialRows();
        $decision = $this->approval();
        $decision['status'] = $status;
        $this->asPaymentAdmin($this->paymentAdmin())->post("/admin/payments/$id", $decision)->assertSessionHasErrors(['status']);
        $this->assertSame($before, $this->financialRows());
    }

    public static function reviewStatuses(): array
    {
        return [['APPROVED'], ['REJECTED'], ['NEEDS_CLARIFICATION']];
    }

    #[DataProvider('reviewStatuses')]
    public function test_every_review_decision_requires_a_nonblank_reason(string $status): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin());
        $before = $this->financialRows();
        $decision = $this->approval();
        $decision['status'] = $status;
        unset($decision['reason']);
        $this->post("/admin/payments/$id", $decision)->assertSessionHasErrors(['reason']);
        $decision['reason'] = " \t";
        $this->post("/admin/payments/$id", $decision)->assertSessionHasErrors(['reason']);
        $this->assertSame($before, $this->financialRows());
    }

    public static function missingAdminAuthority(): array
    {
        return [
            'nonadmin' => [['payment_admin' => false], null, 403, null],
            'suspended' => [['suspended' => true], null, 302, 'login'],
            'unverified' => [['email_verified_at' => null], null, 302, 'verification.notice'],
            'missing MFA secret' => [['two_factor_secret' => null], null, 403, null],
            'unconfirmed MFA' => [['two_factor_confirmed_at' => null], null, 403, null],
            'missing password proof' => [[], 'password missing', 302, 'password.confirm'],
            'expired password proof' => [[], 'password expired', 302, 'password.confirm'],
            'exact password expiry' => [[], 'password boundary', 403, null],
            'missing factor proof' => [[], 'factor missing', 302, 'pf.verify'],
            'expired factor proof' => [[], 'factor expired', 302, 'pf.verify'],
            'future factor proof' => [[], 'factor future', 302, 'pf.verify'],
        ];
    }

    #[DataProvider('missingAdminAuthority')]
    public function test_every_missing_admin_proof_leaves_all_financial_rows_intact(
        array $attributes, ?string $missing, int $status, ?string $redirect
    ): void {
        $this->freezeSecond();
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin($attributes));
        if (str_starts_with($missing ?? '', 'password')) {
            $confirmed = match ($missing) {
                'password missing' => null,
                'password expired' => now()->timestamp - (int) config('auth.password_timeout') - 1,
                'password boundary' => now()->timestamp - (int) config('auth.password_timeout'),
            };
            $this->withSession(['auth.password_confirmed_at' => $confirmed]);
        } elseif (str_starts_with($missing ?? '', 'factor')) {
            $proof = session('payment_admin_verified');
            if ($missing === 'factor missing') {
                $proof = null;
            } else {
                $proof['verified_at'] = now()->timestamp + ($missing === 'factor future' ? 1 : -600);
            }
            $this->withSession(['payment_admin_verified' => $proof]);
        }
        $before = $this->financialRows();
        $response = $this->post("/admin/payments/$id", $this->approval())->assertStatus($status);
        if ($redirect !== null) {
            $response->assertRedirect(route($redirect));
        }
        $this->assertSame($before, $this->financialRows());
    }

    public static function accessBoundaries(): array
    {
        return [
            'future start' => [1, 31968001, false],
            'exact start' => [0, 31968000, true],
            'one second before expiry' => [-31967999, 1, true],
            'exact expiry' => [-31968000, 0, false],
            'expired' => [-31968001, -1, false],
        ];
    }

    #[DataProvider('accessBoundaries')]
    public function test_entitlement_uses_utc_start_inclusive_expiry_exclusive_despite_client_clock(
        int $startOffset, int $endOffset, bool $active
    ): void {
        $now = CarbonImmutable::parse('2026-03-29 00:30:00', 'UTC');
        $this->travelTo($now);
        $owner = User::factory()->create();
        DB::table('premium_access')->insert([
            'user_id' => $owner->id, 'starts_at' => $now->addSeconds($startOffset),
            'expires_at' => $now->addSeconds($endOffset),
        ]);
        $before = $this->financialRows();
        $this->asPaymentUser($owner)->get('/account?now=2100-01-01&expires_at=2100-01-01', [
            'Date' => 'Fri, 01 Jan 2100 00:00:00 GMT', 'X-Client-Time' => '2100-01-01',
        ])->assertOk()->assertViewHas('active', $active);
        $this->get('/launch')->assertRedirect('/account');
        $this->get('/workspace/access')->assertStatus($active ? 204 : 403);
        $this->assertSame($before, $this->financialRows());
    }

    public static function renewalBoundaries(): array
    {
        return [
            'active' => [-86400, 864000],
            'exact expiry' => [-31968000, 0],
            'expired' => [-31968001, -1],
        ];
    }

    #[DataProvider('renewalBoundaries')]
    public function test_renewal_uses_exact_server_utc_370_days_and_ignores_client_period(
        int $startOffset, int $expiryOffset
    ): void {
        $now = CarbonImmutable::parse('2026-03-29 00:30:00', 'UTC');
        $this->travelTo($now);
        $owner = User::factory()->create();
        $id = $this->pendingPayment($owner);
        DB::table('premium_access')->insert([
            'user_id' => $owner->id, 'starts_at' => $now->addSeconds($startOffset),
            'expires_at' => $now->addSeconds($expiryOffset),
        ]);
        $base = $now->addSeconds(max(0, $expiryOffset));
        $decision = $this->approval() + [
            'starts_at' => '2000-01-01', 'expires_at' => '2100-01-01',
            'now' => '2100-01-01', 'days' => 99999, 'amount' => 1,
        ];
        $this->asPaymentAdmin($this->paymentAdmin())->post("/admin/payments/$id", $decision, [
            'Date' => 'Fri, 01 Jan 2100 00:00:00 GMT',
        ])->assertRedirect();
        $grant = DB::table('access_grants')->where('order_id', $id)->first();
        $access = DB::table('premium_access')->where('user_id', $owner->id)->first();
        $this->assertSame($now->toDateTimeString(), $grant->approved_at);
        $this->assertSame($base->toDateTimeString(), $grant->period_start);
        $this->assertSame($base->addDays(370)->toDateTimeString(), $grant->period_end);
        $this->assertSame(31968000, CarbonImmutable::parse($grant->period_end, 'UTC')->timestamp
            - CarbonImmutable::parse($grant->period_start, 'UTC')->timestamp);
        $this->assertSame(($expiryOffset > 0 ? $now->addSeconds($startOffset) : $now)->toDateTimeString(), $access->starts_at);
        $this->assertSame($grant->period_end, $access->expires_at);
        $before = $this->financialRows();
        $this->post("/admin/payments/$id", $decision)->assertRedirect();
        $this->assertSame($before, $this->financialRows());
    }

    /** @return array<string, array<int, array<string, mixed>>> */
    private function financialRows(): array
    {
        $rows = [];
        foreach (['payment_orders' => 'id', 'access_grants' => 'order_id', 'premium_access' => 'user_id', 'payment_events' => 'id', 'jobs' => 'id'] as $table => $key) {
            $rows[$table] = DB::table($table)->orderBy($key)->get()->map(fn ($row) => (array) $row)->all();
        }

        return $rows;
    }
}
