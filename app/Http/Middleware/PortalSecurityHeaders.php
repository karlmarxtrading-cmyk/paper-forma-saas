<?php

namespace App\Http\Middleware;

use App\Support\CanonicalOrigins;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Vite;
use Symfony\Component\HttpFoundation\Response;

class PortalSecurityHeaders
{
    public function handle(Request $request, Closure $next): Response
    {
        $portal = CanonicalOrigins::portal();
        $isPortal = $portal && $request->getSchemeAndHttpHost() === $portal['origin'];
        if ($isPortal) {
            // Livewire and Vite read this nonce; Flux directives receive it explicitly.
            Vite::useCspNonce();
        }

        $response = $next($request);
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        $response->headers->set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
        if ($request->isSecure()) {
            $response->headers->set('Strict-Transport-Security', 'max-age=31536000');
        }
        if (! $isPortal) {
            return $response;
        }

        if ($request->routeIs('studio.asset', 'studio.shell') && $response->isSuccessful()) {
            $response->headers->set('Cache-Control', 'private, no-store, no-transform');
            $response->headers->set('X-Frame-Options', 'SAMEORIGIN');
            $response->setVary('Cookie', false);

            return $response;
        }

        $formAction = "'self'";
        if ($request->is('launch') && $request->isMethod('POST') && ($studio = CanonicalOrigins::studio())) {
            $formAction .= ' '.$studio['origin'];
        }
        $nonce = Vite::cspNonce();
        $response->headers->set('Content-Security-Policy', "default-src 'self'; script-src 'self' 'nonce-{$nonce}'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-src 'none'; worker-src 'none'; object-src 'none'; base-uri 'none'; form-action {$formAction}; frame-ancestors 'none'");
        $response->headers->set('X-Frame-Options', 'DENY');
        $response->headers->set('Cross-Origin-Opener-Policy', 'same-origin');
        if (! $response->headers->has('Referrer-Policy')) {
            $response->headers->set('Referrer-Policy', 'no-referrer');
        }
        // PHP responses can contain credentials and account-specific state.
        // Public versioned build assets remain the web server's static path.
        $response->headers->set('Cache-Control', 'private, no-store');

        return $response;
    }
}
