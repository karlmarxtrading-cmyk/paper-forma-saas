<?php

namespace App\Http\Responses;

use App\Support\AccountDestination;
use Laravel\Fortify\Http\Responses\TwoFactorLoginResponse as FortifyResponse;
use Symfony\Component\HttpFoundation\Response;

class TwoFactorLoginResponse extends FortifyResponse
{
    public function toResponse($request): Response
    {
        return $request->wantsJson() ? parent::toResponse($request) : redirect(AccountDestination::afterLogin($request));
    }
}
