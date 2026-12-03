<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Password;
use PHPUnit\Framework\Attributes\DataProvider;
use PragmaRX\Google2FA\Google2FA;
use Tests\TestCase;

class CredentialHygieneTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{array<string, mixed>}> */
    public static function invalidFactorInputs(): array
    {
        return [
            'malformed TOTP' => [['code' => ['123456'], 'recovery_code' => 'recovery-sentinel']],
            'malformed recovery code' => [['code' => '654321', 'recovery_code' => ['recovery-sentinel']]],
        ];
    }

    #[DataProvider('invalidFactorInputs')]
    public function test_factor_validation_does_not_flash_secret_input(array $input): void
    {
        $user = User::factory()->withTwoFactor()->create();
        $this->withSession(['login.id' => $user->id])
            ->post(route('two-factor.login.store'), $input)
            ->assertSessionHasErrors()
            ->assertSessionMissing('_old_input.code')
            ->assertSessionMissing('_old_input.recovery_code');
        $this->assertGuest();
    }

    public function test_real_totp_and_single_use_recovery_login_record_the_new_stamp(): void
    {
        $secret = 'JBSWY3DPEHPK3PXP';
        $user = User::factory()->create([
            'two_factor_secret' => encrypt($secret),
            'two_factor_recovery_codes' => encrypt(json_encode(['fixture-recovery-one', 'fixture-recovery-two'])),
            'two_factor_confirmed_at' => now(),
        ]);
        $credentials = ['email' => $user->email, 'password' => 'password'];
        $this->post(route('login.store'), $credentials)->assertRedirect(route('two-factor.login'));
        $code = app(Google2FA::class)->getCurrentOtp($secret);
        $this->post(route('two-factor.login.store'), ['code' => $code])->assertRedirect();
        $this->assertAuthenticatedAs($user);
        $this->post(route('logout'));

        $reset = Password::broker()->createToken($user);
        $this->post(route('login.store'), $credentials)->assertRedirect(route('two-factor.login'));
        $response = $this->post(route('two-factor.login.store'), ['recovery_code' => 'fixture-recovery-one']);
        $user->refresh();
        $response->assertRedirect()->assertSessionHas('security_stamp', $user->security_stamp);
        $this->assertNotNull($user->security_stamp);
        $this->assertAuthenticatedAs($user);
        $this->assertFalse(Password::broker()->tokenExists($user, $reset));
        $this->assertNotContains('fixture-recovery-one', $user->recoveryCodes());
        $this->post(route('logout'));

        $this->post(route('login.store'), $credentials)->assertRedirect(route('two-factor.login'));
        $this->post(route('two-factor.login.store'), ['recovery_code' => 'fixture-recovery-one'])
            ->assertSessionHasErrors('recovery_code');
        $this->assertGuest();
    }

    public function test_password_change_invalidates_an_unfinished_two_factor_password_step(): void
    {
        $user = User::factory()->create([
            'two_factor_secret' => encrypt('JBSWY3DPEHPK3PXP'),
            'two_factor_recovery_codes' => encrypt(json_encode(['fixture-pending-recovery'])),
            'two_factor_confirmed_at' => now(),
        ]);
        $this->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])
            ->assertRedirect(route('two-factor.login'));
        $user->update(['password' => 'Changed-after-password-step_370!']);
        $this->post(route('two-factor.login.store'), ['recovery_code' => 'fixture-pending-recovery'])
            ->assertRedirect(route('login'))->assertSessionMissing('login.id');
        $this->assertGuest();
        $this->assertContains('fixture-pending-recovery', $user->fresh()->recoveryCodes());
    }

    public function test_legacy_pending_challenge_without_a_stamp_requires_a_new_password_step(): void
    {
        $user = User::factory()->create([
            'two_factor_secret' => encrypt('JBSWY3DPEHPK3PXP'),
            'two_factor_recovery_codes' => encrypt(json_encode(['fixture-legacy-recovery'])),
            'two_factor_confirmed_at' => now(),
        ]);
        $this->withSession(['login.id' => $user->id])
            ->post(route('two-factor.login.store'), ['recovery_code' => 'fixture-legacy-recovery'])
            ->assertRedirect(route('login'))->assertSessionMissing('login.id');
        $this->assertGuest();
        $this->assertContains('fixture-legacy-recovery', $user->fresh()->recoveryCodes());
    }
}
