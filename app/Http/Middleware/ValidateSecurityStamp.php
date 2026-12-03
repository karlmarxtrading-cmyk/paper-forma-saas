<?php

namespace App\Http\Middleware;

use App\Models\User;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Symfony\Component\HttpFoundation\Response;

class ValidateSecurityStamp
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        if ($user && ($user->suspended || $user->security_stamp !== $request->session()->get('security_stamp'))) {
            Auth::guard('web')->logoutCurrentDevice();
            $request->session()->invalidate();
            $request->session()->regenerateToken();
            $request->session()->put('pf_locale', app()->getLocale());
            $request->session()->flash('status', __('Your account security changed. Sign in again to continue.'));

            return redirect()->route('login');
        }

        if ($user && $user->must_change_password && ! $request->routeIs('staff-password.*', 'logout')) {
            return redirect()->route('staff-password.form');
        }

        if ($user instanceof User && $request->routeIs('verification.verify')) {
            $generation = $user->email_change_generation ?? 'legacy';
            $provided = $request->query('generation', 'legacy');
            abort_unless(is_string($provided) && hash_equals($generation, $provided), 403);
        }

        return $next($request);
    }
}
