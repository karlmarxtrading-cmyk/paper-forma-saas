<?php

namespace Tests\Feature;

use App\Services\DeploymentReadiness;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class OperationalHealthTest extends TestCase
{
    use RefreshDatabase;

    public static function checkoutTerms(): array
    {
        return [
            'missing' => [null, false],
            'blank' => ['', false],
            'whitespace' => [" \t\n", false],
            'boolean false' => [false, false],
            'boolean true' => [true, false],
            'integer zero' => [0, false],
            'nonempty array' => [['not reviewable terms'], false],
            'versioned text' => ['Isolated fixture terms v2026-12-01', true],
        ];
    }

    #[DataProvider('checkoutTerms')]
    public function test_preflight_requires_the_same_nonblank_text_terms_as_checkout(mixed $terms, bool $valid): void
    {
        config(['paperforma.checkout_enabled' => true, 'paperforma.terms' => $terms]);
        $readiness = app(DeploymentReadiness::class);
        $this->assertSame($valid, $readiness->configuration()['enabled_checkout_has_terms']);

        config(['paperforma.checkout_enabled' => false]);
        $this->assertTrue($readiness->configuration()['enabled_checkout_has_terms'],
            'A paused checkout does not require a newly approved terms decision.');
    }

    public function test_health_reports_queue_age_and_failed_jobs_without_payload_or_mail_delivery_claims(): void
    {
        $this->artisan('paperforma:health', ['--json' => true])->assertSuccessful();
        DB::table('jobs')->insert(['queue' => 'default', 'payload' => 'PRIVATE_SENTINEL', 'attempts' => 0,
            'reserved_at' => null, 'available_at' => now()->getTimestamp() - 301, 'created_at' => now()->getTimestamp() - 301]);
        $code = Artisan::call('paperforma:health', ['--json' => true]);
        $output = Artisan::output();
        $data = json_decode($output, true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(1, $code);
        $this->assertSame(1, $data['metrics']['ready_jobs']);
        $this->assertGreaterThanOrEqual(301, $data['metrics']['oldest_ready_seconds']);
        $this->assertStringNotContainsString('PRIVATE_SENTINEL', $output);
        $this->assertStringContainsString('NOT_PROBED', $data['smtp_delivery']);
        $this->assertStringContainsString('NOT_PROBED', $data['worker_liveness']);
        DB::table('jobs')->delete();
        DB::table('failed_jobs')->insert(['uuid' => (string) Str::uuid(),
            'connection' => 'database', 'queue' => 'default', 'payload' => 'PRIVATE_SENTINEL',
            'exception' => 'SECRET_ERROR', 'failed_at' => now()]);
        $this->artisan('paperforma:health', ['--json' => true])->assertFailed();
        $this->assertSame(1, DB::table('failed_jobs')->count());
    }

    public function test_configuration_preflight_does_not_query_or_modify_the_database(): void
    {
        $queries = 0;
        DB::listen(function () use (&$queries): void {
            $queries++;
        });
        config(['app.debug' => true, 'studio.production_approved' => 'pending', 'session.secure' => false]);
        $checks = app(DeploymentReadiness::class)->configuration();
        $this->assertFalse($checks['debug_disabled']);
        $this->assertFalse($checks['strict_release_flags']);
        $this->assertFalse($checks['host_only_secure_session']);
        $this->assertSame(0, $queries);
        $this->artisan('paperforma:preflight', ['--json' => true])->assertFailed();
        $this->assertSame(0, $queries);
    }

    public function test_health_redacts_database_failures_and_refuses_invalid_thresholds(): void
    {
        $this->artisan('paperforma:health', ['--max-age' => 'not-an-integer'])->assertExitCode(2);
        DB::shouldReceive('select')->once()->with('SELECT 1')->andThrow(new \PDOException('SECRET_DSN_PASSWORD'));
        $report = app(DeploymentReadiness::class)->dependencies();
        $this->assertFalse($report['checks']['database']);
        $this->assertStringNotContainsString('SECRET_DSN_PASSWORD', json_encode($report, JSON_THROW_ON_ERROR));
    }

    public function test_health_includes_expired_reservations_at_their_retry_deadline(): void
    {
        $this->freezeTime();
        $now = now()->getTimestamp();
        config(['queue.connections.database.retry_after' => 90]);
        $row = ['payload' => 'PRIVATE_SENTINEL', 'attempts' => 1, 'created_at' => $now - 1000];
        DB::table('jobs')->insert([
            $row + ['queue' => 'default', 'reserved_at' => $now - 90 - 301, 'available_at' => $now - 1000],
            $row + ['queue' => 'default', 'reserved_at' => $now - 30, 'available_at' => $now - 1000],
            $row + ['queue' => 'default', 'reserved_at' => null, 'available_at' => $now + 30],
            $row + ['queue' => 'other', 'reserved_at' => $now - 1000, 'available_at' => $now - 1000],
        ]);

        $this->assertSame(1, Artisan::call('paperforma:health', ['--json' => true]));
        $data = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(1, $data['metrics']['ready_jobs']);
        $this->assertSame(1, $data['metrics']['expired_reservations']);
        $this->assertSame(301, $data['metrics']['oldest_ready_seconds']);
        $this->assertSame(0, Artisan::call('paperforma:health', ['--max-age' => 301]));
        $this->assertDatabaseCount('jobs', 4);
    }

    public function test_health_reads_configured_queue_and_failed_job_tables(): void
    {
        // TEMPORARY tables stay on this test's existing connection and do not
        // implicitly commit MySQL's RefreshDatabase transaction.
        DB::statement('CREATE TEMPORARY TABLE health_queue_jobs (id INTEGER PRIMARY KEY, queue VARCHAR(255) NOT NULL, reserved_at INTEGER NULL, available_at INTEGER NOT NULL)');
        DB::statement('CREATE TEMPORARY TABLE health_failed_jobs (id INTEGER PRIMARY KEY)');
        try {
            config(['queue.connections.database.table' => 'health_queue_jobs', 'queue.failed.table' => 'health_failed_jobs']);
            DB::table('health_queue_jobs')->insert(['id' => 1, 'queue' => 'default', 'reserved_at' => null, 'available_at' => now()->getTimestamp()]);
            DB::table('health_failed_jobs')->insert(['id' => 1]);
            $report = app(DeploymentReadiness::class)->dependencies();
            $this->assertTrue($report['checks']['queue_table']);
            $this->assertTrue($report['checks']['failed_jobs_table']);
            $this->assertSame(1, $report['metrics']['ready_jobs']);
            $this->assertSame(1, $report['metrics']['failed_jobs']);
            $this->assertDatabaseCount('jobs', 0);
            $this->assertDatabaseCount('failed_jobs', 0);
        } finally {
            $drop = DB::connection()->getDriverName() === 'mysql' ? 'DROP TEMPORARY TABLE ' : 'DROP TABLE ';
            DB::statement($drop.'health_queue_jobs');
            DB::statement($drop.'health_failed_jobs');
        }
    }

    public function test_preflight_validates_key_bytes_and_actual_session_and_failure_storage(): void
    {
        config(['app.cipher' => 'AES-256-CBC', 'app.key' => 'base64:'.base64_encode(str_repeat('x', 16))]);
        $readiness = app(DeploymentReadiness::class);
        $this->assertFalse($readiness->configuration()['key_configured']);
        config(['app.key' => 'base64:'.str_repeat('@', 44)]);
        $this->assertFalse($readiness->configuration()['key_configured']);
        config(['app.key' => 'base64:'.base64_encode(str_repeat('x', 32))]);
        $this->assertTrue($readiness->configuration()['key_configured']);
        config(['app.cipher' => 'unsupported-cipher']);
        $this->assertFalse($readiness->configuration()['key_configured']);

        config(['session.driver' => 'database', 'session.table' => 'sessions', 'session.connection' => null,
            'queue.failed.driver' => 'database-uuids', 'queue.failed.database' => config('database.default')]);
        $this->assertTrue($readiness->configuration()['database_session']);
        $this->assertTrue($readiness->configuration()['durable_failed_jobs']);
        config(['session.connection' => 'other_connection']);
        $this->assertFalse($readiness->configuration()['database_session']);
        config(['session.connection' => null, 'session.table' => 'other_sessions']);
        $this->assertFalse($readiness->configuration()['database_session']);
        config(['queue.failed.driver' => 'null']);
        $this->assertFalse($readiness->configuration()['durable_failed_jobs']);
    }

    public function test_preflight_checks_the_effective_url_driver_without_connecting(): void
    {
        $name = config('database.default');
        $original = config('database.connections.mysql');
        $queries = 0;
        DB::listen(function () use (&$queries): void {
            $queries++;
        });
        try {
            config(['database.default' => 'mysql',
                'database.connections.mysql.url' => 'postgres://fixture@customer.example/customer']);
            $this->assertFalse(app(DeploymentReadiness::class)->configuration()['mysql_connection']);
            config(['database.connections.mysql.url' => 'mysql://fixture@127.0.0.1/paperforma_test']);
            $this->assertTrue(app(DeploymentReadiness::class)->configuration()['mysql_connection']);
            $this->assertSame(0, $queries);
        } finally {
            config(['database.default' => $name, 'database.connections.mysql' => $original]);
        }
    }
}
