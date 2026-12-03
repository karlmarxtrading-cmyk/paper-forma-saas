<?php

namespace Tests\Feature\Auth;

use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Route;
use PHPUnit\Framework\Attributes\DataProvider;
use Tests\TestCase;

class MalformedLimiterInputTest extends TestCase
{
    use RefreshDatabase;

    /** @return array<string, array{string, array<string, mixed>, string}> */
    public static function malformedCredentials(): array
    {
        return [
            'login empty-array identity' => ['login.store', ['email' => [], 'password' => 'Private-fixture-password-marker'], 'email'],
            'passkey empty-array ID' => ['passkey.login', ['credential' => ['id' => []]], 'credential.id'],
            'passkey nonempty-array ID' => ['passkey.login', ['credential' => ['id' => ['Private-fixture-key-marker']]], 'credential.id'],
        ];
    }

    #[DataProvider('malformedCredentials')]
    public function test_malformed_limiter_input_reaches_validation_without_a_server_error(string $route, array $input, string $field): void
    {
        config(['app.debug' => false]);
        if ($route === 'passkey.login') {
            $this->assertFalse(Route::has($route));
            $this->postJson('/passkeys/login', $input)->assertNotFound();
            $this->assertGuest();

            return;
        }
        $response = $this->postJson(route($route), $input)
            ->assertUnprocessable()->assertJsonValidationErrors($field);
        $this->assertStringNotContainsString('Private-fixture-password-marker', $response->getContent());
        $this->assertStringNotContainsString('Private-fixture-key-marker', $response->getContent());
        $this->assertStringNotContainsString('TypeError', $response->getContent());
        $this->assertStringNotContainsString('Array to string conversion', $response->getContent());
        $this->assertGuest();
    }

    /** @return array<string, array{string, array<string, mixed>, int}> */
    public static function invalidInputBudgets(): array
    {
        return [
            'login' => ['login.store', ['email' => [], 'password' => 'Private-fixture-password-marker'], 5],
            'passkey' => ['passkey.login', ['credential' => ['id' => ['Private-fixture-key-marker']]], 10],
        ];
    }

    #[DataProvider('invalidInputBudgets')]
    public function test_malformed_input_budget_is_shared_across_session_rotation(string $route, array $input, int $limit): void
    {
        if ($route === 'passkey.login') {
            $this->assertFalse(Route::has($route));
            $this->postJson('/passkeys/login', $input)->assertNotFound();
            session()->invalidate();
            $this->postJson('/passkeys/login', $input)->assertNotFound();
            $this->assertGuest();

            return;
        }
        for ($i = 0; $i < $limit; $i++) {
            $this->postJson(route($route), $input)->assertUnprocessable();
        }
        session()->invalidate();
        $this->postJson(route($route), $input)->assertTooManyRequests();
        $this->assertGuest();
    }
}
