"""Replay inherited checked scripts under the same project root; relocate evidence and imports only."""
import json, hashlib, os, subprocess
from pathlib import Path
from contextlib import contextmanager
import time, urllib.request
root=Path(__file__).resolve().parents[2]
core=Path(os.environ.get('PF_STUDIO_SOURCE',root/'work/app/studio-source')).resolve()
out=Path(os.environ.get('PF_CAPACITY_OUT',root/'results/capacity')).resolve();out.mkdir(exist_ok=True,parents=True)
qa=Path(os.environ.get('PF_REPLAY_SCRIPTS',root/'work/qa')).resolve()
def run(script, replacements, name, cwd=core):
    original=script.read_text()
    text=original
    for before, after in replacements.items():
        if before not in text: raise ValueError(before)
        text=text.replace(before,after)
    (out/(name+'-protocol.json')).write_text(json.dumps({'script':script.name,'originalSha256':hashlib.sha256(original.encode()).hexdigest(),'appliedReplacements':replacements,'checksUnmodified':True},indent=2))
    with (out/(name+'.log')).open('w') as log:
        proc=subprocess.run(['node','--input-type=module','-'],input=text,text=True,cwd=cwd,stdout=log,stderr=subprocess.STDOUT,env=os.environ)
    print(name,proc.returncode,flush=True)
    return proc.returncode
def nodepath(relative):
    return (core/relative).as_uri()
storage=run(core/'tests/local14/storage.mjs',{"'../e2e/lib.mjs'":repr(nodepath('tests/e2e/lib.mjs')),"'../../scripts/fingerprint.mjs'":repr(nodepath('scripts/fingerprint.mjs')),"'evidence/local15/storage'":repr(str(out/'storage'))},'storage')
site=subprocess.Popen(['node','scripts/serve-dist.mjs','dist','4939'],cwd=core,stdout=subprocess.DEVNULL)
try:
    os.environ['APP_URL']='http://127.0.0.1:4939'
    for i in range(50):
        try:
            with urllib.request.urlopen(os.environ['APP_URL']+'/studio/'):break
        except OSError:time.sleep(.15)
    denial=run(qa/'denied-save.mjs',{"resolve('../evidence/storage-denial')":'resolve('+repr(str(out/'storage-denial'))+')'},'denied-save',core.parent)
finally:
    site.terminate();site.wait()
raise SystemExit(storage or denial)
