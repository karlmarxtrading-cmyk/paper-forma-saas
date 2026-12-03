<?php

namespace App\Actions\Passkeys;

use App\Models\User;
use Illuminate\Contracts\Auth\Authenticatable;
use Illuminate\Support\Facades\DB;
use Laravel\Passkeys\Actions\StorePasskey as BaseStorePasskey;
use Laravel\Passkeys\Passkey;
use Webauthn\PublicKeyCredential;
use Webauthn\PublicKeyCredentialCreationOptions;

class StorePasskey extends BaseStorePasskey
{
    public function __invoke(
        Authenticatable $user,
        string $name,
        PublicKeyCredential $credential,
        PublicKeyCredentialCreationOptions $options,
    ): Passkey {
        abort_unless($user instanceof User, 403);

        return DB::transaction(function () use ($user, $name, $credential, $options): Passkey {
            $current = User::query()->whereKey($user->getAuthIdentifier())->lockForUpdate()->firstOrFail();
            abort_unless($current->security_stamp === $user->security_stamp, 403);

            return parent::__invoke($current, $name, $credential, $options);
        });
    }
}
