import json,os,pathlib,secrets,subprocess,tempfile,time
from selenium import webdriver
from selenium.webdriver.firefox.options import Options
from selenium.webdriver.support.ui import WebDriverWait
from selenium.webdriver.common.by import By
from urllib.request import urlopen
out=pathlib.Path('observed/zoom');out.mkdir(parents=True,exist_ok=True)
key='base64:'+__import__('base64').b64encode(os.urandom(32)).decode()
base='http://127.0.0.1:4871'
fixture=tempfile.TemporaryDirectory(prefix='pf-journey-')
database=pathlib.Path(fixture.name)/'portal.sqlite'
database.touch()
email='zoom@example.test'
password=secrets.token_urlsafe(30)
env=os.environ|{'APP_ENV':'local','APP_DEBUG':'false','APP_KEY':key,'APP_URL':base,
    'DB_CONNECTION':'sqlite','DB_DATABASE':str(database),'DB_URL':'','PF_DISPOSABLE_JOURNEY_DB':str(database),
    'SESSION_DRIVER':'database','SESSION_SECURE_COOKIE':'false','CACHE_STORE':'array','MAIL_MAILER':'array'}
subprocess.run(['php','artisan','migrate','--force','--no-interaction'],check=True,env=env)
subprocess.run(['php','tools/qualification/rc17/local-fixture.php'],check=True,env=env,
    input=json.dumps({'action':'seed','email':email,'password':password,'premium':True}),text=True,stdout=subprocess.DEVNULL)
server=subprocess.Popen(['php','-S','127.0.0.1:4871',str(pathlib.Path('tools/qualification/rc17/static-router.php').resolve())],cwd='public',env=env,stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
data={'candidate':json.loads(pathlib.Path('studio-source/dist.build-manifest.json').read_text()),'commit':os.getenv('GITHUB_SHA'),'runId':os.getenv('GITHUB_RUN_ID'),'status':'NOT_RUN','method':'Firefox browser fullZoom, independently read via selectedBrowser and CSS viewport','rows':[]}
try:
 for i in range(60):
  try:
   with urlopen(base+'/up',timeout=4) as res:assert res.status==200
   break
  except OSError:time.sleep(.2)
 else:raise RuntimeError('Laravel public Studio did not start on the disposable HTTP origin')
 opt=Options();opt.add_argument('-headless');opt.add_argument('--allow-system-access');opt.binary_location=os.environ['PF_FIREFOX']
 with webdriver.Firefox(options=opt) as d:
  data['browser']=d.capabilities['browserVersion'];wait=WebDriverWait(d,60)
  d.set_window_rect(width=1280,height=920)
  def scale(value):
   with d.context(d.CONTEXT_CHROME):
    d.execute_script('gBrowser.selectedBrowser.fullZoom = arguments[0]',value)
    return d.execute_script('return gBrowser.selectedBrowser.fullZoom')
  for tag,path in [('id','/'),('en','/en'),('editor','/workspace/premium#/workspace')]:
   if tag=='editor':
    d.get(base+'/login')
    d.find_element(By.NAME,'email').send_keys(email)
    d.find_element(By.NAME,'password').send_keys(password)
    d.find_element(By.CSS_SELECTOR,'form[action$="/login"] button[type=submit]').click()
    wait.until(lambda w:'/account' in w.current_url or '/dashboard' in w.current_url)
   d.get(base+path);scale(1)
   wait.until(lambda w:w.execute_script('return document.readyState')=='complete')
   size=d.execute_script('return [outerWidth,innerWidth,outerHeight,innerHeight]')
   d.set_window_rect(width=size[0]+1280-size[1],height=size[2]+920-size[3])
   if tag=='editor':wait.until(lambda w:'rev ' in w.find_element(By.ID,'src-hash').get_attribute('textContent'))
   for factor in [1,1.25,1.5,1.75,2,4]:
    actual=scale(factor)
    d.execute_async_script('let done=arguments[0];requestAnimationFrame(()=>requestAnimationFrame(done));')
    time.sleep(.25)
    row=d.execute_script("""return {width:innerWidth,scroll:document.documentElement.scrollWidth,body:getComputedStyle(document.body).fontSize,lang:document.documentElement.lang,viewportScale:visualViewport.scale,dpr:devicePixelRatio};""")
    row.update(page=tag,actualZoom=actual,requested=factor)
    row['actualScaleFromViewport']=1280/row['width']
    row['viewportMatchesRequested']=abs(row['width']-1280/factor)<=2
    row['noPageOverflow']=row['scroll']<=row['width']+1
    if factor in (2,4):d.save_screenshot(str(out/(tag+'-'+str(factor)+'x.png')))
    data['rows'].append(row)
    if tag=='editor' and factor==4:
     d.find_element(By.CSS_SELECTOR,'[data-mtab=left]').click()
     edit=d.find_element(By.ID,'editor');edit.click();edit.send_keys('Public zoom trial')
     row['focused']=d.execute_script("return document.activeElement.id==='editor'")
     d.save_screenshot(str(out/'editor-4x-typed.png'))
     row['editable']='Public zoom trial' in edit.get_attribute('value')
   scale(1)
  assert len(data['rows'])==18 and all(r['noPageOverflow'] for r in data['rows'])
  assert all(r['viewportMatchesRequested'] and abs(r['actualZoom']-r['requested'])<.002 for r in data['rows'] if r['requested'] in (1,2,4))
  assert all(r['editable'] and r['focused'] for r in data['rows'] if r['page']=='editor' and r['requested']==4)
  data['status']='PASS'
except Exception as ex:data['status']='FAIL';data['error']=str(ex);raise
finally:
 server.terminate();server.wait();fixture.cleanup();(out/'geometry.json').write_text(json.dumps(data,indent=2))
