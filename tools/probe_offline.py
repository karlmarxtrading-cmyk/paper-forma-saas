"""Loopback-only test fixture. No live account or portal traffic."""
import argparse
from original_dist import verify
import functools, json, os, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
from playwright.sync_api import sync_playwright

class Fixture(SimpleHTTPRequestHandler):
    def do_GET(self):
        if self.server.guard and self.headers.get('Cookie') != 'probe=active':
            self.server.denials.append(self.path)
            self.send_error(403)
            return
        super().do_GET()
    def log_message(self,*args):
        pass

parser = argparse.ArgumentParser(description=__doc__)
mode = parser.add_mutually_exclusive_group(required=True)
mode.add_argument('--original-dist', type=Path, help='Verified, unmodified original RC15 distribution')
mode.add_argument('--candidate', action='store_true', help='Exercise the staged distribution')
args = parser.parse_args()
root = Path(__file__).resolve().parents[1] / 'private/dist' if args.candidate else verify(args.original_dist)
server = ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Fixture,directory=str(root)))
server.denials = []
server.guard = True
threading.Thread(target=server.serve_forever,daemon=True).start()
url = f'http://127.0.0.1:{server.server_port}'
with sync_playwright() as playwright:
    browser = playwright.chromium.launch(executable_path=os.environ.get('CHROMIUM_PATH', '/usr/bin/chromium'),args=['--no-sandbox'])
    def install(protected):
        server.guard = protected
        ctx = browser.new_context()
        ctx.add_cookies([dict(name='probe',value='active',url=url)])
        page = ctx.new_page()
        assert page.goto(url+'/404.html').status == 200
        state = page.evaluate("""async () => {
          const reg = await navigator.serviceWorker.register('/sw.js');
          const sw = reg.installing || reg.waiting || reg.active;
          return await new Promise(resolve => {
            function check(){ if(['activated','redundant'].includes(sw.state)) resolve(sw.state); }
            sw.addEventListener('statechange',check); check();
            setTimeout(()=>resolve('timeout'),45000);
          });
        }""")
        return ctx,page,state
    ctx,page,strict = install(True)
    denied = list(server.denials)
    if args.candidate:
        assert strict == 'activated' and not denied
        baseline = None
    else:
        assert strict == 'redundant' and denied
        ctx.close()
        ctx,page,baseline = install(False)
        assert baseline == 'activated'
    server.guard = True
    ctx.clear_cookies()
    count = len(server.denials)
    response = page.goto(url+'/index.html',wait_until='domcontentloaded')
    assert response.status == 200 and response.from_service_worker
    print(json.dumps(dict(browser=browser.version,strict_install=strict,anonymous_download_denials=denied,
        baseline_install=baseline,post_cookie_removal={'status':response.status,'from_service_worker':response.from_service_worker},
        scope='loopback cookie fixture, not Laravel')))
    browser.close()
server.shutdown()
