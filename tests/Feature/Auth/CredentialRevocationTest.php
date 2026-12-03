<?php

namespace Tests\Feature\Auth;

use App\Http\Middleware\ValidateSecurityStamp;
use App\Livewire\Actions\RefreshAuthenticatedSession;
use App\Models\User;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Password;
use Illuminate\Validation\ValidationException;
use Laravel\Passkeys\Actions\DeletePasskey;
use Livewire\Livewire;
use RuntimeException;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;

class CredentialRevocationTest extends TestCase
{
    use RefreshDatabase;

    public function test_password_change_invalidates_reset_token_and_remember_token(): void
    {
        $user = User::factory()->create();
        $reset = Password::broker()->createToken($user);
        $remember = $user->getRememberToken();
        $generation = $user->email_change_generation;
        $user->update(['password' => 'new-password']);

        $this->assertFalse(Password::broker()->tokenExists($user, $reset));
        $this->assertNotSame($remember, $user->getRememberToken());
        $this->assertNotNull($user->security_stamp);
        $this->assertSame($generation, $user->email_change_generation);
    }

    public function test_confirmed_mfa_recovery_change_invalidates_existing_reset_token(): void
    {
        $user = User::factory()->withTwoFactor()->create();
        $reset = Password::broker()->createToken($user);
        $user->forceFill(['two_factor_recovery_codes' => encrypt(json_encode(['replacement-code']))])->save();
        $this->assertFalse(Password::broker()->tokenExists($user, $reset));
        $this->assertNotNull($user->security_stamp);
    }

    public function test_email_change_invalidates_old_reset_and_verification_even_after_address_reuse(): void
    {
        $user = User::factory()->unverified()->create(['email' => 'first@example.test']);
        $oldVerification = (new VerifyEmail)->toMail($user)->actionUrl;
        $reset = Password::broker()->createToken($user);
        $user->update(['email' => 'second@example.test']);
        $this->assertDatabaseMissing('password_reset_tokens', ['email' => 'first@example.test']);
        $user->update(['email' => 'first@example.test']);
        $this->assertFalse(Password::broker()->tokenExists($user, $reset));

        $this->actingAs($user)->withSession(['security_stamp' => $user->security_stamp])
            ->get($oldVerification)->assertForbidden();
        $this->assertFalse($user->fresh()->hasVerifiedEmail());
        $this->get((new VerifyEmail)->toMail($user)->actionUrl)->assertRedirect();
        $this->assertTrue($user->fresh()->hasVerifiedEmail());
    }

    public function test_password_change_keeps_current_email_verification_link_valid(): void
    {
        $user = User::factory()->unverified()->create();
        $verification = (new VerifyEmail)->toMail($user)->actionUrl;
        $user->update(['password' => 'new-password']);
        $this->actingAs($user)->withSession(['security_stamp' => $user->security_stamp])
            ->get($verification)->assertRedirect();
        $this->assertTrue($user->fresh()->hasVerifiedEmail());
    }

    public function test_stale_model_cannot_overwrite_a_later_credential_change(): void
    {
        $user = User::factory()->create();
        $stale = User::findOrFail($user->id);
        $user->update(['password' => 'new-password']);
        $currentReset = Password::broker()->createToken($user);
        try {
            $stale->update(['email' => 'stale@example.test']);
            $this->fail('Expected stale security state to be rejected');
        } catch (ValidationException $exception) {
            $this->assertArrayHasKey('email', $exception->errors());
        }
        $this->assertSame($user->email, $user->fresh()->email);
        $this->assertTrue(Password::broker()->tokenExists($user, $currentReset));
    }

    public function test_real_login_records_stamp_and_clears_previous_admin_proof(): void
    {
        $user = User::factory()->create();
        $user->revokeAuthentication();
        $this->withSession(['payment_admin_verified' => ['stale'], 'auth.password_confirmed_at' => time()])
            ->post(route('login.store'), ['email' => $user->email, 'password' => 'password'])
            ->assertRedirect()
            ->assertSessionHas('security_stamp', $user->security_stamp)
            ->assertSessionMissing('payment_admin_verified')
            ->assertSessionMissing('auth.password_confirmed_at');
        $this->assertAuthenticatedAs($user);
    }

    public function test_mismatched_portal_stamp_invalidates_session_and_proof(): void
    {
        $user = User::factory()->create();
        $oldStamp = $user->security_stamp;
        $user->update(['password' => 'new-password']);
        $this->actingAs($user);
        $session = app('session')->driver();
        $session->start();
        $session->put('security_stamp', $oldStamp);
        $session->put('payment_admin_verified', ['stale']);
        $request = Request::create('/settings/profile');
        $request->setLaravelSession($session);
        $request->setUserResolver(fn () => $user->fresh());
        $response = app(ValidateSecurityStamp::class)->handle($request, function () {
            $this->fail('A stale session reached the protected action');
        });
        $this->assertSame(route('login'), $response->headers->get('Location'));
        $this->assertFalse($session->has('payment_admin_verified'));
        $this->assertGuest();
    }

