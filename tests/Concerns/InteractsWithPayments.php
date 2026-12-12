<?php

namespace Tests\Concerns;

use App\Models\User;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;

trait InteractsWithPayments
{
    protected function paymentAdmin(array $attributes = []): User
    {
        return User::factory()->create(array_merge([
            'payment_admin' => true,
            'two_factor_confirmed_at' => now(),
            'two_factor_secret' => encrypt('TESTSECRET'),
        ], $attributes));
    }

    protected function asPaymentUser(User $user): static
    {
        $this->actingAs($user)->withSession([
            'security_stamp' => $user->security_stamp,
            'auth.password_confirmed_at' => null,
            'payment_admin_verified' => null,
        ]);

        return $this;
    }

    protected function asPaymentAdmin(User $admin): static
    {
        return $this->asPaymentUser($admin);
    }

    protected function pendingPayment(User $owner, string $method = 'bca-malvin'): string
    {
        $key = (string) Str::uuid();
        $this->asPaymentUser($owner)->post('/orders', [
            'method' => $method, 'request_key' => $key,
        ])->assertRedirect();
        $id = DB::table('payment_orders')->where('request_key', $key)->value('id');
        $this->post("/orders/$id/claim", ['transfer_date' => now('UTC')->toDateString(), 'sender' => 'Fixture'])
            ->assertRedirect();

        return $id;
    }

    protected function approval(string $reference = 'BANK-ONE', string $method = 'bca-malvin'): array
    {
        return [
            'status' => 'APPROVED',
            'bank_verified' => true,
            'credited_currency' => config("paperforma.methods.$method.currency"),
            'credited_amount' => (string) (config("paperforma.methods.$method.amount") / 100),
            'credited_date' => now('UTC')->toDateString(),
            'reason' => 'Statement matched in isolated fixture',
            'statement_ref' => $reference,
            'settlement_account' => config("paperforma.methods.$method.settlement_account"),
        ];
    }
}
