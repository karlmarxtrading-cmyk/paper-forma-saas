<?php

namespace Tests\Feature\Auth;

use App\Jobs\RetryPasswordResetMail;
use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\Route;
use PHPUnit\Framework\Attributes\DataProvider;
use Symfony\Component\Mailer\Exception\TransportException;
use Tests\TestCase;

class AccountMailJourneyTest extends TestCase
{
    use RefreshDatabase;

    public static function loginLanguages(): array
    {
        return [
            ['id', 'Masuk ke akun Anda', 'Alamat email', 'Kata sandi', 'Lupa kata sandi?', 'Daftar'],
            ['en', 'Log in to your account', 'Email address', 'Password', 'Forgot your password?', 'Sign up'],
        ];
    }

    #[DataProvider('loginLanguages')]
    public function test_basic_login_form(string $locale, string ...$labels): void
    {
        $page = $this->get(route('login', ['lang' => $locale]))->assertOk()->assertSee('name="password"', false)
            ->assertDontSee('passkey', false)->assertDontSee('Or continue with email');
        foreach ($labels as $label) {
            $page->assertSee($label);
        }
        foreach (['passkey.login', 'passkey.confirm', 'passkey.store', 'well-known.passkeys'] as $route) {
            $this->assertFalse(Route::has($route));
        }
    }

    public function test_unverified_account_survives_mail_failure_and_can_request_a_new_link(): void
    {
        Notification::shouldReceive('send')->once()->andThrow(new TransportException('Synthetic delivery rejection'));
        $credentials = ['name' => 'Fixture', 'email' => 'mail-failure@example.test', 'password' => 'Synthetic-fixture!5167', 'password_confirmation' => 'Synthetic-fixture!5167'];
        $response = $this->post(route('register.store'), $credentials)->assertRedirect(route('dashboard'))
            ->assertSessionHas('account_mail_status', 'verification-unavailable');
        $this->get($response->headers->get('Location'))->assertOk()->assertDontSee('/studio/#/workspace', false)->assertSee('/account', false);
        $user = User::where('email', $credentials['email'])->sole();
        $this->assertAuthenticatedAs($user);
        $this->assertFalse($user->hasVerifiedEmail());

        Notification::fake();
        $this->from(route('verification.notice'))->post(route('verification.send'))->assertSessionHas('status', 'verification-link-sent');
        Notification::assertSentToTimes($user, VerifyEmail::class, 1);
        $this->assertFalse($user->fresh()->hasVerifiedEmail());
    }

    public function test_resend_failure_provides_retry_without_a_delivery_confirmation(): void
    {
        $user = User::factory()->unverified()->create();
        Notification::shouldReceive('send')->once()->andThrow(new TransportException('Synthetic delivery rejection'));
        $this->actingAs($user)->from(route('verification.notice'))->post(route('verification.send'))
            ->assertRedirect(route('verification.notice'))->assertSessionHas('status', 'verification-unavailable');
        $this->get(route('verification.notice'))->assertOk()->assertSee('Layanan email gagal mengirim tautan.')
            ->assertDontSee('/studio/#/workspace', false)->assertSee('/account', false)->assertDontSee('telah diteruskan');
        $this->assertFalse($user->fresh()->hasVerifiedEmail());
    }

    public function test_failed_reset_mail_is_queued_encrypted_and_only_delivered_while_the_token_is_current(): void
    {
        $user = User::factory()->create();
        $token = Password::broker()->createToken($user);
        Notification::shouldReceive('send')->once()->andThrow(new TransportException('Synthetic mail transport failure'));
        $user->sendPasswordResetNotification($token);
        $payload = json_decode(DB::table('jobs')->sole()->payload, true, flags: JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString($token, json_encode($payload, JSON_THROW_ON_ERROR));
        $retry = unserialize(decrypt($payload['data']['command']), ['allowed_classes' => true]);
        $this->assertInstanceOf(RetryPasswordResetMail::class, $retry);
        Notification::fake();
        $retry->handle();
        Notification::assertSentTo($user, ResetPassword::class, fn ($notice): bool => hash_equals($token, $notice->token));
        Password::broker()->deleteToken($user);
        $retry->handle();
        Notification::assertSentToTimes($user, ResetPassword::class, 1);
    }

    public function test_owner_without_a_requested_link_can_open_verification_and_basic_account(): void
    {
        $owner = User::factory()->unverified()->create(['is_owner' => true]);
        Notification::fake();
        $this->actingAs($owner)->get(route('verification.notice', ['lang' => 'en']))->assertOk()
            ->assertSee('Send verification link')->assertSee('Back to my account')->assertDontSee('we just emailed');
        $this->get(route('dashboard'))->assertOk()->assertDontSee('/studio/#/workspace', false)->assertSee('/account', false);
        Notification::assertNothingSent();
    }

    public function test_owner_verifying_after_an_admin_visit_reaches_the_account_and_can_enroll_mfa(): void
    {
        $owner = User::factory()->unverified()->create(['is_owner' => true]);
        Notification::fake();
        $this->actingAs($owner)->get('/admin')->assertRedirect(route('verification.notice'));
        $this->get(route('verification.notice'))->assertOk();
        $this->from(route('verification.notice'))->post(route('verification.send'))
            ->assertSessionHas('status', 'verification-link-sent');
        $link = Notification::sent($owner, VerifyEmail::class)->sole()->toMail($owner)->actionUrl;
        $verified = $this->get($link)->assertRedirect(route('dashboard', ['verified' => 1]))
            ->assertSessionMissing('url.intended');
        $this->get($verified->headers->get('Location'))->assertOk()->assertSee(route('security.edit'));
        $this->assertTrue($owner->fresh()->hasVerifiedEmail());
        $this->get('/admin')->assertForbidden();

        $this->withSession(['url.intended' => url('/admin')])->get(route('verification.notice'))
            ->assertRedirect(route('dashboard'))->assertSessionMissing('url.intended');
        $this->withSession(['url.intended' => url('/admin')])->post(route('verification.send'))
            ->assertRedirect(route('dashboard'))->assertSessionMissing('url.intended');
        $this->getJson($link)->assertNoContent();
    }
}
