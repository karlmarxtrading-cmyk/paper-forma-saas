<?php

// CLI-only, disposable SQLite database created by local-journey.py.
declare(strict_types=1);

use App\Models\User;
use App\Services\StudioAccess;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;

$root = dirname(__DIR__, 3);
require $root.'/vendor/autoload.php';
$app = require $root.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();
$database = realpath((string) config('database.connections.sqlite.database'));
$expected = getenv('PF_DISPOSABLE_JOURNEY_DB');
if (PHP_SAPI !== 'cli' || config('database.default') !== 'sqlite' || ! $expected || ! $database || $database !== realpath($expected) || ! preg_match('~/pf-journey-[^/]+/portal\.sqlite$~D', str_replace('\\', '/', $database))) {
    throw new RuntimeException('Requires the disposable journey database.');
}
$input = json_decode(stream_get_contents(STDIN), true, flags: JSON_THROW_ON_ERROR);
$email = $input['email'] ?? '';
if (! preg_match('/\A[a-z0-9-]+@example\.test\z/D', $email)) {
    throw new RuntimeException('Expected a synthetic fixture address.');
}
if ($input['action'] === 'seed') {
    $user = User::forceCreate(['email' => $email, 'name' => 'PaperForma QA', 'email_verified_at' => now(), 'password' => Hash::make($input['password'])]);
    if ($input['premium'] ?? false) {
        DB::table('premium_access')->insert(['user_id' => $user->id, 'starts_at' => now()->subDays(2), 'expires_at' => now()->addDays(368)]);
    }
} elseif ($input['action'] === 'staff-role') {
    $user = User::whereEmail($email)->firstOrFail();
    $user->forceFill(['is_owner' => true, 'email_verified_at' => null])->save();
    echo json_encode(['role' => $user->role]);

    return;
} elseif ($input['action'] !== 'read') {
    throw new InvalidArgumentException('Unknown fixture operation.');
}
$user = User::where('email', $email)->firstOrFail();
echo json_encode([
    'verified' => $user->hasVerifiedEmail(),
    'premium' => DB::table('premium_access')->where('user_id', $user->id)->exists(),
    'passwordIntact' => Hash::check($input['password'], $user->password),
    'adapterEnabled' => app(StudioAccess::class)->enabled(),
], JSON_THROW_ON_ERROR);
