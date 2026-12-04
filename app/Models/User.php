<?php

namespace App\Models;

use App\Jobs\RetryPasswordResetMail;
use App\Services\OwnerAuthority;
use Database\Factories\UserFactory;
use Illuminate\Contracts\Auth\MustVerifyEmail;
use Illuminate\Database\Eloquent\Attributes\Fillable;
use Illuminate\Database\Eloquent\Attributes\Hidden;
use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Foundation\Auth\User as Authenticatable;
use Illuminate\Notifications\Notifiable;
use Illuminate\Support\Carbon;
use Illuminate\Support\Facades\Bus;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Laravel\Fortify\Contracts\PasskeyUser;
use Laravel\Fortify\PasskeyAuthenticatable;
use Laravel\Fortify\TwoFactorAuthenticatable;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;

/**
 * @property int $id
 * @property string $name
 * @property string $email
 * @property Carbon|null $email_verified_at
 * @property string $password
 * @property string|null $two_factor_secret
 * @property string|null $two_factor_recovery_codes
 * @property Carbon|null $two_factor_confirmed_at
 * @property string|null $remember_token
 * @property string|null $security_stamp
 * @property string|null $email_change_generation
 * @property bool $payment_admin
 * @property bool $suspended
 * @property Carbon|null $created_at
 * @property Carbon|null $updated_at
 */
#[Fillable(['name', 'email', 'password'])]
#[Hidden(['password', 'two_factor_secret', 'two_factor_recovery_codes', 'remember_token', 'security_stamp', 'email_change_generation'])]
class User extends Authenticatable implements MustVerifyEmail, PasskeyUser
{
    /** @use HasFactory<UserFactory> */
    use HasFactory, Notifiable, PasskeyAuthenticatable, TwoFactorAuthenticatable;

    protected static function booted(): void
    {
        static::creating(function (self $user): void {
            $user->email_change_generation = (string) Str::uuid();
        });

        static::updating(function (self $user): void {
            if ($user->isDirty('email')) {
                $user->email_change_generation = (string) Str::uuid();
                $user->email_verified_at = null;
            }

            if ($user->hasCredentialChanges()) {
                $user->security_stamp = (string) Str::uuid();
                $user->setRememberToken(Str::random(60));
            }
        });

        static::updated(function (self $user): void {
            if ($user->wasChanged('security_stamp')) {
                $user->invalidatePasswordResetTokens();
            }
        });
    }

    /**
     * Serialize credential changes with other changes to this account. This also
     * keeps reset-token deletion in the same transaction as the credential write.
     *
     * @param  array<string, mixed>  $options
     */
    public function save(array $options = []): bool
    {
        if (! $this->exists || (! $this->hasCredentialChanges() && ! $this->isDirty(['email_verified_at', 'must_change_password']))) {
            return parent::save($options);
        }

        return $this->getConnection()->transaction(function () use ($options): bool {
            $authority = app(OwnerAuthority::class);
            $authority->lockRegistry();
            $current = static::query()->whereKey($this->getKey())->lockForUpdate()->first();

            if (! $current || $current->security_stamp !== $this->getRawOriginal('security_stamp')) {
                throw ValidationException::withMessages([
                    'email' => __('Your account security changed. Sign in again before retrying.'),
                ]);
            }

            $authority->protectUsableOwner($current, $this);

            return parent::save($options);
        }, 3);
    }

    public function delete()
    {
        return $this->getConnection()->transaction(function () {
            $authority = app(OwnerAuthority::class);
            $authority->lockRegistry();
            $current = static::query()->lockForUpdate()->whereKey($this->getKey())->firstOrFail();
            $authority->protectUsableOwner($current, null);

            return parent::delete();
        }, 3);
    }

    public function revokeAuthentication(): void
    {
        $this->forceFill(['security_stamp' => (string) Str::uuid()])->save();
    }

    public function sendPasswordResetNotification(#[\SensitiveParameter] $token): void
    {
        try {
            parent::sendPasswordResetNotification($token);
        } catch (TransportExceptionInterface $error) {
            // Return the same acknowledgement as for an unknown email, but only
            // after the recoverable delivery has been accepted by the private queue.
            Bus::dispatch((new RetryPasswordResetMail($this->id, $token, app()->getLocale()))
                ->onConnection('database')->delay(now()->addSeconds(30))->afterCommit());
            Log::warning('Password recovery mail queued for retry.', ['exception_type' => $error::class]);
        }
    }

    public function invalidatePasswordResetTokens(): void
    {
        $broker = (string) config('fortify.passwords', 'users');
        $table = (string) config("auth.passwords.{$broker}.table", 'password_reset_tokens');

        $this->getConnection()->table($table)
            ->whereIn('email', array_unique(array_filter([$this->getRawOriginal('email'), $this->email])))
            ->delete();
    }

    private function hasCredentialChanges(): bool
    {
        return $this->isDirty(['password', 'email', 'two_factor_confirmed_at', 'security_stamp', 'is_owner', 'payment_admin', 'suspended'])
            || (($this->two_factor_confirmed_at || $this->getRawOriginal('two_factor_confirmed_at'))
                && $this->isDirty(['two_factor_secret', 'two_factor_recovery_codes']));
    }

    /** @return array<string, string> */
    protected function casts(): array
    {
        return [
            'email_verified_at' => 'datetime',
            'password' => 'hashed',
            'must_change_password' => 'boolean',
            'payment_admin' => 'boolean',
            'is_owner' => 'boolean',
            'suspended' => 'boolean',
        ];
    }

    /**
     * Get the user's initials
     */
    public function initials(): string
    {
        $initials = Str::initials($this->name, true);

        return Str::length($initials) > 1
            ? Str::substr($initials, 0, 1).Str::substr($initials, -1)
            : $initials;
    }
}
