<?php

namespace Tests\Feature\Settings;

use App\Jobs\DeliverEmailChange;
use App\Models\User;
use Illuminate\Auth\Notifications\VerifyEmail;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Mail;
use Illuminate\Support\Facades\Notification;
use Illuminate\Support\Facades\Password;
use Illuminate\Support\Facades\Queue;
use Livewire\Features\SupportTesting\Testable;
use Livewire\Livewire;
use PHPUnit\Framework\Attributes\DataProvider;
use RuntimeException;
use Tests\TestCase;

class EmailChangeTest extends TestCase
{
    use RefreshDatabase;

    private function change(string $password): Testable
    {
        return Livewire::test('pages::settings.profile')->set('email', 'changed@example.test')
            ->call('updateProfileInformation', $password);
    }

    public function test_limit_survives_session_rotation_and_expires(): void
    {
        $user = User::factory()->create();
        $before = $user->only('email', 'email_verified_at', 'security_stamp', 'email_change_generation');
        $this->actingAs($user);
        for ($i = 0; $i < 5; $i++) {
            $this->change('incorrect')->assertHasErrors('current_password');
        }
        session()->regenerate();
        $this->change('password')->assertHasErrors('current_password');
        $this->assertEquals($before, $user->fresh()->only(array_keys($before)));
        $this->assertDatabaseCount('jobs', 0);
        $this->travel(61)->seconds();
        $this->change('password')->assertRedirect(route('login'));
        $this->assertDatabaseCount('jobs', 2);
    }

    public function test_admin_requires_second_factor(): void
    {
        $user = User::factory()->create(['payment_admin' => true]);
        $this->actingAs($user);
        $this->change('password')->assertHasErrors('admin_code');
        $this->assertSame($user->email, $user->fresh()->email);
        $this->assertDatabaseCount('jobs', 0);
    }

    /** @return array<string, array{int}> */
    public static function enqueueFailures(): array
    {
        return ['first job' => [1], 'second job' => [2]];
    }

    #[DataProvider('enqueueFailures')]
    public function test_enqueue_failure_reverts_jobs_identity_and_reset_token(int $failureAt): void
    {
        $user = User::factory()->create();
        $token = Password::broker()->createToken($user);
        $before = $user->only('email', 'email_verified_at', 'security_stamp', 'remember_token', 'email_change_generation');
        $this->actingAs($user);
        $inserts = 0;
        DB::listen(function ($query) use (&$inserts, $failureAt): void {
            if (preg_match('/insert into [`"]jobs[`"]/i', $query->sql) && ++$inserts === $failureAt) {
                throw new RuntimeException('fixture enqueue failure');
            }
        });
        $this->withoutExceptionHandling();
        try {
            $this->change('password');
            $this->fail('Expected queue failure');
        } catch (RuntimeException $failure) {
            $this->assertSame('fixture enqueue failure', $failure->getMessage());
        }
        $this->assertEquals($before, $user->fresh()->only(array_keys($before)));
        $this->assertTrue(Password::broker()->tokenExists($user->fresh(), $token));
        $this->assertDatabaseCount('jobs', 0);
    }

    public function test_committed_jobs_are_encrypted_and_can_be_dequeued(): void
    {
        $user = User::factory()->create(['email' => 'old-address@example.test']);
        $this->actingAs($user);
        $this->change('password')->assertRedirect(route('login'));
        $payloads = DB::table('jobs')->pluck('payload')->implode('\n');
        $this->assertStringNotContainsString('old-address@example.test', $payloads);
        $this->assertStringNotContainsString('changed@example.test', $payloads);

        Mail::shouldReceive('raw')->once()->andReturnNull();
        Notification::fake();
        for ($i = 0; $i < 2; $i++) {
            $job = Queue::connection('database')->pop();
            $this->assertNotNull($job);
            $job->fire();
            $job->delete();
        }
        Notification::assertSentTo($user->fresh(), VerifyEmail::class);
        $this->assertDatabaseCount('jobs', 0);
    }

