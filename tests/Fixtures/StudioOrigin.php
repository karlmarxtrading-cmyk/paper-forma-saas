<?php

namespace Tests\Fixtures;

use App\Services\StudioAccess;
use App\Support\CanonicalOrigins;
use Closure;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\RateLimiter;
use Symfony\Component\HttpFoundation\Cookie;
use Symfony\Component\HttpFoundation\Response;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;

class StudioOrigin
{
    public function handle(Request $request, Closure $next): Response
    {
        $studio = CanonicalOrigins::studio();
        if (! $studio || $request->getHost() !== $studio['host']) {
            return $next($request);
        }

        $access = app(StudioAccess::class);
        if (! $access->enabled() || $request->getSchemeAndHttpHost() !== $studio['origin']) {
            return $this->privateResponse(response('', 503));
        }

        try {
            // Even an empty query delimiter is outside the private asset contract.
            abort_if(str_contains($request->getRequestUri(), '?'), 404);
            if ($request->getPathInfo() === '/_access/exchange') {
                abort_unless($request->isMethod('POST'), 405);
                abort_unless($request->header('Origin') === CanonicalOrigins::portal()['origin'], 403);
                abort_if($request->header('Sec-Fetch-Site') === 'cross-site', 403);
                abort_if((int) $request->header('Content-Length', '0') > 2048, 413);
                $key = 'studio-exchange:'.hash('sha256', (string) $request->ip());
                abort_if(RateLimiter::tooManyAttempts($key, 30), 429);
                RateLimiter::hit($key, 60);
                $ticket = $request->request->all()['ticket'] ?? null;
                abort_unless(is_string($ticket), 403);
                $token = $access->exchange($ticket);
                $response = redirect()->away($studio['origin'].'/', 303);
                $response->headers->setCookie(Cookie::create('__Host-pf_studio', $token, 0, '/', null, true, true, false, 'strict'));
            } else {
                abort_unless(in_array($request->method(), ['GET', 'HEAD'], true), 405);
                $cookie = $request->cookies->all()['__Host-pf_studio'] ?? null;
                abort_unless(is_string($cookie), 403);
                $access->authorizeAsset($cookie);
                // Paid entry requires a network check. The render worker is a dedicated worker.
                abort_if(in_array($request->getPathInfo(), ['/sw.js', '/offline-inventory.json'], true)
                    || $request->header('Service-Worker') === 'script'
                    || $request->header('Sec-Fetch-Dest') === 'serviceworker', 404);
                $interfaceAsset = match ($request->getPathInfo()) {
                    '/_access/interaction.js' => 'interaction-guard-v2.js',
                    '/_access/reading.js' => 'studio-reading.js',
                    default => null,
                };
                $response = $interfaceAsset
                    ? response()->file(public_path('portal/'.$interfaceAsset), ['Content-Type' => 'text/javascript; charset=utf-8'])
                    : $this->asset($request->getPathInfo());
            }
        } catch (HttpExceptionInterface $error) {
            $response = $error->getStatusCode() === 403 && $request->header('Sec-Fetch-Mode') === 'navigate'
                ? response()->view('paperforma.relaunch', [], 403)
                : response('', $error->getStatusCode());
        }

        if ($response->getStatusCode() === 403 && $request->header('Sec-Fetch-Mode') === 'navigate') {
            $guard = file_get_contents(public_path('portal/interaction-guard-v2.js'));
            $content = $response->getContent();
            if (! is_string($guard) || ! is_string($content)) {
                throw new \RuntimeException('Cannot render access renewal.');
            }
            $response->setContent(str_replace('</html>', '<script>'.$guard.'</script></html>', $content));
            $digest = base64_encode(hash('sha256', $guard, true));
            $response->headers->set('Content-Security-Policy', "default-src 'none'; script-src 'sha256-{$digest}'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'");
        }

        return $this->privateResponse($response);
    }

    private function privateResponse(Response $response): Response
    {
        $response->headers->set('Cache-Control', 'private, no-store');
        $response->headers->set('Referrer-Policy', 'no-referrer');
        $response->headers->set('X-Content-Type-Options', 'nosniff');
        if (! $response->headers->has('Content-Security-Policy')) {
            $response->headers->set('Content-Security-Policy', "default-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
        }

        return $response;
    }

    private function asset(string $path): Response
    {
        // No alternate encodings or filesystem normalization can widen the map.
        abort_if(preg_match('~[%\\\\\x00-\x20]|//|(?:^|/)\.{1,2}(?:/|$)~', $path) !== 0, 404);
        $files = config('studio_assets');
        $name = $path === '/' ? '/index.html' : $path;
        if (! isset($files[$name]) && isset($files[$name.'.html'])) {
            $name .= '.html';
        }
        abort_unless(isset($files[$name]), 404);

        $root = realpath(base_path('tests/Fixtures/LegacyStudio'));
        $candidate = base_path('tests/Fixtures/LegacyStudio'.$name);
        $resolved = realpath($candidate);
        abort_unless($root && $resolved && str_starts_with($resolved, $root.DIRECTORY_SEPARATOR) && is_file($resolved), 404);
        $part = base_path('tests/Fixtures/LegacyStudio');
        abort_if(is_link(base_path('private')), 404);
        abort_if(is_link($part), 404);
        foreach (explode('/', ltrim($name, '/')) as $segment) {
            $part .= DIRECTORY_SEPARATOR.$segment;
            abort_if(is_link($part), 404);
        }

        $headers = config('studio_headers.common');
        if (str_starts_with($name, '/src/render/mermaid-frame')) {
            $headers['Content-Security-Policy'] = config('studio_headers.frame');
        }
        $headers['Content-Type'] = $files[$name];

        if (str_starts_with($files[$name], 'text/html')) {
            // Preserve the qualified source on disk. Only served HTML gets the private guard.
            $html = file_get_contents($resolved);
            if (! is_string($html)) {
                throw new \RuntimeException('Cannot read authorized document.');
            }
            $script = '<script defer src="/_access/interaction.js"></script>';
            if ($name === '/index.html') {
                $script .= '<script defer src="/_access/reading.js"></script>';
            }
            $body = preg_replace('~</head>~i', $script.'</head>', $html, 1, $count);

            return response($count ? $body : $html.$script, 200, $headers);
        }

        return response()->file($resolved, $headers);
    }
}
