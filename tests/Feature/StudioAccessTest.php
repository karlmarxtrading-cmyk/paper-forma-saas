<?php

namespace Tests\Feature;

use App\Models\User;
use App\Services\StudioAccess;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Symfony\Component\HttpKernel\Exception\HttpException;
use Tests\TestCase;

class StudioAccessTest extends TestCase
{
    use RefreshDatabase;

    public function test_public_launch_retires_ticket_issuance_in_both_configurations(): void
    {
        $user = User::factory()->create();
        DB::table('premium_access')->insert([
            'user_id' => $user->id, 'starts_at' => now()->subDay(), 'expires_at' => now()->addDay(),
        ]);
        config([
            'app.url' => 'https://portal.test',
            'studio.origin' => 'https://studio.test',
            'session.driver' => 'database',
            'session.secure' => true,
            'studio.fixture_enabled' => 'pending',
        ]);
        $this->actingAs($user)->get('https://portal.test/launch')->assertRedirect('/workspace/premium#/workspace');
        $this->post('https://portal.test/launch')->assertRedirect('/workspace/premium#/workspace');
        config(['studio.fixture_enabled' => true]);
        $this->get('https://portal.test/launch')->assertRedirect('/workspace/premium#/workspace');
        $this->post('https://portal.test/launch')->assertRedirect('/workspace/premium#/workspace');
        $this->assertDatabaseCount('studio_credentials', 0);
    }

    private function ticket(): string
    {
        config(['app.url' => 'https://portal.test', 'studio.origin' => 'https://studio.test', 'studio.fixture_enabled' => true, 'session.driver' => 'database', 'session.secure' => true]);
        $user = User::factory()->create();
        $session = app('session')->driver();
        $session->start();
        DB::table('sessions')->insert(['id' => $session->getId(), 'user_id' => $user->id, 'payload' => '', 'last_activity' => now()->timestamp]);
        DB::table('premium_access')->insert(['user_id' => $user->id, 'starts_at' => now(), 'expires_at' => now()->addDay()]);
        $r = Request::create('/launch', 'POST');
        $r->setLaravelSession($session);
        $r->setUserResolver(fn () => $user);

        return app(StudioAccess::class)->issue($r);
    }

    public function test_single_use_and_revocation_when_portal_session_ends(): void
    {
        $ticket = $this->ticket();
        $service = app(StudioAccess::class);
        $cookie = $service->exchange($ticket);
        $service->authorizeAsset($cookie);
        $this->assertDatabaseMissing('studio_credentials', ['digest' => hash('sha256', $ticket)]);
        DB::table('sessions')->delete();
        $this->expectException(HttpException::class);
        $service->authorizeAsset($cookie);
    }

    public function test_existing_asset_session_ends_at_exact_premium_expiry(): void
    {
        $this->freezeSecond();
        $service = app(StudioAccess::class);
        $cookie = $service->exchange($this->ticket());
        DB::table('premium_access')->update(['expires_at' => now()->addSeconds(2)]);
        $this->travel(1)->seconds();
        $service->authorizeAsset($cookie);
        $this->travel(1)->seconds();
        $this->expectException(HttpException::class);
        $service->authorizeAsset($cookie);
    }

    public function test_ticket_cannot_follow_a_portal_session_reassigned_to_another_user(): void
    {
        $ticket = $this->ticket();
        $other = User::factory()->create();
        DB::table('sessions')->update(['user_id' => $other->id]);
        $this->expectException(HttpException::class);
        app(StudioAccess::class)->exchange($ticket);
    }

    public function test_replay_denied(): void
    {
        $t = $this->ticket();
        app(StudioAccess::class)->exchange($t);
        $this->expectException(HttpException::class);
        app(StudioAccess::class)->exchange($t);
    }

    public function test_ticket_expires_at_thirty_seconds(): void
    {
        $t = $this->ticket();
        $this->travel(30)->seconds();
        $this->expectException(HttpException::class);
        app(StudioAccess::class)->exchange($t);
    }

    public function test_wrong_audience_denied(): void
    {
        $t = $this->ticket();
        config(['studio.origin' => 'https://different.test']);
        $this->expectException(HttpException::class);
        app(StudioAccess::class)->exchange($t);
    }
}
