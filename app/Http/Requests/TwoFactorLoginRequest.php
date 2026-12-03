<?php

namespace App\Http\Requests;

use App\Models\User;
use Illuminate\Http\Exceptions\HttpResponseException;
use Laravel\Fortify\Http\Requests\TwoFactorLoginRequest as BaseRequest;

class TwoFactorLoginRequest extends BaseRequest
{
    public function hasChallengedUser(): bool
    {
        if (! parent::hasChallengedUser()) {
            return false;
        }

        $this->challengedUser();

        return true;
    }

    public function challengedUser(): User
    {
        $user = parent::challengedUser();
        $session = $this->session();

        // Bind the password-authenticated step to the exact user snapshot that
        // Fortify will verify and log in. An earlier middleware-only check would
        // allow a credential change before Fortify fetches a fresh model.
        if (! $user instanceof User || $user->suspended || ! $session->exists('login.security_stamp')
            || $session->get('login.security_stamp') !== $user->security_stamp) {
            $session->invalidate();
            $session->regenerateToken();
            $session->flash('status', __('Your account security changed. Sign in again to continue.'));

            throw new HttpResponseException(redirect()->route('login'));
        }

        return $user;
    }
}
