<?php

/** Read-only distribution verifier for PHP-only deployment images. */
$root = dirname(__DIR__);
$directory = $argv[1] ?? $root.'/private';
$manifest = $argv[2] ?? $root.'/evidence/STAGING_DIST.json';
try {
    $expected = json_decode(file_get_contents($manifest), true, 512, JSON_THROW_ON_ERROR);
    if (! is_array($expected) || count($expected) !== 186 || is_link($directory) || is_link($directory.'/dist')) {
        throw new RuntimeException('Invalid manifest or distribution root.');
    }
    foreach ($expected as $name => $digest) {
        if (! is_string($name) || ! str_starts_with($name, 'dist/') || str_contains($name, '..')
            || ! is_string($digest) || ! preg_match('/\A[a-f0-9]{64}\z/D', $digest)) {
            throw new RuntimeException('Invalid manifest entry.');
        }
    }
    $actual = [];
    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory.'/dist', FilesystemIterator::SKIP_DOTS),
        RecursiveIteratorIterator::SELF_FIRST,
    );
    foreach ($iterator as $entry) {
        if ($entry->isLink()) {
            throw new RuntimeException('Symlinks are not permitted in the distribution.');
        }
        if ($entry->isDir()) {
            continue;
        }
        if (! $entry->isFile()) {
            throw new RuntimeException('Unexpected non-file entry.');
        }
        $name = str_replace(DIRECTORY_SEPARATOR, '/', substr($entry->getPathname(), strlen(rtrim($directory, '/\\')) + 1));
        $actual[$name] = hash_file('sha256', $entry->getPathname());
    }
    ksort($actual);
    ksort($expected);
    if ($actual !== $expected) {
        throw new RuntimeException('Distribution differs from the approved staging input.');
    }
    echo count($actual)." staging files verified; no writes performed.\n";
} catch (Throwable $error) {
    fwrite(STDERR, 'Frozen-core verification failed: '.$error->getMessage().PHP_EOL);
    exit(1);
}
