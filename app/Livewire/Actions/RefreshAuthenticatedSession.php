<?php

namespace App\Livewire\Actions;

use App\Models\User;
use Illuminate\Support\Facades\Auth;

class RefreshAuthenticatedSession
{
    /**
     * Reissue only the password-confirmed session that completed an MFA change.
     * Use the mutation's stamp, never a later stamp fetched from the database.
     */
    public function __invoke(User $user): void
    {
        abort_unless(Auth::id() === $user->getKey(), 403);

        $session = request()->session();
        $session->migrate(true);
        // This AJAX response keeps the current document. Preserve its CSRF token
        // so the next Livewire request can use the newly issued session ID.
        $session->put('security_stamp', $user->security_stamp);
        $session->forget('payment_admin_verified');
    }
}
