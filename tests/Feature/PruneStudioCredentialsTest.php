<?php

namespace Tests\Feature;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Artisan;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class PruneStudioCredentialsTest extends TestCase
{
    use RefreshDatabase;

    private function populate(int $expired, int $live): void
    {
        $user = User::factory()->create();
        $rows = [];
        for ($i = 0; $i < $expired + $live; $i++) {
            $rows[] = [
                'digest' => hash('sha256', 'prune-fixture-'.$i),
                'kind' => $i % 2 === 0 ? 'ticket' : 'session',
                'user_id' => $user->id,
                'portal_session' => 'prune-fixture',
                'audience' => 'https://studio.paperforma.test',
                'valid_until' => $i < $expired ? now('UTC')->subSeconds($i) : now('UTC')->addDay(),
            ];
        }
        foreach (array_chunk($rows, 100) as $chunk) {
            DB::table('studio_credentials')->insert($chunk);
        }
    }

    public function test_cleanup_catches_up_beyond_500_and_preserves_live_credentials(): void
    {
        $this->freezeSecond();
        $this->populate(1201, 7);
        $this->assertSame(0, Artisan::call('studio:prune-credentials', ['--json' => true]));
        $counts = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(1201, $counts['deleted']);
        $this->assertSame(3, $counts['batches']);
        $this->assertSame(0, $counts['expired_remaining']);
        $this->assertNull($counts['oldest_expired_at']);
        $this->assertDatabaseCount('studio_credentials', 7);
        $this->assertSame(7, DB::table('studio_credentials')->where('valid_until', '>', now('UTC'))->count());
    }

    public function test_cleanup_stops_at_the_batch_bound_reports_age_and_can_resume(): void
    {
        $this->freezeSecond();
        $this->populate(1201, 3);
        $options = ['--batch-size' => 500, '--max-batches' => 2, '--json' => true];
        $this->assertSame(0, Artisan::call('studio:prune-credentials', $options));
        $counts = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(1000, $counts['deleted']);
        $this->assertSame(201, $counts['expired_remaining']);
        $this->assertNotNull($counts['oldest_expired_at']);
        $this->assertTrue($counts['batch_limit_reached']);
        $this->assertSame(0, Artisan::call('studio:prune-credentials', $options));
        $counts = json_decode(Artisan::output(), true, 512, JSON_THROW_ON_ERROR);
        $this->assertSame(201, $counts['deleted']);
        $this->assertSame(0, $counts['expired_remaining']);
        $this->assertDatabaseCount('studio_credentials', 3);
    }

    public function test_unbounded_or_invalid_cleanup_options_cannot_delete_anything(): void
    {
        $this->populate(1, 1);
        foreach ([['--batch-size' => 1001], ['--max-batches' => 0], ['--max-seconds' => 'unlimited']] as $options) {
            $this->assertSame(2, Artisan::call('studio:prune-credentials', $options));
        }
        $this->assertDatabaseCount('studio_credentials', 2);
    }
}
