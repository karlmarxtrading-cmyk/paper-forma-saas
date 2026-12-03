<?php

namespace App\Console\Commands;

use App\Services\OwnerAuthority;
use Illuminate\Console\Command;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\Validator;
use Illuminate\Support\Str;
use Illuminate\Validation\Rules\Password;

class ProvisionOwner extends Command
{
    protected $signature = 'paperforma:owner {--email=} {--name=} {--expected-environment=} {--promote-existing : Explicitly promote the matching existing account}';

    protected $description = 'Create an owner or explicitly promote an existing account in the named environment.';

    public function handle(OwnerAuthority $authority): int
    {
        $environment = app()->environment();
        if (! is_string($this->option('expected-environment')) || $this->option('expected-environment') !== $environment) {
            $this->error('Expected environment must exactly match the running application.');

            return self::FAILURE;
        }
        if (! $this->input->isInteractive() || ! defined('STDIN') || ! stream_isatty(STDIN)) {
            $this->error('Open an interactive terminal under Commands → Open console.');

            return self::FAILURE;
        }
        $email = Str::lower(trim((string) $this->option('email')));
        $name = trim((string) $this->option('name'));
        if (Validator::make(compact('email', 'name'), ['email' => 'required|email:rfc|max:255', 'name' => 'required|string|max:255'])->fails()) {
            $this->error('Supply a valid email and name.');

            return self::FAILURE;
        }
        $id = (string) Str::uuid();
        $user = $authority->find($email);
        if (! $user && $this->option('promote-existing')) {
            $this->error('No existing account matches this email.');

            return self::FAILURE;
        }
        $hash = null;
        $confirmedId = null;
        if ($user && ! $user->is_owner && ! $user->suspended && ! $this->option('promote-existing')) {
            $authority->audit('promotion-not-authorized', $id, $user, false, false);
            $this->error('Existing account. Verify the identity and rerun with --promote-existing.');

            return self::FAILURE;
        }
        if (! $user || (! $user->is_owner && ! $user->suspended)) {
            $database = basename(DB::connection()->getDatabaseName());
            $this->line("Environment {$environment} · database {$database} · {$email} · ".($user ? 'existing user #'.$user->id : 'new user'));
            if (! $this->confirm($user ? 'Promote this existing user to owner?' : 'Create this owner account?', false)) {
                $authority->audit('cancelled', $id, $user, $user?->is_owner, $user?->is_owner);

                return self::FAILURE;
            }
            if ($user) {
                $confirmedId = $user->id;
            } else {
                $password = $this->secret('New owner password', false);
                $confirmation = $this->secret('Confirm password', false);
                if (! is_string($password) || ! is_string($confirmation) || ! hash_equals($password, $confirmation)
                    || strlen($password) > 72 || Validator::make(['password' => $password], [
                        'password' => ['required', Password::min(12)->mixedCase()->numbers()->symbols()],
                    ])->fails()) {
                    $authority->audit('password-rejected', $id, null, null, null);
                    $this->error('Passwords must match and meet the password policy (12 characters minimum, 72 bytes maximum).');

                    return self::FAILURE;
                }
                $hash = Hash::make($password);
                unset($password, $confirmation);
            }
        }
        $result = $authority->grant($email, $name, $confirmedId, $hash, $id);
        $this->line("Result: {$result}. Audit: {$id}.");
        if (in_array($result, ['created', 'promoted', 'noop'], true)) {
            $owner = $authority->find($email);
            if ($owner && ! $owner->hasVerifiedEmail()) {
                $this->info('Email is unverified. This command sends no email. Sign in and request a verification link at /email/verify.');
            }
            $this->info('After verification, enroll MFA in /settings/security. Open /admin and confirm your password and authenticator code.');

            return self::SUCCESS;
        }

        return self::FAILURE;
    }
}
