<?php

use App\Models\User;
use App\Services\OwnerAuthority;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Hash;
use Illuminate\Support\Str;
use Illuminate\Validation\ValidationException;
use Symfony\Component\Process\Process;

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();
set_exception_handler(static function (Throwable $error): void {
    fwrite(STDERR, 'Owner concurrency check failed: '.$error->getMessage().PHP_EOL);
    exit(1);
});
$conn = DB::connection();
if (! app()->environment('testing') || $conn->getDriverName() !== 'mysql'
    || ! in_array($conn->getConfig('host'), ['127.0.0.1', 'localhost'], true)
    || $conn->selectOne('SELECT DATABASE() AS n')->n !== 'paperforma_test') {
    throw new RuntimeException('Requires disposable loopback MySQL.');
}
$op = $argv[1] ?? 'test';
if ($op !== 'test') {
    [$name, $op, $barrier, $index, $id] = $argv;
    touch($barrier.'/ready-'.$index);
    $deadline = microtime(true) + 15;
    while (! is_file($barrier.'/start')) {
        if (microtime(true) > $deadline) {
            throw new RuntimeException('Barrier timeout');
        }
        usleep(5000);
    }
    if ($op === 'grant') {
        echo app(OwnerAuthority::class)->grant($id, 'Synthetic', null, Hash::make(Str::random(40)), (string) Str::uuid());
    } elseif ($op === 'suspend') {
        try {
            User::findOrFail($id)->forceFill(['suspended' => true])->save();
            echo 'suspended';
        } catch (ValidationException $e) {
            if (! isset($e->errors()['owner'])) {
                throw $e;
            }
            echo 'protected';
        }
    }
    exit;
}
function compete(string $operation, array $ids): array
{
    $directory = sys_get_temp_dir().'/pf-owner-'.bin2hex(random_bytes(12));
    mkdir($directory, 0700);
    $children = [];
    try {
        foreach ($ids as $index => $id) {
            $child = new Process([PHP_BINARY, __FILE__, $operation, $directory, $index, (string) $id]);
            $child->start();
            $children[] = $child;
        }
        $deadline = microtime(true) + 20;
        while (! is_file($directory.'/ready-0') || ! is_file($directory.'/ready-1')) {
            if (microtime(true) > $deadline) {
                throw new RuntimeException('Children did not start');
            }
            usleep(5000);
        }
        touch($directory.'/start');
        $results = [];
        foreach ($children as $child) {
            if ($child->wait() !== 0) {
                throw new RuntimeException('Owner race child failed: '.$child->getErrorOutput());
            }
            $results[] = trim($child->getOutput());
        }
        sort($results);

        return $results;
    } finally {
        foreach ($children as $child) {
            $child->stop();
        }
        foreach (glob($directory.'/*') as $file) {
            unlink($file);
        }
        rmdir($directory);
    }
}
if (User::where('is_owner', true)->exists()) {
    throw new RuntimeException('Test requires isolated owner registry');
}
$email = Str::uuid().'@example.test';
$grants = compete('grant', [$email, $email]);
$first = User::where('email', $email)->sole();
$second = User::factory()->create();
foreach ([$first, $second] as $user) {
    $user->forceFill(['is_owner' => true, 'email_verified_at' => now(), 'two_factor_secret' => encrypt(Str::random(32)), 'two_factor_confirmed_at' => now()])->save();
}
$outcomes = compete('suspend', [$first->id, $second->id]);
$active = User::where('is_owner', true)->where('suspended', false)->count();
$events = DB::table('owner_events')->where('target_user_id', $first->id)->whereIn('action', ['created', 'noop'])->count();
echo json_encode(compact('grants', 'outcomes', 'active', 'events'), JSON_THROW_ON_ERROR).PHP_EOL;
exit($grants === ['created', 'noop'] && $outcomes === ['protected', 'suspended'] && $active === 1 && $events === 2 ? 0 : 1);
