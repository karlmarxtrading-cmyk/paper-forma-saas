<?php

namespace Tests\Feature\Auth;

use App\Http\Responses\FailedPasswordResetResponse;
use App\Http\Responses\PasswordResetLinkResponse;
use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Cache\RateLimiter as CacheRateLimiter;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Cache;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\RateLimiter;
use Tests\TestCase;

class PasswordRecoveryPrivacyTest extends TestCase
{
    use RefreshDatabase;

    public function test_existing_unknown_and_broker_throttled_addresses_receive_identical_json(): void
    {
        Notification::fake();
        $user = User::factory()->create();
        $existing = $this->postJson(route('password.email'), ['email' => $user->email])->assertOk();
        $unknown = $this->postJson(route('password.email'), ['email' => 'unknown@example.test'])->assertOk();
        $repeated = $this->postJson(route('password.email'), ['email' => $user->email])->assertOk();
        $this->assertSame(['message' => __(PasswordResetLinkResponse::MESSAGE)], $existing->json());
        $this->assertSame($existing->json(), $unknown->json());
        $this->assertSame($existing->json(), $repeated->json());
        Notification::assertSentToTimes($user, ResetPassword::class, 1);
        $this->assertDatabaseCount('password_reset_tokens', 1);
    }

    public function test_html_unknown_and_existing_responses_have_the_same_redirect_and_status_without_errors(): void
    {
        Notification::fake();
        $user = User::factory()->create();
        foreach ([$user->email, 'unknown@example.test', $user->email] as $email) {
            $this->from(route('password.request'))->post(route('password.email'), ['email' => $email])
                ->assertRedirect(route('password.request'))
                ->assertSessionHas('status', __(PasswordResetLinkResponse::MESSAGE))
                ->assertSessionHasNoErrors();
        }
        Notification::assertSentToTimes($user, ResetPassword::class, 1);
    }

    public function test_invalid_email_validation_remains_and_transport_failure_is_not_a_success(): void
    {
        $this->postJson(route('password.email'), ['email' => 'invalid-address'])
            ->assertUnprocessable()->assertJsonValidationErrors('email');
        $user = User::factory()->create();
        Notification::shouldReceive('send')->once()->andThrow(new \RuntimeException('Fixture transport unavailable'));
        $this->withoutExceptionHandling();
        try {
            $this->postJson(route('password.email'), ['email' => $user->email]);
            $this->fail('An actual notification failure must not become a generic successful response.');
        } catch (\RuntimeException $error) {
            $this->assertSame('Fixture transport unavailable', $error->getMessage());
        }
    }

    public function test_unknown_and_existing_invalid_reset_submissions_are_indistinguishable(): void
    {
        $user = User::factory()->create();
        $input = ['token' => 'invalid-fixture-token', 'password' => 'Strong-fixture-password_370!',
            'password_confirmation' => 'Strong-fixture-password_370!'];
        $existing = $this->postJson(route('password.update'), $input + ['email' => $user->email])->assertUnprocessable();
        $unknown = $this->postJson(route('password.update'), $input + ['email' => 'unknown@example.test'])->assertUnprocessable();
        $this->assertSame($existing->json(), $unknown->json());
        $this->assertSame(__(FailedPasswordResetResponse::MESSAGE), $existing->json('errors.email.0'));
    }

    public function test_email_limit_uses_shared_cache_and_survives_session_and_limiter_recreation(): void
    {
        Notification::fake();
        $resolver = RateLimiter::limiter('password-recovery');
        $this->assertNotNull($resolver);
        $newLimiter = fn () => (new CacheRateLimiter(Cache::store('database')))->for('password-recovery', $resolver);
        RateLimiter::swap($newLimiter());
        for ($i = 0; $i < 5; $i++) {
            $this->postJson(route('password.email'), ['email' => 'unknown@example.test'])->assertOk();
        }
        session()->invalidate();
        RateLimiter::swap($newLimiter());
        $this->postJson(route('password.email'), ['email' => 'UNKNOWN@example.test'])->assertTooManyRequests();
        $this->postJson(route('password.email'), ['email' => 'different@example.test'])->assertOk();
        $this->travel(61)->seconds();
        $this->postJson(route('password.email'), ['email' => 'unknown@example.test'])->assertOk();
        Notification::assertNothingSent();
    }

    public function test_ip_limit_applies_across_distinct_unknown_addresses(): void
    {
        Notification::fake();
        for ($i = 0; $i < 20; $i++) {
            $this->postJson(route('password.email'), ['email' => 'unknown-'.$i.'@example.test'])->assertOk();
        }
        session()->invalidate();
        $this->postJson(route('password.email'), ['email' => 'one-more@example.test'])->assertTooManyRequests();
        Notification::assertNothingSent();
        $this->assertDatabaseCount('password_reset_tokens', 0);
    }
}
