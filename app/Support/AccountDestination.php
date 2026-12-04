<?php

namespace App\Support;

use App\Http\Middleware\PaymentAdmin;
use App\Services\PaymentReviewAuthorization;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Route;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

final class AccountDestination
{
    public static function afterLogin(Request $request): string
    {
        $target = $request->session()->pull('url.intended');
        $fallback = $request->user()?->can('payment-admin') ? url('/admin') : route('dashboard');
        // Laravel stores previous guest destinations as absolute URLs from GET requests.
        if (! is_string($target) || ! str_starts_with($target, $request->getSchemeAndHttpHost().'/')
            || str_contains($target, '\\') || preg_match('/[\x00-\x20\x7f]/', $target)) {
            return $fallback;
        }

        $intended = Request::create($target, 'GET');
        try {
            $route = Route::getRoutes()->match($intended);
        } catch (HttpExceptionInterface) {
            return $fallback;
        }

        $user = $request->user();
        if (! $user) {
            return $fallback;
        }
        if ($route->getName() === 'verification.verify') {
            // A visitor may be signing in from their genuine verification email.
            return $route->parameter('id') === (string) $user->getKey() && $intended->hasValidSignature()
                ? $target : $fallback;
        }
        $middleware = $route->gatherMiddleware();
        if (! in_array('auth', $middleware, true)
            || (in_array('verified', $middleware, true) && ! $user->hasVerifiedEmail())
            || (in_array(PaymentAdmin::class, $middleware, true) && ! app(PaymentReviewAuthorization::class)->canEnterAdmin($user))
            || (in_array('can:owner-decisions', $middleware, true) && ! $user->can('owner-decisions'))) {
            return $fallback;
        }

        return $target;
    }
}
