<?php

namespace App\Actions\Fortify;

use Illuminate\Auth\Events\Registered;
use Illuminate\Auth\Listeners\SendEmailVerificationNotification;
use Illuminate\Contracts\Events\ShouldHandleEventsAfterCommit;
use Illuminate\Support\Facades\Log;
use Throwable;

class SendRegistrationVerification extends SendEmailVerificationNotification implements ShouldHandleEventsAfterCommit
{
    public function handle(Registered $event): void
    {
        try {
            parent::handle($event);
        } catch (Throwable $error) {
            $request = request();
            if (! $request->routeIs('register.store') || ! $request->hasSession()) {
                throw $error;
            }

            // The account exists. Let Fortify finish login and rotate the session.
            // Keep SMTP diagnostics, verification URLs and addresses out of logs.
            Log::warning('Registration verification email submission failed.', [
                'exception_type' => $error::class,
            ]);
            $request->session()->flash('account_mail_status', 'verification-unavailable');
        }
    }
}
