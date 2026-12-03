<?php

namespace App\Http\Responses;

use Illuminate\Validation\ValidationException;
use Laravel\Fortify\Contracts\FailedPasswordResetResponse as ResponseContract;
use Symfony\Component\HttpFoundation\Response;

class FailedPasswordResetResponse implements ResponseContract
{
    public const MESSAGE = 'This password reset link is invalid or has expired.';

    public function toResponse($request): Response
    {
        // Submission of a guessed reset link must not reintroduce the address
        // enumeration that the request-link response prevents.
        throw ValidationException::withMessages(['email' => __(self::MESSAGE)]);
    }
}
