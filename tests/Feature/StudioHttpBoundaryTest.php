<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\StudioAccess;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\Fixtures\StudioOrigin;
use Tests\TestCase;

class StudioHttpBoundaryTest extends TestCase
{
    use RefreshDatabase;

    private const PORTAL = 'https://portal.paperforma.test';

    private const STUDIO = 'https://studio.paperforma.test';

    protected function setUp(): void
    {
        parent::setUp();
        // Preserve the old adapter's isolated regression suite. Production binds only the portal.
        app(Kernel::class)->prependMiddleware(StudioOrigin::class);
        $this->freezeSecond();
        config([
            'app.url' => self::PORTAL,
            'studio.origin' => self::STUDIO,
            'studio.fixture_enabled' => true,
            'session.driver' => 'database',
            'session.secure' => true,
            'session.domain' => null,
            'paperforma.trusted_proxies' => [],
            'paperforma.require_trusted_proxy' => false,
        ]);
    }

    private function ticket(): string
    {
        $user = User::factory()->create();
        $session = app('session')->driver();
        $session->start();
        $session->put('security_stamp', $user->security_stamp);
        DB::table('sessions')->insert([
            'id' => $session->getId(), 'user_id' => $user->id,
            'payload' => '', 'last_activity' => now()->timestamp,
        ]);
        DB::table('premium_access')->insert([
            'user_id' => $user->id, 'starts_at' => now()->subDay(), 'expires_at' => now()->addDay(),
        ]);
        $request = Request::create(self::PORTAL.'/launch', 'POST');
        $request->setLaravelSession($session);
        $request->setUserResolver(fn () => $user);

        return app(StudioAccess::class)->issue($request);
    }

    public static function disabledFlags(): array
    {
        return [
            'missing' => [null], 'false' => [false], 'string true' => ['true'],
            'pending' => ['pending'], 'integer' => [1], 'string zero' => ['0'],
        ];
    }

    #[DataProvider('disabledFlags')]
    public function test_only_boolean_true_enables_the_test_stage(mixed $flag): void
    {
        config(['studio.fixture_enabled' => $flag]);
        $this->assertFalse(app(StudioAccess::class)->enabled());
        $this->get(self::STUDIO.'/')->assertStatus(503);
        $this->assertDatabaseCount('studio_credentials', 0);
    }

    public function test_cookie_or_origin_misconfiguration_keeps_studio_disabled(): void
    {
        $this->assertTrue(app(StudioAccess::class)->enabled());
        foreach ([
            ['session.secure', false], ['session.domain', '.paperforma.test'],
            ['session.http_only', false], ['session.same_site', 'none'],
            ['session.path', '/account'], ['session.driver', 'cookie'],
            ['studio.origin', self::PORTAL.':8443'], ['studio.origin', 'https://studio.paperforma.test/path'],
        ] as [$key, $bad]) {
            $saved = config($key);
            config([$key => $bad]);
            $this->assertFalse(app(StudioAccess::class)->enabled(), $key);
            config([$key => $saved]);
        }
    }

    public function test_environment_enable_flags_are_strict_and_cannot_enable_another_environment(): void
    {
        $environment = $this->app->environment();
        try {
            foreach (['testing' => 'fixture_enabled', 'staging' => 'staging_enabled', 'production' => 'production_approved'] as $stage => $key) {
                $this->app->instance('env', $stage);
                config(['studio.fixture_enabled' => false, 'studio.staging_enabled' => false, 'studio.production_approved' => false]);
                foreach ([null, false, 'true', 'pending', 1, true] as $flag) {
                    config(['studio.'.$key => $flag]);
                    $this->assertSame($flag === true, app(StudioAccess::class)->enabled(), $stage.' flag type');
                }
                config(['studio.'.$key => false]);
                foreach (['fixture_enabled', 'staging_enabled', 'production_approved'] as $other) {
                    if ($other !== $key) {
                        config(['studio.'.$other => true]);
                    }
                }
                $this->assertFalse(app(StudioAccess::class)->enabled(), $stage.' isolation');
            }
            $this->app->instance('env', 'local');
            config(['studio.fixture_enabled' => true, 'studio.staging_enabled' => true, 'studio.production_approved' => true]);
            $this->assertFalse(app(StudioAccess::class)->enabled());
        } finally {
            $this->app->instance('env', $environment);
        }
    }

