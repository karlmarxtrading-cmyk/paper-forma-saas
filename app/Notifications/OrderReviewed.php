<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;
use Illuminate\Support\Facades\Log;
use Illuminate\Support\Str;
use Symfony\Component\Mime\Email;
use Throwable;

class OrderReviewed extends Notification implements ShouldQueue
{
    use Queueable;

    public int $tries = 5;

    public int $timeout = 60;

    /** @return list<int> */
    public function backoff(): array
    {
        return [30, 120, 300, 900];
    }

    public function __construct(public string $orderId, public string $status)
    {
        // Stored with the database queue payload, including failed-job replay.
        $this->id = (string) Str::uuid();
    }

    /** @return list<string> */
    public function via(object $user): array
    {
        return ['mail'];
    }

    public function toMail(object $user): MailMessage
    {
        return (new MailMessage)->subject('Status pembayaran PaperForma')
            ->line("Pesanan {$this->orderId} kini berstatus {$this->status}.")
            ->action('Lihat rincian pesanan', route('pf.order', $this->orderId))
            ->withSymfonyMessage(function (Email $message): void {
                $host = parse_url((string) config('app.url'), PHP_URL_HOST) ?: 'paperforma.invalid';
                $message->getHeaders()->addIdHeader('Message-ID', $this->id.'@'.$host);
            });
    }

    public function failed(?Throwable $exception): void
    {
        // Recipients, message bodies and transport exception text are not logged.
        Log::error('Payment notification exhausted its retry budget.', [
            'notification_id' => $this->id,
            'status' => $this->status,
        ]);
    }
}
