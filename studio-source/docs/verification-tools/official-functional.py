"""Measure RC15 public functional suites against one explicitly selected frozen candidate.

From the candidate root, set PF_PYTHON to the approved PDF/HTML interpreter and
PF_CHROME to the qualified Chromium executable. Run preflight independently;
then run one or more sections using the actual acceptance run ID and source:

  python docs/verification-tools/official-functional.py preflight
  python docs/verification-tools/official-functional.py gates --run-id UUID --source SHA256
  python docs/verification-tools/official-functional.py local --run-id UUID --source SHA256
  python docs/verification-tools/official-functional.py ui --run-id UUID --source SHA256

Native and capacity suites, the private book, cross-engine checks and deployment
are measured separately. Every attempted command retains its raw exit status.
"""
import argparse
import hashlib
import json
import os
import platform
import shutil
import subprocess
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

E = 'evidence/rc15'
A = E + '/acceptance'
L = 'evidence/local15'
EX = 'examples/rc15'
D = 'docs/verification-tools'
PROBES = L + '/integrity/probes'
CMD = Path(L, 'commands')
REQUIRED = [
    'scripts/release-paths.mjs', 'scripts/acceptance.mjs', D+'/capture-npm-result.py',
    D+'/run-candidate-measurements.py', D+'/check-mixed.py', D+'/check-reference.py',
    E+'/pdf-review/check-dialogue.py', E+'/browser/verify-trig.py', E+'/browser/trig-studio-ready.mjs',
    *[E+'/browser/'+name for name in ('uat.mjs', 'content-outputs.mjs', 'storage-operations.mjs')],
    'tests/e2e/rc8-pdf.mjs', 'tests/e2e/rc8-pdf-physical.py', 'tests/e2e/run-e2e.mjs',
    'tests/e2e/static-smoke.mjs', 'tests/e2e/rc11-network-consent.mjs', 'tests/local14/storage.mjs',
    'fixtures/local14/rc13-indexeddb.json', 'fixtures/rc6/user-trigonometry.md',
    'fixtures/rc6/user-trigonometry.expected.json', 'examples/reference-rc6/RUMUS TRIGONOMETRI 1.html',
    'examples/rc7/ASSET-MANDIRI.pfproj', 'evidence/rc13-work/doc01/native-final-60c7/pdf-page-comparison.json',
    *['examples/rc7/pdf/trigonometry-'+name+'.pdf' for name in ('BUS-A4', 'EDU-A4', 'EDT-A5', 'CON-Letter-landscape')],
    *[PROBES+'/'+name for name in ('run.sh','corpus.json','corpus.test.ts','pdf-review.py','templates.mjs',
                                  'safe-image.mjs','summarize.py','vitest.config.mts')],
]

def read(path):
    return json.loads(Path(path).read_bytes())

def digest(path):
    with Path(path).open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def utc():
    return datetime.now(timezone.utc).isoformat()

def output_file(path, value):
    with path.open('x') as f:
        json.dump(value, f, ensure_ascii=False, indent=2)
        f.write('\n')

def node_json(source):
    return json.loads(subprocess.check_output(['node','--input-type=module','-e',source]))

def env_value(key):
    supplied = os.getenv(key)
    if not supplied or not shutil.which(supplied):
        raise ValueError('Supply an executable '+key)
    return str(Path(shutil.which(supplied)).absolute())

def validate_inputs():
    missing = [s for s in REQUIRED if not Path(s).is_file()]
    if missing:
        raise ValueError('Missing public fixtures or harness files: '+', '.join(missing))
    known = node_json("import {release,evidence,examples} from './scripts/release-paths.mjs';console.log(JSON.stringify([release,evidence,examples]))")
    if known != ['rc15', E, EX]:
        raise ValueError('Unexpected release routes '+str(known))
    for name in [PROBES+'/vitest.config.mts', PROBES+'/run.sh', D+'/run-candidate-measurements.py']:
        code=Path(name).read_text()
        if 'evidence/local14' in code or 'evidence/rc14' in code:
            raise ValueError('Current probe contains an old output route: '+name)
    python, chrome = env_value('PF_PYTHON'), env_value('PF_CHROME')
    toolbin=Path(python).parent
    os.environ['PATH']=str(toolbin)+os.pathsep+os.environ['PATH']
    for name in ('node','npm','pdftotext','pdfinfo','pdftoppm','bash'):
        if not shutil.which(name):
            raise ValueError('Missing local executable '+name)
    for name in ('vitest/vitest.mjs','puppeteer-core/package.json','axe-core/package.json'):
        if not Path('node_modules',name).is_file():
            raise ValueError('Missing locked dependency '+name)
    version = subprocess.check_output([chrome,'--version'],text=True).strip()
    if 'Chrom' not in version or not any(ch.isdigit() for ch in version):
        raise ValueError('Chromium binary did not report a browser version')
    qualified = json.loads(subprocess.check_output([python,'-I','scripts/toolchain/check.py','--prefix',str(toolbin.parent)]))
    runtime=env_value('PF_CHROME_REAL') if os.environ.get('PF_CHROME_REAL') else chrome
    return {'browser':version,'browserSha256':digest(runtime),'browserExecutable':chrome,
        'browserLauncherSha256':digest(chrome),'browserRuntimeExecutable':runtime,
        'pythonExecutable':python,'toolchain':qualified,'platform':platform.platform(),
        'publicHarnessInputs':{name:digest(name) for name in REQUIRED}}

