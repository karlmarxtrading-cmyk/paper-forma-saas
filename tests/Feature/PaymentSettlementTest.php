<?php

namespace Tests\Feature;

use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Database\Events\QueryExecuted;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class PaymentSettlementTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Fixture']);
    }

    public function test_alias_methods_for_the_same_account_cannot_reuse_one_transfer(): void
    {
        config(['paperforma.methods.bca-alias' => config('paperforma.methods.bca-malvin')]);
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner, 'bca-alias');
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$first", $this->approval(' BANK-17 '))->assertRedirect();
        $expiry = DB::table('premium_access')->where('user_id', $owner->id)->value('expires_at');
        $this->post("/admin/payments/$second", $this->approval('BANK-17', 'bca-alias'))->assertStatus(409);
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseCount('jobs', 1);
        $this->assertDatabaseHas('access_grants', ['order_id' => $first, 'statement_ref' => 'BANK-17']);
        $this->assertDatabaseHas('payment_orders', ['id' => $second, 'status' => 'PENDING_REVIEW']);
        $this->assertDatabaseHas('premium_access', ['user_id' => $owner->id, 'expires_at' => $expiry]);
        $this->assertDatabaseMissing('payment_events', ['order_id' => $second, 'status' => 'APPROVED']);
    }

    public function test_reference_case_is_preserved_without_inventing_bank_equivalence(): void
    {
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner);
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$first", $this->approval('Case-1'))->assertRedirect();
        $this->post("/admin/payments/$second", $this->approval('CASE-1'))->assertRedirect();
        $this->assertSame(2, DB::table('access_grants')->distinct()->count('statement_ref_hash'));
        $this->assertDatabaseCount('jobs', 2);
    }

    public function test_only_ascii_boundary_whitespace_is_normalized(): void
    {
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner);
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$first", $this->approval(" \tREF\r\n"))->assertRedirect();
        $this->post("/admin/payments/$second", $this->approval("\u{00a0}REF\u{00a0}"))->assertRedirect();
        $this->assertDatabaseHas('access_grants', ['order_id' => $first, 'statement_ref' => 'REF']);
        $this->assertDatabaseHas('access_grants', ['order_id' => $second, 'statement_ref' => "\u{00a0}REF\u{00a0}"]);
    }

    public function test_actual_credited_account_must_match_order_snapshot(): void
    {
        $id = $this->pendingPayment(User::factory()->create(), 'bca-malvin');
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$id", $this->approval('REF-1', 'bca-mursofi'))->assertStatus(409);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'status' => 'PENDING_REVIEW']);
    }

    public function test_receiving_account_is_required_and_control_characters_are_rejected(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin());
        $decision = $this->approval();
        unset($decision['settlement_account']);
        $this->post("/admin/payments/$id", $decision)->assertSessionHasErrors(['settlement_account']);
        $this->post("/admin/payments/$id", $this->approval("BANK\nONE"))->assertSessionHasErrors(['statement_ref']);
        $this->assertDatabaseCount('access_grants', 0);
    }

    public function test_same_reference_on_distinct_receiving_accounts_is_not_conflated(): void
    {
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner, 'bca-mursofi');
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$first", $this->approval('PER-ACCOUNT-REFERENCE'))->assertRedirect();
        $this->post("/admin/payments/$second", $this->approval('PER-ACCOUNT-REFERENCE', 'bca-mursofi'))->assertRedirect();
        $this->assertDatabaseCount('access_grants', 2);
        $this->assertDatabaseCount('jobs', 2);
    }

    public function test_replay_is_canonical_and_does_not_enqueue_or_extend_again(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$id", $this->approval(' REF-1 '))->assertRedirect();
        $before = (array) DB::table('premium_access')->first();
        $this->post("/admin/payments/$id", $this->approval('REF-1'))->assertRedirect();
        $this->post("/admin/payments/$id", $this->approval('DIFFERENT'))->assertStatus(409);
        $this->assertSame($before, (array) DB::table('premium_access')->first());
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseCount('jobs', 1);
        $this->assertSame(1, DB::table('payment_events')->where('order_id', $id)->where('status', 'APPROVED')->count());
    }

    public function test_active_and_expired_renewals_use_immutable_utc_days(): void
    {
        $this->travelTo(CarbonImmutable::parse('2026-03-29 00:30:00', 'UTC'));
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner);
        $third = $this->pendingPayment($owner);
        $admin = $this->paymentAdmin();
        $this->asPaymentAdmin($admin);
        foreach ([$first, $second] as $index => $id) {
            $this->post("/admin/payments/$id", $this->approval('BANK-RENEWAL-'.$index))->assertRedirect();
        }
        $access = DB::table('premium_access')->where('user_id', $owner->id)->first();
        $this->assertSame(63936000, CarbonImmutable::parse($access->expires_at, 'UTC')->timestamp
            - CarbonImmutable::parse($access->starts_at, 'UTC')->timestamp);
        $this->travelTo(CarbonImmutable::parse($access->expires_at, 'UTC'));
        $this->asPaymentAdmin($admin)->post("/admin/payments/$third", array_merge($this->approval('BANK-RENEWAL-3'), ['credited_date' => '2026-03-29']))->assertRedirect();
        $renewed = DB::table('premium_access')->where('user_id', $owner->id)->first();
        $this->assertSame(now('UTC')->toDateTimeString(), $renewed->starts_at);
        $this->assertSame(31968000, CarbonImmutable::parse($renewed->expires_at, 'UTC')->timestamp
            - CarbonImmutable::parse($renewed->starts_at, 'UTC')->timestamp);
    }

    public function test_modified_plan_duration_is_rejected_instead_of_silently_granting_days(): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $snapshot = json_decode(DB::table('payment_orders')->where('id', $id)->value('snapshot'), true);
        $snapshot['days'] = 999;
        DB::table('payment_orders')->where('id', $id)->update(['snapshot' => json_encode($snapshot)]);
        $this->asPaymentAdmin($this->paymentAdmin())->post("/admin/payments/$id", $this->approval())->assertStatus(409);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('jobs', 0);
    }

    public static function transactionalWrites(): array
    {
        return [['access_grants'], ['premium_access'], ['payment_events'], ['jobs']];
    }

    #[DataProvider('transactionalWrites')]
    public function test_failure_during_each_approval_write_rolls_back_and_can_retry(string $table): void
    {
        $id = $this->pendingPayment(User::factory()->create());
        $this->asPaymentAdmin($this->paymentAdmin());
        $armed = true;
        DB::listen(function (QueryExecuted $query) use (&$armed, $table) {
            if ($armed && preg_match('/^insert\s+into\s+["`]?'.preg_quote($table, '/').'["`]?\b/i', $query->sql)) {
                $armed = false;
                throw new \RuntimeException('Injected approval write failure: '.$table);
            }
        });
        $this->withoutExceptionHandling();
        try {
            $this->post("/admin/payments/$id", $this->approval());
            $this->fail('The injected failure must escape the transaction.');
        } catch (\RuntimeException $error) {
            $this->assertStringContainsString('Injected approval write failure', $error->getMessage());
        }
        $this->assertFalse($armed);
        $this->assertDatabaseCount('access_grants', 0);
        $this->assertDatabaseCount('premium_access', 0);
        $this->assertDatabaseCount('jobs', 0);
        $this->assertDatabaseHas('payment_orders', ['id' => $id, 'status' => 'PENDING_REVIEW']);
        $this->assertDatabaseMissing('payment_events', ['order_id' => $id, 'status' => 'APPROVED']);

        $this->post("/admin/payments/$id", $this->approval())->assertRedirect();
        $this->assertDatabaseCount('access_grants', 1);
        $this->assertDatabaseCount('premium_access', 1);
        $this->assertDatabaseCount('jobs', 1);
    }
}
