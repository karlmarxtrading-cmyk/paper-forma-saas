"""Upgrade a synthetic legacy SQLite DB and restore its backup to a second file."""
import base64
import hashlib
import json
import os
from pathlib import Path
import secrets
import sqlite3
import subprocess
import sys
import tempfile

root = Path(__file__).resolve().parents[3]
report = Path(sys.argv[1]).resolve()
migration_dir = root / 'database/migrations'
with tempfile.TemporaryDirectory(prefix='pf-legacy-upgrade-') as directory:
    source = Path(directory) / 'synthetic.sqlite'
    source.touch()
    env = os.environ | dict(APP_ENV='testing', APP_URL='http://localhost', APP_KEY='base64:'+base64.b64encode(secrets.token_bytes(32)).decode(), DB_CONNECTION='sqlite', DB_URL='', DB_DATABASE=str(source), CACHE_STORE='array', SESSION_DRIVER='array', MAIL_MAILER='array')
    paths = sorted(migration_dir.glob('*.php'))
    assert 'add_contract_authority' in paths[-1].name
    def run(*args):
        subprocess.run(['php','artisan',*args,'--no-interaction'],env=env,cwd=root,check=True,stdout=subprocess.DEVNULL)
    run('migrate',*(f'--path=database/migrations/{p.name}' for p in paths[:-1]))
    db=sqlite3.connect(source)
    for idx,flags in enumerate([(0,0,0),(0,1,0),(1,1,0),(0,0,1)],start=1):
        db.execute('insert into users(id,name,email,password,is_owner,payment_admin,suspended) values(?,?,?,?,?,?,?)',(idx,'Synthetic',f'synthetic-{idx}@example.test','disabled synthetic hash',*flags))
    db.execute("insert into payment_orders(id,user_id,method,request_key,snapshot,status,instruction_expires_at) values(?,?,?,?,?,?,?)",('order-fixture',1,'bca-malvin','key-fixture','{}','CREATED','2030-01-01'))
    db.execute("insert into payment_events(order_id,actor_id,status,created_at) values('order-fixture',1,'CREATED','2026-12-01')")
    db.commit()
    def fingerprint(connection):
        queries=['select id,name,email,password,is_owner,payment_admin,suspended from users order by id','select id,user_id,method,request_key,snapshot,status from payment_orders order by id','select id,order_id,actor_id,status,created_at from payment_events order by id']
        return hashlib.sha256(json.dumps([connection.execute(q).fetchall() for q in queries]).encode()).hexdigest()
    before=fingerprint(db)
    backup=sqlite3.connect(Path(directory)/'backup.sqlite')
    db.backup(backup)
    run('migrate','--force')
    roles=db.execute('select role,account_status,must_change_password from users order by id').fetchall()
    assert roles==[('user','active',0),('admin','active',0),('owner','active',0),('user','suspended',0)]
    assert before==fingerprint(db)
    assert db.execute('pragma foreign_key_check').fetchall()==[]
    recovered=sqlite3.connect(Path(directory)/'restored.sqlite')
    backup.backup(recovered)
    assert before==fingerprint(recovered)
    assert 'role' not in [r[1] for r in recovered.execute('pragma table_xinfo(users)')]
    report.parent.mkdir(exist_ok=True,parents=True)
    report.write_text(json.dumps(dict(status='PASS',driver='sqlite',subjects=len(roles),roles=roles,legacyColumnsSHA256=before,afterUpgradeSHA256=fingerprint(db),restoredSeparateDBSHA256=fingerprint(recovered),foreignKeyErrors=0),indent=2))
