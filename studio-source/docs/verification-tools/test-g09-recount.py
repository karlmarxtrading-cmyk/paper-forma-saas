"""Exercise the actual supplemental CLI on isolated, expressly synthetic control data."""
import argparse, os, json, hashlib, shutil, subprocess, tempfile, zipfile
from pathlib import Path
from datetime import datetime, timezone
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('rc12_source_zip', type=Path)
parser.add_argument('rc6_directory', type=Path)
parser.add_argument('chromium_binary', type=Path)
parser.add_argument('--out', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[2]
z = args.rc12_source_zip.resolve(strict=True)
baseline = args.rc6_directory.resolve(strict=True)
script = root/'evidence/rc15/performance/recount.mjs'
exec_path = Path(shutil.which('node')).resolve()
browser = args.chromium_binary.resolve(strict=True)
def digest(p):
    with p.open('rb') as f: return hashlib.file_digest(f,'sha256').hexdigest()
if digest(z) != 'cd656b9aedea29fa7fec6996970b41a15ddbc2d803cf68b275205ca57ed9d5ff':
    raise ValueError('Controls require the authenticated RC12 source ZIP')
node_hash=digest(exec_path); browser_hash=digest(browser)
with tempfile.TemporaryDirectory(prefix='pf-recount-control-') as temp, zipfile.ZipFile(z) as archive:
    wd=Path(temp)
    for name in ('package.json','dist.build-manifest.json','tests/bench/performance-protocol.json','fixtures/rc6/user-trigonometry.md','fixtures/rc6/user-trigonometry.expected.json','examples/reference-rc6/RUMUS TRIGONOMETRI 1.html'):
        archive.extract(name,wd)
    (wd/'node_modules').symlink_to(root/'node_modules',target_is_directory=True)
    dest=wd/'evidence/rc15/performance'
    dest.mkdir(parents=True)
    samples={}
    for name in ('node-1.json','node-2.json','recovery-cohort-1.json','recovery-cohort-2.json'):
        sample=json.loads(archive.read('evidence/rc12/performance/'+name))
        old_hash=sample['environment']['browserExecutableSha256']
        sample['environment'].update(nodeExecutableSha256=node_hash,browserExecutableSha256=browser_hash)
        samples[name]=sample
        (dest/name).write_text(json.dumps(sample))
    rows=[]
    def run(label,code,expected):
        proc=subprocess.run([str(exec_path),str(script),str(baseline)],cwd=wd,env={**os.environ,'PF_CHROME':str(browser)},capture_output=True,text=True)
        result=json.loads((dest/'cohort-recount.json').read_text())
        errors={name:r['errors'] for name,r in result['cohorts'].items() if r['errors']}
        if proc.returncode!=code or errors!=expected: raise ValueError([label,proc.returncode,errors,proc.stderr])
        rows.append({'case':label,'exitCode':code,'summary':result['status'],'errors':errors})
    run('matching measured runtimes on synthetic data',0,{})
    file='node-1.json'
    data=samples[file]
    data['environment']['browserExecutableSha256']=old_hash if old_hash != browser_hash else '0'*64
    (dest/file).write_text(json.dumps(data))
    run('one stale browser digest from historical machine',1,{file:['Runtime binary mismatch: browserExecutableSha256']})
    data['environment']['browserExecutableSha256']=browser_hash
    data['environment']['nodeExecutableSha256']='0'*64
    (dest/file).write_text(json.dumps(data))
    run('one changed node digest',1,{file:['Runtime binary mismatch: nodeExecutableSha256']})
report={'purpose':'Isolated positive/negative CLI regression controls only. These are not measured performance cohorts or acceptance receipts. The temporary test inputs were discarded.',
        'at':datetime.now(timezone.utc).isoformat(),'before':{'historicalBrowserSha256':old_hash,'actualBrowserSha256':browser_hash,'originalSupplementaryComparatorWouldRejectCurrentBrowser':old_hash!=browser_hash},
        'authenticatedRc12ZipSha256':digest(z),'nodeSha256':node_hash,'cases':rows}
if args.out:
    args.out.parent.mkdir(parents=True,exist_ok=True)
    args.out.write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps(report,indent=2))
