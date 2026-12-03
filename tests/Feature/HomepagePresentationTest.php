<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class HomepagePresentationTest extends TestCase
{
    use RefreshDatabase;

    public static function states(): array
    {
        return [
            'closed guest' => ['guest', false, false, 'examples'],
            'open guest' => ['guest', true, true, 'register'],
            'guest with closed Studio' => ['guest', true, false, 'examples'],
            'unverified' => ['unverified', true, true, 'verify'],
            'suspended' => ['suspended', true, true, 'suspended'],
            'suspended unverified' => ['suspended-unverified', true, true, 'suspended'],
            'no access' => ['verified', false, true, 'account'],
            'checkout open' => ['verified', true, true, 'upgrade'],
            'blank terms' => ['no-terms', true, true, 'account'],
            'active' => ['active', true, true, 'launch'],
            'active with closed Studio' => ['active', true, false, 'waiting'],
            'expired at boundary' => ['expired', true, true, 'upgrade'],
            'starts in future' => ['future', true, true, 'upgrade'],
        ];
    }

    #[DataProvider('states')]
    public function test_homepage_actions_and_metadata(string $userState, bool $checkout, bool $online, string $oldAction): void
    {
        $this->freezeTime();
        config([
            'app.url' => 'https://portal.paperforma.test',
            'studio.origin' => 'https://studio.paperforma.test',
            'studio.fixture_enabled' => $online,
            'session.driver' => 'database',
            'session.secure' => true,
            'paperforma.checkout_enabled' => $checkout,
            'paperforma.terms' => $userState === 'no-terms' ? ' ' : 'fixture',
            'paperforma.methods' => [['label' => 'Fixture 123', 'currency' => 'IDR', 'bank' => 'Test bank']],
        ]);

        if ($userState !== 'guest') {
            $user = User::factory()->create([
                'email_verified_at' => str_contains($userState, 'unverified') ? null : now(),
                'suspended' => str_starts_with($userState, 'suspended'),
            ]);
            $this->actingAs($user)->withSession(['security_stamp' => $user->security_stamp]);
            if (in_array($userState, ['active', 'expired', 'future'], true)) {
                DB::table('premium_access')->insert([
                    'user_id' => $user->id,
                    'starts_at' => $userState === 'future' ? now()->addMinute() : now()->subDay(),
                    'expires_at' => $userState === 'expired' ? now() : now()->addDay(),
                ]);
            }
        }
        foreach (['id' => '/', 'en' => '/en'] as $locale => $path) {
            $response = $this->get('https://portal.paperforma.test'.$path);
            $response->assertOk()->assertViewMissing('state')
                ->assertSee('<html lang="'.$locale.'">', false)
                ->assertSee('noindex,nofollow')->assertDontSee('Fixture 123')
                ->assertSeeText(trans('homepage.write', [], $locale))
                ->assertSeeText(trans('homepage.hero.titleOne', [], $locale))
                ->assertDontSee('homepage.hero.');
            $dom = new \DOMDocument;
            @$dom->loadHTML($response->getContent());
            $xpath = new \DOMXPath($dom);
            $launches = $xpath->query('//form[contains(@action,"/launch")]');
            $this->assertCount(0, $launches);
            $this->assertCount(0, $xpath->query('//a[@href="/studio/#/workspace"]'));
            $this->assertGreaterThanOrEqual(3, $xpath->query('//a[@href="/register?lang='.$locale.'"]')->length);
            foreach (['login', 'register'] as $entry) {
                $this->assertCount(1, $xpath->query('//header//a[@href="/'.$entry.'?lang='.$locale.'"]'));
            }
            $this->assertCount(0, $xpath->query('//a[@href="/upgrade"]'));
            $this->assertSame(3, $xpath->query('//video[.//track[@srclang="'.$locale.'" and @default]]')->length);
            $this->assertSame(0, $xpath->query('//video[@autoplay] | //iframe')->length);
            $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));
        }
        $this->assertDatabaseCount('payment_orders', 0);
        $this->assertDatabaseCount('studio_credentials', 0);
    }
}
