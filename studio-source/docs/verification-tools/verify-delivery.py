"""Verify a delivered PaperForma ZIP from a fresh extraction. Keep the final receipt outside the ZIP."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import os
import re
from pathlib import Path
import runpy
import shutil
import subprocess
import sys
from tempfile import TemporaryDirectory
from zipfile import ZipFile

HERE = Path(__file__).resolve().parents[2]

def read(path):
    return json.loads(path.read_bytes())

def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()

def inventory(root):
    return {p.relative_to(root).as_posix():digest(p) for p in root.rglob('*') if p.is_file()}

def validate_zip(archive, root):
    validate_names = runpy.run_path(str(HERE/'scripts/verify-archive.py'))['validate_names']
    with ZipFile(archive) as z:
        validate_names(z)
        assert z.testzip() is None, 'CRC'
        entries = z.read('SHA256SUMS').decode('utf8').splitlines()
        sums = {n:h for h,n in (s.split('  ',1) for s in entries)}
        assert len(entries)==len(sums) and set(sums)|{'SHA256SUMS'}==set(z.namelist()), 'Manifest'
        z.extractall(root)
    actual = inventory(root)
    del actual['SHA256SUMS']
    assert sums==actual, 'Content checksum'
    return sums

# Native filesystem errors quote the path actually opened. A qualified HOLD
# can therefore carry different extraction prefixes in an otherwise identical
# diagnostic. Normalize only that prefix, only in an error about active evidence.
def portable_error(value, extraction=None):
    def local_error(match):
        op, pathname = match.groups()
        if extraction is not None:
            try:
                relative = Path(pathname).relative_to(extraction).as_posix()
            except ValueError:
                return match.group()
        else:
            suffix = re.search(r'/(evidence/(?:rc15|local15)/.+)$', pathname)
            if not suffix:
                return match.group()
            relative = suffix.group(1)
        if not relative.startswith(('evidence/rc15/', 'evidence/local15/')):
            return match.group()
        return f"{op} '<archive>/{relative}'"
    return re.sub(r"\b(open|stat|lstat|realpath|scandir) '(/[^'\n]+)'", local_error, value)

def same_report_value(saved, measured, extraction, field=None):
    if type(saved) is not type(measured):
        return False
    if isinstance(saved, dict):
        return saved.keys() == measured.keys() and all(
            same_report_value(value, measured[key], extraction, key) for key, value in saved.items())
    if isinstance(saved, list):
        return len(saved) == len(measured) and all(
            same_report_value(a, b, extraction, field) for a, b in zip(saved, measured))
    if saved == measured:
        return True
    return (isinstance(saved, str) and field in {'name', 'reason', 'actual'} and
            portable_error(saved) == portable_error(measured, extraction))

def compare_report(stored, fresh, root, legacy=False):
    required = ({'schema', 'at', 'identity', 'gates', 'decision', 'runId'} if legacy else
                {'profile', 'interaction', 'identity', 'legacy', 'rows', 'runId', 'followOn',
                 'decision', 'qualification', 'eligibleForRehearsal'})
    if stored.keys() != fresh.keys() or not required.issubset(stored):
        raise ValueError('Different or incomplete report fields after extraction')
    if legacy:
        for data in (stored, fresh):
            if datetime.fromisoformat(data['at'].replace('Z', '+00:00')).tzinfo is None:
                raise ValueError('Missing time zone on legacy evaluation timestamp')
        # The invocation time is generated anew. Nested measurement times remain exact.
        stored = {k:v for k,v in stored.items() if k!='at'}
        fresh = {k:v for k,v in fresh.items() if k!='at'}
    if not same_report_value(stored, fresh, root):
        raise ValueError(('Legacy' if legacy else 'Local')+' report differs after extraction')

def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument('archive',type=Path)
    p.add_argument('output',type=Path,help='New directory outside the application with the receipt and full logs')
    p.add_argument('--snapshot',type=Path,help='Original detached qualification ZIP for cross-comparison')
    p.add_argument('--work-parent',type=Path)
    p.add_argument('--offline',action='store_true',help='Use a populated npm cache')
    args=p.parse_args()
    out=args.output.resolve()
    if out==HERE or HERE in out.parents: raise ValueError('Keep the result outside the source tree')
    out.mkdir(parents=True,exist_ok=False)
    env=dict(os.environ,PYTHONDONTWRITEBYTECODE='1',npm_config_fund='false',npm_config_audit='false')
    if args.offline:env['npm_config_offline']='true'
    checks=[]
    def command(root,name,cmd,expected=0):
        t=datetime.now(timezone.utc); log=out/(name+'.log')
        with log.open('wb') as f:
            result=subprocess.run(cmd,cwd=root,env=env,stdout=f,stderr=subprocess.STDOUT)
        checks.append(dict(name=name,command=[str(s) for s in cmd],started=t.isoformat(),finished=datetime.now(timezone.utc).isoformat(),exitCode=result.returncode,expected=expected,log=log.name,sha256=digest(log)))
        (out/'commands.json').write_text(json.dumps(checks,indent=2)+'\n')
        if result.returncode!=expected: raise RuntimeError(f'{name} exited {result.returncode}. See {log}.')
        print(name,result.returncode,flush=True)
    archive=args.archive.resolve()
    with TemporaryDirectory(dir=args.work_parent,prefix='pf-final-') as temp:
        root=Path(temp).resolve()
        sums=validate_zip(archive,root)
        dist=inventory(root/'dist')
        manifest=(root/'dist.build-manifest.json').read_bytes()
        source=json.loads(manifest)
        active=root/'evidence/rc15/acceptance'
        decision=root/'evidence/local15/release.json'
        stored=read(decision);old=read(active/'all-gates.json')
        assert source['candidateSha256']==stored['identity']['candidateSha256']==old['identity']['candidateSha256']
        assert old['runId']==stored['runId']
        shared=None
        if args.snapshot:
            with ZipFile(args.snapshot) as z:
                frozen={n:h for h,n in [line.split('  ',1) for line in z.read('SHA256SUMS').decode().splitlines()]}
            def critical(n):
                return (n in {'docs/local/PF-LOCAL-1.0.json','docs/local/PF-INTERAKSI-1.0.md'} or
                        n.startswith('docs/verification-tools/') or
                        (n.startswith(('evidence/rc15/','evidence/local15/')) and Path(n).suffix in ('.ts','.tsx','.mts','.cts','.mjs','.cjs','.js','.py','.sh')) or
                        (n.startswith('evidence/rc15/browser/') and len(Path(n).parts)==4 and Path(n).suffix in ('.html','.md')) or
                        not n.startswith(('evidence/','examples/','docs/')))
            qualified={n:h for n,h in frozen.items() if critical(n)}
            assert qualified=={n:h for n,h in sums.items() if critical(n)},'Different qualification inputs'
            shared=len(qualified)
        command(root,'bundled-http',['node','scripts/verify-http.mjs','--local','dist','evidence/delivery-http.json'])
        shutil.rmtree(root/'dist');(root/'dist.build-manifest.json').unlink()
        npm=shutil.which('npm')
        if not npm:raise RuntimeError('npm unavailable')
        flags=['--include=dev','--no-audit','--no-fund']+(['--offline'] if args.offline else [])
        for name,cmd in [('install',[npm,'ci',*flags]),('typecheck',[npm,'run','typecheck']),('lint',[npm,'run','lint']),('unit',[npm,'test']),('build-production',[npm,'run','build:pages']),('build-qa',[npm,'run','build:qa']),('acceptance',[npm,'run','test:acceptance'])]:
            command(root,name,cmd)
        assert inventory(root/'dist')==dist and (root/'dist.build-manifest.json').read_bytes()==manifest,'Non-identical rebuilt production distribution'
        qa=read(root/'dist-qa.build-manifest.json')
        ref=read(root/'evidence/local15/commands/build-qa.json')
        assert all(qa[k]==ref[k] for k in ['version','profile','node','candidateSha256','distTreeSha256'])
        command(root,'http-after-build',['node','scripts/verify-http.mjs','--local','dist','evidence/delivery-rebuilt-http.json'])
        command(root,'documentation',[sys.executable,'docs/verification-tools/verify-active-docs.py'])
        command(root,'physical-replay',[env.get('PF_PYTHON',sys.executable),'docs/verification-tools/replay-capacity-pdfs.py','--output',str(out/'public-pdf-replay.json')])
        if not same_report_value(read(root/'evidence/rc15/performance/capacity-replay.json'), read(out/'public-pdf-replay.json'), root):
            raise ValueError('Fresh physical replay differs from the packaged replay')
        command(root,'verify-legacy',[npm,'run','verify:legacy'],0 if old['decision']=='PRODUCTION_READY' else 1)
        command(root,'verify-release',[npm,'run','verify:release'],0 if stored['decision']=='PRODUCTION_READY' else 1)
        new=read(decision);again=read(active/'all-gates.json')
        compare_report(old,again,root,legacy=True)
        compare_report(stored,new,root)
        rec=dict(status='PASS',packageDecision=new['decision'],profile=new['profile'],archive=archive.name,zipSha256=digest(archive),bytes=archive.stat().st_size,
                 checksums=len(sums),archiveMembers=len(sums)+1,identicalDistributionFiles=len(dist),sameQualifiedApplicationFiles=shared,identity=new['identity'],qaDistSha256=qa['distTreeSha256'],
                 runId=new['runId'],legacyGatesMatched=len(again['gates']),localAndInteractionRowsMatched=len(new['rows']),receiptUTC=datetime.now(timezone.utc).isoformat(),commands=checks)
        (out/'VERIFIKASI_ZIP_FINAL.json').write_text(json.dumps(rec,ensure_ascii=False,indent=2)+'\n')
        print(json.dumps({k:v for k,v in rec.items() if k!='commands'}),flush=True)
if __name__=='__main__':main()
