<?php

namespace App\Http\Middleware;

use App\Support\CanonicalOrigins;
use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class CanonicalHosts
{
    public function handle(Request $request, Closure $next): Response
    {
        $portal = CanonicalOrigins::portal();
        $studio = CanonicalOrigins::studio();
        $configuredStudio = config('studio.origin');
        if (! $portal || (filled($configuredStudio) && (! $studio || ($studio['host'] === $portal['host'] && $studio['origin'] !== $portal['origin'])))) {
            return $this->deny(503);
        }

        $authority = $request->header('Host', '');
        if (! preg_match('/\A[a-zA-Z0-9.-]+(?::[1-9][0-9]{0,4})?\z/D', $authority)) {
            return $this->deny(400);
        }

        $origin = $request->getSchemeAndHttpHost();
        if ($origin !== $portal['origin']) {
            return $this->deny(421);
        }

        return $next($request);
    }

    private function deny(int $status): Response
    {
        return response('', $status, [
            'Cache-Control' => 'private, no-store',
            'X-Content-Type-Options' => 'nosniff',
            'Referrer-Policy' => 'no-referrer',
            'Content-Security-Policy' => "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
        ]);
    }
}
