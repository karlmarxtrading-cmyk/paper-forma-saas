"""Chromium lifecycle fixture. Pass a Handoff ZIP and set CHROMIUM_PATH."""
import functools, json, os, sys, tempfile, threading, zipfile
from pathlib import Path
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from playwright.sync_api import sync_playwright

class Studio(SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control","private, no-store")
        super().end_headers()

    def do_GET(self):
        if self.server.private and self.headers.get('Cookie') != 'probe=active':
            self.send_error(403)
            return
        if self.path == '/sw.js' and self.server.legacy:
            self.send_response(200)
            self.send_header('Content-Type','application/javascript')
            self.end_headers()
            self.wfile.write(old_worker)
            return
        super().do_GET()

    def do_POST(self):
        self.send_response(204 if self.path == '/_access/exchange' else 404)
        self.end_headers()

    def log_message(self,*args):
        pass

with zipfile.ZipFile(sys.argv[1]) as z:
    old_worker=z.read('private/dist/sw.js')
root=Path(__file__).resolve().parents[1]/'private/dist'
with ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Studio,directory=str(root))) as server, tempfile.TemporaryDirectory() as profile, sync_playwright() as p:
    fresh='--fresh' in sys.argv
    server.legacy=not fresh
    server.private=fresh
    threading.Thread(target=server.serve_forever,daemon=True).start()
    url=f'http://127.0.0.1:{server.server_port}'
    def launch():
        return p.chromium.launch_persistent_context(profile, executable_path=os.environ['CHROMIUM_PATH'])
    ctx=launch()
    if fresh:
        ctx.add_cookies([dict(name='probe',value='active',url=url)])
    page=ctx.new_page()
    page.goto(url+'/404.html')
    page.evaluate("async()=>{await navigator.serviceWorker.register('/sw.js');await navigator.serviceWorker.ready}")
    page.reload()
    def post(path):
        with page.expect_response(lambda r:r.url==url+path and r.request.method=='POST') as result:
            page.evaluate("""path=>{const f=document.createElement('form');f.method='POST';f.action=path;document.body.append(f);f.submit()}""",path)
        if result.value.status!=204:
            page.wait_for_url(url+path)
        return result.value
    expected=json.loads((root/'offline-inventory.json').read_text())['id']
    if not fresh:
        server.private=True
        server.legacy=False
        assert page.evaluate("async()=>{try {await (await navigator.serviceWorker.ready).update();return false}catch{return true}}")
        denied=post('/_access/exchange')
        assert denied.status==403 and denied.from_service_worker
        ctx.add_cookies([dict(name='probe',value='active',url=url)])
        page.evaluate("""async()=>{const reg=await navigator.serviceWorker.ready;await reg.update()}""")
        page.wait_for_function("async()=>!!(await navigator.serviceWorker.ready).waiting")
        # Observe activation from the worker while all controlled windows are closed.
        observer=ctx.new_page()
        for client in ctx.pages:
            if client != observer:
                client.close()
        import time
        deadline=time.monotonic()+20
        while time.monotonic()<deadline:
            activated=False
            for worker in ctx.service_workers:
                try:
                    activated=worker.evaluate("id=>self.registration.active?.state==='activated' && !self.registration.waiting && RELEASE.id===id", expected)
                except Exception:
                    continue
                if activated:
                    break
            if activated:
                break
            observer.wait_for_timeout(100)
        assert activated, 'Updated worker did not activate with controlled tabs closed'
        page=observer
        page.goto(url+'/404.html')
    good=post('/_access/exchange')
    assert good.status==204, (good.status,good.from_service_worker)
    assert page.evaluate("fetch('/_access/exchange',{method:'POST'}).then(r=>r.status)")==403
    assert post('/_access/exchange?extra=1').status==403
    page.goto(url+'/404.html')
    repaired=page.evaluate("""async id=>{const cache=await caches.open('paperforma.offline.v1.'+id);if(!await cache.delete('/favicon.svg'))return false;
      const ready=await new Promise(resolve=>{const c=new MessageChannel();c.port1.onmessage=e=>resolve(e.data.ready);navigator.serviceWorker.controller.postMessage('pf-offline-repair',[c.port2])});return ready && !!await cache.match('/favicon.svg')}""",expected)
    assert repaired
    ctx.clear_cookies()
    ctx.close()
    ctx=launch()
    ctx.set_offline(True)
    r=ctx.new_page().goto(url+'/index.html',wait_until='domcontentloaded')
    assert r.status==200 and r.from_service_worker
    ctx.close()
    print(json.dumps(dict(scope='loopback static fixture, no Laravel',legacy_session_absent=None if fresh else 'update denied',legacy_navigation=None if fresh else 403,fixture_restored_cookie=True,installed_release=expected,exchange_navigation=204,post_fetch=403,post_query=403,repair=True,restart_offline_without_cookie=200)))
    server.shutdown()
