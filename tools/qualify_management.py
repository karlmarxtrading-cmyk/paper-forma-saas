"""Exercise actual Fortify forms and read the resulting management pages on an isolated database."""
import json
import os
from pathlib import Path
import secrets
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from playwright.sync_api import sync_playwright
from browser_database import isolated_database_env

root=Path(__file__).resolve().parents[1]
out=Path(sys.argv[1]).resolve()
out.mkdir(exist_ok=True,parents=True)
rows=[]
def save():
    (out/'measurements.json').write_text(json.dumps(rows,indent=2))

with tempfile.TemporaryDirectory(prefix='pf-management-') as tmp:
    password=secrets.token_urlsafe(35)
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0))
        addr='127.0.0.1:'+str(sock.getsockname()[1])
    url='http://'+addr
    env={**os.environ,**isolated_database_env(root,Path(tmp),os.environ),'APP_URL':url,
         'SESSION_DRIVER':'database','CACHE_STORE':'database','PF_BROWSER_PASSWORD':password}
    def fixture(action):
        return json.loads(subprocess.check_output(['php','tools/browser_fixture.php',action],cwd=root,env=env))
    fixture('migrate')
    fixture('seed')
    recovery=fixture('owner-test-factor')['recovery']
    with (out/'server.log').open('w') as log:
        server=subprocess.Popen(['php','-S',addr,'-t','public','tools/qualification_router.php'],cwd=root,env=env,stdout=log,stderr=subprocess.STDOUT)
        try:
            for _ in range(50):
                try: urlopen(url,timeout=2).close();break
                except OSError: time.sleep(.15)
            with sync_playwright() as pw:
                b=pw.chromium.launch(executable_path=os.getenv('PF_CHROME'),args=['--no-sandbox'])
                p=b.new_page();p.goto(url+'/login')
                def post(path, fields):
                    # Use the browser's session cookie and current Laravel CSRF form token.
                    token=p.locator('input[name=_token]').first.input_value()
                    resp=p.request.post(url+path,form={**fields,'_token':token},headers={'Accept':'application/json'},max_redirects=0)
                    if resp.status not in (200,201,204,302): raise RuntimeError(f'{path} HTTP {resp.status}')
                post('/login',{'email':'studio-browser@example.test','password':password})
                p.goto(url+'/two-factor-challenge');post('/two-factor-challenge',{'recovery_code':recovery})
                p.goto(url+'/account');post('/user/confirm-password',{'password':password})
                p.goto(url+'/admin/verify');post('/admin/verify',{'code':fixture('totp')['code']})
                for path in ('/account','/upgrade','/admin','/admin/users','/admin/audit','/admin/decisions','/admin/payments','/admin/entitlements'):
                    for lang,theme,width in [('id','light',1440),('en','dark',320)]:
                        p.set_viewport_size({'width':width,'height':900})
                        response=p.goto(url+path+'?lang='+lang)
                        assert response.status==200 and p.url.split('?')[0]==url+path,(path,response.status,p.url)
                        p.locator('[data-theme-picker]').select_option(theme)
                        row=p.evaluate("""() => {
                            const visible=e=>e.getClientRects().length&&getComputedStyle(e).visibility!=='hidden';
                            const literal=[...document.body.querySelectorAll('*')].filter(e=>visible(e)&&!['SCRIPT','STYLE','OPTION'].includes(e.tagName)&&[...e.childNodes].some(n=>n.nodeType===3&&n.textContent.trim()));
                            const style=e=>parseFloat(getComputedStyle(e).fontSize);
                            const key=(target,k,options={})=>!target.dispatchEvent(new KeyboardEvent('keydown',{key:k,bubbles:true,cancelable:true,...options}));
                            return {body:style(document.body),root:style(document.documentElement),width:innerWidth,scroll:document.documentElement.scrollWidth,
                              minimum:Math.min(...literal.map(style)),theme:document.documentElement.dataset.pfTheme,lang:document.documentElement.lang,
                              inspect:key(document.body,'F12'),macInspect:key(document.body,'i',{metaKey:true,altKey:true}),menu:!document.body.dispatchEvent(new MouseEvent('contextmenu',{cancelable:true,bubbles:true})),
                              nativeCopy:!key(document.body,'c',{ctrlKey:true}),nativePrint:!key(document.body,'p',{ctrlKey:true}),zoom:!key(document.body,'+',{ctrlKey:true}),
                              primary:[...document.querySelectorAll('button,input:not([type=hidden]):not([type=checkbox]),select')].filter(visible).map(e=>({tag:e.tagName,font:style(e),w:e.getBoundingClientRect().width,h:e.getBoundingClientRect().height}))};
                        }""")
                        row.update(path=path,expectedLanguage=lang,expectedTheme=theme)
                        rows.append(row);save()
                        p.screenshot(path=str(out/(path.strip('/').replace('/','-')+'-'+lang+'.png')))
                b.close()
        finally:server.terminate();server.wait()
failed=[r for r in rows if r['minimum']<16 or r['body']!=(18 if r['width']==320 else 20) or r['scroll']>r['width']+1 or r['lang']!=r['expectedLanguage'] or r['theme']!=r['expectedTheme'] or any(r[k] for k in ['inspect','macInspect','menu']) or not all(r[k] for k in ['nativeCopy','nativePrint','zoom']) or any(x['w']<44 or x['h']<44 for x in r['primary'])]
print(json.dumps({'rows':len(rows),'failed':[(r['path'],r['width']) for r in failed]}))
if failed:sys.exit(1)
