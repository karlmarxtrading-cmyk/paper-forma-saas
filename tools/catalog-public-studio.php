<?php

// Compile the private response allowlist from the canonical emitted dist only.
if ($argc > 2 || ($argc === 2 && $argv[1] !== '--check')) {
    fwrite(STDERR, "Usage: php tools/catalog-public-studio.php [--check]\n");
    exit(64);
}
$root = __DIR__.'/../studio-source';
$dir = $root.'/dist';
$rules = [];
foreach (file($dir.'/_headers', FILE_IGNORE_NEW_LINES | FILE_SKIP_EMPTY_LINES) as $line) {
    if ($line[0] === '/') {
        $pattern = $line;
        $rules[$pattern] = [];
    } elseif (trim($line)[0] === '!') {
        $rules[$pattern][trim(substr(trim($line), 1))] = null;
    } else {
        [$key, $value] = explode(':', trim($line), 2);
        $rules[$pattern][$key] = trim($value);
    }
}
$inventory = json_decode(file_get_contents($dir.'/offline-inventory.json'), true, flags: JSON_THROW_ON_ERROR);
$build = json_decode(file_get_contents($root.'/dist.build-manifest.json'), true, flags: JSON_THROW_ON_ERROR);
$package = json_decode(file_get_contents($root.'/package.json'), true, flags: JSON_THROW_ON_ERROR);
if ($build['profile'] !== 'production' || $inventory['base'] !== '/studio/' || $inventory['version'] !== $package['version']
    || $build['version'] !== $inventory['version'] || ! hash_equals($inventory['headersSha256'], hash_file('sha256', $dir.'/_headers'))) {
    throw new RuntimeException('Studio release identities or headers disagree.');
}
$names = ['sw.js', 'offline-inventory.json'];
foreach ($inventory['entries'] as $entry) {
    if (! str_starts_with($entry['path'], '/studio/')) {
        throw new RuntimeException('Wrong studio base');
    }
    $name = substr($entry['path'], 8);
    if (! preg_match('~\A[A-Za-z0-9_./-]+\z~D', $name) || str_contains($name, '..') || str_starts_with($name, '/')
        || ! hash_equals($entry['sha256'], hash_file('sha256', $dir.'/'.$name))) {
        throw new RuntimeException('Invalid studio inventory entry');
    }
    if (in_array($name, $names, true) || $name === '_headers') {
        throw new RuntimeException('Duplicate or reserved Studio asset.');
    }
    $names[] = $name;
}
$types = ['js' => 'text/javascript', 'css' => 'text/css', 'html' => 'text/html', 'json' => 'application/json', 'txt' => 'text/plain', 'svg' => 'image/svg+xml', 'woff2' => 'font/woff2', 'woff' => 'font/woff', 'ttf' => 'font/ttf', 'png' => 'image/png', 'jpg' => 'image/jpeg', 'webp' => 'image/webp', 'ico' => 'image/x-icon'];
$catalog = [];
foreach ($names as $name) {
    $ext = pathinfo($name, PATHINFO_EXTENSION);
    $mime = $types[$ext] ?? throw new RuntimeException('Unknown MIME: '.$name);
    $headers = ['Content-Type' => $mime.(in_array($ext, ['js', 'css', 'html', 'json', 'txt'], true) ? '; charset=utf-8' : ''), 'Cache-Control' => 'public, no-cache'];
    foreach ($rules as $pattern => $add) {
        if (fnmatch($pattern, '/studio/'.$name)) {
            foreach ($add as $k => $v) {
                if ($v === null) {
                    unset($headers[$k]);
                } else {
                    $headers[$k] = $v;
                }
            }
        }
    }
    if ($name === 'sw.js') {
        $headers['Service-Worker-Allowed'] = '/studio/';
    }
    $catalog[$name] = ['sha256' => hash_file('sha256', $dir.'/'.$name), 'headers' => $headers];
}
ksort($catalog);
$actual = [];
foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::SELF_FIRST) as $entry) {
    if ($entry->isLink()) {
        throw new RuntimeException('Unexpected symlink in the Studio distribution.');
    }
    if ($entry->isFile()) {
        $name = str_replace(DIRECTORY_SEPARATOR, '/', substr($entry->getPathname(), strlen($dir) + 1));
        $actual[$name] = hash_file('sha256', $entry->getPathname());
    }
}
ksort($actual, SORT_STRING);
$expected = $names;
$expected[] = '_headers';
sort($expected, SORT_STRING);
if (array_keys($actual) !== $expected) {
    throw new RuntimeException('Public inventory differs from the Studio distribution.');
}
$hash = hash_init('sha256');
foreach ($actual as $name => $digest) {
    hash_update($hash, 'dist/'.$name."\0".$digest."\n");
}
if (! hash_equals($build['distTreeSha256'], hash_final($hash))) {
    throw new RuntimeException('Studio distribution differs from the build manifest.');
}
$json = json_encode(['version' => $inventory['version'], 'files' => $catalog], JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES)."\n";
// OPcache can share this immutable route inventory. Each request still authenticates and checks entitlement.
$compiled = "<?php\nreturn ".var_export(['version' => $inventory['version'], 'files' => $catalog], true).";\n";
foreach ([$root.'/http-manifest.json' => $json, dirname($root).'/bootstrap/studio-catalog.php' => $compiled] as $file => $bytes) {
    if ($argc === 2) {
        if (! is_file($file) || file_get_contents($file) !== $bytes) {
            throw new RuntimeException('Served catalog differs from the verified release.');
        }
    } elseif (file_put_contents($file, $bytes) !== strlen($bytes)) {
        throw new RuntimeException('Studio catalog write failed.');
    }
}
echo count($catalog).' protected Studio catalog members verified for '.$inventory['version'].".\n";
