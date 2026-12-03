<?php

namespace App\Console\Commands;

use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Log;

class PruneStudioCredentials extends Command
{
    protected $signature = 'studio:prune-credentials
        {--batch-size=500 : Maximum rows selected per batch (1-1000)}
        {--max-batches=20 : Maximum delete batches (1-100)}
        {--max-seconds=20 : Stop starting new batches after this many seconds (1-60)}
        {--json : Print machine-readable operational counts}';

    protected $description = 'Delete expired studio credentials in bounded batches and report the remaining backlog';

    public function handle(): int
    {
        $batchSize = $this->boundedInteger('batch-size', 1000);
        $maxBatches = $this->boundedInteger('max-batches', 100);
        $maxSeconds = $this->boundedInteger('max-seconds', 60);

        if ($batchSize === null || $maxBatches === null || $maxSeconds === null) {
            return self::INVALID;
        }

        $cutoff = now('UTC');
        $started = hrtime(true);
        $deleted = 0;
        $batches = 0;

        while ($batches < $maxBatches && (hrtime(true) - $started) / 1e9 < $maxSeconds) {
            $digests = DB::table('studio_credentials')
                ->where('valid_until', '<=', $cutoff)
                ->orderBy('valid_until')->orderBy('digest')
                ->limit($batchSize)->pluck('digest');

            if ($digests->isEmpty()) {
                break;
            }

            // Recheck expiry in the delete, so concurrent changes cannot remove a
            // credential that has become live since the bounded selection.
            $deleted += DB::table('studio_credentials')
                ->where('valid_until', '<=', $cutoff)
                ->whereIn('digest', $digests)->delete();
            $batches++;
        }

        $expired = DB::table('studio_credentials')->where('valid_until', '<=', $cutoff);
        $oldest = (clone $expired)->min('valid_until');
        $summary = [
            'cutoff_utc' => $cutoff->toIso8601String(),
            'deleted' => $deleted,
            'batches' => $batches,
            'expired_remaining' => (clone $expired)->count(),
            'oldest_expired_at' => $oldest,
            'duration_ms' => (int) round((hrtime(true) - $started) / 1e6),
            'batch_limit_reached' => $batches === $maxBatches,
            'time_budget_reached' => (hrtime(true) - $started) / 1e9 >= $maxSeconds,
        ];

        // Counts and timestamps only: never log a ticket, cookie or credential digest.
        Log::info('studio.credentials.pruned', $summary);
        if ($this->option('json')) {
            $this->line(json_encode($summary, JSON_THROW_ON_ERROR));
        } else {
            $this->info("Deleted {$deleted} expired credentials in {$batches} batches; {$summary['expired_remaining']} remain.");
        }

        return self::SUCCESS;
    }

    private function boundedInteger(string $name, int $maximum): ?int
    {
        $value = filter_var($this->option($name), FILTER_VALIDATE_INT, [
            'options' => ['min_range' => 1, 'max_range' => $maximum],
        ]);

        if ($value === false) {
            $this->error("--{$name} must be an integer from 1 to {$maximum}.");

            return null;
        }

        return $value;
    }
}
