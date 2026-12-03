<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\StudioAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Str;
use Illuminate\Testing\TestResponse;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PublicAccountJourneyTest extends TestCase
{
    use RefreshDatabase;

    private function followStudio(TestResponse $page, bool $paid = false): void
    {
        $page->assertOk()->assertDontSee('href="/studio/#/workspace"', false);
        if ($paid) {
            $page->assertSee(route('studio.launch'), false);
            $this->get(route('studio.shell'))->assertOk()->assertSee('paid-session.js', false);
        } else {
            $this->get(route('studio.shell'))->assertForbidden();
        }
    }

    public function test_first_registration_then_logout_and_login_reach_the_working_basic_account(): void
    {
        Notification::fake();
        $credentials = ['email' => 'first-writer@example.test', 'password' => 'Correct-Example5-Password'];
        $this->get('/register?lang=en')->assertOk();
        $this->post('/register', ['name' => 'First Writer', 'password_confirmation' => $credentials['password']] + $credentials)
            ->assertRedirect(route('dashboard'));
        $account = $this->get('/dashboard')->assertSeeText($credentials['email'])->assertSeeText('Verify email')
            ->assertDontSeeText('Payment history')->assertSee('href="/upgrade"', false);
        $this->followStudio($account);
        $user = User::query()->where('email', $credentials['email'])->firstOrFail();
        $originalHash = $user->password;
        $this->assertNull($user->email_verified_at);
        $this->assertTrue(Hash::check($credentials['password'], $originalHash));
        $this->get('/upgrade')->assertRedirect(route('verification.notice'));
        $this->post('/logout')->assertRedirect('/en');
        $this->assertGuest();
        $this->get('/account')->assertRedirect(route('login'));
        $this->get('/login?lang=id')->assertOk();
        $this->post('/login', $credentials)->assertRedirect(route('pf.account'));
        $this->followStudio($this->get('/account')->assertSeeText('Akun saya'));
        $this->assertSame($originalHash, $user->fresh()->password);
        $this->assertNull($user->fresh()->email_verified_at);
    }

    public static function memberModes(): array
    {
        return [[false, false], [false, true], [true, false], [true, true]];
    }

    #[DataProvider('memberModes')]
    public function test_existing_members_can_enter_studio_from_both_account_urls(bool $premium, bool $legacyAdapter): void
    {
        $origin = 'https://portal.paperforma.test';
        config([
            'app.url' => $origin, 'studio.origin' => 'https://studio.paperforma.test',
            'session.driver' => 'database', 'session.secure' => true,
            'studio.fixture_enabled' => $legacyAdapter, 'paperforma.checkout_enabled' => false,
        ]);
        $this->assertSame($legacyAdapter, app(StudioAccess::class)->enabled());
        $user = User::factory()->create();
        if ($premium) {
            DB::table('premium_access')->insert([
                'user_id' => $user->id, 'starts_at' => now()->subDay(), 'expires_at' => now()->addYear(),
            ]);
        }
        $this->post($origin.'/login', ['email' => $user->email, 'password' => 'password'])->assertRedirect(route('dashboard'));
        foreach (['/account', '/dashboard'] as $url) {
            $this->followStudio($this->get($origin.$url)->assertSeeText($premium ? 'Premium aktif' : 'Premium tidak aktif')
                ->assertDontSee('action="/orders"', false), $premium);
        }
        $this->get($origin.'/launch')->assertRedirect('/account');
        $this->post($origin.'/launch')->assertStatus($premium ? 200 : 403);
        $this->assertDatabaseCount('studio_credentials', $premium ? 1 : 0);
        $this->assertDatabaseCount('premium_access', $premium ? 1 : 0);
    }

    public function test_owned_approved_order_links_to_the_public_editor_and_stays_private(): void
    {
        config(['studio.fixture_enabled' => true, 'paperforma.checkout_enabled' => true, 'paperforma.terms' => 'Test terms']);
        $owner = User::factory()->create();
        $this->actingAs($owner)->withSession(['security_stamp' => $owner->security_stamp]);
        $this->post('/orders', ['method' => 'bca-malvin', 'request_key' => (string) Str::uuid()])->assertRedirect();
        $id = DB::table('payment_orders')->where('user_id', $owner->id)->value('id');
        DB::table('payment_orders')->where('id', $id)->update(['status' => 'APPROVED']);
        $this->followStudio($this->get('/orders/'.$id));
        $this->get('/admin')->assertForbidden();
        $other = User::factory()->create();
        $this->actingAs($other)->withSession(['security_stamp' => $other->security_stamp]);
        $this->get('/orders/'.$id)->assertNotFound();
        $this->get('/account')->assertDontSee($id);
    }

    public static function inaccessibleDestinations(): array
    {
        return [['/upgrade', false], ['/admin', false], ['/admin', true]];
    }

    #[DataProvider('inaccessibleDestinations')]
    public function test_sign_in_to_an_ineligible_destination_lands_on_a_usable_account(string $path, bool $verified): void
    {
        $user = User::factory()->create(['email_verified_at' => $verified ? now() : null]);
        $this->get($path)->assertRedirect(route('login'));
        $this->post('/login', ['email' => $user->email, 'password' => 'password'])->assertRedirect(route('dashboard'));
        $this->followStudio($this->get('/dashboard'));
        $this->assertSame($verified, $user->fresh()->hasVerifiedEmail());
    }

    public function test_newly_verified_owner_is_guided_to_set_up_mfa_before_entering_admin(): void
    {
        $owner = User::factory()->create(['is_owner' => true]);
        $this->get('/admin')->assertRedirect(route('login'));
        $this->post('/login', ['email' => $owner->email, 'password' => 'password'])->assertRedirect(route('dashboard'));
        $this->get('/dashboard')->assertOk()->assertSeeText(trans('account.enable_mfa'))
            ->assertSee(route('security.edit'))->assertDontSee('href="'.route('pf.dashboard').'"', false);
        $this->get('/admin')->assertForbidden();
    }

    public function test_signed_verification_link_after_login_reaches_the_original_action(): void
    {
        $user = User::factory()->unverified()->create();
        $url = URL::temporarySignedRoute('verification.verify', now()->addMinutes(15), [
            'id' => $user->id, 'hash' => sha1($user->email), 'generation' => $user->email_change_generation,
        ]);
        $this->get($url)->assertRedirect(route('login'));
        $this->post('/login', ['email' => $user->email, 'password' => 'password'])->assertRedirect($url);
        $this->get($url)->assertRedirect();
        $this->assertTrue($user->fresh()->hasVerifiedEmail());
    }
}
