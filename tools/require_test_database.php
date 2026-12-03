<?php

use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

require __DIR__.'/../vendor/autoload.php';
$app = require __DIR__.'/../bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();

if (! $app->environment('testing') || DB::connection()->getDriverName() !== 'mysql') {
    throw new RuntimeException('Qualification requires testing and MySQL.');
}
$server = DB::selectOne('SELECT DATABASE() AS db_name, VERSION() AS db_version');
if ($server->db_name !== 'paperforma_test' || ! preg_match('/^8\.4\./', $server->db_version)) {
    throw new RuntimeException('Expected dedicated paperforma_test on MySQL 8.4.');
}
$count = DB::selectOne('SELECT COUNT(*) AS tables_present FROM information_schema.tables WHERE table_schema = DATABASE()');
if ((int) $count->tables_present !== 0) {
    throw new RuntimeException('Use a new empty test schema for this run.');
}
echo "Verified empty paperforma_test on MySQL {$server->db_version}\n";