    public function test_password_and_mfa_changes_do_not_suppress_current_email_verification(): void
    {
        Notification::fake();
        $user = User::factory()->unverified()->create();
        $user->update(['email' => 'new@example.test']);
        $generation = $user->email_change_generation;
        $stamp = $user->security_stamp;
        $job = new DeliverEmailChange($user->id, $user->email, $generation, true);
        $user->update(['password' => 'new-password']);
        $user->forceFill(['two_factor_secret' => encrypt('secret'), 'two_factor_confirmed_at' => now()])->save();
        $this->assertNotSame($stamp, $user->security_stamp);
        $this->assertSame($generation, $user->email_change_generation);
        $job->handle();
        Notification::assertSentTo($user, VerifyEmail::class);
    }

    public function test_second_email_change_and_address_reuse_suppress_stale_verification(): void
    {
        Notification::fake();
        $user = User::factory()->unverified()->create(['email' => 'first@example.test']);
        $user->update(['email' => 'second@example.test']);
        $old = new DeliverEmailChange($user->id, $user->email, $user->email_change_generation, true);
        $user->update(['email' => 'third@example.test']);
        $old->handle();
        $user->update(['email' => 'second@example.test']);
        $old->handle();
        Notification::assertNothingSent();
        (new DeliverEmailChange($user->id, $user->email, $user->email_change_generation, true))->handle();
        Notification::assertSentTo($user, VerifyEmail::class);
    }

    public function test_transport_retry_does_not_mutate_credentials(): void
    {
        $user = User::factory()->unverified()->create();
        $user->update(['email' => 'new@example.test']);
        $before = $user->only('email', 'security_stamp', 'email_change_generation');
        $notice = new DeliverEmailChange($user->id, 'old@example.test', $user->email_change_generation, false);
        Mail::shouldReceive('raw')->once()->andThrow(new RuntimeException('fixture SMTP failure'));
        try {
            $notice->handle();
            $this->fail('Expected mail failure');
        } catch (RuntimeException $failure) {
            $this->assertSame('fixture SMTP failure', $failure->getMessage());
        }
        Mail::shouldReceive('raw')->once()->andReturnNull();
        $notice->handle();
        $this->assertSame($before, $user->fresh()->only(array_keys($before)));
        $this->assertSame([30, 120, 300, 900], $notice->backoff());
        $this->assertLessThan($notice->timeout, config('mail.mailers.smtp.timeout'));
        $this->assertGreaterThan($notice->timeout, config('queue.connections.database.retry_after'));
    }

    public function test_deleted_account_suppresses_both_pending_email_kinds(): void
    {
        Notification::fake();
        Mail::shouldReceive('raw')->never();
        $user = User::factory()->unverified()->create();
        $jobs = [
            new DeliverEmailChange($user->id, 'old@example.test', $user->email_change_generation, false),
            new DeliverEmailChange($user->id, $user->email, $user->email_change_generation, true),
        ];
        $user->delete();
        foreach ($jobs as $job) {
            $job->handle();
        }
        Notification::assertNothingSent();
    }

    public function test_credentials_are_not_component_properties_or_error_snapshots(): void
    {
        $this->actingAs(User::factory()->create());
        $component = Livewire::test('pages::settings.profile')->set('email', 'invalid-address');
        $component->call('updateProfileInformation', 'password-sentinel-unknown', '654321')->assertHasErrors('email');
        $properties = get_object_vars($component->instance());
        $this->assertArrayNotHasKey('current_password', $properties);
        $this->assertArrayNotHasKey('admin_code', $properties);
        $serialized = json_encode($component->snapshot, JSON_THROW_ON_ERROR);
        $this->assertStringNotContainsString('password-sentinel-unknown', $serialized);
        $this->assertStringNotContainsString('654321', $serialized);
    }
}
