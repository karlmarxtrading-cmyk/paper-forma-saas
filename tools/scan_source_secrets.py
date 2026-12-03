"""Run a redacted secret scan over a temporary release-source snapshot."""
import argparse
import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--gitleaks',type=Path,required=True)
parser.add_argument('--output',type=Path,required=True)
args=parser.parse_args()
args.output.mkdir(parents=True,exist_ok=False)
listed=subprocess.check_output(['git','ls-files','-z','--cached','--others','--exclude-standard'],cwd=ROOT)
files=sorted({p.decode() for p in listed.split(b'\0') if p and (ROOT/p.decode()).is_file()})
# Generated runtime secrets/dependency trees must never be selected by the release source inventory.
for relative in files:
    path=Path(relative)
    if path.name in ('.env','auth.json') or path.parts[0] in ('vendor','node_modules','.git') or (ROOT/path).is_symlink():
        raise RuntimeError('Unsafe path included in source snapshot: '+relative)
with tempfile.TemporaryDirectory(prefix='pf-secret-scan-') as temporary:
    stage=Path(temporary)
    for relative in files:
        target=stage/relative
        target.parent.mkdir(parents=True,exist_ok=True)
        shutil.copyfile(ROOT/relative,target)
    command=[str(args.gitleaks.resolve()),'detect','--no-git','--source',str(stage),'--redact','--no-banner',
             '--report-format','json','--report-path',str((args.output/'findings.redacted.json').resolve())]
    completed=subprocess.run(command,text=True,capture_output=True,timeout=300)
    (args.output/'scanner.log').write_text(completed.stdout+completed.stderr)
    report={'result':'PASS' if completed.returncode==0 else 'REVIEW_REQUIRED','exit_code':completed.returncode,
            'files':len(files),'scope':'Current source snapshot; default Gitleaks rules, redacted. Not a full exploit/security certification.',
            'scanner_binary_sha256':hashlib.sha256(args.gitleaks.read_bytes()).hexdigest(),
            'source_fingerprint':hashlib.sha256(json.dumps({p:hashlib.sha256((ROOT/p).read_bytes()).hexdigest() for p in files},sort_keys=True).encode()).hexdigest()}
    (args.output/'summary.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps(report))
    raise SystemExit(completed.returncode)
