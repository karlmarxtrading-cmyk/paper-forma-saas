<?php

namespace App\Http\Middleware;

use App\Models\User;
use App\Services\PaymentReviewAuthorization;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class RecentAdminFactor
{
    public function handle(Request $request, Closure $next): Response
    {
        $actor = $request->user();
        abort_unless($actor instanceof User, 403);
        if (! app(PaymentReviewAuthorization::class)->hasRecentFactor($request, $actor)) {
            return redirect()->route('pf.verify');
        }

        return $next($request);
    }
}
