<?php

// Disposable MySQL qualification. Two independent PHP processes execute the HTTP
// kernel, real cookie sessions, password/recovery login and a real admin TOTP.
// This proves middleware + database concurrency, not TLS/edge/browser behavior.

use App\Models\User;
use Illuminate\Contracts\Console\Kernel as ConsoleKernel;
use Illuminate\Contracts\Http\Kernel as HttpKernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PragmaRX\Google2FA\Google2FA;
use Symfony\Component\Process\Process;

$childMode = ($argv[1] ?? '') === 'child';
if ($childMode) {
    // Keep CSRF enforcement enabled for these requests. APP_ENV stays testing and
    // the independent database guard below still runs before any fixture writes.
    putenv('APP_RUNNING_IN_CONSOLE=false');
    $_ENV['APP_RUNNING_IN_CONSOLE'] = 'false';
    $_SERVER['APP_RUNNING_IN_CONSOLE'] = 'false';
}
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make($childMode ? HttpKernel::class : ConsoleKernel::class)->bootstrap();
set_exception_handler(static function (Throwable $error): void {
    fwrite(STDERR, 'Qualification failed: '.$error->getMessage().PHP_EOL);
    exit(1);
});
$connection = DB::connection();
if (! app()->environment('testing') || $connection->getDriverName() !== 'mysql'
    || $connection->getDatabaseName() !== 'paperforma_test'
    || ! in_array($connection->getConfig('host'), ['127.0.0.1', 'localhost'], true)) {
    throw new RuntimeException('Requires isolated loopback paperforma_test MySQL database.');
}
$server = DB::selectOne('SELECT DATABASE() AS db, VERSION() AS version');
if ($server->db !== 'paperforma_test' || ! str_starts_with($server->version, '8.4.')) {
    throw new RuntimeException('Actual server must be MySQL 8.4 with paperforma_test selected.');
}

if ($childMode) {
    $fixture = json_decode(file_get_contents($argv[2]), true, 512, JSON_THROW_ON_ERROR);
    config([
        'app.url' => 'https://portal.paperforma.test',
        'studio.origin' => 'https://studio.paperforma.test',
        'session.driver' => 'database',
        'session.connection' => config('database.default'),
        'session.table' => 'sessions',
        'session.domain' => null,
        'session.secure' => true,
        'session.lottery' => [0, 100],
        'cache.default' => 'array',
        'mail.default' => 'array',
        'paperforma.review_enabled' => true,
        'queue.connections.database.queue' => $fixture['queue'],
    ]);
    $kernel = app(HttpKernel::class);
    $cookies = [];
    $token = null;
    $steps = [];
    $send = function (string $method, string $path, array $data = []) use ($kernel, &$cookies, &$token, &$steps) {
        Auth::forgetGuards();
        if ($token !== null) {
            $data['_token'] = $token;
        }
        $request = Request::create(config('app.url').$path, $method, $data, $cookies, [], [
            'HTTP_ACCEPT' => 'application/json', 'REMOTE_ADDR' => '127.0.0.1',
        ]);
        $response = $kernel->handle($request);
        foreach ($response->headers->getCookies() as $cookie) {
            $cookies[$cookie->getName()] = $cookie->getValue();
        }
        if ($request->hasSession()) {
            $token = $request->session()->token();
        }
        $kernel->terminate($request, $response);
        $steps[] = ['method' => $method, 'path' => $path, 'status' => $response->getStatusCode()];

        return $response;
    };
    $requireStatus = function ($response, array $statuses, string $step): void {
        if (! in_array($response->getStatusCode(), $statuses, true)) {
            throw new RuntimeException($step.' failed with HTTP '.$response->getStatusCode());
        }
    };
    $requireStatus($send('GET', '/login'), [200], 'Session bootstrap');
    $requireStatus($send('POST', '/login', ['email' => $fixture['email'], 'password' => $fixture['password']]), [200], 'Password login');
    // A real recovery code avoids reusing the same TOTP for login and the separate
    // payment challenge. Fortify rejects replayed OTPs; the cache is never cleared.
    $requireStatus($send('POST', '/two-factor-challenge', ['recovery_code' => $fixture['recovery']]), [200, 204], 'Recovery factor login');
    $requireStatus($send('POST', '/user/confirm-password', ['password' => $fixture['password']]), [200, 201, 204], 'Password confirmation');
    $code = (new Google2FA)->getCurrentOtp($fixture['secret']);
    $requireStatus($send('POST', '/admin/verify', ['code' => $code]), [302], 'Payment TOTP');

    $armed = true;
    DB::listen(function ($query) use (&$armed, $fixture) {
        if ($armed && str_starts_with(strtolower($query->sql), 'select') && str_contains($query->sql, 'payment_orders')) {
            $armed = false;
            touch($fixture['ready']);
            if ($fixture['release'] !== null) {
                $deadline = microtime(true) + 30;
                while (! is_file($fixture['release'])) {
                    if (microtime(true) > $deadline) {
                        throw new RuntimeException('Revocation barrier was not released.');
                    }
                    usleep(10000);
                }
            }
        }
    });
    $statuses = [];
    for ($attempt = 0; $attempt < $fixture['attempts']; $attempt++) {
        $response = $send('POST', '/admin/payments/'.$fixture['order'], [
            'status' => 'APPROVED', 'reason' => 'Isolated MySQL statement fixture',
            'statement_ref' => $fixture['statement_ref'], 'settlement_account' => config('paperforma.methods.anz-malvin.settlement_account'),
        ]);
        $allowed = $fixture['attempts'] > 1 ? [302, 429] : (array) $fixture['expected_status'];
        $requireStatus($response, $allowed, 'Payment review');
        $statuses[] = $response->getStatusCode();
    }
    if ($armed) {
        throw new RuntimeException('Review did not reach the between-middleware-and-transaction barrier.');
    }
    echo json_encode(['scope' => 'real HTTP kernel, session cookies, CSRF, password, recovery code and TOTP',
        'attempt_statuses' => $statuses, 'steps' => $steps], JSON_THROW_ON_ERROR)."\n";
    exit(0);
}

