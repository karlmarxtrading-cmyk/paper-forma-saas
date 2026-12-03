<?php

namespace App\Console\Commands;

use App\Services\PaymentReconciliation;
use Illuminate\Console\Command;

class ReconcilePayments extends Command
{
    protected $signature = 'paperforma:reconcile
        {--date= : UTC approval date YYYY-MM-DD for totals; integrity checks still cover the ledger}
        {--max-grants=100000 : Maximum grants scanned; exceeding this returns REVIEW_REQUIRED}
        {--json : Print counts and totals as JSON without customer identity or bank reference text}';

    protected $description = 'Read-only internal payment ledger, settlement and entitlement reconciliation';

    public function handle(PaymentReconciliation $reconciliation): int
    {
        $date = $this->option('date');
        $parsed = is_string($date) ? \DateTimeImmutable::createFromFormat('!Y-m-d', $date) : false;
        if ($date !== null && ($parsed === false || $parsed->format('Y-m-d') !== $date)) {
            $this->error('--date must be a real UTC date in YYYY-MM-DD format.');

            return self::INVALID;
        }
        $maxGrants = filter_var($this->option('max-grants'), FILTER_VALIDATE_INT, [
            'options' => ['min_range' => 1, 'max_range' => 1000000],
        ]);
        if ($maxGrants === false) {
            $this->error('--max-grants must be an integer from 1 to 1000000.');

            return self::INVALID;
        }
        $report = $reconciliation->report($date, $maxGrants);
        if ($this->option('json')) {
            $this->line(json_encode($report, JSON_THROW_ON_ERROR));
        } else {
            $this->line($report['scope']);
            $this->table(['UTC date', 'Account namespace', 'Currency', 'Scale', 'Grants', 'Amount (minor units)'], $report['totals']);
            $this->line('Result: '.$report['result']);
            foreach ($report['issues'] as $issue => $count) {
                $this->error($issue.': '.$count);
            }
        }

        return $report['result'] === 'PASS' ? self::SUCCESS : self::FAILURE;
    }
}
