"""Real Laravel + SQLite + same-site TLS + Chromium studio qualification.

Requires PHP_BINARY and CHROMIUM_PATH. It uses an isolated temporary database and
actual login/CSRF/launch/exchange, not preissued cookies. The local TLS proxy is a
fixture; this does not qualify a deployed edge/CDN or MySQL concurrency.
"""
import argparse
import fnmatch
import hashlib
import http.client
import json
import mimetypes
import os
import re
import secrets
import socket
import ssl
import subprocess
import tempfile
import threading
import time
from datetime import datetime, timedelta, timezone
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from types import SimpleNamespace
from urllib.parse import urlsplit

from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from cryptography.x509.oid import NameOID
from playwright.sync_api import sync_playwright
from browser_database import isolated_database_env
from browser_auth_flow import AuthBrowserFailure, exercise_auth

ROOT = Path(__file__).resolve().parents[1]
MARKER = 'PF-BROWSER-PRIVATE-DOCUMENT-8F29BD'


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--auth-ceremonies', action='store_true', help='Also run real MFA and virtual-WebAuthn UI ceremonies')
    parser.add_argument('--baseline-dist', type=Path)
    parser.add_argument('--benchmark-fixture', type=Path)
    parser.add_argument('--benchmark-pairs', type=int, default=0)
    parser.add_argument('--php-opcache', action='store_true', help='Load normal PHP OPcache for the fixture server; retain explicit runtime metadata')
    args = parser.parse_args()
    if args.benchmark_pairs < 0 or (args.benchmark_pairs and (not args.baseline_dist or not args.benchmark_fixture)):
        parser.error('Benchmarking requires positive pairs, original --baseline-dist and --benchmark-fixture.')
    baseline_dist = None
    baseline_headers = []
    if args.benchmark_pairs:
        from paired_static import manifest
        baseline_dist = args.baseline_dist.resolve()
        expected = json.loads((ROOT/'evidence/CORE_FROZEN_MANIFEST.json').read_text())
        if manifest(baseline_dist) != {row['path']: row['sha256'] for row in expected['files'] if row['path'].startswith('dist/')}:
            raise AssertionError('Benchmark baseline does not match the original distribution manifest.')
        pattern = None
        for line in (baseline_dist/'_headers').read_text().splitlines():
            if not line.strip():
                continue
            if not line[0].isspace():
                pattern = line.strip()
            elif line.strip().startswith('! '):
                baseline_headers.append((pattern, line.strip()[2:], None))
            else:
                key, value = line.strip().split(':', 1)
                baseline_headers.append((pattern, key, value.strip()))
    args.output.mkdir(parents=True, exist_ok=True)
    report = {'result': 'RUNNING', 'scope': 'Real Laravel, real login/CSRF, SQLite, local same-site HTTPS reverse proxy; no deployed CDN or MySQL claim', 'checks': {}}
    (args.output/'result.json').write_text(json.dumps(report, indent=2)+'\n')
    php = os.environ['PHP_BINARY']
    chromium = os.environ['CHROMIUM_PATH']
    php_flags = []
    if args.php_opcache:
        probe = subprocess.run([php, '-r', "echo extension_loaded('Zend OPcache') ? 'yes' : 'no';"], capture_output=True, text=True, check=True)
        if probe.stdout != 'yes':
            php_flags += ['-d', 'zend_extension=opcache.so']
        php_flags += ['-d', 'opcache.enable=1', '-d', 'opcache.enable_cli=1', '-d', 'opcache.validate_timestamps=1', '-d', 'opcache.revalidate_freq=0', '-d', 'opcache.jit=disable']
    php_probe = subprocess.run([php, *php_flags, '-r', "echo json_encode(['php'=>PHP_VERSION,'opcache_loaded'=>extension_loaded('Zend OPcache'),'opcache_enabled'=>function_exists('opcache_get_status') && (opcache_get_status(false)['opcache_enabled'] ?? false),'opcache_enable_cli'=>ini_get('opcache.enable_cli'),'opcache_jit'=>ini_get('opcache.jit')]);"], capture_output=True, text=True, check=True)
    report['php_runtime'] = json.loads(php_probe.stdout)
    report['php_runtime']['server'] = 'single-process PHP development server, local SQLite; not production FPM or Cloud capacity'
    report['php_runtime']['server_flags'] = php_flags
    if args.php_opcache and not report['php_runtime']['opcache_enabled']:
        raise AssertionError('Requested PHP OPcache is not enabled.')
    errors, violations, requests = [], [], []
    with tempfile.TemporaryDirectory(prefix='paperforma-browser-') as directory:
        temp = Path(directory)
        isolation = isolated_database_env(ROOT, temp, os.environ)
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            php_port = sock.getsockname()[1]
        php_output = (temp / 'php-server.log').open('w')

        class Proxy(BaseHTTPRequestHandler):
            protocol_version = 'HTTP/1.1'

            def dispatch(self):
                report['proxy_requests'] = report.get('proxy_requests', 0) + 1
                if baseline_dist and urlsplit('https://'+self.headers.get('Host', '')).hostname == 'baseline.paperforma.localhost':
                    path = urlsplit(self.path).path
                    target = (baseline_dist/('index.html' if path == '/' else path.lstrip('/'))).resolve()
                    if not target.is_file() and target.suffix == '':
                        target = target.with_suffix('.html')
                    if self.command not in ('GET', 'HEAD') or not target.is_relative_to(baseline_dist) or not target.is_file():
                        self.send_error(404)
                        return
                    data = target.read_bytes()
                    headers = {'Content-Type': mimetypes.guess_type(target)[0] or 'application/octet-stream'}
                    for pattern, key, value in baseline_headers:
                        if fnmatch.fnmatchcase(path, pattern):
                            if value is None:
                                headers.pop(key, None)
                            else:
                                headers[key] = value
                    self.send_response(200)
                    for key, value in headers.items():
                        self.send_header(key, value)
                    self.send_header('Content-Length', str(len(data)))
                    self.send_header('Connection', 'close')
                    self.end_headers()
                    if self.command != 'HEAD':
                        self.wfile.write(data)
                    return
                body = self.rfile.read(int(self.headers.get('Content-Length', '0')))
                if self.path == '/_access/exchange':
                    report.setdefault('exchange_observations', []).append({'method': self.command, 'origin': self.headers.get('Origin'), 'fetch_site': self.headers.get('Sec-Fetch-Site')})
                if MARKER.encode() in body or MARKER in self.path or MARKER in str(self.headers):
                    requests.append('DOCUMENT_MARKER_IN_NETWORK')
                headers = {k: v for k, v in self.headers.items() if k.lower() not in ('connection', 'transfer-encoding', 'forwarded') and not k.lower().startswith('x-forwarded-')}
                headers.update({'X-Forwarded-Proto': 'https', 'X-Forwarded-Port': str(self.server.server_port), 'X-Forwarded-For': '127.0.0.1'})
                conn = http.client.HTTPConnection('127.0.0.1', php_port, timeout=30)
                try:
                    conn.request(self.command, self.path, body=body, headers=headers)
                    upstream = conn.getresponse()
                    data = upstream.read()
                    self.send_response(upstream.status)
                    for key, value in upstream.getheaders():
                        if key.lower() not in ('connection', 'transfer-encoding', 'content-length'):
                            self.send_header(key, value)
                    # HEAD retains the origin's Content-Length, without a body.
                    length = upstream.getheader('Content-Length') if self.command == 'HEAD' else str(len(data))
                    self.send_header('Content-Length', length or '0')
                    self.send_header('Connection', 'close')
                    self.end_headers()
                    if self.command != 'HEAD':
                        self.wfile.write(data)
                except (BrokenPipeError, ConnectionResetError, ConnectionAbortedError):
                    # Navigations and page closure can cancel speculative asset
                    # requests. Browser assertions still fail actual load errors.
                    report['proxy_client_cancellations'] = report.get('proxy_client_cancellations', 0) + 1
                finally:
                    conn.close()

            do_GET = do_POST = do_HEAD = dispatch

            def log_message(self, *args):
                pass

        class TLSServer(ThreadingHTTPServer):
            request_queue_size = 128

            def process_request_thread(self, request, client_address):
                # Chrome opens speculative TLS connections. Their handshakes
                # must not block the accept loop for unrelated asset requests.
                try:
                    request.settimeout(15)
                    wrapped = self.tls.wrap_socket(request, server_side=True)
                    super().process_request_thread(wrapped, client_address)
                except (ssl.SSLError, TimeoutError, ConnectionResetError):
                    request.close()

        server = TLSServer(('127.0.0.1', 0), Proxy)
        portal = f'https://portal.paperforma.localhost:{server.server_port}'
        studio = f'https://studio.paperforma.localhost:{server.server_port}'
        baseline = f'https://baseline.paperforma.localhost:{server.server_port}'
        key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
        subject = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, 'paperforma.localhost')])
        cert = (x509.CertificateBuilder().subject_name(subject).issuer_name(subject).public_key(key.public_key())
                .serial_number(x509.random_serial_number()).not_valid_before(datetime.now(timezone.utc) - timedelta(minutes=5))
                .not_valid_after(datetime.now(timezone.utc) + timedelta(days=1))
                .add_extension(x509.SubjectAlternativeName([x509.DNSName('portal.paperforma.localhost'), x509.DNSName('studio.paperforma.localhost'), x509.DNSName('baseline.paperforma.localhost')]), critical=False)
                .sign(key, hashes.SHA256()))
        (temp / 'key.pem').write_bytes(key.private_bytes(serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()))
        (temp / 'cert.pem').write_bytes(cert.public_bytes(serialization.Encoding.PEM))
        tls = ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        tls.load_cert_chain(temp / 'cert.pem', temp / 'key.pem')
        server.tls = tls
        env = os.environ | {
            'APP_ENV': 'testing', 'APP_DEBUG': 'false', 'APP_URL': portal,
            **isolation,
            'SESSION_DRIVER': 'database', 'SESSION_SECURE_COOKIE': 'true', 'SESSION_DOMAIN': '',
            'SESSION_LIFETIME': '120', 'CACHE_STORE': 'database', 'MAIL_MAILER': 'array', 'QUEUE_CONNECTION': 'sync',
            'PAPERFORMA_STUDIO_ORIGIN': studio, 'PAPERFORMA_STUDIO_FIXTURE': 'true',
            'PAPERFORMA_TRUSTED_PROXIES': '127.0.0.1/32', 'PAPERFORMA_REQUIRE_TRUSTED_PROXY': 'true',
            'PF_BROWSER_FIXTURE': 'isolated', 'PF_BROWSER_PASSWORD': 'Browser-fixture-'+secrets.token_hex(16),
        }

        def cli(*cmd):
            result = subprocess.run([php, *cmd], cwd=ROOT, env=env, text=True, capture_output=True, timeout=90)
            if result.returncode:
                raise AssertionError(f'Fixture command failed ({cmd[0]}): {result.stderr or result.stdout}')
            return result.stdout

        def fixture(action):
            return json.loads(cli('tools/browser_fixture.php', action))

        fixture('migrate')
        fixture('seed')
        process = subprocess.Popen([php, *php_flags, '-S', f'127.0.0.1:{php_port}', '-t', 'public', 'tools/qualification_router.php'], cwd=ROOT, env=env, stdout=php_output, stderr=subprocess.STDOUT)
        threading.Thread(target=server.serve_forever, daemon=True).start()
        try:
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                try:
                    with socket.create_connection(('127.0.0.1', php_port), timeout=0.1):
                        break
                except OSError:
                    time.sleep(0.05)
            with sync_playwright() as p:
                probe = http.client.HTTPSConnection('127.0.0.1', server.server_port, context=ssl._create_unverified_context(), timeout=10)
                probe.request('GET', '/login', headers={'Host': urlsplit(portal).netloc})
                response = probe.getresponse()
                report['fixture_tls_probe'] = response.status
                response.read()
                probe.close()
                assert report['fixture_tls_probe'] == 200, report['fixture_tls_probe']
                # The certificate is generated locally for the fixture. This
                # does not qualify production certificate-chain validation.
                def launch_profile():
                    return p.chromium.launch_persistent_context(
                        str(temp/'browser-profile'), executable_path=chromium,
                        args=['--no-proxy-server', '--ignore-certificate-errors'],
                        ignore_https_errors=True, viewport={'width': 1440, 'height': 1000},
                    )

                context = launch_profile()
                browser = context.browser
                report['browser'] = browser.version
                context.expose_binding('__pfRecordCsp', lambda source, violation: violations.append(violation))
                context.add_init_script("document.addEventListener('securitypolicyviolation', e => window.__pfRecordCsp({directive:e.violatedDirective,blocked:e.blockedURI}))")
                context.on('request', lambda request: requests.append('DOCUMENT_MARKER_IN_NETWORK') if MARKER in request.url or MARKER in (request.post_data or '') else None)
                context.on('requestfailed', lambda request: report.setdefault('failed_requests', []).append({'url': request.url.split('?')[0], 'error': request.failure}))
                auth_responses = []
                context.on('response', lambda response: auth_responses.append(response) if response.request.method == 'POST' and urlsplit(response.url).path in ('/login', '/launch', '/_access/exchange') else None)

                def network_get(path, *, cookies=True, method='GET'):
                    # A direct TLS request using the browser-issued cookie makes
                    # network authorization observable independently of SW cache.
                    jar = context.cookies(studio) if cookies else []
                    client = http.client.HTTPSConnection('127.0.0.1', server.server_port, context=ssl._create_unverified_context(), timeout=30)
                    try:
                        client.request(method, path, headers={'Host': urlsplit(studio).netloc, 'Cookie': '; '.join(c['name']+'='+c['value'] for c in jar)})
                        response = client.getresponse()
                        return SimpleNamespace(status=response.status, headers={k.lower():v for k,v in response.getheaders()}, body=response.read())
                    finally:
                        client.close()

                def observe(page):
                    page.on('pageerror', lambda error: errors.append({'kind': 'pageerror', 'message': str(error)}))
                    page.on('console', lambda message: errors.append({'kind': 'console', 'message': message.text, 'source': message.location.get('url', '').split('?')[0]}) if message.type == 'error' else None)

                page = context.new_page()
                observe(page)
                for private_path in ['/', '/index.html', '/sw.js', '/favicon.svg']:
                    assert network_get(private_path).status == 403
                report['checks']['anonymous_private_core_paths_denied'] = True
                assert network_get('/portal/portal.css').status == 200
                report['public_static_scope'] = 'Portal files under /portal/ are public on either hostname; private core paths require PHP authorization.'
                page.goto(portal+'/login')
                page.set_viewport_size({'width': 390, 'height': 844})
                assert page.evaluate('document.documentElement.scrollWidth <= innerWidth')
                page.screenshot(path=str(args.output/'portal-login-mobile.png'))
                report['checks']['mobile_login_no_horizontal_overflow'] = True
                page.set_viewport_size({'width': 1440, 'height': 1000})
                page.locator('input[name=email]').fill('studio-browser@example.test')
                page.locator('input[name=password]').fill(env['PF_BROWSER_PASSWORD'])
                page.locator('button[type=submit]').click()
                page.wait_for_url(re.compile(r'/(?:dashboard|account)$'))
                report['checks']['real_portal_login'] = True
                page.goto(portal+'/settings/profile')
                page.get_by_label('Name', exact=True).fill('Browser qualification')
                with page.expect_response(lambda response: response.request.method == 'POST' and 'updateProfileInformation' in (response.request.post_data or '')) as saved:
                    page.locator('[data-test=update-profile-button]').click()
                assert saved.value.status == 200
                page.reload()
                assert page.get_by_label('Name', exact=True).input_value() == 'Browser qualification'
                report['checks']['profile_action_works_with_csp_safe_handler'] = True
                page.get_by_label('Email', exact=True).fill('invalid-email')
                auth_secret = 'PF-AUTH-PASSWORD-TRANSIENT-92BE'
                auth_code = '739251'
                with page.expect_response(lambda response: response.request.method == 'POST' and 'updateProfileInformation' in (response.request.post_data or '')) as rejected:
                    page.locator('form[x-data="accountSecurity"]').first.evaluate("""(el, values) => {
                        let root = el;
                        while (root && !root.hasAttribute('wire:id')) root = root.parentElement;
                        return window.Livewire.find(root.getAttribute('wire:id')).$call('updateProfileInformation', ...values);
                    }""", [auth_secret, auth_code])
                assert rejected.value.status == 200
                validation = rejected.value.text()
                assert auth_secret not in validation and auth_code not in validation
                report['checks']['invalid_livewire_action_does_not_echo_password_or_totp'] = True
                try:
                    report['authentication'] = (
                        exercise_auth(page, context, portal, env['PF_BROWSER_PASSWORD'], fixture)
                        if args.auth_ceremonies else {'scope': 'MFA/WebAuthn ceremonies not selected for this studio run', 'checks': {}, 'expected_http_error_urls': []}
                    )
                except AuthBrowserFailure as error:
                    report['authentication'] = error.auth_report
                    raise
                before = fixture('counts')
                page.goto(portal+'/launch')
                after = fixture('counts')
                assert before['tickets'] == after['tickets'] == 0
                report['checks']['get_launch_issues_no_ticket'] = True
                with context.expect_page() as opened:
                    page.locator('form[action="/launch"] button').click()
                editor_page = opened.value
                observe(editor_page)
                editor_page.wait_for_url(studio+'/**', timeout=30000)
                if args.benchmark_pairs:
                    from measure_integrated_studio import measure_integrated
                    report['integrated_measurement'] = measure_integrated(
                        context, baseline, studio, args.output/'integrated-benchmark',
                        args.benchmark_fixture.read_text(), pairs=args.benchmark_pairs,
                    )
                    assert report['integrated_measurement']['result'] in ('PASS', 'COMPLETE_WITH_REVIEW_NOTES'), 'Integrated series failed; see retained observations.'
                # A newly assigned paid origin must never install the legacy caching worker.
                assert network_get('/sw.js').status == 404
                assert network_get('/offline-inventory.json').status == 404
                assert editor_page.evaluate('navigator.serviceWorker.controller === null')
                report['checks']['paid_origin_declines_offline_install'] = True
                editor_page.locator('[data-action=open-workspace]').first.click()
                editor = editor_page.locator('#editor')
                editor.wait_for()
                editor.fill('# Private browser fixture\n\n'+MARKER+'\n')
                # Use the actual template picker and read the nested preview document.
                editor_page.locator('[data-tpl="EDT-01"]').evaluate('button => button.click()')
                contrast = []
                for theme in ['light', 'dark']:
                    editor_page.emulate_media(color_scheme=theme)
                    editor_page.wait_for_function('''() => {
                      const d=document.querySelector('#live-frame')?.contentDocument;
                      return !!d?.querySelector('.pf-t-EDT-01 p') && !!d.getElementById('pf-portal-reading');
                    }''')
                    row=editor_page.evaluate('''() => {
                      const d=document.querySelector('#live-frame').contentDocument;
                      const e=d.querySelector('.pf-t-EDT-01 p'), s=d.defaultView.getComputedStyle(e);
                      return {foreground:s.color,paper:s.getPropertyValue('--pf-paper').trim(),size:s.fontSize};
                    }''')
                    rgb=[int(x) for x in re.findall(r'\d+',row['foreground'])[:3]]
                    paper=bytes.fromhex(row['paper'].lstrip('#'))
                    def luminance(values):
                        channels = [v/255 for v in values]
                        return sum(k*(v/12.92 if v<=.04045 else ((v+.055)/1.055)**2.4) for k,v in zip([.2126,.7152,.0722],channels))
                    hi,lo=sorted([luminance(rgb),luminance(paper)],reverse=True)
                    row.update(theme=theme,ratio=(hi+.05)/(lo+.05))
                    contrast.append(row)
                    assert row['ratio'] >= 4.5, row
                report['edt_preview_iframe']=contrast
                original = editor.input_value()
                editor_cdp = context.new_cdp_session(editor_page)
                original_document = editor_cdp.send('Page.getFrameTree')['frameTree']['frame']['loaderId']
                cookies = context.cookies(studio)
                studio_cookie = [c for c in cookies if c['name'] == '__Host-pf_studio']
                assert len(studio_cookie) == 1 and studio_cookie[0]['secure'] and studio_cookie[0]['httpOnly'] and studio_cookie[0]['sameSite'] == 'Strict'
                assert studio_cookie[0]['domain'] == 'studio.paperforma.localhost'
                report['checks']['automatic_js_exchange_and_strict_cookie'] = True
                for private_path in ['/', '/favicon.svg', '/index.html']:
                    response = network_get(private_path)
                    assert response.status == 200, (private_path, response.status)
                    assert 'no-store' in response.headers['cache-control']
                response = network_get('/favicon.svg')
                report['favicon_network'] = {'status': response.status, 'content_type': response.headers.get('content-type'), 'bytes': len(response.body), 'sha256': hashlib.sha256(response.body).hexdigest(), 'expected_sha256': hashlib.sha256((ROOT/'private/dist/favicon.svg').read_bytes()).hexdigest(), 'prefix': response.body[:80].decode('utf-8', errors='replace')}
                assert hashlib.sha256(response.body).hexdigest() == hashlib.sha256((ROOT/'private/dist/favicon.svg').read_bytes()).hexdigest()
                report['checks']['private_static_collision_returns_core_bytes'] = True
                assert network_get('/favicon.svg', cookies=False).status == 403
                head = network_get('/index.html', method='HEAD')
                assert head.status == 200 and head.body == b''
                report['checks']['warm_private_asset_denied_without_cookie_and_head_has_no_body'] = True
                assert network_get('/sw.js?extra=1').status == 404
                assert network_get('/_access/exchange').status == 405
                report['checks']['private_query_and_exchange_get_denied'] = True
                editor_page.screenshot(path=str(args.output/'studio-before-renewal.png'), full_page=False)
                # Expire real credentials and the real portal session through the
                # CLI fixture, preserving the browser document and worker state.
                editor_page.wait_for_load_state('networkidle')
                for frame in editor_page.frames:
                    frame.evaluate('document.fonts.ready')
                fixture('expire')
                assert network_get('/sw.js').status == 403
                page.goto(portal+'/account')
                page.wait_for_url('**/login')
                page.locator('input[name=email]').fill('studio-browser@example.test')
                page.locator('input[name=password]').fill(env['PF_BROWSER_PASSWORD'])
                page.locator('button[type=submit]').click()
                page.wait_for_url(re.compile(r'/(?:dashboard|account)$'))
                with context.expect_page() as renewed:
                    page.locator('form[action="/launch"] button').click()
                renewal = renewed.value
                observe(renewal)
                renewal.wait_for_url(studio+'/**', timeout=30000)
                renewal.locator('[data-action=open-workspace]').first.wait_for()
                assert editor.input_value() == original
                assert editor_cdp.send('Page.getFrameTree')['frameTree']['frame']['loaderId'] == original_document
                assert network_get('/index.html').status == 200
                report['checks']['expired_session_reauthentication_preserves_existing_editor'] = True
                report['checks']['original_editor_document_not_reloaded_during_reauthentication'] = True
                report['checks']['renewed_network_access'] = True
                def assert_offline_entry_denied(tab):
                    from playwright.sync_api import Error as BrowserError
                    try:
                        response = tab.goto(studio+'/', wait_until='domcontentloaded')
                    except BrowserError as error:
                        assert 'ERR_INTERNET_DISCONNECTED' in str(error), str(error)
                    else:
                        assert response is not None and response.status >= 400
                    assert tab.locator('#editor').count() == 0

                # Finish both online loads before the independent offline navigation.
                for active_page in [editor_page, renewal]:
                    active_page.wait_for_load_state('networkidle')
                    for frame in active_page.frames:
                        frame.evaluate('document.fonts.ready')
                context.set_offline(True)
                offline_page = context.new_page()
                assert_offline_entry_denied(offline_page)
                report['checks']['offline_navigation_denied'] = True
                offline_page.close()
                context.set_offline(False)
                editor_page.locator('#src-menu-btn').click()
                with editor_page.expect_download() as exported:
                    editor_page.locator('#src-menu [data-action=save-bundle]').click()
                project = args.output/'studio-document.pfproj'
                exported.value.save_as(project)
                report['checks']['document_export_before_restart'] = project.stat().st_size > 0
                renewal.locator('[data-action=open-workspace]').first.click()
                renewal.locator('#file-open').set_input_files(project)
                from playwright.sync_api import expect
                expect(renewal.locator('#editor')).to_have_value(original)
                report['checks']['project_export_import_after_online_renewal'] = True
                for active_page in [editor_page, renewal]:
                    active_page.wait_for_load_state('networkidle')
                    for frame in active_page.frames:
                        frame.evaluate('document.fonts.ready')
                fixture('suspend')
                assert network_get('/favicon.svg').status == 403
                assert editor.input_value() == original
                report['checks']['suspension_blocks_network_without_erasing_editor'] = True
                assert not violations, violations
                expected_urls = report['authentication']['expected_http_error_urls']
                unexpected = [error for error in errors if not (
                    error['kind'] == 'console' and 'Failed to load resource' in error['message']
                    and ((error.get('source') in expected_urls and '422' in error['message'])
                         or (error.get('source') == studio+'/_access/exchange' and '403' in error['message']))
                )]
                assert not unexpected, unexpected
                report['unexpected_console_errors'] = unexpected
                assert not requests, requests
                report['checks']['no_document_marker_in_observed_network'] = True
                context.clear_cookies()
                editor_cdp.detach()
                context.close()
                context = launch_profile()
                context.set_offline(True)
                restarted = context.new_page()
                assert_offline_entry_denied(restarted)
                assert not context.cookies(studio)
                assert project.is_file() and project.stat().st_size > 0
                report['checks']['offline_restart_without_cookies_denied'] = True
                report['offline_policy_observation'] = 'Online Premium is required for new entry on a fresh paid origin. Existing project export was retained.'
                report['csp_violations'] = violations
                report['console_errors'] = errors
                report['fixture_counts'] = fixture('counts')
                report['authentication_http_timings'] = [
                    {'path': urlsplit(response.url).path, 'status': response.status, 'from_service_worker': response.from_service_worker, 'timing_ms': response.request.timing}
                    for response in auth_responses
                ]
                report['fixture_tearing_down'] = True
                context.close()
        finally:
            report['fixture_tearing_down'] = True
            report['result'] = 'FAIL'
            process.terminate()
            process.wait(timeout=10)
            server.shutdown()
            server.server_close()
            php_output.close()
            # Log only a failure indicator; raw server request URLs are not an artifact.
            report['php_server_exit'] = process.returncode
            report['csp_violations'] = violations
            report['console_errors'] = errors
            (args.output/'result.json').write_text(json.dumps(report, indent=2)+'\n')
        report['result'] = 'PASS'
        (args.output/'result.json').write_text(json.dumps(report, indent=2)+'\n')
        print(json.dumps(report))


if __name__ == '__main__':
    main()
