<?php

namespace Tests\Feature;

use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class PublicStudioRevalidationTest extends TestCase
{
    public static function mutablePaths(): array
    {
        return [['/workspace/premium'], ['/studio/index.html']];
    }

    #[DataProvider('mutablePaths')]
    public function test_an_older_release_is_served_to_a_browser_with_a_newer_file_timestamp(string $path): void
    {
        $future = now()->addDay()->toRfc7231String();
        foreach ([['If-Modified-Since' => $future], ['If-None-Match' => '*'], ['Range' => 'bytes=0-90']] as $headers) {
            $response = $this->get($path, $headers)->assertRedirect();
            $this->assertStringContainsString('no-store', $response->headers->get('Cache-Control'));
            $response->assertDontSee('id="editor"', false);
        }
        $this->assertFileEquals(public_path('sw.js'), public_path('studio/sw.js'));
    }
}
