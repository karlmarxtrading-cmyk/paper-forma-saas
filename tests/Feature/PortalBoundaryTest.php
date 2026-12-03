<?php

namespace Tests\Feature;

use Illuminate\Http\Request;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PortalBoundaryTest extends TestCase
{
    protected function setUp(): void
    {
        parent::setUp();
        config([
            'app.url' => 'https://portal.paperforma.test',
            'studio.origin' => 'https://studio.paperforma.test',
            'paperforma.trusted_proxies' => [],
            'paperforma.require_trusted_proxy' => false,
        ]);
    }

    protected function tearDown(): void
    {
        Request::setTrustedProxies([], 0);
        parent::tearDown();
    }

    public static function rejectedOrigins(): array
    {
        return [
            'unknown' => ['https://attacker.test/'],
            'suffix' => ['https://portal.paperforma.test.attacker.test/'],
            'subdomain' => ['https://child.portal.paperforma.test/'],
            'wrong port' => ['https://portal.paperforma.test:8443/'],
            'plaintext' => ['http://portal.paperforma.test/'],
            'direct IP' => ['https://127.0.0.1/'],
        ];
    }

    #[DataProvider('rejectedOrigins')]
    public function test_only_canonical_origins_reach_the_application(string $url): void
    {
        $this->get($url)->assertStatus(421)->assertHeader('Cache-Control', 'no-store, private');
    }

    public function test_canonical_portal_has_compatible_nonce_headers_and_studio_defaults_closed(): void
    {
        $response = $this->get('https://portal.paperforma.test/login')->assertOk()
            ->assertHeader('X-Content-Type-Options', 'nosniff')
            ->assertHeader('Referrer-Policy', 'no-referrer')
            ->assertHeader('Strict-Transport-Security', 'max-age=31536000')
            ->assertHeader('X-Frame-Options', 'DENY')
            ->assertHeader('Cache-Control', 'no-store, private');
        $policy = $response->headers->get('Content-Security-Policy');
        $this->assertMatchesRegularExpression("/script-src 'self' 'nonce-[A-Za-z0-9+\/=]+'/", $policy);
        $this->assertStringNotContainsString('unsafe-eval', $policy);
        preg_match("/'nonce-([^']+)'/", $policy, $match);
        $response->assertSee('nonce="'.$match[1].'"', false);
        $this->assertTrue(config('livewire.csp_safe'));
        $this->get('https://studio.paperforma.test/favicon.svg')->assertStatus(421);
    }

    public static function forwardingHeaders(): array
    {
        return [
            'forwarded' => ['Forwarded', 'for=192.0.2.1;proto=https;host=portal.paperforma.test'],
            'host' => ['X-Forwarded-Host', 'portal.paperforma.test'],
            'scheme' => ['X-Forwarded-Proto', 'https'],
            'port' => ['X-Forwarded-Port', '443'],
            'address' => ['X-Forwarded-For', '192.0.2.1'],
            'prefix' => ['X-Forwarded-Prefix', '/'],
        ];
    }

    #[DataProvider('forwardingHeaders')]
    public function test_untrusted_sources_cannot_supply_forwarding_metadata(string $name, string $value): void
    {
        $this->get('https://portal.paperforma.test/', [$name => $value])->assertStatus(400);
    }

    public function test_trusted_tls_ingress_preserves_the_canonical_host_and_rejects_spoofs(): void
    {
        config(['paperforma.trusted_proxies' => ['127.0.0.1/32'], 'paperforma.require_trusted_proxy' => true]);
        $headers = ['X-Forwarded-Proto' => 'https', 'X-Forwarded-Port' => '443', 'X-Forwarded-For' => '192.0.2.1'];
        $this->get('http://portal.paperforma.test/', $headers)->assertOk();
        $this->get('http://portal.paperforma.test/', $headers + ['X-Forwarded-Host' => 'attacker.test'])->assertStatus(400);
        $this->get('http://attacker.test/', $headers + ['X-Forwarded-Host' => 'portal.paperforma.test'])->assertStatus(400);
        $this->get('http://portal.paperforma.test/', ['X-Forwarded-Proto' => 'https,http'])->assertStatus(400);
        $this->get('http://portal.paperforma.test/', ['X-Forwarded-For' => 'not-an-ip'])->assertStatus(400);
    }

    public function test_required_proxy_denies_direct_origin_and_wildcards_are_configuration_errors(): void
    {
        config(['paperforma.trusted_proxies' => ['192.0.2.0/24'], 'paperforma.require_trusted_proxy' => true]);
        $this->get('https://portal.paperforma.test/')->assertStatus(403);
        foreach (['*', '**', 'REMOTE_ADDR', '0.0.0.0/0', '::/0', '192.0.2.0/99'] as $proxy) {
            config(['paperforma.trusted_proxies' => [$proxy]]);
            $this->get('https://portal.paperforma.test/')->assertStatus(503);
        }
    }

    public function test_same_host_on_different_ports_is_not_cookie_isolation(): void
    {
        config(['studio.origin' => 'https://portal.paperforma.test:8443']);
        $this->get('https://portal.paperforma.test/')->assertStatus(503);
    }

    public function test_managed_cloud_trust_uses_only_the_server_marker_and_preserves_host_pinning(): void
    {
        $oldEnv = $_ENV['LARAVEL_CLOUD'] ?? null;
        $oldServer = $_SERVER['LARAVEL_CLOUD'] ?? null;
        unset($_ENV['LARAVEL_CLOUD'], $_SERVER['LARAVEL_CLOUD']);
        try {
            $headers = ['X-Forwarded-Proto' => 'https', 'X-Forwarded-Port' => '443'];
            $this->get('http://portal.paperforma.test/', $headers + ['Laravel-Cloud' => '1'])->assertStatus(400);
            $_SERVER['LARAVEL_CLOUD'] = '1';
            config(['paperforma.require_trusted_proxy' => true]);
            $this->get('http://portal.paperforma.test/', $headers)->assertOk();
            $this->assertSame(['127.0.0.1'], Request::getTrustedProxies());
            $this->get('http://attacker.test/', $headers)->assertStatus(421);
            $this->get('http://portal.paperforma.test/', $headers + ['X-Forwarded-Host' => 'attacker.test'])->assertStatus(400);
            // An explicit ingress list takes precedence over the managed default.
            config(['paperforma.trusted_proxies' => ['192.0.2.0/24']]);
            $this->get('http://portal.paperforma.test/', $headers)->assertStatus(403);
        } finally {
            unset($_ENV['LARAVEL_CLOUD'], $_SERVER['LARAVEL_CLOUD']);
            if ($oldEnv !== null) {
                $_ENV['LARAVEL_CLOUD'] = $oldEnv;
            }
            if ($oldServer !== null) {
                $_SERVER['LARAVEL_CLOUD'] = $oldServer;
            }
        }
    }
}