$runs = 20;
foreach (array_slice($argv, 1) as $argument) {
    if (preg_match('/^--runs=([0-9]+)$/D', $argument, $match)) {
        $runs = (int) $match[1];
    } else {
        throw new RuntimeException('Usage: php tools/mysql-race.php [--runs=20]');
    }
}
if ($runs < 1 || $runs > 100) {
    throw new RuntimeException('The isolated repetition count must be between 1 and 100.');
}
$dir = sys_get_temp_dir().'/pf-payment-race-'.Str::uuid();
mkdir($dir, 0700);
$children = [];
$results = [];
$makeChild = function (User $owner, string $tag, ?string $release = null, int|array $expectedStatus = 302,
    ?string $existingOrder = null, int $attempts = 1, ?string $statementReference = null) use ($dir, &$children) {
    $password = Str::random(40);
    $secret = (new Google2FA)->generateSecretKey();
    $recovery = Str::random(10).'-'.Str::random(10);
    $admin = User::factory()->create([
        'payment_admin' => true, 'password' => $password,
        'two_factor_secret' => encrypt($secret), 'two_factor_confirmed_at' => now(),
        'two_factor_recovery_codes' => encrypt(json_encode([$recovery], JSON_THROW_ON_ERROR)),
    ]);
    $id = $existingOrder ?? (string) Str::uuid();
    $snapshot = config('paperforma.methods.anz-malvin') + [
        'plan' => 'paperforma-premium-370', 'version' => 1, 'days' => 370,
        'amount_scale' => 2, 'terms' => 'Isolated MySQL fixture only',
    ];
    if ($existingOrder === null) {
        DB::table('payment_orders')->insert([
            'id' => $id, 'method' => 'anz-malvin', 'snapshot' => json_encode($snapshot, JSON_THROW_ON_ERROR),
            'claim' => json_encode(['transfer_date' => now('UTC')->toDateString(), 'sender' => 'Fixture'], JSON_THROW_ON_ERROR),
            'status' => 'PENDING_REVIEW', 'user_id' => $owner->id, 'request_key' => (string) Str::uuid(),
            'instruction_expires_at' => now()->addDay(), 'created_at' => now(), 'updated_at' => now(),
        ]);
    }
    $fixture = [
        'email' => $admin->email, 'password' => $password, 'secret' => $secret, 'recovery' => $recovery,
        'order' => $id, 'queue' => 'pf-race-'.$owner->id, 'ready' => "$dir/$tag.ready", 'release' => $release,
        'expected_status' => $expectedStatus, 'attempts' => $attempts, 'statement_ref' => $statementReference ?? $id,
    ];
    $path = "$dir/$tag.json";
    file_put_contents($path, json_encode($fixture, JSON_THROW_ON_ERROR));
    chmod($path, 0600);
    $process = new Process([PHP_BINARY, __FILE__, 'child', $path], base_path());
    $process->setTimeout(60);
    $children[] = $process;

    return ['process' => $process, 'admin' => $admin, 'order' => $id, 'ready' => $fixture['ready'], 'queue' => $fixture['queue']];
};
$awaitReady = function (array $contenders): void {
    $deadline = microtime(true) + 30;
    do {
        $ready = true;
        foreach ($contenders as $contender) {
            if (! is_file($contender['ready'])) {
                $ready = false;
                if (! $contender['process']->isRunning()) {
                    throw new RuntimeException('A contender exited before its barrier: '.$contender['process']->getOutput().$contender['process']->getErrorOutput());
                }
            }
        }
        if ($ready) {
            return;
        }
        usleep(10000);
    } while (microtime(true) < $deadline);
    throw new RuntimeException('Contenders did not reach the approval barrier.');
};
$finish = function (array $contender): array {
    if ($contender['process']->wait() !== 0) {
        throw new RuntimeException('Contender failed: '.$contender['process']->getOutput().$contender['process']->getErrorOutput());
    }

    return json_decode(trim($contender['process']->getOutput()), true, 512, JSON_THROW_ON_ERROR);
};

