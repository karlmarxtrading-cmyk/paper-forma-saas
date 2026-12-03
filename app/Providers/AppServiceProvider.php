<?php

namespace App\Providers;

use App\Models\User;
use Carbon\CarbonImmutable;
use Illuminate\Auth\Events\Login;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Database\Eloquent\Model;
use Illuminate\Support\Facades\Date;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Event;
use Illuminate\Support\Facades\Gate;
use Illuminate\Support\Facades\URL;
use Illuminate\Support\Facades\Vite;
use Illuminate\Support\ServiceProvider;
use Illuminate\Validation\Rules\Password;
use Laravel\Fortify\Events\TwoFactorAuthenticationChallenged;
use Laravel\Passkeys\Actions\DeletePasskey;
use Laravel\Passkeys\Actions\StorePasskey;

class AppServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->bind(StorePasskey::class, \App\Actions\Passkeys\StorePasskey::class);
        $this->app->bind(DeletePasskey::class, \App\Actions\Passkeys\DeletePasskey::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Vite::useBuildDirectory('portal/build')->useHotFile(public_path('portal/hot'));
        $this->configureDefaults();
        Gate::define('payment-admin', fn (User $user): bool => ! $user->suspended && ($user->payment_admin || $user->is_owner));
        Gate::define('owner-decisions', fn (User $user): bool => ! $user->suspended && $user->is_owner);
        Event::listen(Login::class, function ($event) {
            if ($event->guard === 'web' && request()->hasSession()) {
                request()->session()->put('security_stamp', $event->user->security_stamp);
                request()->session()->forget(['login', 'payment_admin_verified', 'auth.password_confirmed_at']);
            }
        });
        Event::listen(TwoFactorAuthenticationChallenged::class, function ($event): void {
            if (request()->hasSession()) {
                request()->session()->put('login.security_stamp', $event->user->security_stamp);
            }
        });

        VerifyEmail::createUrlUsing(function (User $user): string {
            return URL::temporarySignedRoute('verification.verify',
                now()->addMinutes((int) config('auth.verification.expire', 60)), [
                    'id' => $user->getKey(),
                    'hash' => sha1($user->getEmailForVerification()),
                    'generation' => $user->email_change_generation ?? 'legacy',
                ]);
        });

        // Observe the relation's configured model rather than a package class name.
        $passkeyModel = (new User)->passkeys()->getRelated();
        $revoke = function (Model $passkey): void {
            DB::transaction(function () use ($passkey): void {
                $user = User::query()->where('id', $passkey->getAttribute('user_id'))->lockForUpdate()->first();
                $user?->revokeAuthentication();
            });
        };
        $passkeyModel::created($revoke);
        $passkeyModel::deleted($revoke);
    }

    /**
     * Configure default behaviors for production-ready applications.
     */
    protected function configureDefaults(): void
    {
        Date::use(CarbonImmutable::class);

        DB::prohibitDestructiveCommands(
            app()->isProduction(),
        );

        Password::defaults(fn (): ?Password => app()->isProduction()
            ? Password::min(12)
                ->mixedCase()
                ->letters()
                ->numbers()
                ->symbols()
                ->uncompromised()
            : null,
        );
    }
}
