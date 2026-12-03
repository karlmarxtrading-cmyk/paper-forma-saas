import assert from 'node:assert/strict';
import test from 'node:test';

globalThis.window = { Alpine: { data() {} } };
globalThis.document = { addEventListener() {} };
const { accountSecurity } = await import('../../resources/js/account-security.js');

for (const fail of [false, true]) {
    for (const [action, remote, fields] of [
        ['saveProfile', 'updateProfileInformation', ['currentPassword', 'adminCode']],
        ['savePassword', 'updatePassword', ['currentPassword', 'newPassword', 'passwordConfirmation']],
        ['deleteAccount', 'deleteUser', ['deletionPassword']],
    ]) {
        test(`${action} clears local secrets after ${fail ? 'rejection' : 'success'}`, async () => {
            const component = accountSecurity();
            const values = fields.map((field) => `${field}-synthetic-secret`);
            component.$refs = Object.fromEntries(fields.map((field, i) => [field, { value: values[i] }]));
            component.$wire = { [remote]: async (...args) => {
                assert.deepEqual(args, values);
                if (fail) throw new Error('synthetic transport failure');
            } };
            if (fail) await assert.rejects(component[action](), /synthetic transport failure/);
            else await component[action]();
            for (const field of fields) assert.equal(component.$refs[field].value, '');
            assert.equal(component.saving, false);
            assert.equal(Object.hasOwn(component, 'password'), false);
            assert.equal(Object.hasOwn(component, 'admin_code'), false);
        });
    }
    test(`confirmMfa clears local code after ${fail ? 'rejection' : 'success'}`, async () => {
        const component = accountSecurity();
        component.code = '123456';
        component.$wire = { confirmTwoFactor: async (code) => {
            assert.equal(code, '123456');
            if (fail) throw new Error('synthetic transport failure');
        } };
        if (fail) await assert.rejects(component.confirmMfa(), /synthetic transport failure/);
        else await component.confirmMfa();
        assert.equal(component.code, '');
        assert.equal(component.saving, false);
    });
}

test('duplicate clicks do not submit a second credential request', async () => {
    const component = accountSecurity();
    let finish;
    let requests = 0;
    component.$refs = { currentPassword: { value: 'synthetic-secret' } };
    component.$wire = { updateProfileInformation: () => {
        requests++;
        return new Promise((resolve) => { finish = resolve; });
    } };
    const first = component.saveProfile();
    await component.saveProfile();
    assert.equal(requests, 1);
    finish();
    await first;
    assert.equal(component.$refs.currentPassword.value, '');
});
