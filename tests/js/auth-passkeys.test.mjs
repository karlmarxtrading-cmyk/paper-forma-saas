import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = {
    Alpine: { data() {} },
    Passkeys: { isSupported: () => true },
    addEventListener() {},
    removeEventListener() {},
};
globalThis.document = { addEventListener() {} };
globalThis.navigator ??= { userAgent: 'Fixture browser' };
const { passkeyVerify, passkeyRegistration } = await import('./fixtures/retired-passkeys.mjs');

test('verification uses root routes when Alpine changes $el to the clicked button', async () => {
    const component = passkeyVerify();
    const routes = { optionsUrl: '/passkey/options', submitUrl: '/passkey/login', fallbackUrl: '/dashboard' };
    component.$el = { dataset: routes };
    component.init();
    component.$el = { dataset: {} };
    let destination;
    window.Passkeys.verify = async ({ routes: received }) => {
        assert.deepEqual(received, { options: routes.optionsUrl, submit: routes.submitUrl });
        return {};
    };
    window.Livewire = { navigate: (url) => { destination = url; } };
    await component.verify();
    assert.equal(destination, '/dashboard');
    assert.equal(component.error, null);
    assert.equal(component.loading, false);
});

test('registration uses the root login URL after the button initiates WebAuthn', async () => {
    const component = passkeyRegistration();
    component.$el = { dataset: { loginUrl: 'https://portal.fixture.test/login' } };
    component.init();
    component.$el = { dataset: {} };
    component.name = 'Fixture authenticator';
    let destination;
    window.Passkeys.register = async ({ name }) => {
        assert.equal(name, 'Fixture authenticator');
    };
    window.location = { assign: (url) => { destination = url; } };
    await component.register();
    assert.equal(destination, 'https://portal.fixture.test/login');
    assert.equal(component.error, null);
    assert.equal(component.loading, false);
});
