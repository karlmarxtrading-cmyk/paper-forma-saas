"""Observe automatic exchange JavaScript and Origin in a static HTTP fixture.

This is not Laravel/session/TLS evidence; use qualify_studio_browser.py for that.
"""
import json
import os
import re
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
template = (root / 'resources/views/paperforma/exchange.blade.php').read_text()
policy = re.search(r"header\(\s*['\"]Referrer-Policy['\"]\s*,\s*['\"]([^'\"]+)", (root / 'routes/paperforma.php').read_text())[1]

class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        self.send_response(200)
        if self.path == '/portal/studio-exchange.js':
            self.send_header('Content-Type', 'application/javascript')
            self.end_headers()
            self.wfile.write((root / 'public/portal/studio-exchange.js').read_bytes())
            return
        self.send_header('Content-Type', 'text/html; charset=utf-8')
        self.send_header('Referrer-Policy', self.server.policy)
        self.send_header('Content-Security-Policy', 'form-action ' + studio)
        self.end_headers()
        self.wfile.write(template.replace("{{ config('studio.origin') }}", studio).replace('{{ $ticket }}', 'fixture').encode())

    def do_POST(self):
        origin = self.headers.get('Origin')
        status = 200 if origin == portal and self.path == '/_access/exchange' else 403
        observed.append(dict(origin=origin, status=status))
        self.send_response(status)
        self.end_headers()

    def log_message(self, *args):
        pass

observed = []
with ThreadingHTTPServer(('127.0.0.1', 0), Handler) as a, ThreadingHTTPServer(('127.0.0.1', 0), Handler) as b:
    portal, studio = [f'http://127.0.0.1:{s.server_port}' for s in (a, b)]
    for server in (a, b):
        threading.Thread(target=server.serve_forever, daemon=True).start()
    with sync_playwright() as p:
        browser = p.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'))
        page = browser.new_page()
        for value in ('no-referrer', policy):
            a.policy = value
            with page.expect_response(lambda r: r.request.method == 'POST' and r.url == studio + '/_access/exchange'):
                page.goto(portal + '/launch')
            page.wait_for_url(studio + '/_access/exchange')
        assert [r['status'] for r in observed] == [403, 200], observed
        print(json.dumps(dict(browser=browser.version, policies=['no-referrer', policy], observations=observed, automatic_submit=True, scope='loopback HTTP HTML/JS fixture, no Laravel session or TLS')))
        browser.close()
    a.shutdown()
    b.shutdown()
