"""Record ordinary Linux WebKitGTK display startup without changing host policy.

For staged Debian packages set PF_WEBKIT_ROOT and LD_LIBRARY_PATH. The separate
test:browsers command owns WebDriver navigation and application assertions.
"""
import ctypes
import datetime
import hashlib
import json
import os
from pathlib import Path
import platform
import shutil
import socket
import subprocess
import tempfile


def probe(command, env, timeout=4):
    start = datetime.datetime.now(datetime.timezone.utc).isoformat()
    try:
        child = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, env=env, text=True)
    except OSError as exc:
        return {'command':command, 'started':start, 'error':str(exc), 'aliveAtTimeout':False}
    alive = False
    try:
        output, _ = child.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        alive = True
        child.terminate()
        output, _ = child.communicate(timeout=4)
    return {'command':command, 'started':start, 'exitCode':child.returncode, 'aliveAtTimeout':alive, 'output':output}


def main():
    out = Path(os.environ.get('PF_PLATFORM_OUT', 'evidence/local15/platform'))
    manifest = json.loads(Path('dist.build-manifest.json').read_text())
    root = Path(os.environ.get('PF_WEBKIT_ROOT', '/'))
    multilib = root / 'usr/lib/x86_64-linux-gnu'
    driver = os.environ.get('PF_WEBKIT_DRIVER', str(root/'usr/bin/WebKitWebDriver'))
    minibrowser = os.environ.get('PF_WEBKIT_BROWSER', str(multilib/'webkit2gtk-4.1/MiniBrowser'))
    version = None
    try:
        lib = ctypes.CDLL('libwebkit2gtk-4.1.so.0')
        version = '.'.join(str(getattr(lib,'webkit_get_'+part+'_version')()) for part in ['major','minor','micro'])
    except OSError as error:
        version_error = str(error)
    with tempfile.TemporaryDirectory(prefix='pf-display-') as runtime:
        env = dict(os.environ, XDG_RUNTIME_DIR=runtime)
        if root != Path('/'):
            env['WESTON_MODULE_MAP'] = ';'.join([name + '=' + str(multilib/folder/name) for folder,name in
                                                   [('libweston-14','headless-backend.so'),('weston','kiosk-shell.so')]])
        driver_help = probe([driver,'--help'],env)
        weston = shutil.which('weston') or str(root/'usr/bin/weston')
        version_W = probe([weston,'--version'],env)
        wayland = probe([weston,'--backend=headless','--renderer=pixman','--shell=kiosk','--socket=pf-display',
                          '--no-config','--width=1366','--height=900'],env)
        x_server = probe([shutil.which('Xvfb') or str(root/'usr/bin/Xvfb'),':96','-screen','0',
                          '1366x900x24','-nolisten','tcp'],env)
        gtk = probe([minibrowser,'--version'],env)
    try:
        with socket.socket(socket.AF_UNIX,socket.SOCK_STREAM):
            unix = {'created':True}
    except OSError as error:
        unix = {'created':False,'errno':error.errno,'message':error.strerror}
    result = {
        'candidateSha256':manifest['candidateSha256'], 'distTreeSha256':manifest['distTreeSha256'],
        'runId':os.environ.get('PF_RUN_ID'), 'environment':platform.platform(), 'runtimeWebKitGTK':version,
        'driverHelpExit':driver_help.get('exitCode'), 'westonVersion':version_W.get('output','').strip(),
        'inheritedDisplay':os.environ.get('DISPLAY'),'inheritedWaylandDisplay':os.environ.get('WAYLAND_DISPLAY'),
        'driverHelp':driver_help,'waylandHeadless':wayland,'xvfb':x_server,'miniBrowserOnCurrentDisplay':gtk,
        'localTransport':unix,'productionUIAssertionsExecuted':0,
        'targetAvailability':{'Windows':'NOT_RUN','native macOS/Safari':'NOT_RUN'},
        'status':'DISPLAY_STARTED' if wayland['aliveAtTimeout'] or x_server['aliveAtTimeout'] else 'BLOCKED',
    }
    if version is None:
        result['versionError'] = version_error
    out.mkdir(parents=True,exist_ok=True)
    raw = out/'webkit-display.log'
    raw.write_text('\n'.join(json.dumps(record,ensure_ascii=False,indent=2) for record in [driver_help,version_W,wayland,x_server,gtk,unix])+'\n')
    result.update(rawLog=raw.name,rawSha256=hashlib.sha256(raw.read_bytes()).hexdigest())
    (out/'webkit-capability.json').write_text(json.dumps(result,indent=2)+'\n')


if __name__ == '__main__':
    main()
