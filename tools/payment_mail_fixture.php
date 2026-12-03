<?php

use App\Models\User;
use Illuminate\Contracts\Http\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\Auth;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use PragmaRX\Google2FA\Google2FA;

// Called only by test_payment_mail_worker.py with its new disposable SQLite file.
putenv('APP_RUNNING_IN_CONSOLE=false');
$_ENV['APP_RUNNING_IN_CONSOLE'] = 'false';
$_SERVER['APP_RUNNING_IN_CONSOLE'] = 'false';
require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();
$expected = $argv[1] ?? '';
if (! app()->environment('testing') || config('database.default') !== 'sqlite'
    || config('database.connections.sqlite.database') !== $expected
    || ! str_starts_with(basename(dirname($expected)), 'paperforma-payment-mail-')) {
    throw new RuntimeException('Requires the disposable payment-mail fixture database.');
}
config(['app.url' => 'https://portal.fixture.test', 'studio.origin' => 'https://studio.fixture.test',
    'paperforma.checkout_enabled' => true, 'paperforma.review_enabled' => true,
    'paperforma.terms' => 'Synthetic SMTP qualification; no money transferred',
    'session.lottery' => [0, 100], 'cache.default' => 'array']);
$db = DB::class;
$password = Str::random(48);
$secret = (new Google2FA)->generateSecretKey();
$recovery = Str::random(20);
$owner = User::firstOrCreate(['email' => 'customer@fixture.test'], [
    'name' => 'Synthetic customer', 'password' => $password, 'email_verified_at' => now(),
]);
$owner->forceFill(['password' => $password, 'email_verified_at' => now()])->save();
$admin = User::firstOrCreate(['email' => 'reviewer@fixture.test'], [
    'name' => 'Synthetic reviewer', 'password' => $password, 'email_verified_at' => now(),
]);
$admin->forceFill(['password' => $password, 'email_verified_at' => now(), 'payment_admin' => true,
    'two_factor_secret' => encrypt($secret), 'two_factor_confirmed_at' => now(),
    'two_factor_recovery_codes' => encrypt(json_encode([$recovery], JSON_THROW_ON_ERROR)),
])->save();
$kernel = app(Kernel::class);
$cookies = [];
$token = null;
$steps = [];
$send = function (string $method, string $path, array $data, array $expectedStatuses) use ($kernel, &$cookies, &$token, &$steps) {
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
    $status = $response->getStatusCode();
    $steps[] = ['method' => $method, 'path' => preg_replace('/[0-9a-f]{8}-[0-9a-f-]{27,}/', '[fixture-id]', $path), 'status' => $status];
    if (! in_array($status, $expectedStatuses, true)) {
        throw new RuntimeException('Payment fixture '.$method.' request failed: '.$status);
    }
};
$send('GET', '/login', [], [200]);
$send('POST', '/login', ['email' => $owner->email, 'password' => $password], [200, 204]);
$requestKey = (string) Str::uuid();
$send('POST', '/orders', ['method' => 'anz-malvin', 'request_key' => $requestKey], [302]);
$orderId = $db::table('payment_orders')->where('request_key', $requestKey)->value('id');
$send('POST', '/orders/'.$orderId.'/claim', ['transfer_date' => now('UTC')->toDateString(), 'sender' => 'Synthetic fixture'], [302]);
$send('POST', '/logout', [], [204, 302]);
$send('GET', '/login', [], [200]);
$send('POST', '/login', ['email' => $admin->email, 'password' => $password], [200]);
$send('POST', '/two-factor-challenge', ['recovery_code' => $recovery], [200, 204]);
$send('POST', '/user/confirm-password', ['password' => $password], [200, 201, 204]);
$send('POST', '/admin/verify', ['code' => (new Google2FA)->getCurrentOtp($secret)], [302]);
$review = ['status' => 'APPROVED', 'reason' => 'Synthetic SMTP fixture only', 'statement_ref' => $orderId,
    'settlement_account' => config('paperforma.methods.anz-malvin.settlement_account')];
$send('POST', '/admin/payments/'.$orderId, $review, [302]);
$job = $db::table('jobs')->latest('id')->first();
$payload = json_decode($job->payload, true, 512, JSON_THROW_ON_ERROR);
$queued = unserialize($payload['data']['command']); // Own framework-created fixture payload, never an external input.
$intent = $queued->notification->id;
$before = $db::table('jobs')->count();
$send('POST', '/admin/payments/'.$orderId, $review, [302]);
if ($db::table('jobs')->count() !== $before || $db::table('access_grants')->where('order_id', $orderId)->count() !== 1) {
    throw new RuntimeException('Equivalent approval replay changed the grant or notification count.');
}
echo json_encode(['steps' => $steps, 'notification_intent_id' => $intent, 'queue_payload_uuid' => $payload['uuid'],
    'job_count' => $before, 'grants' => $db::table('access_grants')->count(),
    'approved_events' => $db::table('payment_events')->where('status', 'APPROVED')->count(),
    'replay_did_not_reenqueue' => true], JSON_THROW_ON_ERROR)."\n";