    public function test_mfa_session_reissue_uses_only_the_mutation_stamp_and_clears_proof(): void
    {
        $user = User::factory()->create();
        $this->actingAs($user);
        session()->start();
        request()->setLaravelSession(app('session')->driver());
        $oldId = session()->getId();
        $documentCsrf = session()->token();
        session()->put('payment_admin_verified', ['old']);
        session()->put('auth.password_confirmed_at', time());
        $user->revokeAuthentication();
        $mutationStamp = $user->security_stamp;
        $later = User::findOrFail($user->id);
        $later->revokeAuthentication();
        app(RefreshAuthenticatedSession::class)($user);
        $this->assertNotSame($oldId, session()->getId());
        $this->assertSame($documentCsrf, session()->token(), 'The current Livewire document must retain a usable CSRF token.');
        $this->assertSame($mutationStamp, session('security_stamp'));
        $this->assertNotSame($later->security_stamp, session('security_stamp'));
        $this->assertFalse(session()->has('payment_admin_verified'));
    }

    public function test_passkey_model_creation_and_deletion_revoke_previous_authentication(): void
    {
        $user = User::factory()->create();
        $before = $user->security_stamp;
        $passkey = $user->passkeys()->create([
            'name' => 'Synthetic key', 'credential_id' => 'synthetic-credential-id', 'credential' => [],
        ]);
        $created = $user->fresh()->security_stamp;
        $this->assertNotSame($before, $created);
        $passkey->delete();
        $this->assertNotSame($created, $user->fresh()->security_stamp);
    }

    public function test_passkey_delete_action_rejects_a_stale_authenticated_user(): void
    {
        $user = User::factory()->create();
        $key = $user->passkeys()->create(['name' => 'Synthetic', 'credential_id' => 'stale-key', 'credential' => []]);
        $user->refresh();
        $stale = User::findOrFail($user->id);
        $user->revokeAuthentication();
        try {
            app(DeletePasskey::class)($stale, $key);
            $this->fail('Expected stale passkey mutation to be rejected');
        } catch (HttpException $exception) {
            $this->assertSame(403, $exception->getStatusCode());
        }
        $this->assertDatabaseHas('passkeys', ['id' => $key->id]);
    }

    public function test_passkey_delete_and_session_revocation_roll_back_together(): void
    {
        $user = User::factory()->create();
        $key = $user->passkeys()->create(['name' => 'Synthetic', 'credential_id' => 'rollback-key', 'credential' => []]);
        $user->refresh();
        $stamp = $user->security_stamp;
        DB::listen(function ($query): void {
            if (str_starts_with(strtolower($query->sql), 'update ') && str_contains($query->sql, 'security_stamp')) {
                throw new RuntimeException('fixture credential write failure');
            }
        });
        try {
            app(DeletePasskey::class)($user, $key);
            $this->fail('Expected credential write failure');
        } catch (RuntimeException $exception) {
            $this->assertSame('fixture credential write failure', $exception->getMessage());
        }
        $this->assertDatabaseHas('passkeys', ['id' => $key->id]);
        $this->assertSame($stamp, $user->fresh()->security_stamp);
    }

    public function test_self_closure_is_denied_and_authentication_artifacts_are_preserved(): void
    {
        $user = User::factory()->create();
        $user->passkeys()->create(['name' => 'Synthetic', 'credential_id' => 'synthetic-delete', 'credential' => []]);
        $user->refresh();
        Password::broker()->createToken($user);
        DB::table('sessions')->insert(['id' => 'other-session', 'user_id' => $user->id, 'payload' => '', 'last_activity' => time()]);
        DB::table('studio_credentials')->insert([
            'digest' => str_repeat('a', 64), 'kind' => 'ticket', 'user_id' => $user->id,
            'portal_session' => 'other-session', 'audience' => 'https://studio.test', 'valid_until' => now()->addMinute(),
            'security_stamp' => $user->security_stamp,
        ]);
        $this->actingAs($user);
        Livewire::test('pages::settings.delete-user-modal')->call('deleteUser', 'password')->assertForbidden();
        $this->assertDatabaseHas('users', ['id' => $user->id]);
        $this->assertDatabaseHas('sessions', ['user_id' => $user->id]);
        $this->assertDatabaseHas('passkeys', ['user_id' => $user->id]);
        $this->assertDatabaseHas('studio_credentials', ['user_id' => $user->id]);
        $this->assertDatabaseHas('password_reset_tokens', ['email' => $user->email]);
        $this->assertAuthenticatedAs($user);
    }

    public function test_billing_linked_closure_stays_authenticated_and_preserves_history(): void
    {
        $user = User::factory()->create();
        DB::table('premium_access')->insert(['user_id' => $user->id, 'starts_at' => now(), 'expires_at' => now()->addDay()]);
        $this->actingAs($user);
        Livewire::test('pages::settings.delete-user-modal')->call('deleteUser', 'password')->assertForbidden();
        $this->assertAuthenticatedAs($user);
        $this->assertDatabaseHas('premium_access', ['user_id' => $user->id]);
        $this->assertDatabaseHas('users', ['id' => $user->id]);
    }

    public function test_sensitive_fields_are_hidden_when_user_is_serialized(): void
    {
        $user = User::factory()->withTwoFactor()->create();
        $user->revokeAuthentication();
        $data = $user->toArray();
        foreach (['password', 'security_stamp', 'remember_token', 'email_change_generation', 'two_factor_secret', 'two_factor_recovery_codes'] as $field) {
            $this->assertArrayNotHasKey($field, $data);
        }
    }
}
