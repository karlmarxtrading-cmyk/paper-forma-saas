<?php

namespace App\Jobs;

use App\Models\User;
use Illuminate\Contracts\Queue\ShouldBeEncrypted;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Foundation\Queue\Queueable;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Str;
use Throwable;

class DeliverEmailChange implements ShouldBeEncrypted, ShouldQueue
{
    use Queueable;

    public int $tries = 5;

    public int $timeout = 60;

    public bool $failOnTimeout = true;

    public ?string $generation = null;

    public string $messageId = '';

    /** Compatibility with queued jobs created before the generation migration. */
    public ?string $stamp = null;

    public function __construct(
        public int $userId,
        public string $recipient,
        ?string $generation,
        public bool $verifyNewAddress,
    ) {
        $this->generation = $generation;
        $this->messageId = (string) Str::uuid();
    }

    /** @return list<int> */
    public function backoff(): array
    {
        return [30, 120, 300, 900];
    }

    public function handle(): void
    {
        $user = User::find($this->userId);

        // Account closure cancels both pending verification and old-address mail.
        if (! $user) {
            return;
        }

        if ($this->verifyNewAddress) {
            if ($user->email === $this->recipient
                && $user->email_change_generation === $this->generation
                && ! $user->hasVerifiedEmail()) {
                $user->sendEmailVerificationNotification();
            }

            return;
        }

        Mail::raw('Email pemulihan akun PaperForma Anda telah diubah. Hubungi dukungan jika Anda tidak meminta perubahan ini.',
            function ($message) {
                $message->to($this->recipient)->subject('Perubahan email PaperForma');

                if ($this->messageId !== '') {
                    $host = parse_url((string) config('app.url'), PHP_URL_HOST) ?: 'paperforma.invalid';
                    $message->getSymfonyMessage()->getHeaders()->addIdHeader('Message-ID', $this->messageId.'@'.$host);
                }
            });
    }

    public function failed(?Throwable $exception): void
    {
        // Do not copy recipients, tokens or transport exception text into logs.
        Log::error('Account email delivery exhausted its retry budget.', [
            'message_id' => $this->messageId,
            'kind' => $this->verifyNewAddress ? 'verification' : 'security-notice',
        ]);
    }
}
