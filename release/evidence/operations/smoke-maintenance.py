"""Check the closed maintenance fallback on a disposable SQLite app; use a fresh checkout."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import socket
import sqlite3
import subprocess
import sys
import tempfile
import time
from urllib.error import HTTPError, URLError
from urllib.request import urlopen
root=Path(sys.argv[1]).resolve(); receipt=Path(sys.argv[2]).resolve()
with tempfile.TemporaryDirectory(prefix='pf-maintenance-') as tmp:
    t=Path(tmp)
    state=t/'storage'
    for sub in ['framework/views','framework/sessions','framework/cache/data','logs']:
        (state/sub).mkdir(parents=True,exist_ok=True)
    db=t/'fixture.sqlite'; db.touch()
    with socket.socket() as sock:
        sock.bind(('127.0.0.1',0)); port=sock.getsockname()[1]
    base='http://127.0.0.1:'+str(port)
    env=dict(os.environ,APP_ENV='local',APP_URL=base,APP_KEY='base64:'+base64.b64encode(secrets.token_bytes(32)).decode(),
        DB_CONNECTION='sqlite',DB_DATABASE=str(db),DB_URL='',SESSION_DRIVER='array',CACHE_STORE='array',QUEUE_CONNECTION='sync',
        APP_MAINTENANCE_DRIVER='file',LARAVEL_STORAGE_PATH=str(state),APP_CONFIG_CACHE=str(t/'config.php'),APP_ROUTES_CACHE=str(t/'routes.php'),
        VIEW_COMPILED_PATH=str(state/'framework/views'),PAPERFORMA_CHECKOUT_ENABLED='false',PAPERFORMA_REVIEW_ENABLED='false',LOG_CHANNEL='stderr')
    def artisan(*args):
        subprocess.run(['php','artisan',*args],cwd=root,env=env,check=True,stdout=subprocess.DEVNULL)
    artisan('migrate','--force')
    with sqlite3.connect(db) as c:
        c.execute("insert into users(name,email,password,created_at,updated_at) values('Fixture','recovery@example.test',?,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)",(secrets.token_hex(48),))
    def digest():
        with sqlite3.connect(db) as c:
            return hashlib.sha256('\n'.join(c.iterdump()).encode()).hexdigest()
    def get(path):
        try:
            with urlopen(base+path,timeout=5) as res:return res.status
        except HTTPError as e:return e.code
    with (t/'service.log').open('w') as log:
        server=subprocess.Popen(['php','-S','127.0.0.1:'+str(port),str(root/'vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php')],cwd=root/'public',env=env,stdout=log,stderr=log)
        try:
            for i in range(50):
                try:
                    if get('/')==200:break
                except URLError:time.sleep(.1)
            else:raise RuntimeError('No fixture portal')
            h=digest()
            artisan('down','--retry=60')
            statuses={p:get(p) for p in ['/', '/workspace/premium','/studio/print.html','/studio/index.html','/studio/assets/index.js']}
            assert all(s==503 for s in statuses.values()),statuses
            artisan('up')
            restored={p:get(p) for p in ['/','/workspace/premium','/studio/print.html']}
            assert restored=={'/':200,'/workspace/premium':401,'/studio/print.html':401},restored
            assert digest()==h
            receipt.parent.mkdir(parents=True,exist_ok=True)
            receipt.write_text(json.dumps(dict(status='PASS',scope='local disposable maintenance rehearsal, same paid build',closed=statuses,reopened=restored,orderedDataSHA256=h,databaseUnchanged=True),indent=2)+'\n')
        finally:
            server.terminate();server.wait()
