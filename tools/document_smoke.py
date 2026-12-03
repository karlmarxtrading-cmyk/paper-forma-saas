"""Exercise real RC15 UI on two independent loopback origins using synthetic content."""
import functools, json, os, threading, time, zipfile
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from playwright.sync_api import sync_playwright

root = Path(__file__).resolve().parents[1]
dist=Path(os.environ.get('PF_DIST',root/'private/dist')).resolve()
out = Path(os.environ.get('PF_RESULTS',root/'evidence/document-smoke')).resolve()
out.mkdir(exist_ok=True)
source = '# Fixture PaperForma\n\nPF-SENTINEL-2471\n\n| A | B |\n|---|---|\n| 2 | 4 |\n'
requests = []
class Handler(SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def do_GET(self):
        requests.append(self.path)
        super().do_GET()

servers = [ThreadingHTTPServer(('127.0.0.1',0),functools.partial(Handler,directory=str(directory))) for directory in (os.environ.get('PF_SOURCE_DIST', dist), dist)]
for server in servers:
    threading.Thread(target=server.serve_forever,daemon=True).start()
with sync_playwright() as p:
    browser = p.chromium.launch(executable_path=os.environ['CHROMIUM_PATH'])
    ctx = browser.new_context(viewport={'width':1440,'height':900})
    network=[]
    ctx.on('request',lambda r:network.append((r.url,r.post_data or '')))
    times=[]
    for i,server in enumerate(servers):
        page=ctx.new_page()
        start=time.perf_counter()
        page.goto(f'http://127.0.0.1:{server.server_port}/')
        page.locator('[data-action=open-workspace]').first.click()
        editor=page.locator('#editor')
        editor.wait_for()
        times.append(round((time.perf_counter()-start)*1000))
        if i==0:
            editor.fill(source)
            page.locator('#file-assets').set_input_files(root/'public/portal/apple-touch-icon.png')
            page.wait_for_function("()=>Number(document.querySelector('[data-asset-count]').textContent)>0")
            page.locator('#s-title').evaluate("el=>{el.value='Transfer 2471';el.dispatchEvent(new Event('input',{bubbles:true}));el.dispatchEvent(new Event('change',{bubbles:true}))}")
            source=editor.input_value()
            page.locator('#src-menu-btn').click()
            with page.expect_download() as event:
                page.locator('#src-menu [data-action=save-bundle]').click()
            event.value.save_as(out/'fixture.pfproj')
        else:
            page.locator('#file-open').set_input_files(out/'fixture.pfproj')
            page.wait_for_function("s=>document.querySelector('#editor').value===s",arg=source)
            page.locator('#src-menu-btn').click()
            with page.expect_download() as event:
                page.locator('#src-menu [data-action=save-bundle]').click()
            event.value.save_as(out/'reopened.pfproj')
            with zipfile.ZipFile(out/'fixture.pfproj') as original, zipfile.ZipFile(out/'reopened.pfproj') as reopened:
                assets=[n for n in original.namelist() if n.startswith('assets/') and not n.endswith('/')]
                assert assets and all(original.read(n)==reopened.read(n) for n in assets)
                settings=json.loads(original.read('settings.json'))
                assert settings['title']=='Transfer 2471' and settings==json.loads(reopened.read('settings.json'))
            page.locator('[data-action=publish]').click()
            page.locator('[value=html-standalone]').check()
            with page.expect_download() as event:
                page.locator('#pub-go').click()
            event.value.save_as(out/'fixture.html')
            if not page.locator('#dlg-publish').is_visible(): page.locator('[data-action=publish]').click()
            page.locator('[value=print]').check()
            page.locator('#pub-go').click()
            layout=page.frame_locator('iframe[src*="print.html"]').last
            layout.locator('.pagedjs_page').first.wait_for(state='attached')
            layout.get_by_text('PF-SENTINEL-2471',exact=True).last.wait_for(state='attached')
            frame=next(f for f in reversed(page.frames) if '/print.html' in f.url)
            frame.evaluate('document.fonts.ready')
            # Chromium PDF API targets a top-level page. Preserve the rendered
            # print frame DOM and resolved stylesheet rules for this proof.
            html=frame.evaluate("""()=>{const doc=document.documentElement.cloneNode(true);
              doc.querySelectorAll('script,link,style').forEach(n=>n.remove());const style=document.createElement('style');
              style.textContent=Array.from(document.styleSheets,s=>Array.from(s.cssRules,r=>r.cssText).join(' ')).join(' ');
              doc.querySelector('head').append(style);return '<!doctype html>'+doc.outerHTML}""")
            proof=ctx.new_page()
            proof.goto(frame.url)
            proof.set_content(html)
            proof.evaluate('document.fonts.ready')
            proof.pdf(path=str(out/'fixture.pdf'),prefer_css_page_size=True,print_background=True)
            proof.close()
            import subprocess
            extracted=subprocess.check_output(['pdftotext',str(out/'fixture.pdf'),'-'],text=True)
            assert 'PF-SENTINEL-2471' in extracted
            page.goto((out/'fixture.html').as_uri())
            assert 'PF-SENTINEL-2471' in page.locator('body').inner_text()
            assert page.locator('table').count() >= 1
        page.close()
    assert all('PF-SENTINEL-2471' not in url+body for url,body in network if url.startswith(('http://','https://')))
    print(json.dumps(dict(browser=browser.version,cold_editor_ms=times,project_roundtrip='exact editor text across origins',html='reopened text and table',scope='static distribution; one BrowserContext, two distinct origins; one sample per origin; no Laravel')))
    browser.close()
for server in servers:
    server.shutdown()
