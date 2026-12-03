<?php

use App\Concerns\ProfileValidationRules;
use App\Jobs\DeliverEmailChange;
use App\Models\User;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Validation\ValidationException;
use Illuminate\Support\Facades\Validator;
use Illuminate\Database\UniqueConstraintViolationException;
/* @chisel-email-verification */
use Illuminate\Contracts\Auth\MustVerifyEmail;
/* @end-chisel-email-verification */
use Flux\Flux;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\Session;
use Illuminate\Support\Str;
use Livewire\Attributes\Computed;
use Livewire\Attributes\Title;
use Livewire\Component;

new #[Title('Profile settings')] class extends Component {
    use ProfileValidationRules;

    public string $name = '';
    public string $email = '';

    /**
     * Mount the component.
     */
    public function mount(): void
    {
        $this->name = Auth::user()->name;
        $this->email = Auth::user()->email;
    }

    /**
     * Update the profile information for the currently authenticated user.
     */
    public function updateProfileInformation(
        #[\SensitiveParameter] string $currentPassword = '',
        #[\SensitiveParameter] string $adminCode = '',
    ): void {
        $user = Auth::user();

        if (config('fortify.lowercase_usernames')) {
            $this->email = Str::lower($this->email);
        }

        $validated = $this->validate($this->profileRules($user->id));
        $changingEmail = $validated['email'] !== $user->email;

        if ($changingEmail) {
            $limits = [
                'profile:change-email:'.$user->getKey() => 5,
                'profile:change-email-ip:'.hash('sha256', (string) request()->ip()) => 20,
            ];
            foreach ($limits as $key => $maximum) {
                if (RateLimiter::increment($key, 60) > $maximum) {
                    throw ValidationException::withMessages([
                        'current_password' => 'Coba lagi dalam '.RateLimiter::availableIn($key).' detik.',
                    ]);
                }
            }

            Validator::make(['current_password' => $currentPassword], [
                'current_password' => ['required', 'string', 'current_password:web'],
            ])->validate();
        }

        try {
            DB::transaction(function () use ($user, $validated, $changingEmail, $adminCode): void {
                $locked = User::query()->lockForUpdate()->findOrFail($user->getKey());
                abort_unless($locked->security_stamp === $user->security_stamp, 403);

                if (! $changingEmail) {
                    $locked->update(['name' => $validated['name']]);

                    return;
                }

                if ($locked->payment_admin) {
                    Validator::make(['admin_code' => $adminCode], [
                        'admin_code' => ['required', 'digits:6'],
                    ])->validate();
                    if (! $locked->two_factor_confirmed_at || ! $locked->two_factor_secret ||
                        ! app(\Laravel\Fortify\Contracts\TwoFactorAuthenticationProvider::class)
                            ->verify(decrypt($locked->two_factor_secret), $adminCode)) {
                        throw ValidationException::withMessages(['admin_code' => 'Kode autentikator tidak valid.']);
                    }
                }

                $queue = config('queue.connections.database');
                abort_unless($queue['driver'] === 'database' &&
                    ($queue['connection'] ?? config('database.default')) === config('database.default'), 503);
                $old = $locked->email;
                $locked->fill($validated);
                $locked->email_verified_at = null;
                $locked->save();
                foreach ([[$old, false], [$locked->email, true]] as [$address, $verify]) {
                    Bus::dispatch((new DeliverEmailChange($locked->id, $address, $locked->email_change_generation, $verify))
                        ->onConnection('database')->beforeCommit());
                }
            });
        } catch (UniqueConstraintViolationException) {
            throw ValidationException::withMessages(['email' => __('This email address is already in use.')]);
        }

        if ($changingEmail) {
            Auth::guard('web')->logoutCurrentDevice();
            Session::invalidate();
            Session::regenerateToken();
            Session::flash('status', 'Email akun diperbarui. Pemberitahuan dan verifikasi masuk antrean. Masuk dengan alamat baru.');
            $this->redirectRoute('login');

            return;
        }

        Auth::setUser($user->fresh());
        Flux::toast(variant: 'success', text: __('Profile updated.'));
    }

    /* @chisel-email-verification */
    /**
     * Send an email verification notification to the current user.
     */
    #[Computed]
    public function hasUnverifiedEmail(): bool
    {
        return Auth::user() instanceof MustVerifyEmail && ! Auth::user()->hasVerifiedEmail();
    }

    #[Computed]
    public function showDeleteUser(): bool
    {
        return ! Auth::user() instanceof MustVerifyEmail
            || (Auth::user() instanceof MustVerifyEmail && Auth::user()->hasVerifiedEmail());
    }
    /* @end-chisel-email-verification */
}; ?>

<section class="w-full">
    @include('partials.settings-heading')

    <flux:heading level="2" class="sr-only">{{ __('Profile settings') }}</flux:heading>

    <x-pages::settings.layout :heading="__('Profile')" :subheading="__('Update your name and email address')">
        <form x-data="accountSecurity"
            x-on:submit.prevent="saveProfile()"
            class="my-6 w-full space-y-6">
            <flux:input wire:model="name" :label="__('Name')" type="text" required autofocus autocomplete="name" />

            <div>
                <flux:input wire:model="email" :label="__('Email')" type="email" required autocomplete="email" />

                <flux:input name="current_password" x-ref="currentPassword" type="password" autocomplete="current-password" label="Password saat mengganti email" />
                @if(auth()->user()->payment_admin)
                    <flux:input name="admin_code" x-ref="adminCode" inputmode="numeric" maxlength="6" autocomplete="one-time-code" label="Kode autentikator saat mengganti email" />
                @endif
                {{-- @chisel-email-verification --}}
                @if ($this->hasUnverifiedEmail)
                    <div>
                        <flux:text class="mt-4">
                            {{ __('Your email address is unverified.') }}

                            <flux:link class="text-sm cursor-pointer" href="{{ route('verification.notice') }}">
                                {{ __('Request a verification link.') }}
                            </flux:link>
                        </flux:text>

                        @if (session('status') === 'verification-link-sent')
                            <flux:text class="mt-2 font-medium !dark:text-green-400 !text-green-600">
                                {{ __('The verification link was submitted to the mail service. Check your inbox and spam folder.') }}
                            </flux:text>
                        @endif
                    </div>
                @endif
                {{-- @end-chisel-email-verification --}}
            </div>

            <div class="flex items-center gap-4">
                <div class="flex items-center justify-end">
                    <flux:button variant="primary" type="submit" class="w-full" data-test="update-profile-button" x-bind:disabled="saving">
                        {{ __('Save') }}
                    </flux:button>
                </div>

            </div>
        </form>

        {{-- @chisel-email-verification --}}
        @if ($this->showDeleteUser)
        {{-- @end-chisel-email-verification --}}
            <a href="/support">{{ __('Contact support for account closure.') }}</a>
        {{-- @chisel-email-verification --}}
        @endif
        {{-- @end-chisel-email-verification --}}
    </x-pages::settings.layout>
</section>
