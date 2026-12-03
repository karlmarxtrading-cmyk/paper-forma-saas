<?php

namespace App\Actions\Passkeys;

use App\Models\User;
use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Support\Facades\DB;
use Laravel\Passkeys\Actions\DeletePasskey as BaseDeletePasskey;
use Laravel\Passkeys\Passkey;

class DeletePasskey extends BaseDeletePasskey
{
    public function __invoke(Authenticatable $user, Passkey $passkey): void
    {
        abort_unless($user instanceof User, 403);

        DB::transaction(function () use ($user, $passkey): void {
            $current = User::query()->whereKey($user->getAuthIdentifier())->lockForUpdate()->firstOrFail();
            abort_unless($current->security_stamp === $user->security_stamp, 403);
            $credential = $passkey->newQuery()->whereKey($passkey->getKey())
                ->where('user_id', $current->getKey())->lockForUpdate()->firstOrFail();

            parent::__invoke($current, $credential);
        });
    }
}
