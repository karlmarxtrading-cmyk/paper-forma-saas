<?php

namespace App\Http\Responses;

use Laravel\Fortify\Http\Responses\LogoutResponse as FortifyResponse;
use Symfony\Component\HttpFoundation\Response;

class LogoutResponse extends FortifyResponse
{
    public function toResponse($request): Response
    {
        return $request->wantsJson() ? parent::toResponse($request) : redirect(app()->getLocale() === 'en' ? '/en' : '/');
    }
}