    public function test_exchange_sets_a_host_only_strict_cookie_and_replay_is_denied(): void
    {
        $ticket = $this->ticket();
        $response = $this->post(self::STUDIO.'/_access/exchange', ['ticket' => $ticket], [
            'Origin' => self::PORTAL, 'Sec-Fetch-Site' => 'same-site',
        ])->assertStatus(303)->assertRedirect(self::STUDIO.'/')
            ->assertHeader('Cache-Control', 'no-store, private')
            ->assertHeader('Referrer-Policy', 'no-referrer');
        $cookies = $response->headers->getCookies();
        $this->assertCount(1, $cookies);
        $cookie = $cookies[0];
        $this->assertSame('__Host-pf_studio', $cookie->getName());
        $this->assertSame('/', $cookie->getPath());
        $this->assertNull($cookie->getDomain());
        $this->assertTrue($cookie->isSecure());
        $this->assertTrue($cookie->isHttpOnly());
        $this->assertSame('strict', $cookie->getSameSite());
        $this->assertStringNotContainsString($ticket, $response->getContent());
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => $ticket], ['Origin' => self::PORTAL])->assertForbidden();
        $this->assertDatabaseCount('studio_credentials', 1);
    }

    public function test_exchange_rejects_wrong_origin_cross_site_query_get_and_malformed_ticket_without_consuming_the_ticket(): void
    {
        $ticket = $this->ticket();
        $this->get(self::STUDIO.'/_access/exchange')->assertStatus(405);
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => $ticket])->assertForbidden();
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => $ticket], ['Origin' => self::PORTAL.'.evil.test'])->assertForbidden();
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => $ticket], ['Origin' => self::PORTAL, 'Sec-Fetch-Site' => 'cross-site'])->assertForbidden();
        $this->post(self::STUDIO.'/_access/exchange?ticket='.$ticket, ['ticket' => $ticket], ['Origin' => self::PORTAL])->assertNotFound();
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => [$ticket]], ['Origin' => self::PORTAL])->assertForbidden();
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => ' '.$ticket], ['Origin' => self::PORTAL])->assertForbidden();
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => $ticket], ['Origin' => self::PORTAL, 'Content-Length' => '4096'])->assertStatus(413);
        $this->assertDatabaseHas('studio_credentials', ['digest' => hash('sha256', $ticket), 'kind' => 'ticket']);
    }

    public function test_all_network_assets_including_public_name_collisions_require_a_credential(): void
    {
        foreach (['/', '/_access/interaction.js', '/_access/reading.js', '/index.html', '/sw.js', '/favicon.svg', '/offline.html', '/studio-exchange.js', '/build/assets/missing.js', '/_headers', '/.env', '/private/dist/index.html'] as $path) {
            $this->get(self::STUDIO.$path)->assertForbidden()->assertHeader('Cache-Control', 'no-store, private');
        }
    }

    public function test_public_portal_files_cannot_shadow_any_private_core_asset(): void
    {
        foreach (array_keys(config('studio_assets')) as $path) {
            if ($path === '/sw.js') {
                $this->assertFileEquals(public_path('sw.js'), public_path('studio/sw.js'));

                continue;
            }
            $this->assertFileDoesNotExist(public_path(ltrim($path, '/')), 'A public file shadows private core URL '.$path);
        }
        $this->assertFileExists(public_path('portal/studio-exchange.js'));
    }

    public function test_authorized_assets_keep_the_frozen_bytes_mime_headers_and_allowlist(): void
    {
        $cookie = app(StudioAccess::class)->exchange($this->ticket());
        $this->withUnencryptedCookie('__Host-pf_studio', $cookie);
        $root = $this->get(self::STUDIO.'/')->assertOk()
            ->assertHeader('Content-Type', 'text/html; charset=utf-8')
            ->assertHeader('Cache-Control', 'no-store, private');
        $guard = '<script defer src="/_access/interaction.js"></script><script defer src="/_access/reading.js"></script>';
        $this->assertSame(1, substr_count($root->getContent(), $guard));
        $this->assertSame(file_get_contents(base_path('tests/Fixtures/LegacyStudio/index.html')), str_replace($guard, '', $root->getContent()));
        $script = $this->get(self::STUDIO.'/_access/interaction.js')->assertOk()->assertHeader('Cache-Control', 'no-store, private');
        $this->assertSame(realpath(public_path('portal/interaction-guard-v2.js')), $script->baseResponse->getFile()->getPathname());
        $this->assertSame(config('studio_headers.common.Content-Security-Policy'), $root->headers->get('Content-Security-Policy'));
        $svg = $this->get(self::STUDIO.'/favicon.svg')->assertOk()->assertHeader('Content-Type', 'image/svg+xml');
        $this->assertSame(realpath(base_path('tests/Fixtures/LegacyStudio/favicon.svg')), $svg->baseResponse->getFile()->getPathname());
        $this->head(self::STUDIO.'/favicon.svg')->assertOk()->assertHeader('X-Content-Type-Options', 'nosniff');
        foreach (['/sw.js?bust=1', '/%73w.js', '/%2e%2e/.env', '/_headers', '/private/dist/index.html', '/studio-exchange.js', '/not-found'] as $path) {
            $this->get(self::STUDIO.$path)->assertNotFound();
        }
        $this->post(self::STUDIO.'/')->assertStatus(405);
    }

    public function test_paid_studio_rejects_offline_installation_and_keeps_the_document_worker_available(): void
    {
        $cookie = app(StudioAccess::class)->exchange($this->ticket());
        $this->withUnencryptedCookie('__Host-pf_studio', $cookie);
        foreach (['/sw.js', '/offline-inventory.json'] as $path) {
            $this->get(self::STUDIO.$path)->assertNotFound()->assertHeader('Cache-Control', 'no-store, private');
            $this->head(self::STUDIO.$path)->assertNotFound();
        }
        $worker = collect(array_keys(config('studio_assets')))->first(fn ($path) => str_starts_with($path, '/assets/engine.worker-'));
        $this->assertIsString($worker);
        $this->get(self::STUDIO.$worker, ['Sec-Fetch-Dest' => 'worker'])->assertOk();
        $this->get(self::STUDIO.$worker, ['Service-Worker' => 'script'])->assertNotFound();
        $this->get(self::STUDIO.$worker, ['Sec-Fetch-Dest' => 'serviceworker'])->assertNotFound();
    }

    public function test_studio_network_access_expires_without_heartbeat_or_sliding_cookie_extension(): void
    {
        config(['session.lifetime' => 1]);
        $cookie = app(StudioAccess::class)->exchange($this->ticket());
        $this->withUnencryptedCookie('__Host-pf_studio', $cookie);
        $original = DB::table('studio_credentials')->first();
        $activity = DB::table('sessions')->value('last_activity');
        $this->travel(59)->seconds();
        $this->get(self::STUDIO.'/favicon.svg')->assertOk();
        $this->assertSame($activity, DB::table('sessions')->value('last_activity'));
        $this->assertSame($original->valid_until, DB::table('studio_credentials')->value('valid_until'));
        $this->travel(1)->seconds();
        $this->get(self::STUDIO.'/favicon.svg')->assertForbidden();
        $this->get(self::STUDIO.'/', ['Sec-Fetch-Mode' => 'navigate'])->assertForbidden()
            ->assertSee('target="_blank"', false)->assertSee('Jangan muat ulang');
    }

    public function test_suspension_and_security_stamp_changes_revoke_network_access_immediately(): void
    {
        $cookie = app(StudioAccess::class)->exchange($this->ticket());
        $this->withUnencryptedCookie('__Host-pf_studio', $cookie)->get(self::STUDIO.'/favicon.svg')->assertOk();
        DB::table('users')->update(['suspended' => true]);
        $this->get(self::STUDIO.'/favicon.svg')->assertForbidden();
        DB::table('users')->update(['suspended' => false, 'security_stamp' => 'different-generation']);
        $this->get(self::STUDIO.'/favicon.svg')->assertForbidden();
    }

    public function test_exchange_rate_limit_does_not_throttle_valid_asset_downloads(): void
    {
        $cookie = app(StudioAccess::class)->exchange($this->ticket());
        for ($i = 0; $i < 30; $i++) {
            $this->post(self::STUDIO.'/_access/exchange', ['ticket' => 'invalid'], ['Origin' => self::PORTAL])->assertForbidden();
        }
        $this->post(self::STUDIO.'/_access/exchange', ['ticket' => 'invalid'], ['Origin' => self::PORTAL])->assertStatus(429);
        $this->withUnencryptedCookie('__Host-pf_studio', $cookie)->get(self::STUDIO.'/favicon.svg')->assertOk();
    }
}
