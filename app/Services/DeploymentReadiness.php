<?php

namespace App\Services;

use App\Support\CanonicalOrigins;
use Illuminate\Database\ConfigurationUrlParser;
use Illuminate\Encryption\Encrypter;
use Illuminate\Support\Facades\DB;

class DeploymentReadiness
{
    /** @return array<string, bool> */
    public function configuration(bool $requireLegacyStudio = false): array
    {
        $portal = CanonicalOrigins::portal();
        $studio = CanonicalOrigins::studio();
        $legacyRequired = $requireLegacyStudio || app(StudioAccess::class)->requested();
        $originAbsent = in_array(config('studio.origin'), [null, ''], true);
        $validLegacyOrigin = $studio !== null && $portal !== null
            && $studio['origin'] === config('studio.origin') && $portal['host'] !== $studio['host'];
        $mailer = config('mail.default');
        $queueConnection = config('queue.connections.database.connection');
        $sessionConnection = config('session.connection');
        $failedConnection = config('queue.failed.database');
        $terms = config('paperforma.terms');
        $flags = [config('paperforma.checkout_enabled'), config('paperforma.review_enabled'),
            config('studio.production_approved'), config('studio.staging_enabled'), config('studio.fixture_enabled')];

        return [
            'deployment_environment' => app()->environment(['staging', 'production']),
            'debug_disabled' => config('app.debug') === false,
            'key_configured' => $this->validEncryptionKey(),
            'canonical_https_origins' => $portal !== null && $portal['scheme'] === 'https'
                && ($validLegacyOrigin || (! $legacyRequired && $originAbsent)),
            'strict_release_flags' => count(array_filter($flags, 'is_bool')) === count($flags),
            'test_fixture_disabled' => config('studio.fixture_enabled') === false,
            'production_staging_adapter_disabled' => ! app()->isProduction() || config('studio.staging_enabled') === false,
            'enabled_checkout_has_terms' => config('paperforma.checkout_enabled') !== true
                || (is_string($terms) && trim($terms) !== ''),
            'production_policy_approved' => ! app()->isProduction() || config('paperforma.checkout_enabled') !== true
                || (config('paperforma.business_approved') === true && filled(config('paperforma.fee_policy')) && ! in_array(config('paperforma.policy_version'), [null, '', 'review'], true)),
            'mysql_connection' => $this->effectiveMysqlConnection(),
            'database_session' => config('session.driver') === 'database'
                && config('session.table') === 'sessions'
                && ($sessionConnection === null || $sessionConnection === config('database.default')),
            'host_only_secure_session' => config('session.secure') === true && blank(config('session.domain'))
                && config('session.path') === '/' && config('session.http_only') === true
                && in_array(config('session.same_site'), ['lax', 'strict'], true),
            'shared_rate_limit_cache' => in_array(config('cache.default'), ['database', 'redis'], true),
            'transactional_database_queue' => config('queue.default') === 'database'
                && ($queueConnection === null || $queueConnection === config('database.default'))
                && config('queue.connections.database.after_commit') === false
                && is_string(config('queue.connections.database.table')) && filled(config('queue.connections.database.table')),
            'durable_failed_jobs' => config('queue.failed.driver') === 'database-uuids'
                && ($failedConnection === null || $failedConnection === config('database.default'))
                && is_string(config('queue.failed.table')) && filled(config('queue.failed.table')),
            'smtp_configured' => $mailer === 'smtp' && filled(config('mail.mailers.smtp.host'))
                && filled(config('mail.from.address')),
            'mail_queue_timeouts' => (int) config('mail.mailers.smtp.timeout') > 0
                && (int) config('mail.mailers.smtp.timeout') < 60
                && (int) config('queue.connections.database.retry_after') > 60,
            'private_distribution_outside_public' => is_dir(base_path('private/dist'))
                && ! file_exists(public_path('dist')) && ! file_exists(public_path('private'))
                && ! is_link(public_path('dist')) && ! is_link(public_path('private')),
            'public_studio_catalog_present' => is_file(base_path('studio-source/http-manifest.json'))
                && is_file(base_path('studio-source/dist.build-manifest.json'))
                && is_file(base_path('studio-source/dist/index.html'))
                && ! is_dir(public_path('studio')) && ! is_link(public_path('studio')),
            'portal_build_present' => is_file(public_path('portal/build/manifest.json')),
        ];
    }

