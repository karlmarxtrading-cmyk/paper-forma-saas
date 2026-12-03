<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\IpUtils;
use Symfony\Component\HttpFoundation\Response;

/** Trust only an explicit ingress allowlist; never infer trust from a cloud host. */
class TrustedProxyHeaders
{
    public function handle(Request $request, Closure $next): Response
    {
        $headers = Request::HEADER_X_FORWARDED_FOR | Request::HEADER_X_FORWARDED_PROTO | Request::HEADER_X_FORWARDED_PORT;
        Request::setTrustedProxies([], $headers);
        $proxies = config('paperforma.trusted_proxies', []);
        $required = config('paperforma.require_trusted_proxy', false);
        if (! is_array($proxies) || ! is_bool($required)) {
            return $this->deny(503);
        }
        foreach ($proxies as $proxy) {
            if (! $this->validProxy($proxy)) {
                return $this->deny(503);
            }
        }

        $remote = (string) $request->server->get('REMOTE_ADDR', '');
        // Match Laravel's managed Cloud ingress contract only when its
        // server-controlled environment marker is present. A request header or
        // a hostname never opts into proxy trust, and explicit CIDRs win.
        if ($proxies === [] && laravel_cloud()) {
            if (! filter_var($remote, FILTER_VALIDATE_IP)) {
                return $this->deny(503);
            }
            $proxies = [$remote];
        }
        if ($required && $proxies === []) {
            return $this->deny(503);
        }
        $trusted = $proxies !== [] && IpUtils::checkIp($remote, $proxies);
        if ($required && ! $trusted) {
            return $this->deny(403);
        }

        $forwarded = ['Forwarded', 'X-Forwarded-For', 'X-Forwarded-Host', 'X-Forwarded-Port', 'X-Forwarded-Proto', 'X-Forwarded-Prefix'];
        foreach ($forwarded as $name) {
            // FastCGI ingress may explicitly clear an untrusted header to empty.
            if ($request->headers->has($name) && $request->header($name) === '') {
                $request->headers->remove($name);
            }
        }
        if (! $trusted) {
            foreach ($forwarded as $name) {
                if ($request->headers->has($name)) {
                    return $this->deny(400);
                }
            }

            return $next($request);
        }

        // Ingress must overwrite, rather than append, scheme/authority metadata.
        if ($request->headers->has('Forwarded') || $request->headers->has('X-Forwarded-Prefix')) {
            return $this->deny(400);
        }
        if ($request->headers->has('X-Forwarded-Host') && strtolower($request->header('X-Forwarded-Host')) !== strtolower($request->header('Host', ''))) {
            return $this->deny(400);
        }
        if ($request->headers->has('X-Forwarded-Proto') && ! in_array($request->header('X-Forwarded-Proto'), ['http', 'https'], true)) {
            return $this->deny(400);
        }
        if ($request->headers->has('X-Forwarded-Port')) {
            $port = $request->header('X-Forwarded-Port');
            if (! preg_match('/\A[1-9][0-9]{0,4}\z/D', $port) || (int) $port > 65535) {
                return $this->deny(400);
            }
        }
        if ($request->headers->has('X-Forwarded-For')) {
            $addresses = explode(',', $request->header('X-Forwarded-For'));
            if (count($addresses) > 16) {
                return $this->deny(400);
            }
            foreach ($addresses as $address) {
                if (! filter_var(trim($address), FILTER_VALIDATE_IP)) {
                    return $this->deny(400);
                }
            }
        }

        Request::setTrustedProxies($proxies, $headers);

        return $next($request);
    }

    private function validProxy(mixed $proxy): bool
    {
        if (! is_string($proxy)) {
            return false;
        }
        $parts = explode('/', $proxy);
        if (count($parts) > 2 || ! filter_var($parts[0], FILTER_VALIDATE_IP)) {
            return false;
        }
        if (count($parts) === 1) {
            return true;
        }
        $maximum = str_contains($parts[0], ':') ? 128 : 32;

        return ctype_digit($parts[1]) && (int) $parts[1] > 0 && (int) $parts[1] <= $maximum;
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
