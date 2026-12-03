<?php

namespace App\Services;

use App\Models\User;
use Illuminate\Http\Request;

class PaymentReviewAuthorization
{
    public function canEnterAdmin(User $actor): bool
    {
        return $actor->can('payment-admin')
            && ! $actor->suspended
            && $actor->hasVerifiedEmail()
            && $actor->two_factor_confirmed_at !== null
            && filled($actor->two_factor_secret);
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

    public function assertPassword(Request $request): void
    {
        $confirmedAt = $request->session()->get('auth.password_confirmed_at');
        $now = now()->getTimestamp();

        abort_unless(
            is_int($confirmedAt)
                && $confirmedAt <= $now
                && $confirmedAt > $now - (int) config('auth.password_timeout', 10800),
            403,
            'Konfirmasikan password kembali sebelum memeriksa pembayaran.',
        );
    }

    public function recordFactor(Request $request, User $actor): void
    {
        $request->session()->put('payment_admin_verified', [
            'user_id' => (int) $actor->id,
            'verified_at' => now()->getTimestamp(),
            'security_stamp' => $actor->security_stamp,
            'factor' => $this->factorFingerprint($actor),
        ]);
    }

    public function hasRecentFactor(Request $request, User $actor): bool
    {
        $proof = $request->session()->get('payment_admin_verified');
        $now = now()->getTimestamp();

        return is_array($proof)
            && ($proof['user_id'] ?? null) === (int) $actor->id
            && is_int($proof['verified_at'] ?? null)
            && $proof['verified_at'] <= $now
            && $proof['verified_at'] > $now - 600
            && array_key_exists('security_stamp', $proof)
            && $proof['security_stamp'] === $actor->security_stamp
            && is_string($proof['factor'] ?? null)
            && hash_equals($this->factorFingerprint($actor), $proof['factor']);
    }

    public function assertReview(Request $request, User $actor): void
    {
        $this->assertActor($request, $actor);
        $this->assertPassword($request);
        abort_unless($this->hasRecentFactor($request, $actor), 403,
            'Verifikasi kode autentikator kembali sebelum memeriksa pembayaran.');
    }

    private function factorFingerprint(User $actor): string
    {
        return hash('sha256', $actor->two_factor_secret."\0".$actor->getRawOriginal('two_factor_confirmed_at'));
    }
}