try {
    for ($run = 1; $run <= $runs; $run++) {
        $owner = User::factory()->create();
        $contenders = [$makeChild($owner, "$run-a"), $makeChild($owner, "$run-b")];
        DB::beginTransaction();
        DB::table('users')->where('id', $owner->id)->lockForUpdate()->firstOrFail();
        foreach ($contenders as $contender) {
            $contender['process']->start();
        }
        $awaitReady($contenders);
        DB::commit();
        $http = array_map($finish, $contenders);
        $row = DB::table('premium_access')->where('user_id', $owner->id)->firstOrFail();
        $ids = array_column($contenders, 'order');
        $seconds = strtotime($row->expires_at.' UTC') - strtotime($row->starts_at.' UTC');
        $counts = [
            'grants' => DB::table('access_grants')->whereIn('order_id', $ids)->count(),
            'approval_events' => DB::table('payment_events')->whereIn('order_id', $ids)->where('status', 'APPROVED')->count(),
            'notification_jobs' => DB::table('jobs')->where('queue', $contenders[0]['queue'])->count(),
        ];
        if ($seconds !== 63936000 || $counts !== ['grants' => 2, 'approval_events' => 2, 'notification_jobs' => 2]) {
            throw new RuntimeException('Lost renewal, grant, audit event or durable notification intent.');
        }
        $result = ['case' => 'two-approved-payments', 'run' => $run, 'status' => 'PASS', 'seconds' => $seconds, 'counts' => $counts, 'http' => $http];
        $results[] = $result;
        echo json_encode($result, JSON_THROW_ON_ERROR)."\n";
    }

    $owner = User::factory()->create();
    $first = $makeChild($owner, 'replay-a', null, 302, null, 50);
    $contenders = [$first, $makeChild($owner, 'replay-b', null, 302, $first['order'], 50)];
    DB::beginTransaction();
    DB::table('users')->where('id', $owner->id)->lockForUpdate()->firstOrFail();
    foreach ($contenders as $contender) {
        $contender['process']->start();
    }
    $awaitReady($contenders);
    DB::commit();
    $http = array_map($finish, $contenders);
    $period = DB::table('premium_access')->where('user_id', $owner->id)->firstOrFail();
    $attemptStatuses = array_merge(...array_column($http, 'attempt_statuses'));
    if (count($attemptStatuses) !== 100
        || strtotime($period->expires_at.' UTC') - strtotime($period->starts_at.' UTC') !== 31968000
        || DB::table('access_grants')->where('order_id', $first['order'])->count() !== 1
        || DB::table('payment_events')->where('order_id', $first['order'])->where('status', 'APPROVED')->count() !== 1
        || DB::table('jobs')->where('queue', $first['queue'])->count() !== 1) {
        throw new RuntimeException('Concurrent replay changed the once-only ledger or notification intent.');
    }
    echo json_encode(['case' => 'concurrent-replay', 'attempts' => 100, 'status' => 'PASS',
        'http_status_counts' => array_count_values($attemptStatuses), 'http' => $http], JSON_THROW_ON_ERROR)."\n";

    // Different owners avoid serializing both decisions on one entitlement row.
    // Release both authenticated contenders together and let the settlement
    // unique key arbitrate the same normalized reference on the same account.
    $owners = [User::factory()->create(), User::factory()->create()];
    $release = "$dir/settlement.release";
    $reference = 'SETTLEMENT-'.Str::uuid();
    $contenders = [
        $makeChild($owners[0], 'settlement-a', $release, [302, 409], null, 1, $reference),
        $makeChild($owners[1], 'settlement-b', $release, [302, 409], null, 1, "\t".$reference."\r\n"),
    ];
    foreach ($contenders as $contender) {
        $contender['process']->start();
    }
    $awaitReady($contenders);
    touch($release);
    $http = array_map($finish, $contenders);
    $statuses = array_merge(...array_column($http, 'attempt_statuses'));
    sort($statuses);
    $ids = array_column($contenders, 'order');
    $queues = array_column($contenders, 'queue');
    $counts = [
        'grants' => DB::table('access_grants')->whereIn('order_id', $ids)->count(),
        'approval_events' => DB::table('payment_events')->whereIn('order_id', $ids)->where('status', 'APPROVED')->count(),
        'notification_jobs' => DB::table('jobs')->whereIn('queue', $queues)->count(),
    ];
    if ($statuses !== [302, 409] || $counts !== ['grants' => 1, 'approval_events' => 1, 'notification_jobs' => 1]) {
        throw new RuntimeException('Concurrent settlement reuse did not produce exactly one complete approval.');
    }
    foreach ($contenders as $index => $contender) {
        $approved = $http[$index]['attempt_statuses'][0] === 302;
        $projection = DB::table('premium_access')->where('user_id', $owners[$index]->id)->first();
        $status = DB::table('payment_orders')->where('id', $contender['order'])->value('status');
        if ($status !== ($approved ? 'APPROVED' : 'PENDING_REVIEW')
            || (! $approved && $projection !== null)
            || ($approved && ($projection === null
                || strtotime($projection->expires_at.' UTC') - strtotime($projection->starts_at.' UTC') !== 31968000))) {
            throw new RuntimeException('Settlement collision left a partial mutation or incorrect entitlement.');
        }
    }
    echo json_encode(['case' => 'concurrent-duplicate-settlement', 'status' => 'PASS', 'counts' => $counts,
        'http_status_counts' => array_count_values($statuses), 'http' => $http], JSON_THROW_ON_ERROR)."\n";

    foreach (['payment_admin' => false, 'suspended' => true, 'security_stamp' => (string) Str::uuid()] as $field => $value) {
        $owner = User::factory()->create();
        $release = "$dir/revoke-$field.release";
        $contender = $makeChild($owner, 'revoke-'.$field, $release, 403);
        $contender['process']->start();
        $awaitReady([$contender]);
        // Middleware has completed. Commit revocation before allowing the actor lock.
        DB::table('users')->where('id', $contender['admin']->id)->update([$field => $value]);
        touch($release);
        $http = $finish($contender);
        $id = $contender['order'];
        if (DB::table('access_grants')->where('order_id', $id)->exists()
            || DB::table('premium_access')->where('user_id', $owner->id)->exists()
            || DB::table('payment_events')->where('order_id', $id)->where('status', 'APPROVED')->exists()
            || DB::table('jobs')->where('queue', $contender['queue'])->exists()
            || DB::table('payment_orders')->where('id', $id)->value('status') !== 'PENDING_REVIEW') {
            throw new RuntimeException('Revocation left a partial financial mutation.');
        }
        $result = ['case' => 'actor-revocation-'.$field, 'status' => 'PASS', 'http' => $http];
        $results[] = $result;
        echo json_encode($result, JSON_THROW_ON_ERROR)."\n";
    }

    $owner = User::factory()->create();
    $release = "$dir/suspend-owner.release";
    $contender = $makeChild($owner, 'suspend-owner', $release, 409);
    $contender['process']->start();
    $awaitReady([$contender]);
    DB::table('users')->where('id', $owner->id)->update(['suspended' => true]);
    touch($release);
    $http = $finish($contender);
    if (DB::table('access_grants')->where('order_id', $contender['order'])->exists()
        || DB::table('premium_access')->where('user_id', $owner->id)->exists()
        || DB::table('jobs')->where('queue', $contender['queue'])->exists()
        || DB::table('payment_events')->where('order_id', $contender['order'])->where('status', 'APPROVED')->exists()) {
        throw new RuntimeException('Owner suspension left a financial mutation.');
    }
    echo json_encode(['case' => 'owner-suspension', 'status' => 'PASS', 'http' => $http], JSON_THROW_ON_ERROR)."\n";
    echo json_encode([
        'result' => 'PASS', 'mysql_version' => $server->version, 'renewal_repetitions' => $runs,
        'revocation_cases' => 3, 'owner_suspension_cases' => 1, 'concurrent_replay_attempts' => 100,
        'concurrent_duplicate_settlement_cases' => 1,
        'scope' => 'independent PHP processes, HTTP kernel/auth/CSRF/session middleware, real MySQL; no network/TLS/browser claim',
    ], JSON_THROW_ON_ERROR)."\n";
} finally {
    if (DB::transactionLevel()) {
        DB::rollBack();
    }
    foreach ($children as $child) {
        if ($child->isRunning()) {
            $child->stop();
        }
    }
    foreach (glob("$dir/*") as $file) {
        unlink($file);
    }
    rmdir($dir);
}
