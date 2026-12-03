"""Run the real PHP archiver and stateless Laravel asset handler against two public releases."""
import argparse
import base64
import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.request import ProxyHandler,build_opener

HERE=Path(__file__).resolve().parent
APP=HERE.parents[2]

def sha(data):return hashlib.sha256(data).hexdigest()
def load(path):return json.loads(path.read_bytes())

def main():
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--prior',type=Path,required=True,help='Clean prior studio-source, with dist and its HTTP catalog')
    ap.add_argument('--out',type=Path,required=True)
    args=ap.parse_args()
    prior=load(args.prior/'http-manifest.json');studio=APP/'studio-source'
    current=load(studio/'http-manifest.json')
    assert prior['version']!=current['version']
    report={'status':'NOT_RUN','current':current['version'],'prior':prior['version'],'currentBuild':load(studio/'dist.build-manifest.json'),'priorBuild':load(args.prior/'dist.build-manifest.json'),'rows':[]}
    args.out.parent.mkdir(exist_ok=True,parents=True)
    try:
        with tempfile.TemporaryDirectory(prefix='pf-retention-') as base:
            root=Path(base);(root/'tools').mkdir()
            for name in ('logs','framework/views','framework/sessions','framework/cache/data'):
                (root/'storage'/name).mkdir(parents=True)
            helper=APP/'tools/retain-public-studio.php';copy=root/'tools/retain-public-studio.php';shutil.copy2(helper,copy)
            report['archiverSha256']=sha(copy.read_bytes());assert copy.read_bytes()==helper.read_bytes()
            for _ in range(2):
                subprocess.run(['php',str(copy),str(args.prior.resolve())],check=True,capture_output=True,text=True)
            with socket.socket() as sock:
                sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
            origin='http://127.0.0.1:'+str(port)
            env=os.environ.copy()|{
                'APP_ENV':'local','APP_URL':origin,'APP_DEBUG':'false','APP_KEY':'base64:'+base64.b64encode(secrets.token_bytes(32)).decode(),
                'DB_CONNECTION':'mysql','DB_URL':'','DB_HOST':'127.0.0.1','DB_PORT':'1','LARAVEL_STORAGE_PATH':str(root/'storage'),
                'APP_CONFIG_CACHE':str(root/'config.php'),'APP_ROUTES_CACHE':str(root/'routes.php'),'PAPERFORMA_STUDIO_ORIGIN':'',
                'PAPERFORMA_RETAINED_STUDIO_VERSIONS':prior['version'],'LOG_CHANNEL':'stderr',
            }
            router=str(APP/'vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php')
            server_log=(root/'server.log').open('w')
            server=subprocess.Popen(['php','-S',f'127.0.0.1:{port}',router],cwd=APP/'public',env=env,stdout=server_log,stderr=server_log)
            client=build_opener(ProxyHandler({}))
            try:
                last_failure=None
                for _ in range(70):
                    try:
                        with client.open(origin+'/studio/',timeout=5) as resp:
                            if resp.status==200:break
                    except URLError as exc:
                        last_failure=str(exc)
                        time.sleep(.15)
                else:
                    error_lines=[s.split(' {',1)[0][:320] for s in (root/'server.log').read_text(errors='replace').splitlines() if '.ERROR:' in s]
                    raise RuntimeError('Public server did not start: '+str(last_failure)+' '+str(error_lines[:1]))
                sample=next(k for k in prior['files'] if k.startswith('assets/') and k.endswith('.js') and k not in current['files'])
                cases=[
                    ('/studio/'+sample,200,prior['files'][sample]['sha256']),
                    ('/studio/print.html?release='+prior['version'],200,prior['files']['print.html']['sha256']),
                    ('/studio/print.html?release='+current['version'],200,current['files']['print.html']['sha256']),
                    ('/studio/print.html?release=0.0.0-unavailable',404,None),
                    ('/studio/src/render/mermaid-frame.html?release='+prior['version'],200,prior['files']['src/render/mermaid-frame.html']['sha256']),
                    ('/studio/',200,current['files']['index.html']['sha256']),('/sw.js',200,None),('/studio/_headers',404,None)]
                for path,status,expected in cases:
                    try:resp=client.open(origin+path,timeout=7)
                    except HTTPError as ex:resp=ex
                    with resp:
                        data=resp.read();actual=sha(data)
                        report['rows'].append({'path':path,'status':resp.status,'sha256':actual})
                        assert resp.status==status and (expected is None or actual==expected),path
                        assert resp.headers.get('Set-Cookie') is None,path
                        if path=='/sw.js':assert b'unregister()' in data and b'caches.delete' not in data
            finally:
                server.terminate();server.wait();server_log.close()
            report['status']='PASS'
    except Exception as exc:
        report.update(status='FAIL',error=repr(exc));raise
    finally:
        args.out.write_text(json.dumps(report,indent=2)+'\n')
        print(report['status'],report['prior'],report['current'],len(report['rows']))

if __name__=='__main__':main()
