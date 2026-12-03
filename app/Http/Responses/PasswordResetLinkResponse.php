<?php

namespace App\Http\Responses;

use Illuminate\Support\Facades\Password;
use Laravel\Fortify\Contracts\FailedPasswordResetLinkRequestResponse;
use Laravel\Fortify\Contracts\SuccessfulPasswordResetLinkRequestResponse;
use Symfony\Component\HttpFoundation\Response;

class PasswordResetLinkResponse implements FailedPasswordResetLinkRequestResponse, SuccessfulPasswordResetLinkRequestResponse
{
    public const MESSAGE = 'If this address is eligible for account recovery, check its inbox for password reset instructions. You can try again in one minute.';

    public function __construct(private string $status) {}

    public function toResponse($request): Response
    {
        if (! in_array($this->status, [Password::RESET_LINK_SENT, Password::INVALID_USER, Password::RESET_THROTTLED], true)) {
            throw new \RuntimeException('Password recovery could not be processed.');
        }

        // Broker refusal for an unknown address or recent request is deliberately
        // indistinguishable from an accepted request. A transport failure must
        // be accepted by the encrypted retry queue before returning here.
        return $request->wantsJson()
            ? response()->json(['message' => __(self::MESSAGE)])
            : redirect()->route('password.request')->with('status', __(self::MESSAGE));
    }
}
