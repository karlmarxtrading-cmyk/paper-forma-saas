<?php

// Archive a verified immutable Studio build for clients that loaded the preceding version.
declare(strict_types=1);

$source = realpath($argv[1] ?? '');
if ($argc !== 2 || $source === false || ! is_file($source.'/http-manifest.json')) {
    fwrite(STDERR, "Usage: php tools/retain-public-studio.php /path/to/verified/studio-source\n");
    exit(2);
}
$manifest = file_get_contents($source.'/http-manifest.json');
$catalog = json_decode($manifest, true, flags: JSON_THROW_ON_ERROR);
$version = $catalog['version'];
if (! is_string($version) || ! preg_match('/\A[0-9][A-Za-z0-9.+-]{0,64}\z/D', $version)
    || empty($catalog['files']['index.html']) || empty($catalog['files']['print.html'])) {
    throw new RuntimeException('Invalid release catalog');
}
$base = __DIR__.'/../storage/app/private/paperforma-public-releases';
if (! is_dir($base) && ! mkdir($base, 0700, true) && ! is_dir($base)) {
    throw new RuntimeException('Cannot create release store');
}
$lock = fopen($base.'/.retain.lock', 'c');
if (! $lock || ! flock($lock, LOCK_EX)) {
    throw new RuntimeException('Cannot lock release store');
}
$dest = $base.'/'.$version;
$existing = is_dir($dest);
if ($existing && ! hash_equals($manifest, file_get_contents($dest.'/http-manifest.json'))) {
    throw new RuntimeException('This version already identifies a different build');
}
$work = $existing ? $dest : $base.'/.partial-'.bin2hex(random_bytes(8));
try {
    foreach ($catalog['files'] as $name => $entry) {
        if (! preg_match('~\A[A-Za-z0-9_-]+(?:[./-][A-Za-z0-9_-]+)*\z~D', $name)) {
            throw new RuntimeException('Invalid catalog filename');
        }
        $path = $source.'/dist/'.$name;
        $target = $work.'/dist/'.$name;
        if (realpath($path) !== $path || ! is_file($path) || ! hash_equals($entry['sha256'], hash_file('sha256', $path))) {
            throw new RuntimeException('Invalid input asset '.$name);
        }
        if (! $existing) {
            if (! is_dir(dirname($target)) && ! mkdir(dirname($target), 0700, true)) {
                throw new RuntimeException('Cannot stage asset');
            }
            if (! copy($path, $target)) {
                throw new RuntimeException('Cannot copy asset');
            }
        }
        if (! is_file($target) || ! hash_equals($entry['sha256'], hash_file('sha256', $target))) {
            throw new RuntimeException('Retained file mismatch '.$name);
        }
    }
    if (! $existing && (file_put_contents($work.'/http-manifest.json', $manifest) !== strlen($manifest) || ! rename($work, $dest))) {
        throw new RuntimeException('Cannot commit release');
    }
} finally {
    if (! $existing && is_dir($work)) {
        foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($work, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST) as $entry) {
            $entry->isDir() ? rmdir($entry->getPathname()) : unlink($entry->getPathname());
        }
        rmdir($work);
    }
    flock($lock, LOCK_UN);
}
echo $version, ' ', count($catalog['files']), " verified assets\n";
