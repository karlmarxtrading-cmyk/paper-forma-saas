<?php

namespace App\Support;

final class CanonicalOrigins
{
    /** @return array{origin:string,scheme:string,host:string,port:int}|null */
    public static function parse(mixed $value, bool $httpsOnly = true): ?array
    {
        if (! is_string($value) || $value === '' || $value !== trim($value)) {
            return null;
        }

        $value = str_ends_with($value, '/') ? substr($value, 0, -1) : $value;
        if (! preg_match('~\A(https?)://([a-z0-9.-]+)(?::([0-9]{1,5}))?\z~D', $value, $matches)) {
            return null;
        }

        [$unused, $scheme, $host] = $matches;
        if (($httpsOnly && $scheme !== 'https') || strlen($host) > 253) {
            return null;
        }
        foreach (explode('.', $host) as $label) {
            if (strlen($label) > 63 || ! preg_match('/\A[a-z0-9](?:[a-z0-9-]*[a-z0-9])?\z/D', $label)) {
                return null;
            }
        }

        $defaultPort = $scheme === 'https' ? 443 : 80;
        $port = isset($matches[3]) ? (int) $matches[3] : $defaultPort;
        if ($port < 1 || $port > 65535 || (isset($matches[3]) && (string) $port !== $matches[3])) {
            return null;
        }

        return [
            'origin' => $scheme.'://'.$host.($port === $defaultPort ? '' : ':'.$port),
            'scheme' => $scheme,
            'host' => $host,
            'port' => $port,
        ];
    }

    /** @return array{origin:string,scheme:string,host:string,port:int}|null */
    public static function portal(): ?array
    {
        return self::parse(config('app.url'), ! app()->environment(['local', 'testing']));
    }

    /** @return array{origin:string,scheme:string,host:string,port:int}|null */
    public static function studio(): ?array
    {
        return self::parse(config('studio.origin'));
    }
}
