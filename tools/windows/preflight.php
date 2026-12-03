<?php

declare(strict_types=1);

if (PHP_VERSION_ID < 80300 || PHP_VERSION_ID >= 90000) {
    throw new RuntimeException('PHP 8.3+ within major 8 required.');
}
foreach (['pdo_mysql', 'mbstring', 'dom', 'xml', 'xmlwriter', 'libxml', 'tokenizer', 'ctype', 'fileinfo', 'openssl', 'curl', 'session', 'filter', 'hash', 'json'] as $extension) {
    if (! extension_loaded($extension)) {
        throw new RuntimeException("Enable PHP extension: $extension");
    }
}
if (! function_exists('proc_open')) {
    throw new RuntimeException('proc_open required for two independent PHP processes.');
}
if (getenv('APP_ENV') !== 'testing' || getenv('DB_DATABASE') !== 'paperforma_test'
    || getenv('DB_HOST') !== '127.0.0.1' || getenv('DB_USERNAME') !== 'pf_local_test') {
    throw new RuntimeException('Unexpected test target.');
}
$db = new PDO('mysql:host=127.0.0.1;port=3306;dbname=paperforma_test;charset=utf8mb4', 'pf_local_test', getenv('DB_PASSWORD'), [PDO::ATTR_ERRMODE => PDO::ERRMODE_EXCEPTION]);
$row = $db->query('SELECT DATABASE(), CURRENT_USER(), VERSION(), @@default_storage_engine')->fetch(PDO::FETCH_NUM);
if ($row[0] !== 'paperforma_test' || ! in_array($row[1], ['pf_local_test@localhost', 'pf_local_test@127.0.0.1'], true)
    || ! str_starts_with($row[2], '8.4.') || strtolower($row[3]) !== 'innodb') {
    throw new RuntimeException('Requires local MySQL 8.4/InnoDB fixture.');
}
$scope = (int) $db->query('SELECT @@partial_revokes')->fetchColumn() ? ' ON `paperforma_test`.* TO ' : ' ON `paperforma\_test`.* TO ';
foreach ($db->query('SHOW GRANTS')->fetchAll(PDO::FETCH_COLUMN) as $grant) {
    if (str_starts_with($grant, 'GRANT USAGE ON *.* TO ')) {
        continue;
    }
    if (! str_contains($grant, $scope) || str_contains($grant, 'WITH GRANT OPTION')) {
        throw new RuntimeException('Use an account restricted to paperforma_test, without roles or grant option.');
    }
}
if (($argv[1] ?? '') === 'empty' && $db->query('SHOW FULL TABLES')->fetch()) {
    throw new RuntimeException('Test database already contains objects. Use a fresh disposable local MySQL instance or clear only your own previous fixture before starting another suite.');
}
echo 'PHP '.PHP_VERSION.' extensions OK; local MySQL '.$row[2]." InnoDB; test account scoped.\n";
