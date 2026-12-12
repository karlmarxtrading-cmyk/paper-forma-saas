"""Live Fortify HTTP requests with a loopback SMTP receiver and a throwaway SQLite DB."""
import base64
import hashlib
import http.cookiejar
import importlib.util
import json
import os
import secrets
import socket
import socketserver
import sqlite3
import subprocess
import tempfile
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from email import policy
from email.parser import BytesParser
from html.parser import HTMLParser
from pathlib import Path

app = Path(os.environ.get('PF_APP_ROOT', Path(__file__).resolve().parents[3])).resolve()
dest = Path(os.environ.get('PF_RESULTS_DIR', app/'local-results/smtp')).resolve()
dest.mkdir(parents=True, exist_ok=True)

class Tags(HTMLParser):
    def __init__(self, html):
        super().__init__()
        self.inputs, self.links = [], []
        self.feed(html)
    def handle_starttag(self, name, attrs):
        attrs = dict(attrs)
        if name == 'input':
            self.inputs.append(attrs)
        if name == 'a' and attrs.get('href'):
            self.links.append(attrs['href'])

def free_account(html, base):
    destinations = {urllib.parse.urljoin(base, link).split('#')[0] for link in Tags(html).links}
    return base + '/premium' in destinations and base + '/workspace/premium' not in destinations

class Mail(socketserver.StreamRequestHandler):
    def send(self, msg):
        self.wfile.write((msg+'\r\n').encode())
        self.wfile.flush()
    def handle(self):
        self.send('220 paperforma.test ESMTP')
        while line := self.rfile.readline(65537):
            verb = line.decode('ascii',errors='replace').split(' ',1)[0].strip().upper()
            if verb in ('EHLO','HELO'):
                self.send('250-paperforma.test'); self.send('250 8BITMIME')
            elif verb == 'DATA':
                self.send('354 End with <CRLF>.<CRLF>')
                parts=[]
                while (line := self.rfile.readline(65537)) and line!=b'.\r\n':
                    parts.append(line[1:] if line.startswith(b'..') else line)
                if self.server.reject:
                    self.server.rejections+=1
                    self.send('451 4.3.0 Test delivery temporarily unavailable')
                else:
                    self.server.messages.append(BytesParser(policy=policy.default).parsebytes(b''.join(parts)))
                    self.send('250 2.0.0 Accepted to synthetic test mailbox')
            elif verb == 'QUIT':
                self.send('221 Goodbye');return
            else:
                self.send('250 OK')

def make_url_from(msg, prefix, base, recipient):
    assert msg['To'].addresses[0].addr_spec==recipient
    for part in msg.walk():
        if part.get_content_type()=='text/html':
            tags=Tags(part.get_content())
            for url in tags.links:
                if url.startswith(base+prefix):return url
    raise AssertionError('Expected local link missing in received synthetic email')

