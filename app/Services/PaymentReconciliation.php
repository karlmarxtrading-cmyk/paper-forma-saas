<?php

namespace App\Services;

use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

class PaymentReconciliation
{
    /** @return array<string, mixed> */
    public function report(?string $date = null, int $maxGrants = 100000): array
    {
        $connection = DB::connection();
        if ($connection->getDriverName() === 'mysql' && $connection->transactionLevel() === 0) {
            $connection->statement('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
        }

        return $connection->transaction(function () use ($date, $maxGrants) {
            $issues = [];
            $add = static function (string $code, int $count = 1) use (&$issues): void {
                if ($count > 0) {
                    $issues[$code] = ($issues[$code] ?? 0) + $count;
                }
            };
            $add('approved_order_without_grant', DB::table('payment_orders as o')
                ->leftJoin('access_grants as g', 'g.order_id', '=', 'o.id')
                ->where('o.status', 'APPROVED')->whereNull('g.order_id')->count());
            $add('approval_event_without_grant', DB::table('payment_events as e')
                ->leftJoin('access_grants as g', 'g.order_id', '=', 'e.order_id')
                ->where('e.status', 'APPROVED')->whereNull('g.order_id')->count());
            $add('event_without_order', DB::table('payment_events as e')
                ->leftJoin('payment_orders as o', 'o.id', '=', 'e.order_id')->whereNull('o.id')->count());
            $add('event_without_actor', DB::table('payment_events as e')
                ->leftJoin('users as u', 'u.id', '=', 'e.actor_id')->whereNull('u.id')->where(fn ($q) => $q->whereNotNull('e.actor_id')->orWhereNull('e.retained_actor'))->count());
            $add('projection_without_grant', DB::table('premium_access as p')->whereNotExists(function ($query) {
                $query->selectRaw('1')->from('access_grants as g')->join('payment_orders as o', 'o.id', '=', 'g.order_id')
                    ->whereColumn('o.user_id', 'p.user_id');
            })->whereNotExists(function ($query) {
                $query->selectRaw('1')->from('compensation_grants as c')->whereColumn('c.user_id', 'p.user_id');
            })->count());
            $duplicates = DB::table('access_grants')->select('settlement_account', 'statement_ref_hash')
                ->whereNotNull('settlement_account')->whereNotNull('statement_ref_hash')
                ->groupBy('settlement_account', 'statement_ref_hash')->havingRaw('COUNT(*) > 1');
            $add('duplicate_stored_settlement_identity', DB::query()->fromSub($duplicates, 'duplicates')->count());

            $approvals = DB::table('payment_events')->select('order_id')->selectRaw('COUNT(*) AS approval_count')
                ->where('status', 'APPROVED')->groupBy('order_id');
            $grants = DB::table('access_grants as g')
                ->leftJoin('payment_orders as o', 'o.id', '=', 'g.order_id')
                ->leftJoin('users as u', 'u.id', '=', 'o.user_id')
                ->leftJoin('premium_access as p', 'p.user_id', '=', 'o.user_id')
                ->leftJoinSub($approvals, 'a', 'a.order_id', '=', 'g.order_id')
                ->select('g.*', 'o.id as found_order', 'o.user_id', 'o.snapshot', 'o.retained_subject', 'o.status as order_status',
                    'u.id as found_owner', 'p.starts_at as projection_start', 'p.expires_at as projection_end', 'a.approval_count')
                ->orderBy('o.user_id')->orderBy('g.period_start')->orderBy('g.period_end')->orderBy('g.order_id')
                ->limit($maxGrants);
            $settlements = app(SettlementIdentity::class);
            $totals = [];
            $seen = [];
            $scanned = 0;
            $timeline = [];
            foreach ($grants->cursor() as $grant) {
                $scanned++;
                if ($grant->found_order === null) {
                    $add('grant_without_order');

                    continue;
                }
                if ($grant->found_owner === null && ($grant->user_id !== null || ! Str::isUuid($grant->retained_subject))) {
                    $add('grant_without_owner');
                }
                if ($grant->order_status !== 'APPROVED') {
                    $add('grant_order_not_approved');
                }
                if ((int) $grant->approval_count !== 1) {
                    $add((int) $grant->approval_count === 0 ? 'grant_without_approval_event' : 'duplicate_approval_events');
                }
                try {
                    $snapshot = json_decode($grant->snapshot, true, 512, JSON_THROW_ON_ERROR);
                    if (! is_array($snapshot)) {
                        throw new \RuntimeException('Invalid snapshot');
                    }
                    $account = $settlements->accountForSnapshot($snapshot);
                    $referenceHash = $settlements->referenceHash($grant->statement_ref);
                    $days = $settlements->premiumDays($snapshot);
                    $approved = CarbonImmutable::parse($grant->approved_at, 'UTC');
                } catch (\Throwable) {
                    $add('unreconciled_snapshot_or_reference');

                    continue;
                }
                if ($grant->settlement_account !== $account || $grant->statement_ref_hash !== $referenceHash) {
                    $add('settlement_identity_mismatch');
                }
                $identity = $account.'|'.$referenceHash;
                if (isset($seen[$identity])) {
                    $add('duplicate_canonical_settlement_identity');
                }
                $seen[$identity] = true;

                $subject = $grant->user_id === null ? 'deleted:'.$grant->retained_subject : (string) $grant->user_id;
                $timeline[$subject][] = [$grant->approved_at, $grant->period_start, $grant->period_end, $days, $grant->revoked_at];
                $amount = $snapshot['amount'] ?? null;
                $scale = $snapshot['amount_scale'] ?? null;
                $currency = $snapshot['currency'] ?? null;
                if (! is_int($amount) || $amount < 0 || ! is_int($scale) || $scale < 0 || $scale > 6
                    || ! is_string($currency) || ! preg_match('/^[A-Z]{3}$/D', $currency)) {
                    $add('invalid_amount_snapshot');

                    continue;
                }
                $day = $approved->toDateString();
                if ($date !== null && $date !== $day) {
                    continue;
                }
                $key = implode('|', [$day, $account, $currency, $scale]);
                $totals[$key] ??= ['date_utc' => $day, 'settlement_account' => $account, 'currency' => $currency,
                    'amount_scale' => $scale, 'grant_count' => 0, 'amount_minor' => 0];
                if ($amount > PHP_INT_MAX - $totals[$key]['amount_minor']) {
                    $add('amount_total_overflow');

                    continue;
                }
                $totals[$key]['grant_count']++;
                $totals[$key]['amount_minor'] += $amount;
            }
            $compensations = DB::table('compensation_grants as c')->leftJoin('account_actions as a', 'a.id', '=', 'c.action_id')
                ->select('c.*', 'a.created_at', 'a.action', 'a.target_id', 'a.retained_target')->limit($maxGrants + 1)->get();
            if ($compensations->count() > $maxGrants) {
                $add('scan_limit_exceeded');
            }
            foreach ($compensations as $comp) {
                if ($comp->action !== 'compensate' || $comp->user_id !== $comp->target_id || $comp->retained_target !== $comp->retained_subject) {
                    $add('compensation_without_authority');

                    continue;
                }
                $subject = $comp->user_id === null ? 'deleted:'.$comp->retained_subject : (string) $comp->user_id;
                $timeline[$subject][] = [$comp->created_at, $comp->starts_at, $comp->expires_at, 370, $comp->revoked_at];
            }
            $projections = DB::table('premium_access')->get()->keyBy('user_id');
            foreach ($timeline as $subject => $events) {
                usort($events, static fn ($a, $b) => [$a[0], $a[4] ?? '9999', $a[1], $a[2]] <=> [$b[0], $b[4] ?? '9999', $b[1], $b[2]]);
                $lastEnd = $priorRevoke = $activeStart = $activeEnd = null;
                foreach ($events as [$approved,$start,$end,$days,$revoked]) {
                    $fresh = $priorRevoke !== null && $priorRevoke <= $approved && $start === $approved;
                    $base = $fresh ? $approved : max($approved, $lastEnd ?? $approved);
                    if ($start !== $base || CarbonImmutable::parse($start, 'UTC')->addDays($days)->toDateTimeString() !== $end) {
                        $add('grant_period_mismatch');
                    }
                    if ($revoked === null) {
                        if ($activeEnd !== $start) {
                            $activeStart = $start;
                        }
                        $activeEnd = $end;
                    }
                    $lastEnd = $end;
                    $priorRevoke = $revoked;
                }
                if (str_starts_with((string) $subject, 'deleted:')) {
                    continue;
                }
                $stored = $projections->get($subject);
                if (! $stored && ($activeEnd === null || $activeEnd <= now('UTC')->toDateTimeString()) &&
                    DB::table('account_actions')->where('target_id', $subject)->whereIn('action', ['revoke', 'suspend', 'unsuspend'])->exists()) {
                    continue;
                }
                if (($stored->starts_at ?? null) !== $activeStart || ($stored->expires_at ?? null) !== $activeEnd) {
                    $add('projection_mismatch');
                }
            }
            $totalGrants = DB::table('access_grants')->count();
            if ($totalGrants > $maxGrants) {
                $add('scan_limit_exceeded');
            }
            ksort($issues);
            ksort($totals);

            return [
                'result' => $issues === [] ? 'PASS' : 'REVIEW_REQUIRED',
                'scope' => 'Internal ledger consistency only; no bank statement attestation, refund decision or bank-specific reference case equivalence.',
                'as_of_utc' => now('UTC')->toIso8601String(),
                'date_filter_utc' => $date,
                'counts' => ['orders' => DB::table('payment_orders')->count(), 'grants' => $totalGrants,
                    'approval_events' => DB::table('payment_events')->where('status', 'APPROVED')->count(),
                    'projections' => DB::table('premium_access')->count(), 'grants_scanned' => $scanned],
                'totals' => array_values($totals),
                'issues' => $issues,
            ];
        });
    }
}
