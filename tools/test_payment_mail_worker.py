#!/usr/bin/env python3
"""Payment approval + actual database worker/SMTP crash and replay qualification.

All data is synthetic. A newly created SQLite file and loopback SMTP sink are
owned by this process. No mailbox, real bank transfer or production DB is used.
"""
from __future__ import annotations

import argparse
import base64
import datetime as dt
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import sqlite3
import subprocess
import tempfile
import threading
import time

from test_account_mail_worker import SmtpHandler, SmtpServer, SmtpState

ROOT = Path(__file__).resolve().parents[1]


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--php', default='php')
    parser.add_argument('--output', type=Path, required=True)
    args = parser.parse_args()
    args.output.parent.mkdir(parents=True, exist_ok=True)
    if args.output.exists():
        raise RuntimeError('Keep earlier evidence; select a new output path.')
    started = time.monotonic()
    report = {'started_utc':dt.datetime.now(dt.timezone.utc).isoformat(), 'result':'RUNNING', 'cases':[],
              'scope':'Real HTTP kernel approval, real SQLite transactions and queue workers, loopback SMTP; not network payment HTTP/MySQL/Cloud/provider qualification.'}
    children = []
    smtp = None
    server_thread = None
    state = SmtpState()

    def phase(name):
        print(json.dumps({'phase':name,'seconds':round(time.monotonic()-started,3)}),flush=True)

    try:
        with tempfile.TemporaryDirectory(prefix='paperforma-payment-mail-') as temp:
            temp = Path(temp)
            database = temp/'fixture.sqlite'
            database.touch()
            with socket.socket() as reservation:
                reservation.bind(('127.0.0.1',0))
                port=reservation.getsockname()[1]
            env={k:v for k,v in os.environ.items() if not k.startswith(('APP_','DB_','SESSION_','CACHE_','QUEUE_','MAIL_','PAPERFORMA_'))}
            key='base64:'+base64.b64encode(os.urandom(32)).decode()
            env.update({'APP_ENV':'testing','APP_DEBUG':'false','APP_KEY':key,'APP_URL':'https://portal.fixture.test',
                        'APP_CONFIG_CACHE':str(temp/'unused-config.php'),'APP_ROUTES_CACHE':str(temp/'unused-routes.php'),
                        'PAPERFORMA_STUDIO_ORIGIN':'https://studio.fixture.test',
                        'DB_CONNECTION':'sqlite','DB_DATABASE':str(database),'DB_URL':'',
                        'SESSION_DRIVER':'database','SESSION_SECURE_COOKIE':'true','CACHE_STORE':'array',
                        'QUEUE_CONNECTION':'database','DB_QUEUE_CONNECTION':'sqlite','DB_QUEUE':'payment-mail-fixture',
                        'DB_QUEUE_RETRY_AFTER':'90','MAIL_MAILER':'smtp','MAIL_HOST':'127.0.0.1','MAIL_PORT':str(port),
                        'MAIL_SCHEME':'smtp','MAIL_URL':'','MAIL_USERNAME':'','MAIL_PASSWORD':'','MAIL_TIMEOUT':'15',
                        'MAIL_FROM_ADDRESS':'sender@fixture.test','MAIL_FROM_NAME':'Fixture','LOG_CHANNEL':'stderr'})
            worker=['artisan','queue:work','database','--queue=payment-mail-fixture','--sleep=1','--timeout=60','--tries=5','--no-interaction']

            def command(parts,timeout=100):
                result=subprocess.run([args.php,*parts],cwd=ROOT,env=env,capture_output=True,text=True,timeout=timeout)
                if result.returncode:
                    # Error bodies can contain transport addresses; retain only redacted diagnostics.
                    diagnostic=(result.stdout+result.stderr).replace(key,'[REDACTED]')
                    diagnostic=re.sub(r'https?://[^\s"<>]+','[redacted-url]',diagnostic)
                    diagnostic=re.sub(r'[A-Za-z0-9_.+-]+@[A-Za-z0-9.-]+','[fixture-address]',diagnostic)
                    report['failed_command_output']=diagnostic[-5000:]
                    raise RuntimeError('Fixture command failed: '+parts[0]+'; exit '+str(result.returncode))
                return result.stdout

            def rows(sql,values=()):
                with sqlite3.connect(database) as con:
                    return con.execute(sql,values).fetchall()

            def ledger():
                tables={table:rows('SELECT * FROM '+table+' ORDER BY '+ordering) for table,ordering in [
                    ('payment_orders','id'),('access_grants','order_id'),('premium_access','user_id'),('payment_events','id')]}
                signature=hashlib.sha256(json.dumps(tables,sort_keys=True).encode()).hexdigest()
                return signature

            def approve():
                value=json.loads(command(['tools/payment_mail_fixture.php',str(database)]))
                report.setdefault('approvals',[]).append(value)
                assert value['job_count']==1 and value['replay_did_not_reenqueue']
                return value

            def pending():
                value=rows('SELECT payload,attempts,available_at,reserved_at FROM jobs')
                assert len(value)==1
                data,attempts,available,reserved=value[0]
                return {'uuid':json.loads(data)['uuid'],'attempts':attempts,'available':available,'reserved':reserved}

            def wait_epoch(epoch):
                while time.time()<=epoch:
                    time.sleep(min(.5,max(.01,epoch-time.time()+.05)))

            def start_smtp():
                nonlocal smtp,server_thread
                smtp=SmtpServer(('127.0.0.1',port),SmtpHandler)
                smtp.state=state
                server_thread=threading.Thread(target=smtp.serve_forever,daemon=True)
                server_thread.start()

            def stop_smtp():
                nonlocal smtp
                if smtp:
                    smtp.shutdown();smtp.server_close();server_thread.join(timeout=3);smtp=None

            command(['artisan','migrate','--force','--no-interaction'])
            first=approve(); before=ledger()
            phase('payment-smtp-outage-real-30-second-backoff')
            command(worker+['--once'])
            held=pending()
            assert held['attempts']==1 and held['reserved'] is None
            assert 27<=held['available']-time.time()<=31
            assert ledger()==before
            start_smtp();wait_epoch(held['available'])
            command(worker+['--stop-when-empty'])
            assert rows('SELECT COUNT(*) FROM jobs')[0][0]==0 and ledger()==before
            assert len(state.messages)==1
            assert state.messages[-1]['message_id']=='<'+first['notification_intent_id']+'@portal.fixture.test>'
            report['cases'].append({'case':'outage_then_actual_backoff_recovery','result':'PASS','messages':1,'intent_matches_message_id':True,'ledger_sha256_unchanged':before})

            second=approve();before=ledger()
            phase('kill-worker-after-smtp-accept-before-ack')
            state.mode='after-accept';state.boundary.clear();state.release.clear()
            process=subprocess.Popen([args.php,*worker,'--once'],cwd=ROOT,env=env,stdout=subprocess.PIPE,stderr=subprocess.PIPE)
            children.append(process)
            assert state.boundary.wait(30),'SMTP accept boundary was not reached'
            assert len(state.messages)==2
            held=pending();assert held['reserved'] is not None
            process.kill();process.communicate(timeout=10)
            state.release.set();state.mode='normal'
            phase('wait-real-90-second-reservation-expiry')
            wait_epoch(held['reserved']+90)
            command(worker+['--stop-when-empty'])
            assert len(state.messages)==3 and ledger()==before
            assert rows('SELECT COUNT(*) FROM jobs')[0][0]==0
            assert state.messages[-2]['message_id']==state.messages[-1]['message_id']=='<'+second['notification_intent_id']+'@portal.fixture.test>'
            report['cases'].append({'case':'accepted_then_worker_killed','result':'PASS','accepted_deliveries':2,'stable_message_id':True,'real_retry_after_seconds':90,'ledger_sha256_unchanged':before,'worker_exit_code':process.returncode})

            third=approve();before=ledger();stop_smtp()
            phase('five-real-attempts-with-accelerated-availability-then-manual-failed-job-replay')
            observed_backoffs=[]
            for attempt in range(1,6):
                rows('UPDATE jobs SET available_at=? WHERE reserved_at IS NULL',(int(time.time()),))
                command(worker+['--once'])
                assert ledger()==before
                if attempt<5:
                    held=pending();assert held['attempts']==attempt
                    expected=[30,120,300,900][attempt-1]
                    assert expected-3<=held['available']-time.time()<=expected+1
                    observed_backoffs.append(expected)
            assert rows('SELECT COUNT(*) FROM jobs')[0][0]==0
            assert rows('SELECT COUNT(*) FROM failed_jobs')[0][0]==1
            failed_uuid=rows('SELECT uuid FROM failed_jobs')[0][0]
            assert failed_uuid==third['queue_payload_uuid']
            start_smtp();command(['artisan','queue:retry',failed_uuid]);command(worker+['--stop-when-empty'])
            assert ledger()==before and len(state.messages)==4
            assert state.messages[-1]['message_id']=='<'+third['notification_intent_id']+'@portal.fixture.test>'
            assert rows('SELECT COUNT(*) FROM jobs')[0][0]==0 and rows('SELECT COUNT(*) FROM failed_jobs')[0][0]==0
            report['cases'].append({'case':'durable_failure_and_operator_replay','result':'PASS','attempts_before_failure':5,
                                    'configured_backoffs_observed':observed_backoffs,'availability_timestamps_accelerated':True,
                                    'intent_matches_message_id':True,'ledger_sha256_unchanged':before,'failed_jobs_after_replay':0})
            periods=rows('SELECT starts_at,expires_at FROM premium_access')
            seconds=(dt.datetime.fromisoformat(periods[0][1])-dt.datetime.fromisoformat(periods[0][0])).total_seconds()
            assert seconds==1110*86400
            report.update(result='PASS',grants=rows('SELECT COUNT(*) FROM access_grants')[0][0],
                          approval_events=rows("SELECT COUNT(*) FROM payment_events WHERE status='APPROVED'")[0][0],
                          total_days=seconds/86400,smtp_accepted_messages=4,distinct_message_ids=len({m['message_id'] for m in state.messages}),
                          recipients_and_bodies_retained=False,delivery_semantics='at-least-once; stable Message-ID is correlation, not a guarantee the receiving provider deduplicates')
    except Exception as error:
        report.update(result='FAIL',error=str(error))
    finally:
        state.release.set()
        for child in children:
            if child.poll() is None:
                child.kill();child.communicate(timeout=10)
        if smtp:
            smtp.shutdown();smtp.server_close()
        report['seconds']=round(time.monotonic()-started,3)
        report['ended_utc']=dt.datetime.now(dt.timezone.utc).isoformat()
        args.output.write_text(json.dumps(report,indent=2)+'\n')
        print(json.dumps({'result':report['result'],'seconds':report['seconds'],'output':str(args.output)}),flush=True)
    return 0 if report['result']=='PASS' else 1


if __name__=='__main__':
    raise SystemExit(main())
