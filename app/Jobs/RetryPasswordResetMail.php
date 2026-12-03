<?php

namespace App\Jobs;

use App\Models\User;
use Illuminate\Auth\Notifications\ResetPassword;
use Illuminate\Auth\Passwords\PasswordBroker;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Password;
use RuntimeException;
use Symfony\Component\Mailer\Exception\TransportExceptionInterface;

class RetryPasswordResetMail implements ShouldBeEncrypted, ShouldQueue
{
    use Queueable;

    public int $tries = 4;

    public function __construct(
        public int $userId,
        #[\SensitiveParameter] private string $token,
        private string $locale,
    ) {}

    /** @return list<int> */
    public function backoff(): array
    {
        return [30, 120, 300];
    }

    public function handle(): void
    {
        $user = User::find($this->userId);
        $broker = Password::broker(config('fortify.passwords'));
        if (! $broker instanceof PasswordBroker) {
            throw new RuntimeException('Password reset broker does not support token verification.');
        }
        if (! $user || ! $broker->tokenExists($user, $this->token)) {
            return;
        }

        try {
            $user->notify((new ResetPassword($this->token))->locale($this->locale));
        } catch (TransportExceptionInterface) {
            // Queue backoff retries the original still-valid token. Do not persist
            // raw SMTP diagnostics, addresses or reset links in failed_jobs.
            throw new RuntimeException('Password recovery mail transport unavailable.');
        }
    }
}
