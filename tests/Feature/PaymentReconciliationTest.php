<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\PaymentReconciliation;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class PaymentReconciliationTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();
        config(['paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true, 'paperforma.terms' => 'Fixture']);
    }

    public function test_reconciliation_totals_are_from_snapshots_and_leave_every_financial_row_unchanged(): void
    {
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner, 'anz-malvin');
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$first", $this->approval('IDR-1'))->assertRedirect();
        $this->post("/admin/payments/$second", $this->approval('NZD-1', 'anz-malvin'))->assertRedirect();
        $before = $this->financialRows();
        config(['paperforma.methods.bca-malvin.amount' => 1, 'paperforma.methods.anz-malvin.amount' => 1]);
        $report = app(PaymentReconciliation::class)->report(now('UTC')->toDateString());
        $this->assertSame('PASS', $report['result']);
        $totals = collect($report['totals'])->keyBy('currency');
        $this->assertSame(20000000, $totals['IDR']['amount_minor']);
        $this->assertSame(2000, $totals['NZD']['amount_minor']);
        $this->assertSame(2, $report['counts']['grants']);
        $this->assertSame($before, $this->financialRows());
        $this->artisan('paperforma:reconcile', ['--json' => true])->assertSuccessful();
        $this->assertSame($before, $this->financialRows());
    }

    public function test_corrupt_duplicate_identity_audit_and_projection_are_reported_without_repair(): void
    {
        $owner = User::factory()->create();
        $first = $this->pendingPayment($owner);
        $second = $this->pendingPayment($owner);
        $this->asPaymentAdmin($this->paymentAdmin());
        $this->post("/admin/payments/$first", $this->approval('ONE'))->assertRedirect();
        $this->post("/admin/payments/$second", $this->approval('TWO'))->assertRedirect();
        DB::table('access_grants')->where('order_id', $second)->update(['statement_ref' => 'ONE']);
        DB::table('premium_access')->where('user_id', $owner->id)->update(['expires_at' => now()->addDay()]);
        $event = (array) DB::table('payment_events')->where('order_id', $first)->where('status', 'APPROVED')->first();
        unset($event['id']);
        DB::table('payment_events')->insert($event);
        $before = $this->financialRows();
        $report = app(PaymentReconciliation::class)->report();
        foreach (['duplicate_canonical_settlement_identity', 'duplicate_approval_events', 'settlement_identity_mismatch', 'projection_mismatch'] as $issue) {
            $this->assertSame(1, $report['issues'][$issue] ?? 0, $issue);
        }
        $this->assertSame('REVIEW_REQUIRED', $report['result']);
        $this->assertSame($before, $this->financialRows());
        $this->artisan('paperforma:reconcile', ['--json' => true])->assertFailed();
    }

    public function test_missing_grant_and_orphan_projection_are_reported(): void
    {
        $owner = User::factory()->create();
        $id = $this->pendingPayment($owner);
        $this->asPaymentAdmin($this->paymentAdmin())->post("/admin/payments/$id", $this->approval())->assertRedirect();
        DB::table('access_grants')->where('order_id', $id)->delete();
        $report = app(PaymentReconciliation::class)->report();
        foreach (['approved_order_without_grant', 'approval_event_without_grant', 'projection_without_grant'] as $issue) {
            $this->assertSame(1, $report['issues'][$issue] ?? 0, $issue);
        }
    }

    public function test_scan_limit_and_invalid_date_cannot_produce_a_false_pass(): void
    {
        $owner = User::factory()->create();
        foreach (['ONE', 'TWO'] as $reference) {
            $id = $this->pendingPayment($owner);
            $this->asPaymentAdmin($this->paymentAdmin())->post("/admin/payments/$id", $this->approval($reference))->assertRedirect();
        }
        $report = app(PaymentReconciliation::class)->report(null, 1);
        $this->assertSame('REVIEW_REQUIRED', $report['result']);
        $this->assertSame(1, $report['issues']['scan_limit_exceeded']);
        $this->artisan('paperforma:reconcile', ['--date' => '2026-02-30'])->assertExitCode(2);
        $this->artisan('paperforma:reconcile', ['--date' => 'not-a-date'])->assertExitCode(2);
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
