<?php

namespace Tests\Feature;

use Illuminate\Filesystem\Filesystem;
use ReflectionMethod;
use Symfony\Component\HttpKernel\Exception\HttpExceptionInterface;
use Tests\Fixtures\StudioOrigin;
use Tests\TestCase;

class StudioAssetFilesystemTest extends TestCase
{
    public function test_even_allowlisted_symlinks_or_traversal_cannot_escape_the_private_dist_root(): void
    {
        // All filesystem mutations are in an isolated fixture, never frozen dist.
        $fixture = sys_get_temp_dir().'/paperforma-path-test-'.bin2hex(random_bytes(8));
        mkdir($fixture.'/tests/Fixtures/LegacyStudio', 0700, true);
        mkdir($fixture.'/outside', 0700);
        file_put_contents($fixture.'/tests/Fixtures/LegacyStudio/safe.svg', '<svg/>');
        file_put_contents($fixture.'/outside/secret.svg', 'private fixture sentinel');
        symlink($fixture.'/outside/secret.svg', $fixture.'/tests/Fixtures/LegacyStudio/escape.svg');
        symlink($fixture.'/outside', $fixture.'/tests/Fixtures/LegacyStudio/directory');
        $base = $this->app->basePath();
        $assets = config('studio_assets');
        $this->app->setBasePath($fixture);
        config(['studio_assets' => [
            '/safe.svg' => 'image/svg+xml',
            '/escape.svg' => 'image/svg+xml',
            '/directory/secret.svg' => 'image/svg+xml',
            '/../outside/secret.svg' => 'image/svg+xml',
        ]]);
        try {
            $method = new ReflectionMethod(StudioOrigin::class, 'asset');
            $middleware = new StudioOrigin;
            $safe = $method->invoke($middleware, '/safe.svg');
            $this->assertSame(200, $safe->getStatusCode());
            $this->assertSame(realpath($fixture.'/tests/Fixtures/LegacyStudio/safe.svg'), $safe->getFile()->getRealPath());
            foreach (['/escape.svg', '/directory/secret.svg', '/../outside/secret.svg', '/%2e%2e/outside/secret.svg', '/directory\\secret.svg'] as $path) {
                try {
                    $method->invoke($middleware, $path);
                    $this->fail('Unexpected private asset access: '.$path);
                } catch (HttpExceptionInterface $exception) {
                    $this->assertSame(404, $exception->getStatusCode());
                }
            }
        } finally {
            $this->app->setBasePath($base);
            config(['studio_assets' => $assets]);
            (new Filesystem)->deleteDirectory($fixture);
        }
    }
}