def run():
    checks={}
    steps=[]
    email='user-'+secrets.token_hex(5)+'@example.test'
    password=secrets.token_urlsafe(24)+'9x!'
    new_password=secrets.token_urlsafe(24)+'8X?'
    with tempfile.TemporaryDirectory(prefix='paperforma-synthetic-mail-') as tmp, socketserver.ThreadingTCPServer(('127.0.0.1',0),Mail) as smtp:
        smtp.daemon_threads=True
        smtp.messages=[];smtp.rejections=0;smtp.reject=True
        threading.Thread(target=smtp.serve_forever,daemon=True).start()
        db=Path(tmp)/'test.sqlite';db.touch()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1',0))
            port=sock.getsockname()[1]
        base=f'http://127.0.0.1:{port}'
        env=os.environ|{'APP_ENV':'local','APP_URL':base,'APP_DEBUG':'false','APP_KEY':'base64:'+base64.b64encode(os.urandom(32)).decode(),'DB_CONNECTION':'sqlite','DB_DATABASE':str(db),'DB_URL':'','SESSION_DRIVER':'database','SESSION_SECURE_COOKIE':'false','CACHE_STORE':'file','QUEUE_CONNECTION':'database','MAIL_MAILER':'smtp','MAIL_SCHEME':'smtp','MAIL_HOST':'127.0.0.1','MAIL_PORT':str(smtp.server_address[1]),'MAIL_FROM_ADDRESS':'paperforma@example.test','MAIL_USERNAME':'','MAIL_PASSWORD':'','LOG_CHANNEL':'errorlog','APP_LOCALE':'en'}
        subprocess.run(['php','artisan','migrate','--force','--no-interaction'],env=env,cwd=app,check=True,stdout=subprocess.DEVNULL)
        router=app/'vendor/laravel/framework/src/Illuminate/Foundation/resources/server.php'
        server=subprocess.Popen(['php','-S',f'127.0.0.1:{port}',str(router)],cwd=app/'public',env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
        try:
            c=urllib.request.build_opener(urllib.request.ProxyHandler({}),urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
            def call(path,data=None):
                url=path if path.startswith(base+'/') else base+path
                assert url.startswith(base+'/')
                req=urllib.request.Request(url,data=urllib.parse.urlencode(data).encode() if data is not None else None,headers={'Accept':'text/html'})
                try:
                    reply=c.open(req,timeout=20)
                except urllib.error.HTTPError as error:
                    reply=error
                with reply as res:
                    body=res.read().decode()
                    parsed=urllib.parse.urlsplit(res.url)
                    # Tokens are never written to this evidence file.
                    trace_path=parsed.path
                    if trace_path.startswith('/reset-password/') or trace_path.startswith('/email/verify/'):trace_path='/[signed or tokenized route]'
                    steps.append({'method':req.get_method(),'finalStatus':res.status,'finalPath':trace_path})
                    assert res.status==200,(req.get_method(),trace_path,res.status)
                    return parsed.path,body
            def post(path,body,**fields):
                token=next((v.get('value') for v in Tags(body).inputs if v.get('name')=='_token'),None)
                assert token,'No CSRF input on form'
                return call(path,{'_token':token}|fields)
            for i in range(50):
                try:
                    _,form=call('/register');break
                except OSError:
                    time.sleep(.15)
            else:raise RuntimeError('Synthetic Laravel server unavailable')
            path,body=post('/register',form,name='PaperForma Synthetic',email=email,password=password,password_confirmation=password)
            with sqlite3.connect(db) as con:
                result=con.execute('select id,email_verified_at,password from users where email=?',(email,)).fetchall()
            assert smtp.rejections==1 and len(smtp.messages)==0 and len(result)==1 and result[0][1] is None and path in ('/account','/dashboard'),('registration',path,smtp.rejections,len(result))
            checks['rejectedSmtpRegistrationOneUnverifiedAccountAndUsableDestination']=True
            assert free_account(body, base)
            checks['freeDashboardAfterMailFailure']=True
            smtp.reject=False
            _,form=call('/email/verify')
            _,body=post('/email/verification-notification',form)
            assert len(smtp.messages)==1,('verification delivery',len(smtp.messages))
            verify_url=make_url_from(smtp.messages[0],'/email/verify/',base,email)
            call(verify_url)
            with sqlite3.connect(db) as con:
                assert con.execute('select email_verified_at from users where email=?',(email,)).fetchone()[0]
            checks['receivedVerificationMailAndVerifiedRealSignedUrl']=True
            _,body=call('/account')
            post('/logout',body)
            _,form=call('/forgot-password')
            post('/forgot-password',form,email=email)
            assert len(smtp.messages)==2,('reset delivery',len(smtp.messages))
            reset_url=make_url_from(smtp.messages[1],'/reset-password/',base,email)
            _,form=call(reset_url);token=next(x['value'] for x in Tags(form).inputs if x.get('name')=='token')
            post('/reset-password',form,email=email,token=token,password=new_password,password_confirmation=new_password)
            _,form=call('/login')
            path,body=post('/login',form,email=email,password=password)
            assert path=='/login'
            _,form=call('/login')
            path,body=post('/login',form,email=email,password=new_password)
            assert path in ('/account','/dashboard') and free_account(body, base)
            checks['receivedResetMailConsumedTokenOldPasswordRejectedAndNewPasswordReachesFreeAccount']=True
            with sqlite3.connect(db) as con:
                assert con.execute('select count(*) from users where email=?',(email,)).fetchone()[0]==1
                assert con.execute('select count(*) from password_reset_tokens').fetchone()[0]==0
            _,body=call('/account')
            post('/logout',body)
            smtp.reject=True
            _,form=call('/forgot-password')
            post('/forgot-password',form,email=email)
            assert smtp.rejections==2 and len(smtp.messages)==2
            with sqlite3.connect(db) as con:
                jobs=con.execute('select payload,available_at from jobs').fetchall()
            assert len(jobs)==1
            payload,available=jobs[0]
            envelope=json.loads(base64.b64decode(json.loads(payload)['data']['command']))
            assert all(k in envelope for k in ('iv','value','mac')) and 'reset-password/' not in payload and email not in payload
            smtp.reject=False
            time.sleep(max(0,available-time.time())+.25)
            subprocess.run(['php','artisan','queue:work','database','--stop-when-empty','--sleep=0','--timeout=15','--no-interaction'],env=env,cwd=app,timeout=25,check=True,stdout=subprocess.DEVNULL)
            assert len(smtp.messages)==3
            retry_url=make_url_from(smtp.messages[2],'/reset-password/',base,email)
            _,form=call(retry_url);retry_token=next(x['value'] for x in Tags(form).inputs if x.get('name')=='token')
            assert retry_token not in payload
            retried_password=secrets.token_urlsafe(24)+'5d!'
            post('/reset-password',form,email=email,token=retry_token,password=retried_password,password_confirmation=retried_password)
            _,form=call(retry_url)
            post('/reset-password',form,email=email,token=retry_token,password=password,password_confirmation=password)
            _,form=call('/login')
            path,body=post('/login',form,email=email,password=retried_password)
            assert path in ('/account','/dashboard') and free_account(body, base)
            with sqlite3.connect(db) as con:
                assert con.execute('select count(*) from jobs').fetchone()[0]==0
                assert con.execute('select count(*) from failed_jobs').fetchone()[0]==0
            checks['resetEmailFailureRecoveredThroughRealEncryptedQueueAndSmtpWorker']=True
            checks['consumedResetTokenCannotChangePasswordAgain']=True
            spec=importlib.util.spec_from_file_location('owner_test_terminal',app/'tools/owner_pty.py')
            terminal=importlib.util.module_from_spec(spec)
            spec.loader.exec_module(terminal)
            owner_email='owner-'+secrets.token_hex(5)+'@example.test'
            owner_password=secrets.token_urlsafe(24)+'7G?'
            owner_cmd=['php','artisan','paperforma:owner','--email='+owner_email,'--name=PaperForma Synthetic Owner','--expected-environment=staging']
            tty_env=env|{'APP_ENV':'staging','PYTHONDONTWRITEBYTECODE':'1'}
            terminal.interact(owner_cmd,app,tty_env,[('Create this owner account?', 'yes'),('New owner password',owner_password),('Confirm password',owner_password)],owner_password,0,['Result: created','This command sends no email'])
            terminal.interact(owner_cmd,app,tty_env,[],owner_password,0,['Result: noop','This command sends no email'])
            assert len(smtp.messages)==3
            with sqlite3.connect(db) as con:
                owners=con.execute('select is_owner,email_verified_at from users where email=?',(owner_email,)).fetchall()
            assert owners==[(1,None)]
            _,body=call('/account');post('/logout',body)
            _,form=call('/login')
            path,body=post('/login',form,email=owner_email,password=owner_password)
            assert path == '/admin'
            path,body=call('/account')
            assert free_account(body, base)
            path,body=call('/email/verify')
            assert path == '/email/verify' and len(smtp.messages) == 3
            post('/email/verification-notification',body)
            assert len(smtp.messages)==4
            owner_verification=make_url_from(smtp.messages[3],'/email/verify/',base,owner_email)
            call(owner_verification)
            with sqlite3.connect(db) as con:
                assert con.execute('select email_verified_at from users where email=?',(owner_email,)).fetchone()[0]
            checks['ownerCreatedByInteractiveStagingCommandWithHiddenPasswordsAndIdempotentRerun']=True
            checks['ownerCommandSentNoMailBeforeExplicitResendAndExplicitVerificationUsedSignedEmail']=True
            return {'version':1,'status':'PASS','scope':'Real Fortify web requests, CSRF, db sessions, SMTP socket and a private synthetic mailbox on loopback. Production mail provider was not contacted.','checks':checks,'smtp':{'temporaryRejections':smtp.rejections,'received':len(smtp.messages)},'http':steps}
        except Exception as err:
            return {'version':1,'status':'FAIL','checks':checks,'smtp':{'temporaryRejections':smtp.rejections,'received':len(smtp.messages)},'http':steps,'error':type(err).__name__+': '+str(err)}
        finally:
            server.terminate();server.wait(timeout=10);smtp.shutdown()

if __name__=='__main__':
    result=run()
    (dest/'smtp-web.json').write_text(json.dumps(result,indent=2)+'\n')
    print(json.dumps(result))
    raise SystemExit(result['status']!='PASS')
