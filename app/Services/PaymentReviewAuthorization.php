<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Http\Request;

class PaymentReviewAuthorization
{
    public function canEnterAdmin(User $actor): bool
    {
        return $actor->can('payment-admin') && ! $actor->must_change_password;
    }

    public function assertActor(Request $request, User $actor): void
    {
        abort_unless(
            $request->hasSession()
                && $request->user()
                && (int) $request->user()->id === (int) $actor->id
                && $this->canEnterAdmin($actor)
                && $request->session()->get('security_stamp') === $actor->security_stamp,
            403,
        );
    }

    public function assertReview(Request $request, User $actor): void
    {
        $this->assertActor($request, $actor);
    }
}
