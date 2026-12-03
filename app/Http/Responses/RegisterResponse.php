<?php

namespace App\Http\Responses;

use Laravel\Fortify\Http\Responses\RegisterResponse as FortifyResponse;
use Symfony\Component\HttpFoundation\Response;

class RegisterResponse extends FortifyResponse
{
    public function toResponse($request): Response
    {
        $request->session()->forget('url.intended');

        return $request->wantsJson() ? parent::toResponse($request) : redirect()->route('dashboard');
    }
}