def identity():
    return node_json("import {identity} from './scripts/acceptance.mjs';console.log(JSON.stringify(identity(process.cwd())))")

def bind(args, wanted):
    start=read(A+'/start.json')
    if (start['runId']!=args.run_id or wanted['candidateSha256']!=args.source or
            start['identity']!=wanted or wanted['version']!='3.0.0-rc.15'):
        raise ValueError('Explicit selection differs from the active RC15 acceptance run')
    qa=read('dist-qa.build-manifest.json')
    qa_sha=node_json("import {distTreeSha256} from './scripts/fingerprint.mjs';console.log(JSON.stringify(distTreeSha256('dist-qa')))")
    if (qa['profile']!='qa' or qa['version']!=wanted['version'] or
            qa['candidateSha256']!=args.source or qa['distTreeSha256']!=qa_sha):
        raise ValueError('QA UI must bind to the same source and its own measured tree')
    return qa_sha

def jobs(section, args, python, chrome):
    if section=='gates':
        return [('functional-gates',[python,D+'/run-candidate-measurements.py','.', '--run-id',args.run_id,'--source',args.source,'--chrome',chrome],
            [A+'/receipts/'+gate+'.json' for gate in ('G03','G04','G05','G06','G07','G08','G11')])]
    if section=='local':
        return [('local-resources',['node','tests/e2e/rc11-network-consent.mjs'],[L+'/resources/results.json']),
                ('storage',['node','tests/local14/storage.mjs'],[L+'/storage/results.json']),
                ('local-integrity',['bash',PROBES+'/run.sh'],[L+'/integrity/results.json'])]
    suites = []
    for name, filename in [('uat','uat.json'),('storage-operations','browser-storage.json'),('content-outputs','content-outputs.json')]:
        output = E+'/browser/results/'+filename
        outputs = [output]
        if name=='content-outputs':
            outputs.append(EX+'/content')
        command = ['node',E+'/browser/'+name+'.mjs']
        suites.append((name,command,outputs))
    for name in ('smoke','ui-e2e'):
        output=E+'/user-suite/'+name+'.json'
        suites.append((name,[python,D+'/capture-npm-result.py',name,output],
                       [output,E+'/user-suite/math'] if name=='ui-e2e' else [output]))
    tasks=[]
    for name, command, outputs in suites:
        observe=['node','scripts/acceptance.mjs','observe',name+'-1']
        for path in outputs:
            observe += ['--out',path]
        tasks.append((name,observe+['--']+command,outputs))
    return tasks

