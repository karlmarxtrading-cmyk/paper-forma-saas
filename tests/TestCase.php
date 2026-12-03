<?php

namespace Tests;

use Illuminate\Foundation\Application;
use Illuminate\Foundation\Testing\TestCase as BaseTestCase;
use Illuminate\Support\Facades\DB;
use Laravel\Fortify\Features;
use Tests\Support\DatabaseSafety;

abstract class TestCase extends BaseTestCase
{
    public function createApplication(): Application
    {
        $app = parent::createApplication();
        $expected = getenv('PAPERFORMA_EXPECT_DB_DRIVER');
        $name = config('database.default');
        $configuration = is_string($name) ? config("database.connections.{$name}") : null;
        if (! is_array($configuration)) {
            throw new \RuntimeException('Tests require an explicit configured database connection.');
        }
        DatabaseSafety::assertConfiguration($app->environment(), $app->configurationIsCached(),
            $configuration, $expected === false ? null : $expected);
        $connection = DB::connection($name);
        if ($connection->getDriverName() === 'mysql') {
            $target = $connection->selectOne('SELECT DATABASE() AS db_name, VERSION() AS version, @@default_storage_engine AS engine');
            if ($target->db_name !== 'paperforma_test' || ! str_starts_with($target->version, '8.4.')
                || strtolower($target->engine) !== 'innodb') {
                throw new \RuntimeException('Effective MySQL target is not the disposable MySQL 8.4 InnoDB fixture.');
            }
        }

        return $app;
    }

    protected function skipUnlessFortifyHas(string $feature, ?string $message = null): void
    {
        if (! Features::enabled($feature)) {
            $this->markTestSkipped($message ?? "Fortify feature [{$feature}] is not enabled.");
        }
    }
}
