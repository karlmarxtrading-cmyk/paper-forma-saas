"""Actual UI MFA and Chromium virtual-authenticator ceremonies.

Called inside the isolated HTTPS browser harness. Ephemeral passwords, TOTP,
recovery codes and WebAuthn private keys are never included in the report.
"""
import re
import time
from urllib.parse import urlsplit


class AuthBrowserFailure(AssertionError):
    def __init__(self, message, report):
        super().__init__(message)
        self.auth_report = report


def exercise_auth(page, context, portal, password, fixture) -> dict:
    report = {"checks": {}, "expected_http_error_urls": [], "mfa_enabled": False}
    secrets = {password}
    stage = "initial security page"
    authenticator = None
    cdp = None

    def checked(name):
        report["checks"][name] = True

    def password_login():
        page.goto(portal + "/login")
        page.locator("input[name=email]").fill("studio-browser@example.test")
        page.locator("input[name=password]").fill(password)
        with page.expect_navigation(wait_until="domcontentloaded"):
            page.locator("button[type=submit]").click()

    def logout():
        # Submit the actual CSRF-bearing application form in the browser.
        page.goto(portal + "/dashboard")
        with page.expect_navigation(wait_until="domcontentloaded") as completed:
            page.locator('form[action$="/logout"]').first.evaluate("form => form.requestSubmit()")
        assert completed.value.status == 200
        # Fortify's logout response redirects home. Loading the guest-only login
        # page proves logout completed and prepares the next actual sign-in.
        page.goto(portal + "/login")
        page.wait_for_url(portal + "/login")

    def security_page():
        page.goto(portal + "/settings/security")
        confirm = page.locator("[data-test=confirm-password-button]")
        if confirm.count():
            page.locator("input[name=password]").fill(password)
            confirm.click()
        page.wait_for_url(portal + "/settings/security")

    def livewire_response(method):
        return page.expect_response(lambda response: response.request.method == "POST"
                                    and method in (response.request.post_data or ""))

    try:
        security_page()
        stage = "MFA setup"
        with livewire_response("start-two-factor-setup") as enabled:
            page.get_by_role("button", name="Enable 2FA", exact=True).click()
        assert enabled.value.status == 200
        page.locator('input[x-ref="setupKey"]').wait_for(state="visible")
        page.locator('[wire\\:click="showVerificationIfNecessary"]').click()
        code = fixture("totp")["code"]
        setup_code = code
        secrets.add(code)
        page.get_by_label("Kode autentikator (6 digit)", exact=True).fill(code)
        with livewire_response("confirmTwoFactor") as confirmed:
            page.get_by_role("button", name="Confirm", exact=True).click()
        assert confirmed.value.status == 200
        page.get_by_role("button", name="Disable 2FA", exact=True).wait_for()
        assert fixture("auth-state")["mfa_enabled"]
        report["mfa_enabled"] = True
        checked("mfa_real_ui_setup_and_confirmation")

        stage = "MFA recovery-code regeneration and next Livewire request"
        with livewire_response("viewRecoveryCodes") as viewed:
            page.get_by_role("button", name="View recovery codes", exact=True).click()
        assert viewed.value.status == 200
        codes = page.get_by_role("list", name="Recovery codes").get_by_role("listitem")
        codes.first.wait_for()
        previous = codes.all_inner_texts()
        secrets.update(previous)
        with livewire_response("regenerateRecoveryCodes") as regenerated:
            page.get_by_role("button", name="Regenerate codes", exact=True).click()
        assert regenerated.value.status == 200
        page.wait_for_function("""previous => {
            const items = [...document.querySelectorAll('[aria-label="Recovery codes"] [role=listitem]')];
            return items.length > 0 && items.every(item => !previous.includes(item.textContent.trim()));
        }""", arg=[value.strip() for value in previous])
        page.get_by_role("button", name="Hide recovery codes", exact=True).click()
        with livewire_response("viewRecoveryCodes") as viewed_again:
            page.get_by_role("button", name="View recovery codes", exact=True).click()
        assert viewed_again.value.status == 200
        current = codes.all_inner_texts()
        assert current and not set(previous).intersection(current)
        recovery = current[0].strip()
        secrets.update(current)
        checked("mfa_regeneration_preserves_current_livewire_session")

        stage = "recovery-code sign-in"
        logout()
        password_login()
        page.wait_for_url(portal + "/two-factor-challenge")
        page.get_by_text("login using a recovery code", exact=True).click()
        page.locator("input[name=recovery_code]").fill(recovery)
        page.get_by_role("button", name="Continue", exact=True).click()
        page.wait_for_url(re.compile(r"/(?:dashboard|account)$"))
        checked("mfa_real_recovery_login")

        stage = "used recovery-code rejection and TOTP sign-in"
        logout()
        password_login()
        page.wait_for_url(portal + "/two-factor-challenge")
        page.get_by_text("login using a recovery code", exact=True).click()
        page.locator("input[name=recovery_code]").fill(recovery)
        with page.expect_navigation(wait_until="domcontentloaded"):
            page.get_by_role("button", name="Continue", exact=True).click()
        page.get_by_text("The provided two factor recovery code was invalid.", exact=True).wait_for()
        assert page.locator("input[name=recovery_code]").input_value() == ""
        checked("recovery_code_single_use_and_no_old_input")
        page.get_by_text("login using an authentication code", exact=True).click()
        # With the real shared cache, the setup confirmation already consumed
        # its time-step's code. Wait for an actually new OTP; never clear replay
        # protection or rate-limit counters to make the fixture pass.
        deadline = time.monotonic() + 35
        while True:
            code = fixture("totp")["code"]
            if code != setup_code:
                break
            assert time.monotonic() < deadline, "A new TOTP time step did not become available"
            time.sleep(0.5)
        secrets.add(code)
        otp_inputs = page.locator('[x-ref="otp"] input:not([type=hidden])')
        assert otp_inputs.count() == 6
        for index, digit in enumerate(code):
            otp_inputs.nth(index).fill(digit)
        page.get_by_role("button", name="Continue", exact=True).click()
        page.wait_for_url(re.compile(r"/(?:dashboard|account)$"))
        checked("mfa_real_totp_login")

        stage = "MFA disable"
        security_page()
        with livewire_response('"method":"disable"') as disabled:
            page.get_by_role("button", name="Disable 2FA", exact=True).click()
        assert disabled.value.status == 200
        page.get_by_role("button", name="Enable 2FA", exact=True).wait_for()
        assert not fixture("auth-state")["mfa_enabled"]
        report["mfa_enabled"] = False
        checked("mfa_disable_preserves_current_session")

        stage = "virtual WebAuthn registration"
        cdp = context.new_cdp_session(page)
        cdp.send("WebAuthn.enable", {"enableUI": False})
        authenticator = cdp.send("WebAuthn.addVirtualAuthenticator", {"options": {
            "protocol": "ctap2", "transport": "internal", "hasResidentKey": True,
            "hasUserVerification": True, "isUserVerified": True,
            "automaticPresenceSimulation": True,
        }})["authenticatorId"]
        # Refresh the document/CSRF after the completed MFA transition.
        security_page()
        page.get_by_role("button", name="Add passkey", exact=True).click()
        page.get_by_label("Passkey name", exact=True).fill("Browser qualification key")
        page.get_by_role("button", name="Register passkey", exact=True).click()
        page.wait_for_url(portal + "/login")
        assert fixture("auth-state")["passkeys"] == 1
        credentials = cdp.send("WebAuthn.getCredentials", {"authenticatorId": authenticator})["credentials"]
        assert len(credentials) == 1 and credentials[0]["rpId"] == urlsplit(portal).hostname
        assert credentials[0]["isResidentCredential"]
        checked("webauthn_real_resident_registration_and_rp_binding")

        stage = "virtual WebAuthn sign-in and assertion replay rejection"
        submit = page.locator('[x-data="passkeyVerify"]').get_attribute("data-submit-url")
        with page.expect_response(lambda response: response.url == submit and response.request.method == "POST") as signed_in:
            page.get_by_role("button", name="Sign in with a passkey", exact=True).click()
        assert signed_in.value.status == 200
        assertion = signed_in.value.request.post_data_json
        page.wait_for_url(re.compile(r"/(?:dashboard|account)$"))
        checked("webauthn_real_passwordless_login")
        logout()
        replay_status = page.evaluate("""async ({url, assertion}) => {
            const response = await fetch(url, {
                method: 'POST', credentials: 'same-origin',
                headers: {'Accept': 'application/json', 'Content-Type': 'application/json',
                    'X-CSRF-TOKEN': document.querySelector('input[name="_token"]').value},
                body: JSON.stringify(assertion),
            });
            return response.status;
        }""", {"url": submit, "assertion": assertion})
        assert replay_status == 422
        report["expected_http_error_urls"].append(submit)
        checked("webauthn_assertion_replay_rejected")
        page.get_by_role("button", name="Sign in with a passkey", exact=True).click()
        page.wait_for_url(re.compile(r"/(?:dashboard|account)$"))

        stage = "duplicate virtual-authenticator registration"
        security_page()
        page.get_by_role("button", name="Add passkey", exact=True).click()
        page.get_by_label("Passkey name", exact=True).fill("Duplicate fixture key")
        page.get_by_role("button", name="Register passkey", exact=True).click()
        page.locator('[x-data="passkeyRegistration"] p[x-text="error"]').wait_for(state="visible")
        assert fixture("auth-state")["passkeys"] == 1
        checked("webauthn_duplicate_authenticator_rejected")
        page.locator('[x-data="passkeyRegistration"]').get_by_role("button", name="Cancel", exact=True).click()

        stage = "passkey removal and revoked authenticator rejection"
        page.locator('[wire\\:click^="confirmDelete("]').click()
        page.get_by_role("button", name="Remove passkey", exact=True).click()
        page.wait_for_url(portal + "/login")
        assert fixture("auth-state")["passkeys"] == 0
        with page.expect_response(lambda response: response.url == submit and response.request.method == "POST") as revoked:
            page.get_by_role("button", name="Sign in with a passkey", exact=True).click()
        assert revoked.value.status == 422
        if submit not in report["expected_http_error_urls"]:
            report["expected_http_error_urls"].append(submit)
        assert page.url == portal + "/login"
        checked("webauthn_removed_credential_cannot_sign_in")

        stage = "restore password-only synthetic session"
        password_login()
        page.wait_for_url(re.compile(r"/(?:dashboard|account)$"))
        assert fixture("auth-state") == {"mfa_enabled": False, "passkeys": 0}
        checked("synthetic_account_restored_for_studio_flow")
        return report
    except Exception as error:
        detail = str(error)
        for secret in secrets:
            if secret:
                detail = detail.replace(secret, "[ephemeral credential redacted]")
        raise AuthBrowserFailure(f"Authentication browser stage failed ({stage}): {detail}", report) from None
    finally:
        if cdp and authenticator:
            cdp.send("WebAuthn.removeVirtualAuthenticator", {"authenticatorId": authenticator})
            cdp.detach()
