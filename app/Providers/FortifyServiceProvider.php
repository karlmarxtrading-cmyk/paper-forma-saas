<?php

namespace App\Providers;

/* @chisel-registration */
use App\Actions\Fortify\CreateNewUser;
/* @end-chisel-registration */
use App\Actions\Fortify\ResetUserPassword;
use App\Actions\Fortify\SendRegistrationVerification;
use App\Http\Controllers\VerificationMailController;
use App\Http\Middleware\ValidateSecurityStamp;
/* @chisel-password-confirmation */
use App\Http\Requests\TwoFactorLoginRequest;
/* @end-chisel-password-confirmation */
use App\Http\Responses\PasswordResetLinkResponse;
use App\Http\Responses\VerifiedAccountResponse;
use App\Models\User;
use Illuminate\Auth\Listeners\SendEmailVerificationNotification;
use Illuminate\Auth\Middleware\RequirePassword;
use Illuminate\Cache\RateLimiting\Limit;
use Illuminate\Http\Request;
use Illuminate\Routing\Router;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Facades\RateLimiter;
use Illuminate\Support\ServiceProvider;
use Illuminate\Support\Str;
/* @chisel-password-confirmation */
use Laravel\Fortify\Contracts\FailedPasswordResetLinkRequestResponse;
use Laravel\Fortify\Contracts\FailedPasswordResetResponse;
use Laravel\Fortify\Contracts\LoginResponse;
use Laravel\Fortify\Contracts\LogoutResponse;
use Laravel\Fortify\Contracts\RegisterResponse;
use Laravel\Fortify\Contracts\SuccessfulPasswordResetLinkRequestResponse;
use Laravel\Fortify\Contracts\TwoFactorLoginResponse;
use Laravel\Fortify\Contracts\VerifyEmailResponse;
use Laravel\Fortify\Fortify;
use Laravel\Fortify\Http\Controllers\EmailVerificationNotificationController;
use Laravel\Fortify\Http\Responses\RedirectAsIntended;
use Livewire\Livewire;

/* @end-chisel-password-confirmation */

class FortifyServiceProvider extends ServiceProvider
{
    /**
     * Register any application services.
     */
    public function register(): void
    {
        $this->app->bind(EmailVerificationNotificationController::class, VerificationMailController::class);
        $this->app->bind(SendEmailVerificationNotification::class, SendRegistrationVerification::class);
        $this->app->bind(LoginResponse::class, \App\Http\Responses\LoginResponse::class);
        $this->app->bind(TwoFactorLoginResponse::class, \App\Http\Responses\TwoFactorLoginResponse::class);
        $this->app->bind(RegisterResponse::class, \App\Http\Responses\RegisterResponse::class);
        $this->app->bind(LogoutResponse::class, \App\Http\Responses\LogoutResponse::class);
        $this->app->bind(VerifyEmailResponse::class, VerifiedAccountResponse::class);
        // Fortify also redirects already-verified visits to the prompt or resend endpoint.
        $this->app->bind(RedirectAsIntended::class, static fn ($app, array $parameters) => $parameters['name'] === 'email-verification'
                ? new VerifiedAccountResponse(showConfirmation: false)
                : new RedirectAsIntended($parameters['name']));
        $this->app->bind(SuccessfulPasswordResetLinkRequestResponse::class, PasswordResetLinkResponse::class);
        $this->app->bind(FailedPasswordResetLinkRequestResponse::class, PasswordResetLinkResponse::class);
        $this->app->bind(FailedPasswordResetResponse::class, \App\Http\Responses\FailedPasswordResetResponse::class);
        $this->app->bind(\Laravel\Fortify\Http\Requests\TwoFactorLoginRequest::class, TwoFactorLoginRequest::class);
    }

    /**
     * Bootstrap any application services.
     */
    public function boot(): void
    {
        Fortify::authenticateUsing(function (Request $request) {
            $user = User::where('email', Str::lower((string) $request->input('email')))->first();
            if (! $user || ! Hash::check((string) $request->input('password'), $user->password) || $user->suspended) {
                return null;
            }

            return $user;
        });
        $this->configureActions();
        $this->configureViews();
        $this->configureRateLimiting();
        $this->app->booted(function (): void {
            // Route name lookup indexes are refreshed by a later framework
            // booted callback. Read each route's own name before caching it.
            foreach ($this->app->make(Router::class)->getRoutes()->getRoutes() as $route) {
                if (in_array($route->getName(), ['password.email', 'password.update'], true)) {
                    $route->middleware('throttle:password-recovery');
                }
            }
        });
        /* @chisel-password-confirmation */
        $this->configurePasswordConfirmation();
        /* @end-chisel-password-confirmation */
    }

    /* @chisel-password-confirmation */
    /**
     * Require a recent password confirmation for Livewire requests from pages that require one.
     */
    private function configurePasswordConfirmation(): void
    {
        Livewire::addPersistentMiddleware([
            RequirePassword::class,
            ValidateSecurityStamp::class,
        ]);
    }
    /* @end-chisel-password-confirmation */

    /**
     * Configure Fortify actions.
     */
    private function configureActions(): void
    {
        Fortify::resetUserPasswordsUsing(ResetUserPassword::class);
        /* @chisel-registration */
        Fortify::createUsersUsing(CreateNewUser::class);
        /* @end-chisel-registration */
    }

    /**
     * Configure Fortify views.
     */
    private function configureViews(): void
    {
        Fortify::loginView(fn () => view('pages::auth.login'));
        /* @chisel-email-verification */
        Fortify::verifyEmailView(fn () => view('pages::auth.verify-email'));
        /* @end-chisel-email-verification */
        /* @chisel-2fa */
        Fortify::twoFactorChallengeView(fn () => view('pages::auth.two-factor-challenge'));
        /* @end-chisel-2fa */
        /* @chisel-password-confirmation */
        Fortify::confirmPasswordView(fn () => view('pages::auth.confirm-password'));
        /* @end-chisel-password-confirmation */
        /* @chisel-registration */
        Fortify::registerView(fn () => view('pages::auth.register'));
        /* @end-chisel-registration */
        Fortify::resetPasswordView(fn () => view('pages::auth.reset-password'));
        Fortify::requestPasswordResetLinkView(fn () => view('pages::auth.forgot-password'));
    }

    /**
     * Configure rate limiting.
     */
    private function configureRateLimiting(): void
    {
        RateLimiter::for('password-recovery', function (Request $request): array {
            $email = $request->input(Fortify::email());
            $identity = is_string($email) ? Str::lower(trim($email)) : 'invalid-input';

            // Both buckets use the configured shared cache and apply equally to
            // existing and unknown accounts. Session rotation cannot reset them.
            return [
                Limit::perMinute(20)->by('recovery-ip:'.hash('sha256', (string) $request->ip())),
                Limit::perMinute(5)->by('recovery-email:'.hash('sha256', $identity)),
            ];
        });

        RateLimiter::for('two-factor', function (Request $request) {
            return Limit::perMinute(5)->by($request->session()->get('login.id'));
        });

        RateLimiter::for('login', function (Request $request) {
            $identity = $request->input(Fortify::username());
            $identity = is_string($identity) ? $identity : '[invalid-login-input]';
            $throttleKey = Str::transliterate(Str::lower($identity).'|'.$request->ip());

            return Limit::perMinute(5)->by($throttleKey);
        });

    }
}
