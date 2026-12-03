<?php

namespace Tests\Support;

use Illuminate\Database\ConfigurationUrlParser;
use RuntimeException;

final class DatabaseSafety
{
    public static function assertSettings(string $environment, bool $cached, string $driver, string $database,
        string $host, ?string $expected, string $unixSocket = '', bool $readWriteSplit = false): void
    {
        if ($environment !== 'testing' || $cached) {
            throw new RuntimeException('Tests require APP_ENV=testing and uncached configuration.');
        }
        if ($expected !== null && $expected !== $driver) {
            throw new RuntimeException('Effective test database driver differs from the explicitly requested matrix.');
        }
        if ($unixSocket !== '' || $readWriteSplit) {
            throw new RuntimeException('Tests refuse Unix sockets and split read/write targets before connecting.');
        }
        if ($driver === 'sqlite' && $database === ':memory:') {
            return;
        }
        if ($driver === 'mysql' && $database === 'paperforma_test'
            && in_array($host, ['127.0.0.1', '::1'], true) && $expected === 'mysql') {
            return;
        }

        throw new RuntimeException('Refusing a destructive test target outside in-memory SQLite or the explicit disposable loopback MySQL schema.');
    }

    /** @param array<string, mixed> $configuration */
    public static function assertConfiguration(string $environment, bool $cached, array $configuration, ?string $expected): void
    {
        try {
            // DB_URL may override driver, host, schema and Unix socket. Inspect
            // that effective configuration before ConnectionFactory sees it.
            $configuration = (new ConfigurationUrlParser)->parseConfiguration($configuration);
        } catch (\Throwable) {
            throw new RuntimeException('Tests require a valid explicit database configuration.');
        }
        foreach (['driver', 'database', 'host', 'unix_socket'] as $key) {
            if (isset($configuration[$key]) && ! is_string($configuration[$key])) {
                throw new RuntimeException('Tests refuse ambiguous database connection settings.');
            }
        }
        self::assertSettings($environment, $cached, $configuration['driver'] ?? '',
            $configuration['database'] ?? '', $configuration['host'] ?? '', $expected,
            $configuration['unix_socket'] ?? '',
            array_key_exists('read', $configuration) || array_key_exists('write', $configuration));
    }
}
