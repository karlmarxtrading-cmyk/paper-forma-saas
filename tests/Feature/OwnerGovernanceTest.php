<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\OwnerAuthority;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Tests\Concerns\InteractsWithPayments;
use Tests\TestCase;

class OwnerGovernanceTest extends TestCase
{
    use InteractsWithPayments, RefreshDatabase;

    public function test_new_owner_gets_no_premium_verification_or_factor_and_noop_keeps_stamp(): void
    {
        $authority = app(OwnerAuthority::class);
        $email = 'fixture@example.test';
        $hash = Hash::make(Str::random(40));
        $this->assertSame('created', $authority->grant($email, 'Fixture', null, $hash, (string) Str::uuid()));
        $user = User::whereEmail($email)->sole();
        $this->assertTrue($user->can('payment-admin'));
        $this->assertTrue($user->can('owner-decisions'));
        $this->assertNull($user->email_verified_at);
        $this->assertNull($user->two_factor_confirmed_at);
        $stamp = $user->security_stamp;
        $this->assertSame('noop', $authority->grant($email, 'Other', null, null, (string) Str::uuid()));
        $this->assertSame($stamp, $user->fresh()->security_stamp);
        $this->assertDatabaseCount('premium_access', 0);
        $this->assertDatabaseCount('owner_events', 2);
        $this->asPaymentUser($user)->get('/admin')->assertRedirect(route('verification.notice'));
    }

    public function test_explicit_existing_promotion_rotates_stamp_and_preserves_identity(): void
    {
        $user = User::factory()->create(['security_stamp' => (string) Str::uuid()]);
        $authority = app(OwnerAuthority::class);
        $attempt = fn ($id) => $authority->grant($user->email, 'Other', $id, null, (string) Str::uuid());
        $this->assertSame('conflict', $attempt(null));
        $this->assertSame('promoted', $attempt($user->id));
        $fresh = $user->fresh();
        $this->assertNotSame($user->security_stamp, $fresh->security_stamp);
        foreach (['password', 'name', 'email', 'email_verified_at', 'two_factor_secret'] as $key) {
            $this->assertSame($user->getRawOriginal($key), $fresh->getRawOriginal($key));
        }
        $this->asPaymentUser($fresh)->get('/admin')->assertForbidden();
    }

    public function test_admin_cannot_change_roles_and_owner_can_grant_and_revoke(): void
    {
        $target = User::factory()->create();
        $admin = $this->paymentAdmin();
        $data = ['user_id' => $target->id, 'reason' => 'Synthetic administrative approval', 'permission' => 'grant', 'confirm' => '1'];
        $this->asPaymentAdmin($admin)->post('/admin/decisions', $data)->assertForbidden();
        $owner = $this->paymentAdmin(['is_owner' => true, 'payment_admin' => false]);
        $this->asPaymentAdmin($owner);
        foreach (['/admin', '/admin/users', '/admin/audit', '/admin/decisions', '/admin/payments', '/admin/entitlements'] as $url) {
            $this->get($url)->assertOk();
        }
        $this->post('/admin/decisions', $data)->assertRedirect();
        $this->assertTrue($target->fresh()->payment_admin);
        $this->post('/admin/decisions', array_merge($data, ['permission' => 'revoke']))->assertRedirect();
        $this->assertFalse($target->fresh()->payment_admin);
        $this->post('/admin/decisions', array_merge($data, ['user_id' => $owner->id]))->assertForbidden();
        $this->assertDatabaseCount('owner_events', 2);
        $this->assertDatabaseCount('access_grants', 0);
    }

    public function test_last_verified_owner_is_protected_until_another_is_usable(): void
    {
        $owner = $this->paymentAdmin(['is_owner' => true]);
        foreach (['suspended' => true, 'is_owner' => false, 'two_factor_confirmed_at' => null, 'email' => 'other@example.test'] as $field => $value) {
            try {
                $owner->fresh()->forceFill([$field => $value])->save();
                $this->fail('Expected last-owner protection');
            } catch (ValidationException $e) {
                $this->assertArrayHasKey('owner', $e->errors());
            }
        }
        $this->paymentAdmin(['is_owner' => true]);
        $this->assertTrue($owner->fresh()->delete());
    }
}
