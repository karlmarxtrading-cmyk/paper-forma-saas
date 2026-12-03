<?php

/** Check release inputs before installing; Composer/npm perform the full validation. */
$root = dirname(__DIR__);
$errors = [];
foreach (['composer.lock', 'package-lock.json', 'studio-source/package-lock.json'] as $name) {
    $path = $root.DIRECTORY_SEPARATOR.$name;
    try {
        if (! is_file($path) || filesize($path) === 0) {
            throw new RuntimeException('missing or empty');
        }
        $lock = json_decode(file_get_contents($path), true, 512, JSON_THROW_ON_ERROR);
        if (! is_array($lock) || ! is_array($lock['packages'] ?? null) || count($lock['packages']) === 0) {
            throw new RuntimeException('missing package inventory');
        }
        if ($name === 'composer.lock' && ! preg_match('/^[a-f0-9]{32}$/', $lock['content-hash'] ?? '')) {
            throw new RuntimeException('missing Composer content hash');
        }
        if (basename($name) === 'package-lock.json' && ! in_array($lock['lockfileVersion'] ?? null, [2, 3], true)) {
            throw new RuntimeException('unsupported npm lockfile version');
        }
    } catch (Throwable $exception) {
        $errors[] = $name.': '.$exception->getMessage();
    }
}
if ($errors !== []) {
    fwrite(STDERR, implode(PHP_EOL, $errors).PHP_EOL);
    exit(1);
}
echo 'Lockfile structures are valid. Locked installation and platform checks are still required.'.PHP_EOL;
