"""Run frozen native Linux proofs locally, or a single named suite.

From the candidate root set PF_CHROME_REAL and PF_FIREFOX_REAL to real browser
executables. For a staged WebKit distro also set PF_WEBKIT_ROOT. Execution
uses local-browsers.py for every browser. Prior identities belong in history.
"""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
from pathlib import Path
import platform
import subprocess
import sys
import time

BASE = Path('evidence/local15')
TOOLS = Path('tests/local15')
DIRECT = {
    'platform': [sys.executable, str(TOOLS/'display-capability.py')],
    'firefox': ['node', 'tests/local14/interaction-firefox.mjs'],
    'interaction': ['node', 'tests/local14/interaction-production.mjs'],
    'native-large': ['node', str(TOOLS/'native-large-input.mjs')],
    'browsers': ['npm', 'run', 'test:browsers'],
    'pdf': ['npm', 'run', 'test:pdf'],
}
RAW = {
    'platform':BASE/'platform/webkit-capability.json', 'firefox':BASE/'interaction/firefox-results.json',
    'interaction':BASE/'interaction/results.json', 'native-large':BASE/'native-large/results.json',
    'browsers':Path('evidence/cross-browser.json'), 'pdf':Path('evidence/pdf-verification.json'),
}


def digest(path):
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read(path):
    return json.loads(path.read_bytes())


def save(path, data):
    path.parent.mkdir(parents=True,exist_ok=True)
    path.write_text(json.dumps(data,indent=2)+'\n')


def timestamp():
    return datetime.now(timezone.utc).isoformat()


def identity():
    script = """import {candidateSha256,distTreeSha256} from './scripts/fingerprint.mjs';
    console.log(JSON.stringify([candidateSha256(),distTreeSha256(),distTreeSha256('dist-qa')]))"""
    source, prod, qa = json.loads(subprocess.check_output(['node','--input-type=module','-e',script],text=True))
    start = read(Path('evidence/rc15/acceptance/start.json'))
    for filename, tree in [('dist.build-manifest.json',prod),('dist-qa.build-manifest.json',qa)]:
        manifest = read(Path(filename))
        assert manifest['candidateSha256'] == source and manifest['distTreeSha256'] == tree
    assert start['identity']['candidateSha256'] == source and start['identity']['distTreeSha256'] == prod
    return {'candidateSha256':source,'distTreeSha256':prod,'distQaTreeSha256':qa,'runId':start['runId']}


def pdf_inventory(raw, ids):
    rows = []
    for case in raw['results']:
        for engine in case.get('engines',[]):
            file = Path(engine['file'])
            assert file.stat().st_size == engine['bytes']
            rows.append({'case':case['id'], 'engine':engine['engine'], 'pages':engine['pages'],
                         'bytes':engine['bytes'], 'status':engine['status'], 'path':str(file), 'sha256':digest(file)})
    save(BASE/'platform/pdf-artifact-hashes.json',{
        **ids,'verificationResultSha256':digest(RAW['pdf']),'pdfs':rows,
        'totalBytes':sum(x['bytes'] for x in rows),'totalPages':sum(x['pages'] for x in rows),
    })


def suite(name, ids, env):
    commands = BASE/'commands'
    commands.mkdir(parents=True,exist_ok=True)
    log = commands/(name + '.log')
    restricted = BASE/'platform'/(name + '-local-only.json')
    start = timestamp()
    t0 = time.time()
    raw_path = RAW[name]
    with log.open('w') as stream:
        process = subprocess.run([sys.executable,str(TOOLS/'local-browsers.py'),str(restricted),'--',*DIRECT[name]],
                                 env=env,stdout=stream,stderr=subprocess.STDOUT,check=False)
    result = {'job':name,'version':read(Path('package.json'))['version'],'profile':'production',
              'testedProfile':'qa' if name in ('browsers','pdf') else 'production',**ids,
              'identityUnchanged':identity() == ids,'started':start,'finished':timestamp(),
              'seconds':round(time.time()-t0,2),'command':DIRECT[name],'exitCode':process.returncode,
              'log':str(log),'logSha256':digest(log),'environment':platform.system()+' · '+subprocess.check_output(['node','--version'],text=True).strip(),
              'localOnlyEvidence':str(restricted),'localOnlySha256':digest(restricted),'rawSuiteResult':str(raw_path),
              'rawBoundToCandidate':False}
    if raw_path.exists() and raw_path.stat().st_mtime >= t0:
        raw = read(raw_path)
        dist_key = 'distQaTreeSha256' if name in ('browsers','pdf') else 'distTreeSha256'
        bound = raw.get('candidateSha256') == ids['candidateSha256'] and raw.get(dist_key) == ids[dist_key]
        if name not in ('browsers','pdf'):
            bound = bound and raw.get('runId') == ids['runId']
        result.update(rawSha256=digest(raw_path),rawBoundToCandidate=bound)
        if name == 'pdf' and bound:
            pdf_inventory(raw,ids)
    save(commands/(name + '.json'),result)
    print(name,process.returncode,'bound',result['rawBoundToCandidate'],flush=True)
    return process.returncode or int(not (result['rawBoundToCandidate'] and result['identityUnchanged']))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('suites', nargs='*',help='platform firefox interaction native-large browsers pdf')
    args = parser.parse_args()
    ids = identity()
    env = dict(os.environ, PF_RUN_ID=ids['runId'],PF_IG_OUT=str(BASE/'interaction'),PF_IG_DIST='dist',
               PF_NATIVE_OUT=str(BASE/'native-large'),PF_PLATFORM_OUT=str(BASE/'platform'))
    if env.get('PF_WEBKIT_ROOT'):
        root = Path(env['PF_WEBKIT_ROOT']).resolve()
        lib = root/'usr/lib/x86_64-linux-gnu'
        env.update(PF_WEBKIT_DRIVER=str(root/'usr/bin/WebKitWebDriver'),PF_WEBKIT_BROWSER=str(lib/'webkit2gtk-4.1/MiniBrowser'),
                   LD_LIBRARY_PATH=':'.join([str(lib),str(lib/'weston'),env.get('LD_LIBRARY_PATH','')]).rstrip(':'),
                   PATH=str(root/'usr/bin') + os.pathsep + env['PATH'])
    names = args.suites or list(DIRECT)
    if any(name not in DIRECT for name in names):
        parser.error('unknown suite')
    statuses = [suite(name, ids, env) for name in names]
    return int(any(statuses))


if __name__ == '__main__':
    sys.exit(main())
