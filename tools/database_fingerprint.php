<?php

// Read-only ordered schema/row fingerprints. No row values or credentials are emitted.
// Only the two known disposable schemas on loopback may be inspected by this fixture.
$database = getenv('DB_DATABASE');
if (getenv('APP_ENV') !== 'testing' || getenv('DB_HOST') !== '127.0.0.1'
    || ! in_array($database, ['paperforma_test', 'paperforma_restore_test'], true)) {
    throw new RuntimeException('Disposable loopback database fingerprint only.');
}
$pdo = new PDO('mysql:host=127.0.0.1;port='.getenv('DB_PORT').';dbname='.$database.';charset=utf8mb4',
    getenv('DB_USERNAME'), getenv('DB_PASSWORD'), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
require __DIR__.'/mysql_snapshot.php';
echo json_encode(paperformaMysqlSnapshot($pdo, $database), JSON_THROW_ON_ERROR).PHP_EOL;
