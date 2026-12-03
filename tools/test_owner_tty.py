"""Exercise the owner command on a real pseudoterminal and a disposable SQLite database."""
import json
import os
import secrets
import sqlite3
import subprocess
import sys
import tempfile
from pathlib import Path
from owner_pty import interact
from browser_database import isolated_database_env

root = Path(__file__).resolve().parents[1]
result = {}
with tempfile.TemporaryDirectory(prefix='pf-owner-') as temp:
    env = {**os.environ, **isolated_database_env(root, Path(temp), os.environ), 'APP_ENV':'staging',
           'BCRYPT_ROUNDS':'4','SESSION_DRIVER':'array','CACHE_STORE':'array','QUEUE_CONNECTION':'sync','TERM':'dumb'}
    php = os.environ.get('PHP_BINARY','php')
    verify_target = """require 'vendor/autoload.php'; $app=require 'bootstrap/app.php'; $app->make(Illuminate\\Contracts\\Console\\Kernel::class)->bootstrap(); $c=Illuminate\\Support\\Facades\\DB::connection(); exit($app->environment('staging') && !$app->configurationIsCached() && $c->getDriverName()==='sqlite' && realpath($c->getDatabaseName())===realpath(getenv('PF_BROWSER_DATABASE')) ? 0:1);"""
    subprocess.run([php,'-r',verify_target],cwd=root,env=env,check=True)
    subprocess.run([php,'artisan','migrate','--force','--no-interaction'],env=env,cwd=root,check=True,stdout=subprocess.DEVNULL)
    db = sqlite3.connect(env['DB_DATABASE'])
    secret = 'P!'+secrets.token_urlsafe(26)+'6a'
    args = ['artisan','paperforma:owner','--email=fixture@paperforma.test','--name=Owner Fixture','--expected-environment=staging','--no-ansi']
    def run(options, replies, exit_code, required_output=()):
        interact([php,*args,*options],root,env,replies,secret,exit_code,required_output)
    run(['--expected-environment=production'],[],1)
    run(['--no-interaction'],[],1)
    run([], [('Create this owner account?', 'no')],1)
    run([], [('Create this owner account?', 'yes'),('New owner password',secret),('Confirm password','x')],1)
    assert db.execute('select count(*) from users').fetchone()[0]==0
    result['wrong_environment_noninteractive_cancel_mismatch_no_users']=True
    run([], [('Create this owner account?', 'yes'),('New owner password',secret),('Confirm password',secret)],0,
        ['Email is unverified.', 'This command sends no email.', '/email/verify', '/settings/security'])
    result['unverified_owner_told_to_request_email_and_enroll_mfa']=True
    email,stored,stamp,verified,mfa=db.execute('select email,password,security_stamp,email_verified_at,two_factor_confirmed_at from users').fetchone()
    assert verified is None and mfa is None and stored != secret
    verify=subprocess.run([php,'-r',r"[$plain,$hash]=json_decode(stream_get_contents(STDIN),true); exit(password_verify($plain,$hash)?0:1);"],input=json.dumps([secret,stored]),text=True,env=env,check=True)
    result['password_hash_hidden_input_and_confirmation']=True
    run([],[],0)
    assert db.execute('select security_stamp from users').fetchone()[0]==stamp
    db.execute('update users set is_owner=0');db.commit()  # disposable fixture arrangement
    run([],[],1)
    run(['--promote-existing'], [('Promote this existing user to owner?', 'yes')],0)
    row=db.execute('select password,security_stamp,is_owner from users').fetchone()
    assert row[0]==stored and row[1]!=stamp and row[2]==1
    db.execute('update users set suspended=1');db.commit()
    run([],[],1)
    audit=db.execute('select action from owner_events order by id').fetchall()
    assert secret not in str(db.execute('select * from owner_events').fetchall())
    assert db.execute('select count(*) from premium_access').fetchone()[0]==0
    result.update(idempotence=True,explicit_promotion_stamp_rotation=True,suspended_refused=True,actions=[a[0] for a in audit])
print(json.dumps(result,indent=2))
