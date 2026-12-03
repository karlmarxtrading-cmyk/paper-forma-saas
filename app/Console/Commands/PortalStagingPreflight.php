<?php

namespace App\Console\Commands;

use App\Services\DeploymentReadiness;
use App\Support\CanonicalOrigins;
use Illuminate\Console\Command;

class PortalStagingPreflight extends Command
{
    protected $signature = 'paperforma:preflight-portal-staging
        {--scope= : Must be portal-only-staging}
        {--json : Emit redacted JSON}';

    protected $description = 'Validate the explicitly limited portal staging profile; never qualify Studio or production';

    public function handle(DeploymentReadiness $readiness): int
    {
        $fullChecks = $readiness->configuration(requireLegacyStudio: true);
        $checks = $fullChecks;
        // Only this integration prerequisite is deferred. Every other current
        // or future full configuration check remains mandatory here.
        unset($checks['canonical_https_origins']);

        $portal = CanonicalOrigins::parse(config('app.url'));
        $checks += [
            'explicit_portal_only_scope' => $this->option('scope') === 'portal-only-staging',
            'staging_environment_only' => app()->environment() === 'staging',
            'canonical_https_portal' => $portal !== null && $portal['scheme'] === 'https',
            'studio_origin_absent' => in_array(config('studio.origin'), [null, ''], true),
            'studio_staging_closed' => config('studio.staging_enabled') === false,
            'studio_production_closed' => config('studio.production_approved') === false,
            'studio_fixture_closed' => config('studio.fixture_enabled') === false,
            'checkout_closed' => config('paperforma.checkout_enabled') === false,
            'payment_review_closed' => config('paperforma.review_enabled') === false,
        ];

        $failed = array_keys(array_filter($checks, static fn (bool $passed): bool => ! $passed));
        $fullFailed = array_keys(array_filter($fullChecks, static fn (bool $passed): bool => ! $passed));
        $result = [
            'result' => $failed === [] ? 'PASS_PORTAL_ONLY_STAGING' : 'FAIL_PORTAL_ONLY_STAGING',
            'scope' => 'portal-only-staging',
            'checks' => $checks,
            'failed_checks' => $failed,
            'deferred' => ['canonical_https_origins' => 'DEFERRED: Studio has no configured origin and must remain disabled.'],
            'full_configuration' => [
                'result' => $fullFailed === [] ? 'NOT_CLAIMED_BY_SCOPED_COMMAND' : 'FAIL',
                'checks' => $fullChecks,
                'failed_checks' => $fullFailed,
            ],
            'production_qualification' => 'NOT_DECLARED_GO',
            'limitations' => 'Configuration only: no DNS, TLS, database connection, SMTP delivery, Studio or full release qualification is established.',
        ];

        if ($this->option('json')) {
            $this->line(json_encode($result, JSON_THROW_ON_ERROR | JSON_PRETTY_PRINT));
        } else {
            $this->line($result['result']);
            foreach ($checks as $name => $passed) {
                $this->line(($passed ? 'PASS ' : 'FAIL ').$name);
            }
            $this->line($result['deferred']['canonical_https_origins']);
            $this->line('Legacy two-origin configuration: '.$result['full_configuration']['result']);
            $this->line('Production qualification: NOT_DECLARED_GO');
        }

        return $failed === [] ? self::SUCCESS : self::FAILURE;
    }
}
