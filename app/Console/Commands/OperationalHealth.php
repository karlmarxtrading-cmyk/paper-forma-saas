<?php

namespace App\Console\Commands;

use App\Services\DeploymentReadiness;
use Illuminate\Console\Command;

class OperationalHealth extends Command
{
    protected $signature = 'paperforma:health {--json : Emit redacted JSON} {--max-age=300 : Alert when a ready job exceeds this age in seconds}';

    protected $description = 'Read dependency and queue state without exposing secrets or sending a test message';

    public function handle(DeploymentReadiness $readiness): int
    {
        $limit = filter_var($this->option('max-age'), FILTER_VALIDATE_INT, ['options' => ['min_range' => 1, 'max_range' => 86400]]);
        if ($limit === false) {
            $this->error('max-age must be an integer from 1 to 86400.');

            return self::INVALID;
        }
        $report = $readiness->dependencies();
        $ok = ! in_array(false, $report['checks'], true)
            && $report['metrics']['failed_jobs'] === 0
            && $report['metrics']['oldest_ready_seconds'] <= $limit;
        $report = ['result' => $ok ? 'PASS' : 'ATTENTION_REQUIRED', 'as_of_utc' => now('UTC')->toIso8601String()] + $report;
        $this->line(json_encode($report, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT));

        return $ok ? self::SUCCESS : self::FAILURE;
    }
}
