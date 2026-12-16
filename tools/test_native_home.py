"""Use the OS-installed browser and the actual Laravel portal, recording native platform evidence."""
import json
import os
from pathlib import Path
import platform
import socket
import subprocess
import sys
import tempfile
import time
from urllib.request import urlopen
from selenium import webdriver
from browser_database import isolated_database_env

root=Path(__file__).resolve().parents[1]
out=Path(sys.argv[1]).resolve()
out.mkdir(exist_ok=True,parents=True)
with tempfile.TemporaryDirectory(prefix='pf-native-', dir=root/'storage') as directory:
    with socket.socket() as s:
        s.bind(('127.0.0.1',0));port=s.getsockname()[1]
    url=f'http://127.0.0.1:{port}'
    env={**os.environ,**isolated_database_env(root,Path(directory),os.environ),'APP_URL':url,'CACHE_STORE':'array','SESSION_DRIVER':'database'}
    if platform.system()=='Windows':
        for key in ['APP_CONFIG_CACHE','APP_ROUTES_CACHE','APP_EVENTS_CACHE','APP_SERVICES_CACHE','APP_PACKAGES_CACHE']:
            env[key]=Path(env[key]).relative_to(root).as_posix()
    subprocess.run(['php','tools/browser_fixture.php','migrate'],cwd=root,env=env,check=True)
    server=subprocess.Popen(['php','-S',f'127.0.0.1:{port}','-t','public','tools/qualification_router.php'],cwd=root,env=env)
    try:
        for _ in range(80):
            try: urlopen(url,timeout=2).close();break
            except OSError:time.sleep(.2)
        else:raise RuntimeError('Laravel HTTP homepage did not become healthy')
        if platform.system()=='Darwin':
            # Start the system browser before requesting a session on a cold hosted Mac.
            from selenium.common.exceptions import SessionNotCreatedException
            subprocess.run(['open','-a','Safari','about:blank'],check=True,timeout=30)
            try:
                driver=webdriver.Safari()
            except SessionNotCreatedException as exc:
                if 'timed out while connecting to a Safari instance' not in str(exc):
                    raise
                print('Safari launch timed out before navigation. Retrying session creation once.',flush=True)
                driver=webdriver.Safari()
        elif platform.system()=='Windows':
            options=webdriver.EdgeOptions();options.add_argument('--headless=new')
            driver=webdriver.Edge(options=options)
        else:raise RuntimeError('This protocol requires Windows or macOS')
        try:
            rows=[]
            for language in ['id','en']:
                driver.set_window_size(1440,960)
                driver.get(url+('/en' if language=='en' else '/'))
                for theme in ['dark','light']:
                    from selenium.webdriver.support.ui import Select
                    Select(driver.find_element('css selector','[data-theme-picker]')).select_by_value(theme)
                    row=driver.execute_script("""return {lang:document.documentElement.lang,theme:document.documentElement.dataset.pfTheme,body:getComputedStyle(document.body).fontSize,hero:getComputedStyle(document.querySelector('.hero-description')).fontSize,scroll:document.documentElement.scrollWidth,width:innerWidth,videos:document.querySelectorAll('video').length};""")
                    rows.append(row)
                    driver.save_screenshot(str(out/f'{language}-{theme}.png'))
                    assert row['body']==row['hero']=='20px' and row['lang']==language and row['theme']==theme and row['scroll']<=row['width']+1 and row['videos']==3
            from selenium.webdriver.common.keys import Keys
            from selenium.webdriver.common.action_chains import ActionChains
            driver.get(url+'/register')
            first=driver.find_element('css selector','input[name=email]')
            second=driver.find_element('css selector','input[name=name]')
            marker='native-clipboard@paperforma.test'
            first.send_keys(marker)
            modifier=Keys.COMMAND if platform.system()=='Darwin' else Keys.CONTROL
            ActionChains(driver).key_down(modifier).send_keys('a').send_keys('c').key_up(modifier).perform()
            second.click()
            ActionChains(driver).key_down(modifier).send_keys('v').key_up(modifier).perform()
            pasted=second.get_attribute('value')==marker
            ActionChains(driver).key_down(modifier).send_keys('z').key_up(modifier).perform()
            undone=second.get_attribute('value')==''
            attempts=[{'method':'WebDriver modifiers','paste':pasted,'undo':undone}]
            if platform.system()=='Darwin' and not (pasted and undone):
                # Safari can handle element key chords differently from W3C action sequences.
                first.click()
                first.send_keys(Keys.COMMAND,'a',Keys.NULL,Keys.COMMAND,'c',Keys.NULL)
                second.clear();second.click()
                second.send_keys(Keys.COMMAND,'v',Keys.NULL)
                pasted=second.get_property('value')==marker
                second.send_keys(Keys.COMMAND,'z',Keys.NULL)
                undone=second.get_property('value')==''
                attempts.append({'method':'Safari element key chords','paste':pasted,'undo':undone})
                print(json.dumps(attempts),flush=True)
            if platform.system()=='Darwin' and not (pasted and undone):
                # Deliver native keyboard commands to the foreground Safari window.
                def native_key(key):
                    return subprocess.run(['osascript','-e','tell application "Safari" to activate','-e',
                        f'tell application "System Events" to keystroke "{key}" using command down'],
                        capture_output=True,timeout=10).returncode
                first.click()
                codes=[native_key('a'),native_key('c')]
                second.clear();second.click();codes.append(native_key('v'));time.sleep(.4)
                pasted=second.get_attribute('value')==marker
                codes.append(native_key('z'));time.sleep(.4)
                undone=second.get_attribute('value')==''
                attempts.append({'method':'macOS keyboard','commandExit':codes,'paste':pasted,'undo':undone})
            caps=driver.capabilities
            (out/'result.json').write_text(json.dumps({'os':platform.platform(),'browser':caps['browserName'],'version':caps.get('browserVersion'),'commit':os.getenv('GITHUB_SHA'),'runId':os.getenv('GITHUB_RUN_ID'),'rows':rows,'attempts':attempts,'nativePaste':pasted,'nativeUndo':undone},indent=2))
            assert pasted and undone, 'Native clipboard or undo did not preserve the synthetic field'
        finally:driver.quit()
    finally:server.terminate();server.wait()