    private function effectiveMysqlConnection(): bool
    {
        $name = config('database.default');
        $configuration = is_string($name) ? config("database.connections.{$name}") : null;
        if ($name !== 'mysql' || ! is_array($configuration)) {
            return false;
        }
        try {
            $resolved = (new ConfigurationUrlParser)->parseConfiguration($configuration);

            return ($resolved['driver'] ?? null) === 'mysql';
        } catch (\Throwable) {
            return false;
        }
    }

    private function validEncryptionKey(): bool
    {
        $key = config('app.key');
        $cipher = config('app.cipher');
        if (! is_string($key) || ! is_string($cipher)) {
            return false;
        }
        if (str_starts_with($key, 'base64:')) {
            $key = base64_decode(substr($key, 7), true);
            if ($key === false) {
                return false;
            }
        }

        return Encrypter::supported($key, $cipher);
    }

    /**
     * @return array{checks: array<string, bool>, metrics: array{ready_jobs: ?int, expired_reservations: ?int, oldest_ready_seconds: ?int, failed_jobs: ?int}, smtp_delivery: string, worker_liveness: string}
     */
    public function dependencies(): array
    {
        $checks = ['database' => false, 'queue_table' => false, 'failed_jobs_table' => false];
        $metrics = ['ready_jobs' => null, 'expired_reservations' => null, 'oldest_ready_seconds' => null, 'failed_jobs' => null];
        try {
            DB::select('SELECT 1');
            $checks['database'] = true;
            $now = now()->getTimestamp();
            $retryAfter = (int) config('queue.connections.database.retry_after', 90);
            $queueTable = config('queue.connections.database.table', 'jobs');
            $failedTable = config('queue.failed.table', 'failed_jobs');
            if ($retryAfter < 1 || ! is_string($queueTable) || $queueTable === ''
                || ! is_string($failedTable) || $failedTable === '') {
                throw new \UnexpectedValueException('Unsupported queue health configuration.');
            }
            $queue = DB::connection(config('queue.connections.database.connection'))->table($queueTable)
                ->where('queue', config('queue.connections.database.queue', 'default'));
            $ready = (clone $queue)->whereNull('reserved_at')->where('available_at', '<=', $now);
            // DatabaseQueue can reserve a killed worker's job again once this
            // deadline expires. It is ready work even while reserved_at is set.
            $expired = (clone $queue)->whereNotNull('reserved_at')->where('reserved_at', '<=', $now - $retryAfter);
            $metrics['expired_reservations'] = $expired->count();
            $metrics['ready_jobs'] = $ready->count() + $metrics['expired_reservations'];
            $eligibleAt = [];
            if (($firstReady = $ready->min('available_at')) !== null) {
                $eligibleAt[] = (int) $firstReady;
            }
            if (($firstReserved = $expired->min('reserved_at')) !== null) {
                $eligibleAt[] = (int) $firstReserved + $retryAfter;
            }
            $metrics['oldest_ready_seconds'] = $eligibleAt === [] ? 0 : max(0, $now - min($eligibleAt));
            $checks['queue_table'] = true;
            $metrics['failed_jobs'] = DB::connection(config('queue.failed.database'))->table($failedTable)->count();
            $checks['failed_jobs_table'] = true;
        } catch (\Throwable) {
            // CLI health output deliberately excludes DSNs, SQL, secrets and exception text.
        }

        return ['checks' => $checks, 'metrics' => $metrics,
            'smtp_delivery' => 'NOT_PROBED: requires an authorized sandbox delivery',
            'worker_liveness' => 'NOT_PROBED: supervise the worker process separately'];
    }
}
