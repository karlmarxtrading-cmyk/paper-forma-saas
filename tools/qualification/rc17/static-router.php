<?php

// Local stand-in for a web server with public/ as document root and a Laravel fallback.
$path = parse_url($_SERVER['REQUEST_URI'], PHP_URL_PATH);
$public = getcwd();
$file = realpath($public.rawurldecode($path));
if ($file !== false && str_starts_with($file, $public.DIRECTORY_SEPARATOR) && is_file($file) && pathinfo($file, PATHINFO_EXTENSION) !== 'php') {
    return false;
}

require $public.'/index.php';
