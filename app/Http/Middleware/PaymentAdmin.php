<?php

namespace App\Http\Middleware;

use App\Models\User;
use App\Services\PaymentReviewAuthorization;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class PaymentAdmin
{
    public function handle(Request $request, Closure $next): Response
    {
        $user = $request->user();
        abort_unless($user !== null, 403);
        $fresh = User::query()->find($user->id);
        abort_unless($fresh !== null, 403);
        app(PaymentReviewAuthorization::class)->assertActor($request, $fresh);
        $request->setUserResolver(fn () => $fresh);

        return $next($request);
    }
}
