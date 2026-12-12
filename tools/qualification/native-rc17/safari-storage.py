"""Exercise production project persistence and bundle bytes in real MobileSafari (Apple simulator)."""
import base64
import hashlib
import io
import json
import os
from pathlib import Path
import subprocess
import traceback
from zipfile import ZipFile

from selenium import webdriver
from selenium.webdriver.support.ui import WebDriverWait

OUT = Path('observed/ios-storage')
OUT.mkdir(parents=True, exist_ok=True)
BUILD = json.loads(Path('native-input/dist.build-manifest.json').read_bytes())
TEXT = 'PaperForma Mobile Safari 314159\n\nLocal project 271828 and café.'
BASE = 'http://127.0.0.1:4872/studio/#/workspace'
SECOND = 'http://127.0.0.1:4873/studio/#/workspace'
report = {'candidate': BUILD, 'commit': os.getenv('GITHUB_SHA'), 'runId': os.getenv('GITHUB_RUN_ID'),
          'sourceSha256': hashlib.sha256(TEXT.encode()).hexdigest(), 'status': 'NOT_RUN', 'checks': {},
          'method': 'Native Safari simulator, WebDriver and programmatic DOM activation of production controls. '
                    'A browser File populated with synthetic bytes uses the normal file input change handler. '
                    'The editable ZIP is intercepted at the download boundary and independently unpacked. '
                    'Native touch/navigation and disk downloads have separate tests.'}

def sim(*args):
    return subprocess.check_output(['xcrun','simctl',*args],text=True,timeout=360)

def assert_checks(name, condition):
    assert condition, name
    report['checks'][name] = True

def save():
    (OUT/'safari-storage.json').write_text(json.dumps(report,indent=2))

def wait_loaded(driver):
    WebDriverWait(driver,80).until(lambda w: w.execute_script(
        "return /rev [0-9]+/.test(document.querySelector('#src-hash')?.textContent||'')"))

def click(driver, selector):
    WebDriverWait(driver,35).until(lambda w: w.execute_script("""
        const elem=document.querySelector(arguments[0]);
        if (!elem || !elem.getClientRects().length || elem.disabled) return false;
        elem.scrollIntoView({block:'nearest'}); elem.click();return true;
    """,selector))

def import_file(driver, filename, data):
    driver.execute_script("""
      const buffer=Uint8Array.from(atob(arguments[1]),ch=>ch.charCodeAt(0));
      const transfer=new DataTransfer();
      transfer.items.add(new File([buffer],arguments[0],{type:arguments[0].endsWith('.md')?'text/markdown':'application/zip'}));
      const input=document.querySelector('#file-open');input.files=transfer.files;input.dispatchEvent(new Event('change',{bubbles:true}));
    """,filename,base64.b64encode(data).decode())

def verify_view(driver):
    WebDriverWait(driver,60).until(lambda w:w.execute_script("""
      return document.querySelector('#editor')?.value===arguments[0] &&
             document.querySelector('#live-frame')?.contentDocument?.body?.textContent.includes('Local project 271828');
    """,TEXT))

def restore_from_list(driver):
    click(driver, '#save-status')
    click(driver, '#proj-list li button')
    verify_view(driver)

try:
    devices=json.loads(sim('list','devices','available','--json'))['devices']
    phones=[(runtime,phone) for runtime,options in devices.items() if '.iOS-' in runtime
            for phone in options if phone['name']=='iPhone 17 Pro']
    runtime,phone=max(phones,key=lambda v:tuple(map(int,v[0].split('.iOS-')[1].split('-'))))
    report.update(device=phone['name'],runtime=runtime)
    if phone['state']!='Booted': sim('boot',phone['udid'])
    sim('bootstatus',phone['udid'],'-b')
    subprocess.run(['open','-a','Simulator'],check=True)
    sim('launch',phone['udid'],'com.apple.mobilesafari')
    options=webdriver.SafariOptions(); options.platform_name='iOS'; options.set_capability('safari:useSimulator',True)
    options.set_capability('safari:deviceUDID',phone['udid'])
    with webdriver.Safari(options=options, service=webdriver.SafariService(port=4444, enable_logging=True)) as driver:
        driver.get(BASE); wait_loaded(driver)
        report.update(browser=driver.capabilities['browserVersion'],userAgent=driver.execute_script('return navigator.userAgent'))
        assert_checks('mobileSafari', 'Mobile/' in report['userAgent'] and 'Safari/' in report['userAgent'])
        import_file(driver,'safari-source.md',TEXT.encode()); verify_view(driver)
        assert_checks('importedPreview',True)
        click(driver,'#save-status'); click(driver,'#opt-localsave')
        WebDriverWait(driver,60).until(lambda w:w.execute_script("return document.querySelector('#save-status').dataset.state==='saved'"))
        assert_checks('savedFromVisibleControl',True)
        driver.save_screenshot(str(OUT/'saved.png'))
        # Capture the exact ZIP passed to the browser's download operation.
        driver.execute_script("""
          const create=URL.createObjectURL.bind(URL);window.pfObservedBlob=null;
          URL.createObjectURL=function(blob){if(blob.type==='application/zip')window.pfObservedBlob=blob;return create(blob)};
          document.addEventListener('click',e=>{if(e.target.closest?.('a[download$=".pfproj"]'))e.preventDefault()},true);
        """)
        click(driver,'#dlg-projects [data-action=save-bundle]')
        WebDriverWait(driver,40).until(lambda w:w.execute_script("return !!window.pfObservedBlob"))
        wire=driver.execute_async_script("""
          const done=arguments[0], reader=new FileReader();reader.onload=()=>done(reader.result.split(',')[1]);
          reader.onerror=()=>done(null);reader.readAsDataURL(window.pfObservedBlob);
        """)
        bundle=base64.b64decode(wire,validate=True); (OUT/'safari.pfproj').write_bytes(bundle)
        with ZipFile(io.BytesIO(bundle)) as z:
            assert z.testzip() is None and z.read('source.md').decode()==TEXT
        report['bundleSha256']=hashlib.sha256(bundle).hexdigest(); assert_checks('appExportBytes',True)
        driver.refresh(); wait_loaded(driver); restore_from_list(driver); assert_checks('reloadRestore',True)
        # Keep one blank tab open so the WebDriver session survives closing the actual editor tab.
        original=driver.current_window_handle
        driver.switch_to.new_window('tab'); blank=driver.current_window_handle
        driver.switch_to.window(original);driver.close();driver.switch_to.window(blank)
        driver.get(BASE);wait_loaded(driver);restore_from_list(driver);assert_checks('tabClosedReopenedRestore',True)
        driver.get(SECOND);wait_loaded(driver)
        assert_checks('freshOriginEmpty',driver.execute_script("return document.querySelector('#editor')?.value===''"))
        import_file(driver,'safari-backup.pfproj',bundle);verify_view(driver)
        assert_checks('bundleRestoredAcrossOrigins',True);driver.save_screenshot(str(OUT/'recovered.png'))
        report['status']='PASS'
except Exception as ex:
    report['status']='FAIL';report['error']=str(ex);report['traceback']=traceback.format_exc();raise
finally:
    save()
