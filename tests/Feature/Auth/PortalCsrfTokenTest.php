<?php

namespace Tests\Feature\Auth;

use App\Models\User;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Illuminate\Support\Facades\Session;
use Illuminate\Testing\TestResponse;
use Symfony\Component\HttpFoundation\Response;
use Tests\TestCase;

class PortalCsrfTokenTest extends TestCase
{
    use RefreshDatabase;

    protected function setUp(): void
    {
        parent::setUp();

        // The base TestCase has already validated the disposable test database.
        // Change only this application instance's environment after bootstrap:
        // Laravel otherwise skips request-forgery checks while running tests.
        // Database, mail, session and cache configuration remain the test values.
        $this->app->instance('env', 'local');
        $this->assertFalse($this->app->runningUnitTests());
        $this->withHeader('Sec-Fetch-Site', 'same-origin');
    }

    public function test_same_origin_login_with_missing_token_is_denied_without_changing_the_session(): void
    {
        $user = User::factory()->create();
        $form = $this->openLoginForm();

        $this->post(route('login.store'), [
            'email' => $user->email,
            'password' => 'password',
        ])->assertStatus(419);

        $this->assertGuest();
        $this->assertSame($form['id'], Session::getId());
        $this->assertSame($form['token'], Session::token());
    }

    public function test_same_origin_login_with_incorrect_token_is_denied_without_changing_the_session(): void
    {
        $user = User::factory()->create();
        $form = $this->openLoginForm();

        $this->post(route('login.store'), [
            '_token' => 'incorrect-session-token',
            'email' => $user->email,
            'password' => 'password',
        ])->assertStatus(419);

        $this->assertGuest();
        $this->assertSame($form['id'], Session::getId());
        $this->assertSame($form['token'], Session::token());
    }

    public function test_matching_token_allows_same_origin_login_and_logout_and_failed_logout_preserves_authentication(): void
    {
        $user = User::factory()->create();
        $form = $this->openLoginForm();

        $response = $this->post(route('login.store'), [
            '_token' => $form['token'],
            'email' => $user->email,
            'password' => 'password',
        ])->assertRedirect(route('dashboard', absolute: false));

        $this->assertAuthenticatedAs($user);
        $this->assertNotSame($form['id'], Session::getId());
        $this->rememberSessionCookie($response);
        $authenticatedId = Session::getId();
        $authenticatedToken = Session::token();

        foreach ([[], ['_token' => 'incorrect-session-token']] as $input) {
            $this->post(route('logout'), $input)->assertStatus(419);
            $this->assertAuthenticatedAs($user);
            $this->assertSame($authenticatedId, Session::getId());
            $this->assertSame($authenticatedToken, Session::token());
        }

        $this->post(route('logout'), ['_token' => $authenticatedToken])
            ->assertRedirect(route('home'));

        $this->assertGuest();
        $this->assertNotSame($authenticatedId, Session::getId());
    }

    /** @return array{id: string, token: string} */
    private function openLoginForm(): array
    {
        $response = $this->get(route('login'))->assertOk();
        $this->rememberSessionCookie($response);
        $token = Session::token();

        return ['id' => Session::getId(), 'token' => $token];
    }

    /** @param TestResponse<Response> $response */
    private function rememberSessionCookie(TestResponse $response): void
    {
        $name = config('session.cookie');
        $this->assertIsString($name);
        $cookie = $response->getCookie($name);
        $this->assertNotNull($cookie);
        $value = $cookie->getValue();
        $this->assertIsString($value);
        $this->withCookie($name, $value);
    }
}
