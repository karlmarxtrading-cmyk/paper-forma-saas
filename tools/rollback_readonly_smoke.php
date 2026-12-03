<?php

use App\Http\Controllers\PaperFormaController;
use App\Models\User;
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

// Exercise the actual prior controller code against the expanded restored schema.
// This is a SELECT-only compatibility check, not a writable rollback authorization.
try {
    $legacy = $argv[1] ?? '';
    $current = dirname(__DIR__);
    if (getenv('APP_ENV') !== 'testing' || getenv('DB_HOST') !== '127.0.0.1'
        || getenv('DB_DATABASE') !== 'paperforma_restore_test' || ! is_file($legacy.'/bootstrap/app.php')) {
        throw new RuntimeException('Requires an extracted prior application and disposable restored schema.');
    }
    putenv('COMPOSER_VENDOR_DIR='.$current.'/vendor');
    $_ENV['COMPOSER_VENDOR_DIR'] = $current.'/vendor';
    $_SERVER['COMPOSER_VENDOR_DIR'] = $current.'/vendor';
    $loader = require $current.'/vendor/autoload.php';
    $classes = [];
    $iterator = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($legacy.'/app', FilesystemIterator::SKIP_DOTS));
    foreach ($iterator as $file) {
        if ($file->isFile() && $file->getExtension() === 'php') {
            $relative = substr($file->getPathname(), strlen($legacy.'/app/'), -4);
            $classes['App\\'.str_replace('/', '\\', $relative)] = $file->getPathname();
        }
    }
    $loader->addClassMap($classes);
    $loader->setPsr4('App\\', [$legacy.'/app']);
    $app = require $legacy.'/bootstrap/app.php';
    $app->make(Kernel::class)->bootstrap();
    config(['session.driver' => 'array', 'cache.default' => 'array', 'mail.default' => 'array', 'paperforma.checkout_enabled' => false]);
    $connection = DB::connection();
    if ($connection->getDatabaseName() !== 'paperforma_restore_test' || $connection->getDriverName() !== 'mysql') {
        throw new RuntimeException('Wrong effective restored target.');
    }
    $connection->statement('SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY');
    $result = $connection->transaction(function () {
        $order = DB::table('payment_orders')->where('status', 'APPROVED')->firstOrFail();
        $user = User::findOrFail($order->user_id);
        $request = Request::create('/account', 'GET');
        $request->setUserResolver(fn () => $user);
        $controller = app(PaperFormaController::class);
        $account = $controller->account($request)->getData();
        $detail = $controller->show($request, $order->id)->getData();
        if (! $account['active'] || $detail['order']->id !== $order->id
            || $account['access']->expires_at !== DB::table('premium_access')->where('user_id', $user->id)->value('expires_at')) {
            throw new RuntimeException('Prior read paths cannot consume the expanded ledger.');
        }

        return ['result' => 'PASS_READONLY_COMPATIBILITY',
            'scope' => 'Prior application boot/account/order read paths on current dependency graph and expanded restored schema; SELECT-only credentials; no routing/browser/writable rollback claim',
            'schema_down_migrations' => false,
            'controller_sha256' => hash_file('sha256', (new ReflectionClass($controller))->getFileName())];
    });
    echo json_encode($result, JSON_THROW_ON_ERROR).PHP_EOL;

} catch (Throwable $error) {
    fwrite(STDERR, 'Read-only compatibility failed: '.$error->getMessage().PHP_EOL);
    exit(1);
}
