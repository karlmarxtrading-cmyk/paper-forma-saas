"""Run actual browser journeys using a fresh database and loopback TLS ingress."""
import argparse
import base64
import http.client
import http.server
import os
from pathlib import Path
import secrets
import socket
import ssl
import subprocess
import tempfile
import threading
import time
from urllib.request import urlopen

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]


class Ingress(http.server.BaseHTTPRequestHandler):
    def handle_request(self):
        conn = http.client.HTTPConnection('127.0.0.1', self.server.backend, timeout=35)
        size = int(self.headers.get('Content-Length', 0))
        headers = {k:v for k,v in self.headers.items() if k.lower() not in ('connection','proxy-connection','transfer-encoding','forwarded') and not k.lower().startswith('x-forwarded-')}
        headers.update({'X-Forwarded-Proto':'https', 'X-Forwarded-For':'127.0.0.1', 'X-Forwarded-Port':str(self.server.server_port)})
        try:
            conn.request(self.command,self.path,body=self.rfile.read(size) if size else None,headers=headers)
            resp=conn.getresponse()
            self.send_response(resp.status)
            for k,v in resp.getheaders():
                if k.lower() not in ('connection','transfer-encoding','server','date'):
                    self.send_header(k,v)
            self.end_headers()
            if self.command != 'HEAD':
                self.wfile.write(resp.read())
        except ConnectionRefusedError:
            self.send_error(503)
        except (BrokenPipeError,ConnectionResetError):
            pass
        finally:
            conn.close()
    do_GET = do_POST = do_HEAD = handle_request

    def log_message(self, *_):
        pass


def run(mode, dest, shared_env):
    dest.mkdir(parents=True,exist_ok=True)
    with tempfile.TemporaryDirectory(prefix='pf-journey-') as folder:
        p = Path(folder)
        database = p/'portal.sqlite'
        database.touch()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            backend = sock.getsockname()[1]
        ingress=http.server.ThreadingHTTPServer(('127.0.0.1', 0), Ingress)
        ingress.backend=backend
        base='https://127.0.0.1:'+str(ingress.server_port)
        key, crt = p/'tls.key',p/'tls.crt'
        subprocess.run(['openssl','req','-x509','-nodes','-newkey','rsa:2048','-days','1','-keyout',str(key),'-out',str(crt),'-subj','/CN=127.0.0.1','-addext','subjectAltName=IP:127.0.0.1'],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        context=ssl.SSLContext(ssl.PROTOCOL_TLS_SERVER)
        context.load_cert_chain(crt,key)
        ingress.socket=context.wrap_socket(ingress.socket,server_side=True)
        tlscheck=ssl.create_default_context(cafile=str(crt))
        env=shared_env|{
             'APP_ENV':'staging','APP_URL':base,'APP_DEBUG':'false','APP_KEY':'base64:'+base64.b64encode(secrets.token_bytes(32)).decode(),
             'DB_CONNECTION':'sqlite','DB_DATABASE':str(database),'DB_URL':'','PF_DISPOSABLE_JOURNEY_DB':str(database),
             'SESSION_DRIVER':'database','SESSION_SECURE_COOKIE':'true','SESSION_DOMAIN':'','CACHE_STORE':'database','QUEUE_CONNECTION':'sync','MAIL_MAILER':'array','LOG_CHANNEL':'stderr',
             'PAPERFORMA_TRUSTED_PROXIES':'127.0.0.1','PAPERFORMA_STUDIO_STAGING':str(mode=='enabled').lower(),
             'PAPERFORMA_STUDIO_ORIGIN':'https://legacy.paperforma.test' if mode=='enabled' else '',
             'PAPERFORMA_REVIEW_ENABLED':'false','PAPERFORMA_CHECKOUT_ENABLED':'false',
             'NODE_EXTRA_CA_CERTS':str(crt),'PF_JOURNEY_OUTPUT':str(dest),'PF_LEGACY_MODE':mode,
             'APP_CONFIG_CACHE':str(p/'config.php'),'APP_ROUTES_CACHE':str(p/'routes.php'),'APP_EVENTS_CACHE':str(p/'events.php'),
             'VIEW_COMPILED_PATH':str(p/'views'),'PF_SMOKE_SCOPE':'loopback','SESSION_COOKIE':'pf_review_session',
        }
        (p/'views').mkdir()
        if mode=='staff':
            env.update(PAPERFORMA_REVIEW_ENABLED='true',PAPERFORMA_CHECKOUT_ENABLED='true',PAPERFORMA_PAYMENT_TERMS='Isolated bank simulator',PAPERFORMA_FEE_POLICY='Fixture policy',PAPERFORMA_POLICY_VERSION='fixture-v1')
        if mode=='no-db':
            env.update(DB_CONNECTION='mysql', DB_HOST='127.0.0.1', DB_PORT='1', DB_DATABASE='unavailable')
        else:
            subprocess.run(['php','artisan','migrate','--force','--no-interaction'],env=env,cwd=ROOT,check=True,stdout=subprocess.DEVNULL)
        router=ROOT/'vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php'
        with (p/'server.log').open('w') as log:
            server=subprocess.Popen(['php','-S',f'127.0.0.1:{backend}',str(router)],cwd=ROOT/'public',env=env,stdout=log,stderr=log)
            thread=threading.Thread(target=ingress.serve_forever,daemon=True);thread.start()
            try:
                for _ in range(60):
                    try:
                        with urlopen(base+'/up',context=tlscheck,timeout=3) as res:
                            if res.status==200:break
                    except OSError:
                        time.sleep(.2)
                else:
                    raise RuntimeError('Loopback server did not serve the Studio')
                result=subprocess.run(['node',str(HERE/('fail-closed-db.mjs' if mode=='no-db' else 'premium-journey.mjs'))],cwd=ROOT,env=env)
                if result.returncode:
                    # Do not persist request payloads, login secrets or session identifiers.
                    lines=(p/'server.log').read_text(errors='replace').splitlines()
                    print('\n'.join(x[:450] for x in lines if '.ERROR:' in x and 'SQLSTATE' not in x)[-1900:])
                    raise RuntimeError(f'Browser journey {mode} failed. See evidence in {dest}.')
            finally:
                server.terminate();server.wait()
                ingress.shutdown();ingress.server_close();thread.join()


if __name__=='__main__':
    ap=argparse.ArgumentParser(description=__doc__)
    ap.add_argument('--output',required=True,type=Path)
    ap.add_argument('--mode',choices=['both','enabled','disabled','no-db','staff'],default='both')
    opt=ap.parse_args()
    for adapter in (['disabled','enabled'] if opt.mode=='both' else [opt.mode]):
        run(adapter,opt.output.resolve()/adapter,os.environ.copy())
