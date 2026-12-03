<?php

namespace App\Http\Controllers;

use Illuminate\Http\Request;
use Illuminate\Support\Facades\Log;
use Laravel\Fortify\Http\Controllers\EmailVerificationNotificationController as FortifyController;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;

class VerificationMailController extends FortifyController
{
    public function store(Request $request)
    {
        try {
            return parent::store($request);
        } catch (TransportExceptionInterface $error) {
            Log::warning('Verification email resubmission failed.', ['exception_type' => $error::class]);

            return $request->wantsJson()
                ? response()->json(['message' => __('The email service could not send the link. Please try again later.')], 503)
                : redirect()->route('verification.notice')->with('status', 'verification-unavailable');
        }
    }
}
