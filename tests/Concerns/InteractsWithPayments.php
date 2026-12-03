<?php

namespace Tests\Concerns;

use App\Models\User;
use App\Services\PaymentReviewAuthorization;
use Illuminate\Http\Request;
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
        $this->asPaymentUser($admin)->withSession(['auth.password_confirmed_at' => now()->timestamp]);
        // Controlled feature-test proof. The challenge endpoint has separate tests;
        // the MySQL HTTP harness uses actual login, password and TOTP endpoints.
        $request = Request::create('/admin/payments', 'GET');
        $request->setLaravelSession(app('session')->driver());
        $request->setUserResolver(fn () => $admin);
        app(PaymentReviewAuthorization::class)->recordFactor($request, $admin);

        return $this;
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
            'reason' => 'Statement matched in isolated fixture',
            'statement_ref' => $reference,
            'settlement_account' => config("paperforma.methods.$method.settlement_account"),
        ];
    }
}
