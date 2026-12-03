<?php

// PHP's development server router for the isolated qualification harness only.
// Production uses deploy/nginx-origins.conf.example or equivalent edge routing.
if (PHP_SAPI !== 'cli-server' || getenv('PF_BROWSER_FIXTURE') !== 'isolated') {
    http_response_code(404);
    exit;
}
$path = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH);
$public = realpath(__DIR__.'/../public');
$candidate = is_string($path) ? realpath($public.$path) : false;
// Like a standard managed edge, public portal static files are not private.
// Core assets have disjoint paths and therefore always fall through to PHP.
if (is_string($path) && str_starts_with($path, '/portal/') && $candidate && str_starts_with($candidate, $public.DIRECTORY_SEPARATOR)
    && is_file($candidate) && ! str_ends_with($candidate, '.php') && ! str_contains((string) $path, '/.')) {
    return false;
}
// The built-in server otherwise labels an existing public path (favicon.svg)
// as SCRIPT_NAME, which makes Symfony incorrectly strip it from PATH_INFO.
$_SERVER['SCRIPT_NAME'] = '/index.php';
$_SERVER['PHP_SELF'] = '/index.php';
$_SERVER['SCRIPT_FILENAME'] = $public.'/index.php';
require __DIR__.'/../public/index.php';
