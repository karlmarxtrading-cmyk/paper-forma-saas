<?php

// CLI-only, disposable SQLite database created by local-journey.py.
declare(strict_types=1);

use App\Models\User;
use App\Services\StudioAccess;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use PragmaRX\Google2FA\Google2FA;

$root = dirname(__DIR__, 3);
require $root.'/vendor/autoload.php';
$app = require $root.'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();
$database = realpath((string) config('database.connections.sqlite.database'));
$expected = getenv('PF_DISPOSABLE_JOURNEY_DB');
if (PHP_SAPI !== 'cli' || config('database.default') !== 'sqlite' || ! $expected || ! $database || $database !== $expected || ! preg_match('~/pf-journey-[^/]+/portal\.sqlite$~D', $database)) {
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
} elseif ($input['action'] === 'staff-factor') {
    $user = User::whereEmail($email)->firstOrFail();
    $rec = bin2hex(random_bytes(24));
    $user->forceFill(['is_owner' => true, 'two_factor_secret' => encrypt((new Google2FA)->generateSecretKey()),
        'two_factor_recovery_codes' => encrypt(json_encode([$rec])), 'two_factor_confirmed_at' => now()])->save();
    echo json_encode(['recovery' => $rec]);

    return;
} elseif ($input['action'] === 'staff-otp') {
    $user = User::whereEmail($email)->firstOrFail();
    echo json_encode(['otp' => (new Google2FA)->getCurrentOtp(decrypt($user->two_factor_secret))]);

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
