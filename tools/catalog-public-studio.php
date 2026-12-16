<?php

use Illuminate\Filesystem\Filesystem;

// Verify the complete compiler output before deriving the public distribution.
require dirname(__DIR__).'/vendor/autoload.php';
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
$repo = dirname($root);
$public = $repo.'/public/studio';
$fixed = ['docs/guide.css', 'docs/guide.html', 'docs/panduan.html', 'favicon.svg', 'licenses/FONT_NOTICES.txt', 'licenses/THIRD_PARTY_NOTICES.txt', 'print.html', 'src/render/mermaid-frame.html', 'sw.js'];
$files = [];
$sources = [];
foreach ($catalog as $name => $entry) {
    if (in_array($name, ['404.html', 'offline-inventory.json', 'index.html'], true)) {
        continue;
    }
    if (! in_array($name, $fixed, true) && ! preg_match('~\Aassets/[A-Za-z0-9_.-]+-[A-Za-z0-9_-]{8}\.(?:js|css|woff2|woff|ttf|svg|png)\z~D', $name)) {
        throw new RuntimeException('Unapproved public filename: '.$name);
    }
    $sources[$name] = $name === 'sw.js' ? $repo.'/public/sw.js' : $dir.'/'.$name;
    $files[$name] = hash_file('sha256', $sources[$name]);
}
foreach ($fixed as $name) {
    if (! isset($files[$name])) {
        throw new RuntimeException('Missing required Studio asset: '.$name);
    }
}
$sessionVersion = substr(hash_file('sha256', $repo.'/public/portal/paid-session.js'), 0, 12);
$shell = str_replace(['<header class="ws-bar">', '<section data-offline-panel></section>', '</head>'], [
    '<header class="ws-bar" tabindex="-1" data-pf-guard>',
    '<section data-online-access><p lang="id">Studio Premium dibuka saat terhubung. Simpan salinan .pfproj di perangkat Anda.</p><p lang="en">Open Premium Studio online. Keep a .pfproj backup on your device.</p></section>',
    '<link rel="stylesheet" href="/portal/studio-access.css"><script defer src="/portal/interaction-guard-v2.js"></script><script defer src="/portal/paid-session.js?v='.$sessionVersion.'"></script></head>',
], file_get_contents($dir.'/index.html'));
$headers = $catalog['index.html']['headers'];
$headers['Cache-Control'] = 'private, no-store, no-transform';
$headers['CDN-Cache-Control'] = 'no-store';
$manifest = ['version' => $build['version'], 'distTreeSha256' => $build['distTreeSha256'], 'shellSha256' => hash('sha256', $shell), 'files' => $files];
$outputs = [
    $root.'/http-manifest.json' => $json,
    $repo.'/bootstrap/studio-shell-headers.json' => json_encode($headers, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES)."\n",
    $repo.'/bootstrap/studio-public.json' => json_encode($manifest, JSON_THROW_ON_ERROR | JSON_UNESCAPED_SLASHES | JSON_PRETTY_PRINT)."\n",
    $repo.'/resources/views/paperforma/generated/studio.html' => $shell,
];
$fs = new Filesystem;
if ($argc === 1) {
    // The build image is private until release. Never expose a partial or stale tree.
    $stage = $repo.'/bootstrap/studio-build-'.bin2hex(random_bytes(8));
    try {
        foreach ($sources as $name => $source) {
            $fs->ensureDirectoryExists(dirname($stage.'/new/'.$name));
            $fs->copy($source, $stage.'/new/'.$name);
            if (! hash_equals($files[$name], hash_file('sha256', $stage.'/new/'.$name))) {
                throw new RuntimeException('Copy verification failed: '.$name);
            }
        }
        if (file_exists($public) || is_link($public)) {
            if (! rename($public, $stage.'/previous')) {
                throw new RuntimeException('Unable to replace public Studio tree.');
            }
        }
        try {
            if (! rename($stage.'/new', $public)) {
                throw new RuntimeException('Unable to install public Studio tree.');
            }
        } catch (Throwable $error) {
            if (is_dir($stage.'/previous')) {
                rename($stage.'/previous', $public);
            }
            throw $error;
        }
        foreach ($outputs as $file => $bytes) {
            $fs->ensureDirectoryExists(dirname($file));
            $fs->replace($file, $bytes, 0644);
        }
    } finally {
        $fs->deleteDirectory($stage);
    }
}
foreach ($outputs as $file => $bytes) {
    if (! is_file($file) || file_get_contents($file) !== $bytes) {
        throw new RuntimeException('Generated release files differ: '.basename($file));
    }
}
require __DIR__.'/verify_core.php';
