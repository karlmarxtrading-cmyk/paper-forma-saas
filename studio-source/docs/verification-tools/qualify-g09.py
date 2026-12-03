"""Reproduce the complete four-cohort RC6 performance gate on one frozen candidate.

Run from the candidate root after the production build and acceptance start.
The RC6 source and dist must pass the immutable fingerprints in the protocol.
Set PF_CHROME to the actual Chromium executable. Run on an otherwise idle host.
"""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys

BASE = Path('evidence/rc15/performance')
ACCEPTANCE = Path('evidence/rc15/acceptance')
ACTIVE = ['node', 'scripts/acceptance.mjs']
COHORTS = [
    ('node', 1, '4-5'), ('node', 2, '6-7'),
    ('browser', 1, '0-1'), ('browser', 2, '0-1'),
]


def affinities():
    """Match the historical CPU sets when available, otherwise report the actual host."""
    if hasattr(os, 'sched_getaffinity') and shutil.which('taskset'):
        cpus = os.sched_getaffinity(0)
        if set(range(8)).issubset(cpus):
            return { (kind, idx): mask for kind, idx, mask in COHORTS }
        if len(cpus) >= 2:
            return { (kind, idx): ','.join(map(str, sorted(cpus)[:2])) for kind, idx, _ in COHORTS }
    return { (kind, idx): None for kind, idx, _ in COHORTS }


def measure(baseline):
    manifest = json.loads(Path('dist.build-manifest.json').read_text())
    start = json.loads((ACCEPTANCE / 'start.json').read_text())
    if any(start['identity'][key] != manifest[key] for key in ('version','candidateSha256','distTreeSha256')):
        raise ValueError('Rebuild and start acceptance on the frozen candidate')
    active = {x.stem for x in (ACCEPTANCE / 'observations').glob('g09-*.json')}
    previous = [p for p in BASE.glob('*.json') if p.name.startswith(('node-', 'recovery-cohort-'))]
    if active or previous:
        raise ValueError('Retain previous cohorts. A new measurement requires a fresh candidate run.')
    labels = {'node': 'performance-node', 'browser': 'performance-browser-official'}
    affinity = affinities()
    facts = {'observations': [], 'node': [], 'browser': []}
    attempts = []
    for kind, idx, _ in COHORTS:
        stem = 'node' if kind == 'node' else 'recovery-cohort'
        path = (BASE / f'{stem}-{idx}.json').as_posix()
        name = f'g09-{kind}-{idx}'
        cmd = [*ACTIVE, 'observe', name, '--out', path,'--','node',
               f'tests/bench/{labels[kind]}.mjs',str(baseline),str(idx)]
        mask = affinity[kind, idx]
        if mask:
            cmd = ['taskset', '-c', mask, *cmd]
        at = datetime.now(timezone.utc).isoformat()
        code = subprocess.run(cmd).returncode
        measured = json.loads(Path(path).read_text()) if Path(path).is_file() else {}
        print(name, code, measured.get('status'), len(measured.get('runs', [])), flush=True)
        attempts.append({'cohort': name, 'started': at, 'affinity': mask, 'exitCode': code,
                         'output': path, 'status': measured.get('status'), 'arms': len(measured.get('runs', []))})
        facts[kind].append(path)
        facts['observations'].append(name)

    recount = subprocess.run(['node', str(BASE / 'recount.mjs'), str(baseline)]).returncode
    summary = {'runId': start['runId'], 'candidateSha256': manifest['candidateSha256'],
               'distTreeSha256': manifest['distTreeSha256'], 'attempts': attempts, 'recountExitCode': recount}
    (BASE / 'execution.json').write_text(json.dumps(summary, indent=2)+'\n')
    if any(row['exitCode'] for row in attempts) or recount:
        subprocess.run([*ACTIVE, 'record', 'G09', 'FAIL', '--reason',
                        'The recorded cohorts did not pass every frozen check. See performance/execution.json and cohort-recount.json.'], check=True)
        return 1
    witness = {'outputOracle': facts['browser'][0], 'frozenProtocol': facts['node'][0],
               'browserCohorts': facts['browser'][1], 'nodeCohorts': facts['node'][1]}
    facts['checks'] = {k: {'pass': True, 'evidence': v} for k, v in witness.items()}
    target = ACCEPTANCE / 'facts' / 'G09.json'
    target.parent.mkdir(parents=True, exist_ok=True)
    target.write_text(json.dumps(facts, indent=2)+'\n')
    code = subprocess.run([*ACTIVE, 'record', 'G09', 'PASS', target.as_posix()]).returncode
    if code:
        subprocess.run([*ACTIVE, 'record', 'G09', 'FAIL', '--reason', 'The verifier rejected fresh G09 cohort evidence; inspect the observation log.'], check=True)
    return code


if __name__ == '__main__':
    args = argparse.ArgumentParser(description=__doc__)
    args.add_argument('rc6_directory', type=Path)
    sys.exit(measure(args.parse_args().rc6_directory.resolve(strict=True)))
