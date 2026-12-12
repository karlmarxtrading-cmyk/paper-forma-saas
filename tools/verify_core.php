<?php

/** Read-only distribution verifier for PHP-only deployment images. */
$root = dirname(__DIR__);
$directory = isset($public) ? $public : ($argv[1] ?? $root.'/public/studio');
$manifest = $argv[2] ?? $root.'/bootstrap/studio-public.json';
try {
    $expected = json_decode(file_get_contents($manifest), true, 512, JSON_THROW_ON_ERROR)['files'];
    if (! is_array($expected) || empty($expected) || is_link($directory)) {
        throw new RuntimeException('Invalid manifest or distribution root.');
    }
    foreach ($expected as $name => $digest) {
        if (! is_string($name) || str_starts_with($name, '/') || str_contains($name, '..')
            || ! is_string($digest) || ! preg_match('/\A[a-f0-9]{64}\z/D', $digest)) {
            throw new RuntimeException('Invalid manifest entry.');
        }
    }
    $actual = [];
    $iterator = new RecursiveIteratorIterator(
        new RecursiveDirectoryIterator($directory, FilesystemIterator::SKIP_DOTS),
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
        throw new RuntimeException('Distribution differs from the verified build manifest.');
    }
    echo count($actual)." staging files verified; no writes performed.\n";
} catch (Throwable $error) {
    fwrite(STDERR, 'Frozen-core verification failed: '.$error->getMessage().PHP_EOL);
    exit(1);
}
