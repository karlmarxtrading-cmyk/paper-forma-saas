<?php

// CLI-only fixtures for tools/qualify_studio_browser.py, never an HTTP route.
use App\Models\User;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use PragmaRX\Google2FA\Google2FA;

if (PHP_SAPI !== 'cli') {
    http_response_code(404);
    exit(1);
}
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
if ($app->configurationIsCached()) {
    throw new RuntimeException('A cached configuration is not permitted for browser fixtures.');
}
$kernel = $app->make(Kernel::class);
$kernel->bootstrap();
$expected = getenv('PF_BROWSER_DATABASE');
$config = config('database.connections.sqlite');
if (! $app->environment('testing') || config('database.default') !== 'sqlite'
    || ! is_string($expected) || basename($expected) !== 'paperforma_browser_test.sqlite'
    || ! is_file($expected) || realpath($expected) !== $expected || getenv('PF_BROWSER_FIXTURE') !== 'isolated'
    || ($config['database'] ?? null) !== $expected || ! empty($config['url'])
    || isset($config['read']) || isset($config['write'])) {
    throw new RuntimeException('The effective database must be the exact disposable browser fixture.');
}
$connection = DB::connection();
if ($connection->getDriverName() !== 'sqlite' || $connection->getDatabaseName() !== $expected
    || $connection->getPdo()->query('PRAGMA database_list')->fetchObject()->file !== $expected) {
    throw new RuntimeException('Browser fixture connection identity mismatch.');
}
$action = $argv[1] ?? '';
if ($action === 'migrate') {
    if ($kernel->call('migrate', ['--database' => 'sqlite', '--force' => true, '--no-interaction' => true]) !== 0) {
        throw new RuntimeException('Disposable fixture migration failed.');
    }
    echo json_encode(['migrated' => true], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'seed') {
    $password = getenv('PF_BROWSER_PASSWORD');
    if (! is_string($password) || strlen($password) < 20) {
        throw new RuntimeException('A temporary fixture password is required.');
    }
    $user = User::factory()->create(['email' => 'studio-browser@example.test', 'password' => $password]);
    DB::table('premium_access')->insert(['user_id' => $user->id, 'starts_at' => now('UTC')->subDay(), 'expires_at' => now('UTC')->addDays(2)]);
    echo json_encode(['seeded' => true], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'owner-test-factor') {
    $user = User::query()->where('email', 'studio-browser@example.test')->firstOrFail();
    $recovery = bin2hex(random_bytes(24));
    $user->forceFill(['is_owner' => true, 'two_factor_secret' => encrypt((new Google2FA)->generateSecretKey()),
        'two_factor_recovery_codes' => encrypt(json_encode([$recovery], JSON_THROW_ON_ERROR)),
        'two_factor_confirmed_at' => now()])->save();
    echo json_encode(['recovery' => $recovery], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'expire') {
    DB::table('studio_credentials')->where('kind', 'session')->update(['valid_until' => now('UTC')->subSecond()]);
    DB::table('sessions')->update(['last_activity' => now()->getTimestamp() - 60 * config('session.lifetime') - 1]);
    echo json_encode(['expired' => true], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'suspend') {
    DB::table('users')->where('email', 'studio-browser@example.test')->update(['suspended' => true]);
    echo json_encode(['suspended' => true], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'counts') {
    echo json_encode([
        'tickets' => DB::table('studio_credentials')->where('kind', 'ticket')->count(),
        'studio_sessions' => DB::table('studio_credentials')->where('kind', 'session')->count(),
        'portal_sessions' => DB::table('sessions')->count(),
    ], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'totp') {
    $user = User::query()->where('email', 'studio-browser@example.test')->firstOrFail();
    if (! $user->two_factor_secret) {
        throw new RuntimeException('The fixture user has not started MFA setup.');
    }
    $code = app(Google2FA::class)->getCurrentOtp(decrypt($user->two_factor_secret));
    // Consumed only in memory by the local browser harness; do not save this
    // transient fixture code or the encrypted/shared secret to an artifact.
    echo json_encode(['code' => $code], JSON_THROW_ON_ERROR).PHP_EOL;
} elseif ($action === 'auth-state') {
    $user = User::query()->where('email', 'studio-browser@example.test')->firstOrFail();
    echo json_encode([
        'mfa_enabled' => $user->two_factor_confirmed_at !== null && $user->two_factor_secret !== null,
        'passkeys' => $user->passkeys()->count(),
    ], JSON_THROW_ON_ERROR).PHP_EOL;
} else {
    throw new RuntimeException('Unknown fixture operation.');
}