def validate_output(name, path, expected, qa_sha):
    data=read(path)
    if name=='functional-gates':
        if data['runId']!=expected['runId'] or data['status']!='PASS':
            raise ValueError('Gate receipt reports '+str(data.get('status')))
    elif name in ('local-resources','storage','local-integrity','ui-e2e','smoke'):
        if data['candidateSha256']!=expected['candidateSha256']:
            raise ValueError('Wrong source on '+path)
        if name=='ui-e2e':
            if (data['distQaTreeSha256']!=qa_sha or data['summary']!={'total':33,'pass':33,'fail':0}
                    or len(set(r['id'] for r in data['results']))!=33):
                raise ValueError('Incomplete 33-case UI result or mismatched QA distribution')
        elif data.get('distTreeSha256')!=expected['distTreeSha256']:
            raise ValueError('Wrong production distribution on '+path)
        elif name in ('local-resources','smoke') and data.get('pass') is not True:
            raise ValueError('Nonpassing report '+path)
        elif name=='storage' and (data.get('status')!='PASS' or not all(x is True for x in data['checks'].values())):
            raise ValueError('Storage reports a failed case')
        elif name=='local-integrity' and (set(data['checks'])!={'doc01','doc02','sec01','sanitizer','zipImport','budget','negativeControls','nativeOutput'}
                or not all(x is True for x in data['checks'].values())):
            raise ValueError('Integrity report has incomplete proof')
    elif name=='uat':
        if not data.get('sameBytes') or not data['cases'] or any(r.get('status')!='PASS' for r in data['cases'].values()):
            raise ValueError('Nonpassing UAT')
    elif name=='storage-operations':
        if (data.get('failure') or not data.get('tests') or any(row['status']!='PASS' for row in data['tests'].values())
                or data['build']['candidateSha256']!=expected['candidateSha256'] or data['build']['distTreeSha256']!=expected['distTreeSha256']):
            raise ValueError('Incomplete native browser storage report')
    elif name=='content-outputs' and data.get('status')!='PASS':
        raise ValueError('Nonpassing content outputs')

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('section',choices=['preflight','gates','local','ui'])
    p.add_argument('--source');p.add_argument('--run-id')
    args=p.parse_args()
    inputs=validate_inputs()
    if args.section=='preflight':
        print(json.dumps(inputs,indent=2));return 0
    wanted=identity()
    qa=bind(args,wanted)
    expected={**wanted,'runId':args.run_id}
    python,chrome=inputs['pythonExecutable'],inputs['browserExecutable']
    env={**os.environ, 'PF_PYTHON':python, 'PF_PDF_PYTHON':python, 'PF_CHROME':chrome,
         'PYTHONDONTWRITEBYTECODE':'1','PF_EVIDENCE_DIR':E+'/browser/results','PF_CONTENT_DIR':EX+'/content',
         'PF_NETWORK_REPORT':L+'/resources/results.json'}
    CMD.mkdir(exist_ok=True,parents=True)
    Path(E,'browser/results').mkdir(exist_ok=True,parents=True)
    overall=True
    for name,command,outputs in jobs(args.section,args,python,chrome):
        logfile=CMD/(name+'.log')
        receipt=CMD/(name+'.json')
        # Existing failed work remains independently inspectable.
        for path in [logfile,receipt,*map(Path,outputs)]:
            if path.exists() and (not path.is_dir() or any(path.iterdir())):
                raise ValueError('A previous result already occupies '+str(path))
        before=identity()
        if before!=wanted:
            raise ValueError('Candidate changed before '+name)
        start=utc();began=time.time_ns();errors=[]
        print(start,name,flush=True)
        with logfile.open('xb') as file:
            child=subprocess.run(command,env=env,stdout=file,stderr=subprocess.STDOUT)
        try:
            after=identity()
        except (ValueError,subprocess.CalledProcessError) as exc:
            after={'error':str(exc)}
        if before!=after:
            errors.append('Candidate changed during command')
        artifacts={}
        for output in map(Path,outputs):
            if not output.exists():
                errors.append('Missing '+str(output));continue
            files=sorted(output.rglob('*')) if output.is_dir() else [output]
            for f in files:
                if not f.is_file():continue
                if not f.stat().st_size or f.stat().st_mtime_ns+2_000_000<began:
                    errors.append('Missing fresh bytes '+str(f));continue
                artifacts[str(f)]=digest(f)
            if output.is_file():
                try:
                    validate_output(name,str(output),expected,qa)
                except (KeyError, OSError, TypeError, ValueError) as exc:
                    errors.append(str(exc))
        if any(digest(k)!=v for k,v in inputs['publicHarnessInputs'].items()):
            errors.append('Public harness inputs changed during command')
        row={'job':name,'runId':args.run_id,'version':wanted['version'],'profile':'qa' if name=='ui-e2e' else 'production',
             'candidateSha256':args.source,'distTreeSha256':wanted['distTreeSha256'],'qaTreeSha256':qa,
             'before':before,'after':after,'identityUnchanged':before==after,'command':command,'started':start,
             'finished':utc(),'seconds':round((time.time_ns()-began)/1e9,3),'exitCode':child.returncode,
             'errors':errors,'log':str(logfile),'logSha256':digest(logfile),'outputs':artifacts,'environment':inputs}
        output_file(receipt,row)
        ok = child.returncode==0 and not errors
        overall=overall and ok
        print(name, 'PASS' if ok else 'FAIL', 'exit',child.returncode,errors,flush=True)
    return int(not overall)

if __name__=='__main__':
    sys.exit(main())
