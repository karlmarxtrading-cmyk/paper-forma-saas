<?php

namespace Tests\Unit;

use PHPUnit\Framework\Attributes\DataProvider;
use PHPUnit\Framework\TestCase;
use RuntimeException;
use Tests\Support\DatabaseSafety;

class DatabaseSafetyTest extends TestCase
{
    public function test_only_in_memory_sqlite_and_explicit_loopback_mysql_are_accepted(): void
    {
        DatabaseSafety::assertSettings('testing', false, 'sqlite', ':memory:', '', null);
        DatabaseSafety::assertSettings('testing', false, 'mysql', 'paperforma_test', '127.0.0.1', 'mysql');
        $this->addToAssertionCount(2);
    }

    /** @return array<string, array{string, bool, string, string, string, ?string}> */
    public static function unsafeTargets(): array
    {
        return [
            'production environment' => ['production', false, 'mysql', 'paperforma_test', '127.0.0.1', 'mysql'],
            'cached configuration' => ['testing', true, 'sqlite', ':memory:', '', null],
            'disk sqlite' => ['testing', false, 'sqlite', '/tmp/customer.sqlite', '', null],
            'customer schema' => ['testing', false, 'mysql', 'paperforma', '127.0.0.1', 'mysql'],
            'external host' => ['testing', false, 'mysql', 'paperforma_test', 'customer.example', 'mysql'],
            'implicit mysql' => ['testing', false, 'mysql', 'paperforma_test', '127.0.0.1', null],
            'wrong matrix' => ['testing', false, 'sqlite', ':memory:', '', 'mysql'],
        ];
    }

    #[DataProvider('unsafeTargets')]
    public function test_unsafe_targets_are_rejected_before_any_connection_or_migration(string $environment,
        bool $cached, string $driver, string $database, string $host, ?string $expected): void
    {
        $this->expectException(RuntimeException::class);
        DatabaseSafety::assertSettings($environment, $cached, $driver, $database, $host, $expected);
    }

    /** @return array<string, array{array<string, mixed>}> */
    public static function alternateTargets(): array
    {
        return [
            'Unix socket overrides loopback host' => [['unix_socket' => '/tmp/customer.sock']],
            'read target differs' => [['read' => ['host' => 'customer.example']]],
            'write target differs' => [['write' => ['host' => 'customer.example']]],
            'host list' => [['host' => ['127.0.0.1', 'customer.example']]],
            'URL overrides host' => [['url' => 'mysql://fixture@customer.example/paperforma_test']],
            'URL overrides schema' => [['url' => 'mysql://fixture@127.0.0.1/customer']],
            'URL adds socket' => [['url' => 'mysql://fixture@127.0.0.1/paperforma_test?unix_socket=/tmp/customer.sock']],
        ];
    }

    #[DataProvider('alternateTargets')]
    public function test_effective_settings_reject_alternate_targets_without_opening_a_connection(array $overrides): void
    {
        $configuration = array_replace(['driver' => 'mysql', 'database' => 'paperforma_test',
            'host' => '127.0.0.1', 'unix_socket' => ''], $overrides);
        $this->expectException(RuntimeException::class);
        DatabaseSafety::assertConfiguration('testing', false, $configuration, 'mysql');
    }

    public function test_explicit_loopback_url_is_validated_without_a_database_process(): void
    {
        DatabaseSafety::assertConfiguration('testing', false, [
            'driver' => 'mysql', 'url' => 'mysql://fixture@127.0.0.1/paperforma_test',
        ], 'mysql');
        $this->addToAssertionCount(1);
    }
}
