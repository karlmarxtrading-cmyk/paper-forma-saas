<?php

namespace App\Console\Commands;

use App\Services\DeploymentReadiness;
use Illuminate\Console\Command;

class DeploymentPreflight extends Command
{
    protected $signature = 'paperforma:preflight {--json : Emit redacted JSON}';

    protected $description = 'Validate deployment configuration without connecting to the database or sending mail';

    public function handle(DeploymentReadiness $readiness): int
    {
        $checks = $readiness->configuration();
        $failed = array_keys(array_filter($checks, static fn (bool $passed): bool => ! $passed));
        $result = ['result' => $failed === [] ? 'PASS' : 'FAIL', 'checks' => $checks,
            'scope' => 'Configuration only; not deployment, delivery or production qualification.'];
        if ($this->option('json')) {
            $this->line(json_encode($result, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT));
        } else {
            foreach ($checks as $name => $passed) {
                $this->line(($passed ? 'PASS ' : 'FAIL ').$name);
            }
        }

        return $failed === [] ? self::SUCCESS : self::FAILURE;
    }
}
