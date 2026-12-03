<?php

namespace Tests\Feature;

use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PublicStudioRevalidationTest extends TestCase
{
    public static function mutablePaths(): array
    {
        return [['/studio/sw.js', 'sw.js'], ['/studio/index.html', 'index.html'], ['/studio/print.html', 'print.html']];
    }

    #[DataProvider('mutablePaths')]
    public function test_an_older_release_is_served_to_a_browser_with_a_newer_file_timestamp(string $path, string $file): void
    {
        $digest = hash_file('sha256', base_path('studio-source/dist/'.$file));
        $etag = '"'.$digest.'"';
        $future = now()->addDay()->toRfc7231String();
        foreach ([['If-Modified-Since' => $future], ['If-None-Match' => $etag], ['Range' => 'bytes=0-90']] as $headers) {
            $res = $this->get($path, $headers);
            $this->assertStringContainsString('no-store', $res->headers->get('Cache-Control'));
            if ($file === 'sw.js') {
                $res->assertOk();
                $this->assertSame(file_get_contents(resource_path('js/retire-root-worker.js')), $res->getContent());
            } else {
                $res->assertUnauthorized();
                $this->assertNotSame($digest, hash('sha256', $res->getContent()));
            }
        }
    }
}
