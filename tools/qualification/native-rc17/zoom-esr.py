"""Measure Firefox's native page zoom on an isolated browser profile via its WebDriver protocol."""
import base64
from contextlib import closing
import json
import os
from pathlib import Path
import socket
import subprocess
import tempfile
import time
import traceback

ROOT = Path(__file__).resolve().parents[3]
OUTPUT = Path(os.environ.get('PF_ZOOM_OUTPUT', ROOT/'observed/zoom-esr')).resolve()
OUTPUT.mkdir(parents=True, exist_ok=True)
STUDIO = ROOT/'studio-source'

def free_port():
    with closing(socket.socket()) as s:
        s.bind(('127.0.0.1',0))
        return s.getsockname()[1]

class LocalFirefoxDriver:
    def __init__(self, sock):
        self.sock=sock
        sock.settimeout(90)
        self.stream=sock.makefile('rb')
        self.sequence=0
        handshake=self.receive()
        if handshake.get('marionetteProtocol')!=3:raise RuntimeError('Unexpected Firefox protocol handshake')

    def receive(self):
        length=bytearray()
        while True:
            byte=self.stream.read(1)
            if byte==b':':break
            if not byte.isdigit() or len(length)>10:raise ValueError('Bad local Firefox protocol frame')
            length.extend(byte)
        return json.loads(self.stream.read(int(length)))

    def send(self,method,**params):
        self.sequence+=1
        payload=json.dumps([0,self.sequence,method,params]).encode()
        self.sock.sendall(str(len(payload)).encode()+b':'+payload)
        kind,sequence,error,result=self.receive()
        if kind!=1 or sequence!=self.sequence:raise RuntimeError('Wrong Firefox response')
        if error:raise RuntimeError(f"{method}: {error['error']} {error['message']}")
        return result

    def script(self,script,*args):return self.send('WebDriver:ExecuteScript',script=script,args=args)['value']
    def click(self,selector):
        ref=self.send('WebDriver:FindElement',using='css selector',value=selector)['value']
        element=ref['element-6066-11e4-a52e-4f735466cecf']
        self.send('WebDriver:ElementClick',id=element)
        return element
    def scale(self,factor):
        self.send('Marionette:SetContext',value='chrome')
        try:return self.script('gBrowser.selectedBrowser.fullZoom=arguments[0];return gBrowser.selectedBrowser.fullZoom',factor)
        finally:self.send('Marionette:SetContext',value='content')
    def snap(self,name): (OUTPUT/name).write_bytes(base64.b64decode(self.send('WebDriver:TakeScreenshot',full=False)['value']))

def run():
    result={'candidate':json.loads((STUDIO/'dist.build-manifest.json').read_bytes()),'method':'Native selectedBrowser.fullZoom; trusted WebDriver ElementClick and ElementSendKeys; separate scroll and computed geometry.','status':'NOT_RUN','measurements':[]}
    web=free_port()
    with tempfile.TemporaryDirectory() as folder, (OUTPUT/'runtime.log').open('w') as log:
        profile=Path(folder); port=free_port()
        (profile/'user.js').write_text(f'user_pref("marionette.port",{port});\nuser_pref("marionette.enabled",true);\n')
        server=subprocess.Popen(['node','scripts/serve-dist.mjs','dist',str(web)],cwd=STUDIO,stdout=log,stderr=log)
        browser=subprocess.Popen([os.environ['PF_FIREFOX'],'--headless','--no-remote','--marionette','--allow-system-access','-profile',folder,'about:blank'],
                                 env=os.environ|{'MOZ_REMOTE_ALLOW_SYSTEM_ACCESS':'1'},stdout=log,stderr=log)
        try:
            for _ in range(100):
                try:sock=socket.create_connection(('127.0.0.1',port),1);break
                except OSError:time.sleep(.2)
            else:raise RuntimeError('Disposable Firefox unavailable')
            with sock:
                d=LocalFirefoxDriver(sock)
                result['browser']=d.send('WebDriver:NewSession',capabilities={'alwaysMatch':{}})['capabilities']['browserVersion']
                d.send('WebDriver:Navigate',url=f'http://127.0.0.1:{web}/studio/#/workspace')
                for _ in range(250):
                    if d.script("return /rev [0-9]+/.test(document.querySelector('#src-hash')?.textContent||'')"):break
                    time.sleep(.15)
                else:raise RuntimeError('Production editor did not initialize')
                d.scale(1);w,h,iw,ih=d.script("return [outerWidth,outerHeight,innerWidth,innerHeight]")
                d.send('WebDriver:SetWindowRect',width=w+1280-iw,height=h+920-ih)
                for zoom in (1,2,4):
                    actual=d.scale(zoom)
                    time.sleep(.3)
                    row=d.script("""const t=document.querySelector('[data-mtab=left]'),r=t.getBoundingClientRect(),
                      target=document.elementFromPoint(r.x+r.width/2,r.y+r.height/2);
                      return {width:innerWidth,height:innerHeight,scroll:document.documentElement.scrollWidth,
                              centerHitIsSource:!!target&&t.contains(target),centerHit:target?.tagName};""")
                    row.update(requested=zoom,actual=actual);result['measurements'].append(row);d.snap(f'zoom-{zoom}x.png')
                    assert row['width']==1280/zoom and actual==zoom and row['scroll']<=row['width']+1
                assert result['measurements'][-1]['centerHitIsSource'],'Source tab center is obstructed'
                d.click('[data-mtab=left]');editor=d.click('#editor')
                d.send('WebDriver:ElementSendKeys',id=editor,text='Zoom 400 314159',value=list('Zoom 400 314159'))
                result['focusedAndTyped']=d.script("return document.activeElement.id==='editor' && document.querySelector('#editor').value==='Zoom 400 314159'")
                d.snap('typed.png');assert result['focusedAndTyped'];result['status']='PASS'
        except Exception:
            result['status']='FAIL';result['error']=traceback.format_exc();raise
        finally:
            browser.terminate();server.terminate();browser.wait(timeout=15);server.wait(timeout=10)
            (OUTPUT/'zoom.json').write_text(json.dumps(result,indent=2))
            print(result['status'],result['measurements'])
if __name__=='__main__':run()
