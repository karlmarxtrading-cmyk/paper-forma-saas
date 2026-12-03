"""Run a local release test with a nonforwarding proxy and isolated browser profiles.

Set PF_CHROME_REAL and PF_FIREFOX_REAL to the installed binaries. Call from the
candidate root: python3 tests/local15/local-browsers.py receipt.json -- node …
The Firefox launcher appends preferences to Puppeteer's temporary profile so its
print configuration survives. It refuses to operate on a default user profile.
"""
import datetime
import hashlib
import http.server
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
import tempfile
import threading
import time
from urllib.parse import urlsplit


def firefox_prefs(port):
    local = 'http://127.0.0.1:' + str(port)
    return {
        'network.proxy.type': 1, 'network.proxy.http': '127.0.0.1',
        'network.proxy.http_port': port, 'network.proxy.ssl': '127.0.0.1',
        'network.proxy.ssl_port': port, 'network.proxy.share_proxy_settings': True,
        'network.proxy.failover_direct': False, 'network.proxy.no_proxies_on': 'localhost, 127.0.0.1, ::1',
        'network.proxy.allow_hijacking_localhost': False,
        'network.trr.mode': 5, 'network.trr.uri': '', 'network.dns.forceResolve': '127.0.0.1',
        'network.dns.disablePrefetch': True, 'network.dns.disablePrefetchFromHTTPS': True,
        'network.prefetch-next': False, 'network.http.speculative-parallel-limit': 0,
        'network.predictor.enabled': False, 'network.captive-portal-service.enabled': False,
        'network.connectivity-service.enabled': False, 'network.http.http3.enable': False,
        'network.dns.echconfig.enabled': False, 'media.peerconnection.enabled': False,
        'services.settings.server': 'data:,#remote-settings-dummy/v1',
        'services.settings.poll_interval': 86400, 'services.settings.last_update_seconds': int(time.time()),
        'app.normandy.enabled': False, 'app.shield.optoutstudies.enabled': False,
        'messaging-system.rsexperimentloader.enabled': False, 'app.update.auto': False,
        'app.update.background.scheduling.enabled': False, 'app.update.service.enabled': False,
        'extensions.update.enabled': False, 'extensions.systemAddon.update.enabled': False,
        'browser.discovery.enabled': False, 'browser.region.network.url': '', 'browser.region.update.enabled': False,
        'captivedetect.canonicalURL': local + '/disabled',
        'network.connectivity-service.IPv4.url': local + '/disabled',
        'network.connectivity-service.IPv6.url': local + '/disabled',
        'toolkit.telemetry.enabled': False, 'toolkit.telemetry.unified': False,
        'toolkit.telemetry.archive.enabled': False, 'toolkit.telemetry.server': local + '/disabled',
        'datareporting.policy.dataSubmissionEnabled': False, 'datareporting.healthreport.uploadEnabled': False,
        'browser.ping-centre.telemetry': False, 'browser.newtabpage.activity-stream.telemetry': False,
        'browser.newtabpage.activity-stream.feeds.telemetry': False, 'browser.search.suggest.enabled': False,
        'browser.urlbar.suggest.searches': False,
    }


def chromium_args(port):
    return [
        '--disable-background-networking', '--disable-component-update', '--disable-domain-reliability',
        '--disable-sync', '--disable-quic', '--disable-default-apps', '--no-first-run',
        '--no-default-browser-check', '--metrics-recording-only', '--dns-prefetch-disable',
        '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1, EXCLUDE localhost',
        '--proxy-server=http://127.0.0.1:' + str(port), '--proxy-bypass-list=localhost;127.0.0.1;[::1]',
    ]


def launch(engine, args):
    port = int(os.environ['PF_TEST_REJECT_PORT'])
    binary = os.environ['PF_CHROME_REAL' if engine == 'chromium' else 'PF_FIREFOX_REAL']
    if engine == 'firefox' and '--version' not in args:
        index = next((i for i, arg in enumerate(args) if arg in ['-profile', '--profile']), None)
        if index is None:
            sys.exit('Local Firefox requires a temporary Puppeteer profile')
        profile = Path(args[index + 1]).resolve()
        if not profile.is_relative_to(Path(tempfile.gettempdir()).resolve()):
            sys.exit('Refusing to modify a non-temporary Firefox profile')
        with (profile / 'user.js').open('a', encoding='utf-8') as file:
            for name, value in firefox_prefs(port).items():
                file.write('user_pref(' + json.dumps(name) + ', ' + json.dumps(value) + ');\n')
    if engine == 'chromium':
        args += chromium_args(port)
    os.execv(binary, [binary, *args])


