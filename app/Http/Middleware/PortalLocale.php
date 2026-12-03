<?php

namespace App\Http\Middleware;

use Closure;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

class PortalLocale
{
    public function handle(Request $request, Closure $next): Response
    {
        $requested = $request->query('lang');
        $locale = match ($request->getPathInfo()) {
            '/' => 'id',
            '/en' => 'en',
            default => in_array($requested, ['id', 'en'], true) ? $requested : $request->session()->get('pf_locale', 'id'),
        };
        app()->setLocale($locale);
        $request->session()->put('pf_locale', $locale);

        return $next($request);
    }
}
