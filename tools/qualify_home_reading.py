"""Measure the served Laravel homepage on a disposable local database."""
import argparse
import json
import os
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
from browser_database import isolated_database_env

root = Path(__file__).resolve().parents[1]
measure = """() => {
const style=e=>getComputedStyle(e), size=e=>parseFloat(style(e).fontSize);
const controls=[...document.querySelectorAll('header a,header select,.button,.text-link,summary,button')].filter(e=>e.getClientRects().length && style(e).visibility!=='hidden' && !e.closest('dialog:not([open])'));
const box=e=>({label:(e.ariaLabel||e.textContent).trim().slice(0,34),w:Math.round(e.getBoundingClientRect().width),h:Math.round(e.getBoundingClientRect().height),size:size(e)});
const visible=e=>e.getClientRects().length && style(e).visibility!=='hidden' && !e.closest('dialog:not([open]),details:not([open]) p,[hidden]') && e.textContent.trim();
const elements=[...document.querySelectorAll('main *,header *,footer *')].filter(e=>visible(e)&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
return {width:innerWidth,scroll:document.documentElement.scrollWidth,lang:document.documentElement.lang,theme:document.documentElement.dataset.pfTheme,root:size(document.documentElement),body:size(document.body),
main:size(document.querySelector('.hero-description')),headings:[1,2,3].map(i=>[...document.querySelectorAll('h'+i)].map(box)),cta:[...document.querySelectorAll('.hero-actions .button')].map(box),minText:Math.min(...elements.map(size)),controls:controls.map(box),small:elements.filter(e=>size(e)<16).map(box),outside:elements.filter(e=>{const b=e.getBoundingClientRect();return b.x<-.6||b.right>innerWidth+.6}).map(box),
videos:document.querySelectorAll('video[controls]').length,captions:document.querySelectorAll('video track[kind=captions]').length,transcripts:document.querySelectorAll('.transcript').length};}"""
def main():
    parser=argparse.ArgumentParser();parser.add_argument('output',type=Path);args=parser.parse_args()
    out=args.output.resolve();out.mkdir(exist_ok=True,parents=True)
    rows=[];errors=[]
    with tempfile.TemporaryDirectory(prefix='pf-home-') as td:
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
        url=f'http://127.0.0.1:{port}'
        env={**os.environ,**isolated_database_env(root,Path(td),os.environ),'APP_URL':url,'SESSION_DRIVER':'database','CACHE_STORE':'array'}
        php=os.environ.get('PHP_BINARY','php')
        subprocess.run([php,'tools/browser_fixture.php','migrate'],env=env,cwd=root,check=True,stdout=subprocess.DEVNULL)
        with (out/'server.log').open('w') as log:
            server=subprocess.Popen([php,'-S',f'127.0.0.1:{port}','-t','public','tools/qualification_router.php'],cwd=root,env=env,stdout=log,stderr=subprocess.STDOUT)
            try:
                for _ in range(70):
                    try: urlopen(url,timeout=2).close();break
                    except OSError:time.sleep(.1)
                with sync_playwright() as pw:
                    browser=pw.chromium.launch(executable_path=os.getenv('CHROMIUM_PATH') or shutil.which('chromium'),headless=True,args=['--no-sandbox'])
                    p=browser.new_page();p.on('pageerror',lambda e:errors.append(str(e)))
                    cdp=p.context.new_cdp_session(p)
                    for lang in ['id','en']:
                        response=p.goto(url+('/en' if lang=='en' else '/'));assert response.status==200
                        p.evaluate('document.fonts.ready')
                        for theme in ['light','dark']:
                            p.locator('[data-theme-picker]').select_option(theme)
                            for width in [320,360,390,430,768,1024,1280,1440]:
                                p.set_viewport_size({'width':width,'height':900})
                                rows.append({'kind':'normal',**p.evaluate(measure)})
                                if width in [320,390,1440]:p.screenshot(path=str(out/f'{lang}-{theme}-{width}.png'))
                            p.set_viewport_size({'width':1280,'height':900})
                            cdp.send('Page.setFontSizes',{'fontSizes':{'standard':32}})
                            rows.append({'kind':'200-font',**p.evaluate(measure)})
                            cdp.send('Page.setFontSizes',{'fontSizes':{'standard':16}})
                            p.set_viewport_size({'width':320,'height':900})
                            tag=p.add_style_tag(content='body *{line-height:1.5!important;letter-spacing:.12em!important;word-spacing:.16em!important}p{margin-bottom:2em!important}')
                            rows.append({'kind':'spacing',**p.evaluate(measure)});tag.evaluate('e=>e.remove()')
                    p.goto(url);p.keyboard.press('Tab');first=p.evaluate('document.activeElement.className');p.keyboard.press('Enter')
                    keyboard={'first':first,'afterSkip':p.evaluate('document.activeElement.id'),'hash':p.evaluate('location.hash')}
                    controls=p.evaluate("""()=>Object.fromEntries(['F12','p','c','z','+'].map(key=>[key,document.dispatchEvent(new KeyboardEvent('keydown',{key,ctrlKey:key!=='F12',cancelable:true,bubbles:true}))]))""")
                    report={'runtime':browser.version,'rows':rows,'keyboard':keyboard,'defaultActionAllowed':controls,'errors':errors}
                    browser.close()
                helper=os.getenv('PF_NATIVE_ZOOM_SCRIPT')
                if helper:
                    subprocess.run(['node',helper,url,str(out/'native-zoom.json')],check=True,env=env)
            finally:server.terminate();server.wait(timeout=10)
    (out/'measurements.json').write_text(json.dumps(report,indent=2))
    failed=[{'kind':r['kind'],'lang':r['lang'],'theme':r['theme'],'width':r['width']} for r in rows if r['body']!=(40 if r['kind']=='200-font' else 18 if r['width']<=768 else 20) or r['main']!=r['body'] or r['minText']<16 or r['scroll']>r['width']+1 or r['outside'] or any(b['w']<44 or b['h']<44 for b in r['controls']) or r['videos']!=3 or r['captions']!=6 or r['transcripts']!=3]
    print(json.dumps({'rows':len(rows),'failed':failed,'keyboard':keyboard,'errors':errors}))
    return bool(failed or errors or first!='skip-link')
if __name__=='__main__':raise SystemExit(main())