def now():
    return datetime.datetime.now(datetime.timezone.utc).isoformat()


def run():
    if len(sys.argv) < 4 or sys.argv[2] != '--':
        sys.exit(__doc__)
    receipt = Path(sys.argv[1])
    command = sys.argv[3:]
    raw = []
    class Reject(http.server.BaseHTTPRequestHandler):
        def reject(self):
            dest = self.path.split(':', 1)[0] if self.command == 'CONNECT' else urlsplit(self.path).hostname
            raw.append({'method': self.command, 'destination': dest})
            self.send_error(403, 'Local browser test does not forward requests')
        do_CONNECT = do_POST = do_PUT = do_PATCH = do_GET = do_HEAD = do_DELETE = do_OPTIONS = reject

        def log_message(self, *_):
            pass

    started = now()
    with tempfile.TemporaryDirectory(prefix='pf-local-launch-') as scratch, http.server.ThreadingHTTPServer(('127.0.0.1', 0), Reject) as server:
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        port = server.server_port
        proxy = 'http://127.0.0.1:' + str(port)
        env = dict(os.environ, PF_TEST_REJECT_PORT=str(port), MOZ_DISABLE_NONLOCAL_CONNECTIONS='1',
                   MOZ_REMOTE_SETTINGS_DISABLED='1', MOZ_CRASHREPORTER_DISABLE='1', NO_AT_BRIDGE='1')
        for name in ['http_proxy', 'https_proxy', 'all_proxy']:
            env[name] = env[name.upper()] = proxy
        env['no_proxy'] = env['NO_PROXY'] = 'localhost,127.0.0.1,::1'
        for engine, key, real_key in [('chromium', 'PF_CHROME', 'PF_CHROME_REAL'), ('firefox', 'PF_FIREFOX', 'PF_FIREFOX_REAL')]:
            real = env.get(real_key)
            if real and Path(real).is_file():
                wrapper = Path(scratch) / engine
                wrapper.write_text('#!/bin/sh\nexec ' + shlex.join([sys.executable, str(Path(__file__).resolve()), '--engine', engine]) + ' "$@"\n')
                wrapper.chmod(0o700)
                env[key] = str(wrapper)
            else:
                # Keep suites from falling back to an uncontained installed browser.
                env[key] = str(Path(scratch) / ('unavailable-' + engine))
        try:
            exit_code = subprocess.run(command, env=env, check=False).returncode
        finally:
            server.shutdown()
            thread.join()
    manifests = {}
    for name in ['dist.build-manifest.json', 'dist-qa.build-manifest.json']:
        if Path(name).is_file():
            manifests[name] = json.loads(Path(name).read_bytes())
    prod = manifests.get('dist.build-manifest.json', {})
    qa = manifests.get('dist-qa.build-manifest.json', {})
    result = {
        'candidateSha256': prod.get('candidateSha256'), 'distTreeSha256': prod.get('distTreeSha256'),
        'distQaTreeSha256': qa.get('distTreeSha256'), 'started': started, 'finished': now(),
        'runId': os.environ.get('PF_RUN_ID'), 'command': command, 'exitCode': exit_code,
        'policy': 'Loopback only. Nonforwarding proxy, Chromium hostname restrictions, Firefox isolated profile with dummy remote settings and nonlocal connections disabled.',
        'rejectedProxyRequests': raw, 'firefoxPreferences': firefox_prefs(port), 'chromiumArguments': chromium_args(port),
        'launcherSha256': hashlib.sha256(Path(__file__).read_bytes()).hexdigest(),
    }
    receipt.parent.mkdir(parents=True, exist_ok=True)
    receipt.write_text(json.dumps(result, indent=2) + '\n')
    return exit_code or (1 if raw else 0)


if __name__ == '__main__':
    if len(sys.argv) > 2 and sys.argv[1] == '--engine':
        launch(sys.argv[2], sys.argv[3:])
    sys.exit(run())
