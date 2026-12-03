<?php

// Read a consistent logical backup from the configured staging DB, restore into
// a brand-new schema on that server, and re-dump it without storing customer data.
use Illuminate\Contracts\Console\Kernel;
use Illuminate\Support\Facades\DB;

if (PHP_SAPI !== 'cli') {
    exit(1);
}
require dirname(__DIR__, 2).'/vendor/autoload.php';
$app = require dirname(__DIR__, 2).'/bootstrap/app.php';
$app->make(Kernel::class)->bootstrap();
if (! $app->environment('staging') || ! laravel_cloud() || rtrim(config('app.url'), '/') !== 'https://ai-to-pdf.laravel.cloud') {
    throw new RuntimeException('Requires the authorized PaperForma Cloud staging environment.');
}
require dirname(__DIR__).'/mysql_snapshot.php';
$conn = DB::connection();
$source = $conn->getDatabaseName();
if ($conn->getDriverName() !== 'mysql' || $source !== 'production' || $conn->selectOne('SELECT DATABASE() AS n')->n !== $source) {
    throw new RuntimeException('Effective staging source differs from the observed logical database.');
}
$started = hrtime(true);
$target = 'pf_verify_'.bin2hex(random_bytes(8));
$config = $conn->getConfig();
$host = $config['host'] ?? '';
if (! is_string($host) || ! is_string($config['username']) || ! is_string($config['password'])) {
    throw new RuntimeException('Single staging DB endpoint required.');
}
$common = ['--protocol=TCP', '--host='.$host, '--port='.(int) $config['port'], '--user='.$config['username']];
// Preserve encrypted transport when the live Laravel connection uses TLS.
$cipher = $conn->selectOne("SHOW SESSION STATUS LIKE 'Ssl_cipher'");
if (filled($cipher?->Value)) {
    $help = shell_exec('mysql --help 2>/dev/null') ?? '';
    $common[] = str_contains($help, 'ssl-mode') ? '--ssl-mode=REQUIRED' : '--ssl';
}
$dump = ['mysqldump', ...$common, '--single-transaction', '--skip-lock-tables', '--skip-add-locks', '--skip-add-drop-table',
    '--set-gtid-purged=OFF', '--no-tablespaces', '--skip-comments', '--order-by-primary', '--hex-blob'];
$env = ['PATH' => getenv('PATH'), 'MYSQL_PWD' => $config['password'], 'LANG' => 'C'];
$owned = false;
$stage = 'create-isolated-schema';
$report = ['result' => 'BLOCKED', 'target' => $target, 'source' => $source, 'schema_created' => false];
$children = [];
try {
    $collation = $conn->selectOne('SELECT @@character_set_database AS cs, @@collation_database AS cl');
    if (! preg_match('/^[a-z0-9_]+$/i', $collation->cs) || ! preg_match('/^[a-z0-9_]+$/i', $collation->cl)) {
        throw new RuntimeException('Unsupported database defaults');
    }
    foreach (['VIEWS' => 'TABLE_SCHEMA', 'ROUTINES' => 'ROUTINE_SCHEMA', 'TRIGGERS' => 'TRIGGER_SCHEMA', 'EVENTS' => 'EVENT_SCHEMA'] as $kind => $column) {
        $report['extra_objects'][$kind] = (int) $conn->selectOne("SELECT COUNT(*) AS n FROM information_schema.$kind WHERE $column = DATABASE()")->n;
    }
    if (array_sum($report['extra_objects']) !== 0) {
        throw new RuntimeException('Backup requires additional database objects');
    }
    $sourceSnapshot = paperformaMysqlSnapshot($conn->getPdo(), $source);
    // No IF NOT EXISTS, never reuse or drop any pre-existing schema.
    $conn->statement("CREATE DATABASE `$target` CHARACTER SET {$collation->cs} COLLATE {$collation->cl}");
    $owned = true;
    $report['schema_created'] = true;
    $stage = 'consistent-backup-and-restore';
    $restore = proc_open(['mysql', ...$common, $target], [0 => ['pipe', 'r'], 1 => ['file', '/dev/null', 'w'], 2 => ['file', '/dev/null', 'w']], $in, null, $env);
    $children[] = $restore;
    $digests = [];
    foreach ([$source, $target] as $database) {
        $child = proc_open([...$dump, $database], [0 => ['file', '/dev/null', 'r'], 1 => ['pipe', 'w'], 2 => ['file', '/dev/null', 'w']], $out, null, $env);
        $children[] = $child;
        $hash = hash_init('sha256');
        $bytes = 0;
        while (! feof($out[1])) {
            $chunk = fread($out[1], 65536);
            if ($chunk === false) {
                throw new RuntimeException('Backup stream could not be read');
            }
            $bytes += strlen($chunk);
            hash_update($hash, $chunk);
            if ($database === $source) {
                for ($offset = 0; $offset < strlen($chunk); $offset += $written) {
                    $written = fwrite($in[0], substr($chunk, $offset));
                    if (! $written) {
                        throw new RuntimeException('Restore stream interrupted');
                    }
                }
            }
        }
        fclose($out[1]);
        if (proc_close($child) !== 0 || $bytes === 0) {
            throw new RuntimeException('Logical dump failed');
        }
        if ($database === $source) {
            fclose($in[0]);
            if (proc_close($restore) !== 0) {
                throw new RuntimeException('Restore client rejected the snapshot');
            }
            $stage = 'independent-redump';
        }
        $digests[] = ['bytes' => $bytes, 'sha256' => hash_final($hash)];
    }
    $report['dumps'] = $digests;
    $copy = DB::build(array_merge($config, ['database' => $target, 'url' => null]));
    $targetSnapshot = paperformaMysqlSnapshot($copy->getPdo(), $target);
    $report['tables'] = $sourceSnapshot['table_count'];
    $report['source_tables'] = $sourceSnapshot['tables'];
    $report['restored_tables'] = $targetSnapshot['tables'];
    $report['sql_text_identical'] = $digests[0] === $digests[1];
    $report['schema_method'] = $sourceSnapshot['schema_method'];
    $report['result'] = $report['tables'] > 0 && $sourceSnapshot['tables'] === $targetSnapshot['tables'] ? 'PASS' : 'FAIL';
} catch (Throwable $error) {
    $report['failed_step'] = $stage;
    $report['sqlstate_or_code'] = (string) $error->getCode();
    $report['mysql_errno'] = $error instanceof PDOException ? ($error->errorInfo[1] ?? null) : null;
} finally {
    foreach ($children as $child) {
        if (is_resource($child)) {
            proc_terminate($child);
            proc_close($child);
        }
    }
    if ($owned) {
        $conn->statement("DROP DATABASE `$target`");
        $report['temporary_copy_removed'] = true;
    }
    $report['elapsed_ms'] = (int) ((hrtime(true) - $started) / 1000000);
    echo json_encode($report, JSON_THROW_ON_ERROR).PHP_EOL;
}
exit($report['result'] === 'PASS' ? 0 : 1);
