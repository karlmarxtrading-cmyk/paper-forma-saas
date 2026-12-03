<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\DeploymentReadiness;
use App\Services\StudioAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Session;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PortalStagingPreflightTest extends TestCase
{
    use RefreshDatabase;

    private const PORTAL = 'https://portal.paperforma.test';

    private string $testConnection = 'sqlite';

    protected function setUp(): void
    {
        parent::setUp();
        $connection = config('database.default');
        $this->assertIsString($connection);
        $this->testConnection = $connection;
    }

    protected function tearDown(): void
    {
        config(['database.default' => $this->testConnection]);
        parent::tearDown();
    }

    private function configureProfile(): void
    {
        $this->app->instance('env', 'staging');
        config([
            'app.env' => 'staging', 'app.debug' => false, 'app.url' => self::PORTAL,
            'app.cipher' => 'AES-256-CBC', 'app.key' => 'base64:'.base64_encode(random_bytes(32)),
            'studio.origin' => null, 'studio.staging_enabled' => false,
            'studio.production_approved' => false, 'studio.fixture_enabled' => false,
            'paperforma.checkout_enabled' => false, 'paperforma.review_enabled' => false,
            'database.default' => 'mysql', 'database.connections.mysql.url' => null,
            'database.connections.mysql.driver' => 'mysql',
            'session.driver' => 'database', 'session.table' => 'sessions', 'session.connection' => null,
            'session.secure' => true, 'session.http_only' => true, 'session.domain' => null,
            'session.path' => '/', 'session.same_site' => 'lax',
            'cache.default' => 'database', 'queue.default' => 'database',
            'queue.connections.database.connection' => null, 'queue.connections.database.after_commit' => false,
            'queue.connections.database.table' => 'jobs', 'queue.connections.database.retry_after' => 90,
            'queue.failed.driver' => 'database-uuids', 'queue.failed.database' => null,
            'queue.failed.table' => 'failed_jobs', 'mail.default' => 'smtp',
            'mail.mailers.smtp.host' => '127.0.0.1', 'mail.mailers.smtp.timeout' => 15,
            'mail.from.address' => 'fixture@example.invalid',
        ]);
    }

    public function test_single_origin_full_release_and_legacy_profile_preserve_their_respective_checks_without_queries(): void
    {
        $this->configureProfile();
        $queries = 0;
        DB::listen(function () use (&$queries): void {
            $queries++;
        });
        $full = app(DeploymentReadiness::class)->configuration(requireLegacyStudio: true);
        $this->assertSame(['canonical_https_origins'], array_keys(array_filter($full, fn (bool $passed): bool => ! $passed)));
        $this->assertSame(0, Artisan::call('paperforma:preflight-portal-staging', ['--scope' => 'portal-only-staging', '--json' => true]));
        $report = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame('PASS_PORTAL_ONLY_STAGING', $report['result']);
        $this->assertSame('FAIL', $report['full_configuration']['result']);
        $this->assertSame($full, $report['full_configuration']['checks']);
        foreach ($full as $name => $value) {
            if ($name !== 'canonical_https_origins') {
                $this->assertSame($value, $report['checks'][$name], $name);
            }
        }
        $this->assertStringStartsWith('DEFERRED:', $report['deferred']['canonical_https_origins']);
        $this->assertSame('NOT_DECLARED_GO', $report['production_qualification']);
        $this->assertSame(0, Artisan::call('paperforma:preflight', ['--json' => true]));
        $this->assertSame('PASS', json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR)['result']);
        $this->assertSame(0, $queries);
    }

    public function test_only_the_enabled_private_service_requires_a_distinct_https_origin(): void
    {
        $this->configureProfile();
        $preflight = app(DeploymentReadiness::class);
        $this->assertTrue($preflight->configuration()['canonical_https_origins']);
        config(['studio.staging_enabled' => true]);
        foreach ([null, '', self::PORTAL, 'http://studio.paperforma.test'] as $invalid) {
            config(['studio.origin' => $invalid]);
            $this->assertFalse($preflight->configuration()['canonical_https_origins']);
        }
        config(['studio.origin' => 'https://studio.paperforma.test']);
        $this->assertTrue($preflight->configuration()['canonical_https_origins']);
        config(['app.url' => 'http://portal.paperforma.test']);
        $this->assertFalse($preflight->configuration()['canonical_https_origins']);
    }

    /** @return array<string, array{string, mixed, string}> */
    public static function unsafeConfiguration(): array
    {
        $cases = [
            'portal missing' => ['app.url', null, 'canonical_https_portal'],
            'portal insecure' => ['app.url', 'http://portal.paperforma.test', 'canonical_https_portal'],
            'portal path' => ['app.url', self::PORTAL.'/path', 'canonical_https_portal'],
            'studio configured' => ['studio.origin', 'https://studio.paperforma.test', 'studio_origin_absent'],
            'studio equals portal' => ['studio.origin', self::PORTAL, 'studio_origin_absent'],
            'studio whitespace' => ['studio.origin', ' ', 'studio_origin_absent'],
            'studio false is not absent' => ['studio.origin', false, 'studio_origin_absent'],
            'studio array is not absent' => ['studio.origin', [], 'studio_origin_absent'],
            'smtp absent' => ['mail.mailers.smtp.host', '', 'smtp_configured'],
            'smtp array is not delivery' => ['mail.default', 'array', 'smtp_configured'],
            'smtp timeout unbounded' => ['mail.mailers.smtp.timeout', 60, 'mail_queue_timeouts'],
            'mysql required' => ['database.default', 'sqlite', 'mysql_connection'],
            'effective url driver checked' => ['database.connections.mysql.url', 'postgres://fixture@127.0.0.1/fixture', 'mysql_connection'],
            'secure cookie required' => ['session.secure', false, 'host_only_secure_session'],
            'host cookie only' => ['session.domain', '.paperforma.test', 'host_only_secure_session'],
            'shared session required' => ['session.driver', 'array', 'database_session'],
            'shared cache required' => ['cache.default', 'array', 'shared_rate_limit_cache'],
            'transactional queue required' => ['queue.default', 'sync', 'transactional_database_queue'],
            'queue retry bound' => ['queue.connections.database.retry_after', 60, 'mail_queue_timeouts'],
            'debug disabled' => ['app.debug', true, 'debug_disabled'],
            'valid key required' => ['app.key', 'invalid', 'key_configured'],
        ];
        foreach ([
            'studio.staging_enabled' => 'studio_staging_closed',
            'studio.production_approved' => 'studio_production_closed',
            'studio.fixture_enabled' => 'studio_fixture_closed',
            'paperforma.checkout_enabled' => 'checkout_closed',
            'paperforma.review_enabled' => 'payment_review_closed',
        ] as $setting => $check) {
            foreach (['true' => true, 'string false' => 'false', 'missing' => null] as $label => $value) {
                $cases[$setting.' '.$label] = [$setting, $value, $check];
            }
        }

        return $cases;
    }

    #[DataProvider('unsafeConfiguration')]
    public function test_backend_profile_refuses_unsafe_or_enabled_configuration(string $key, mixed $value, string $failedCheck): void
    {
        $this->configureProfile();
        config([$key => $value]);
        $this->assertSame(1, Artisan::call('paperforma:preflight-portal-staging', ['--scope' => 'portal-only-staging', '--json' => true]));
        $report = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame('FAIL_PORTAL_ONLY_STAGING', $report['result']);
        $this->assertFalse($report['checks'][$failedCheck]);
    }

    public function test_only_explicit_scope_and_staging_environment_are_accepted(): void
    {
        $this->configureProfile();
        foreach ([null, 'full', 'portal-only-staging '] as $scope) {
            $options = ['--json' => true];
            if ($scope !== null) {
                $options['--scope'] = $scope;
            }
            $this->assertSame(1, Artisan::call('paperforma:preflight-portal-staging', $options));
        }
        foreach (['production', 'local', 'testing'] as $environment) {
            $this->app->instance('env', $environment);
            $this->assertSame(1, Artisan::call('paperforma:preflight-portal-staging', ['--scope' => 'portal-only-staging', '--json' => true]));
            $report = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
            $this->assertFalse($report['checks']['staging_environment_only']);
        }
    }

    public function test_blank_studio_origin_is_allowed_without_leaking_configuration_values(): void
    {
        $this->configureProfile();
        config(['studio.origin' => '', 'database.connections.mysql.password' => 'PRIVATE_PASSWORD_SENTINEL']);
        $key = config('app.key');
        $this->assertIsString($key);
        $this->assertSame(0, Artisan::call('paperforma:preflight-portal-staging', ['--scope' => 'portal-only-staging', '--json' => true]));
        $this->assertStringNotContainsString('PRIVATE_PASSWORD_SENTINEL', Artisan::output());
        $this->assertStringNotContainsString($key, Artisan::output());
    }

    public function test_public_launch_and_worker_migration_leave_private_checkout_closed(): void
    {
        $this->configureProfile();
        // Runtime route behavior uses the already guarded disposable test DB;
        // this does not claim a MySQL runtime execution of this scoped profile.
        config(['database.default' => $this->testConnection,
            'paperforma.trusted_proxies' => [], 'paperforma.require_trusted_proxy' => false]);
        $user = User::factory()->create(['email_verified_at' => now(), 'suspended' => false]);
        DB::table('premium_access')->insert(['user_id' => $user->id,
            'starts_at' => now()->subDay(), 'expires_at' => now()->addDay()]);
        $this->actingAs($user)->withSession(['security_stamp' => $user->security_stamp]);
        $response = $this->get(self::PORTAL.'/account')->assertOk();
        $name = config('session.cookie');
        $this->assertIsString($name);
        $cookie = $response->getCookie($name);
        $this->assertNotNull($cookie);
        $value = $cookie->getValue();
        $this->assertIsString($value);
        $this->withCookie($name, $value);
        $token = Session::token();
        $this->assertFalse(app(StudioAccess::class)->enabled());
        $this->get(self::PORTAL.'/launch')->assertRedirect('/account');
        $this->post(self::PORTAL.'/launch', ['_token' => $token])->assertOk();
        $this->post(self::PORTAL.'/orders', ['_token' => $token])->assertStatus(503);
        $retirement = $this->get(self::PORTAL.'/sw.js')->assertOk()->assertHeader('Content-Type', 'text/javascript; charset=utf-8');
        $this->assertSame(file_get_contents(resource_path('js/retire-root-worker.js')), $retirement->getContent());
        $this->get(self::PORTAL.'/private/dist/index.html')->assertNotFound();
        $this->assertDatabaseCount('studio_credentials', 1);
        $this->assertDatabaseCount('payment_orders', 0);
        $this->assertDatabaseCount('premium_access', 1);
    }
}
