<?php

namespace App\Http\Responses;

use Laravel\Fortify\Http\Responses\VerifyEmailResponse;
use Symfony\Component\HttpFoundation\Response;

class VerifiedAccountResponse extends VerifyEmailResponse
{
    public function __construct(private readonly bool $showConfirmation = true) {}

    public function toResponse($request): Response
    {
        // Verification completes on the account page, where a new owner can enroll MFA.
        $request->session()->forget('url.intended');

        return $request->wantsJson()
            ? parent::toResponse($request)
            : redirect()->route('dashboard', $this->showConfirmation ? ['verified' => 1] : []);
    }
}
