<?php

namespace App\Http\Middleware;

use Illuminate\Foundation\Http\Middleware\PreventRequestForgery;
use Illuminate\Http\Request;

class RequirePortalCsrfToken extends PreventRequestForgery
{
    /**
     * Portal mutations require the session token even for same-origin requests.
     * Keep the framework's token validation and XSRF cookie handling unchanged.
     *
     * @param  Request  $request
     */
    protected function hasValidOrigin($request): bool
    {
        return false;
    }
}
