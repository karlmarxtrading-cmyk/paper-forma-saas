<?php

use App\Http\Middleware\CanonicalHosts;
use App\Http\Middleware\PortalLocale;
use App\Http\Middleware\PortalSecurityHeaders;
use App\Http\Middleware\RequirePortalCsrfToken;
use App\Http\Middleware\TrustedProxyHeaders;
use App\Http\Middleware\ValidateSecurityStamp;
use Illuminate\Foundation\Application;
use Illuminate\Foundation\Configuration\Exceptions;
use Illuminate\Foundation\Configuration\Middleware;
use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Http\Middleware\TrustProxies;
use Illuminate\Http\Request;
use Symfony\Component\HttpFoundation\Response;

return Application::configure(basePath: dirname(__DIR__))
    ->withRouting(
        web: __DIR__.'/../routes/web.php',
        commands: __DIR__.'/../routes/console.php',
        health: '/up',
    )
    ->withMiddleware(function (Middleware $middleware): void {
        $middleware->replace(TrustProxies::class, [
            TrustedProxyHeaders::class,
            CanonicalHosts::class,
            PortalSecurityHeaders::class,
        ]);
        $middleware->web(
            append: [PortalLocale::class, ValidateSecurityStamp::class],
            replace: [PreventRequestForgery::class => RequirePortalCsrfToken::class],
        );
        $middleware->trimStrings(except: ['ticket', 'statement_ref']);
    })
    ->withExceptions(function (Exceptions $exceptions): void {
        $exceptions->respond(function (Response $response) {
            if ($response->getStatusCode() === 409 && request()->is('admin/payments/*') && ! request()->expectsJson()) {
                $response->setContent(view('paperforma.review-conflict', ['exception' => $response->exception ?? null])->render());
            }
            if ($response->getStatusCode() === 404 && request()->is('studio/*')) {
                $response->setContent('');
                $response->headers->set('Content-Type', 'text/plain');
            }
            if (request()->is('studio', 'studio/*', 'workspace/*', 'launch', 'admin/*')) {
                $response->headers->set('Cache-Control', 'private, no-store, no-transform');
            }

            return $response;
        });
        $exceptions->dontFlash(['code', 'admin_code', 'recovery_code', 'token', 'ticket', 'statement_ref']);
        $exceptions->shouldRenderJsonWhen(
            fn (Request $request) => $request->is('api/*') || $request->expectsJson(),
        );
    })->create();
