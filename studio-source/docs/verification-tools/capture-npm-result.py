"""Run a supplemental npm check, retaining its fresh report and original exit code."""
import argparse
import json
import os
from pathlib import Path
import shutil
import subprocess
import time

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('check', choices=['ui-e2e','smoke','dependency-audit'])
parser.add_argument('destination', type=Path)
args = parser.parse_args()
npm = shutil.which('npm')
if not npm:
    raise SystemExit('npm missing')
args.destination.parent.mkdir(parents=True, exist_ok=True)
if args.check == 'dependency-audit':
    with args.destination.open('wb') as report:
        proc = subprocess.run([npm, 'audit', '--json'], stdout=report)
else:
    script, source_name = {'ui-e2e':('test:e2e', 'e2e-results.json'),
                           'smoke':('test:smoke','static-smoke.json')}[args.check]
    started = time.time_ns()
    proc = subprocess.run([npm, 'run', script], env={**os.environ, 'PF_UI_EVIDENCE_DIR': str(args.destination.parent)})
    source = args.destination.parent / source_name
    if not source.is_file() or source.stat().st_mtime_ns < started or source.stat().st_size == 0:
        raise SystemExit(f'No fresh report from {script}')
    if source != args.destination:
        source.replace(args.destination)
    # E2E serves the QA distribution. Both build manifests must name the frozen
    # source and the suite must independently hash the same UI tree it served.
    report = json.loads(args.destination.read_text())
    production = json.loads(Path('dist.build-manifest.json').read_text())
    if args.check == 'ui-e2e':
        served = json.loads(Path('dist-qa.build-manifest.json').read_text())
        digest = report.get('distQaTreeSha256')
        profile = 'qa'
    else:
        served = production
        digest = report.get('distTreeSha256')
        profile = 'production'
    if (served['profile'] != profile
            or report.get('candidateSha256') != production['candidateSha256']
            or served['candidateSha256'] != production['candidateSha256']
            or digest != served['distTreeSha256']):
        raise SystemExit(f'{script} report does not match its frozen {profile} build')
raise SystemExit(proc.returncode)
