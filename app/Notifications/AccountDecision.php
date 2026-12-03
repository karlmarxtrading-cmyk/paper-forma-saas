<?php

namespace App\Notifications;

use Illuminate\Bus\Queueable;
use Illuminate\Contracts\Queue\ShouldQueue;
use Illuminate\Notifications\Messages\MailMessage;
use Illuminate\Notifications\Notification;

class AccountDecision extends Notification implements ShouldQueue
{
    use Queueable;

    public function __construct(public string $decision) {}

    /** @return list<string> */
    public function via(object $notifiable): array
    {
        return ['mail'];
    }

    public function toMail(object $notifiable): MailMessage
    {
        $message = match ($this->decision) {
            'suspend' => __('Your account has been suspended and Premium has been revoked.'),
            'unsuspend' => __('Your account is active again with Free access.'),
            default => __('Your Premium access has been revoked.'),
        };

        return (new MailMessage)->subject('PaperForma')->line($message)->action(__('Bantuan'), url('/support'));
    }
}
