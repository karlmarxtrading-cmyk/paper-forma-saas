"""Paired RC15 core fixture measurements; not an integrated SaaS benchmark."""
import argparse
import hashlib
import json
import math
import os
import statistics
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]

def manifest(directory):
    return {f'dist/{p.relative_to(directory).as_posix()}': hashlib.sha256(p.read_bytes()).hexdigest()
            for p in directory.rglob('*') if p.is_file()}

def execute(baseline, output, pairs):
    candidate = ROOT / 'private/dist'
    expected = json.loads((ROOT / 'evidence/CORE_FROZEN_MANIFEST.json').read_text())
    if manifest(baseline) != {r['path']: r['sha256'] for r in expected['files'] if r['path'].startswith('dist/')}:
        raise RuntimeError('Baseline is not the original RC15 distribution.')
    if manifest(candidate) != json.loads((ROOT / 'evidence/STAGING_DIST.json').read_text()):
        raise RuntimeError('Candidate distribution changed from the staging input.')
    records, samples = [], {'baseline': [], 'candidate': []}
    for pair in range(pairs):
        pair_rows = {}
        for name in (('baseline', 'candidate') if pair % 2 == 0 else ('candidate', 'baseline')):
            dist = baseline if name == 'baseline' else candidate
            run_output = output / f'{pair + 1:02d}-{name}'
            env = dict(os.environ, PF_SOURCE_DIST=str(dist), PF_DIST=str(dist), PF_RESULTS=str(run_output))
            result = subprocess.run([sys.executable, str(ROOT / 'tools/document_smoke.py')],
                                    env=env, capture_output=True, text=True, timeout=240)
            row = dict(pair=pair + 1, variant=name, exit_code=result.returncode,
                       stdout=result.stdout, stderr=result.stderr)
            if result.returncode == 0:
                measured = json.loads(result.stdout.strip().splitlines()[-1])
                row['measurement'] = measured
                samples[name].extend(measured['cold_editor_ms'])
                subprocess.run(['pdftoppm', '-r', '120', '-png', str(run_output / 'fixture.pdf'),
                                str(run_output / 'page')], check=True, capture_output=True, timeout=60)
                row['raster_sha256'] = [hashlib.sha256(p.read_bytes()).hexdigest()
                                        for p in sorted(run_output.glob('page-*.png'))]
            records.append(row)
            pair_rows[name] = row
            with (output / 'observations.jsonl').open('a') as stream:
                stream.write(json.dumps(row) + '\n')
            print(json.dumps({'pair': pair + 1, 'variant': name, 'exit_code': result.returncode}), flush=True)
            result.check_returncode()
        if pair_rows['baseline']['raster_sha256'] != pair_rows['candidate']['raster_sha256']:
            raise RuntimeError(f'PDF raster differs in pair {pair + 1}.')
    summary = {'scope': 'core-only static loopback HTTP; cold editor, PDF/HTML/project fixture; no Laravel/login',
               'pairs': pairs, 'runs': len(records), 'raster_pairs_identical': pairs,
               'full_integrated_performance_qualification': False, 'metrics': {}}
    for name, values in samples.items():
        ordered = sorted(values)
        summary['metrics'][name] = {'n': len(values), 'p50_ms': statistics.median(values),
                                    'p95_ms': ordered[math.ceil(len(values) * .95) - 1],
                                    'min_ms': min(values), 'max_ms': max(values)}
    summary['p95_change_percent'] = round((summary['metrics']['candidate']['p95_ms'] /
                                          summary['metrics']['baseline']['p95_ms'] - 1) * 100, 3)
    (output / 'summary.json').write_text(json.dumps(summary, indent=2) + '\n')
    print(json.dumps(summary), flush=True)

if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('baseline', type=Path)
    parser.add_argument('--pairs', type=int, default=30)
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    if args.pairs < 1:
        parser.error('--pairs must be positive')
    if args.output:
        args.output.mkdir(parents=True, exist_ok=False)
        execute(args.baseline.resolve(), args.output.resolve(), args.pairs)
    else:
        with tempfile.TemporaryDirectory() as temporary:
            execute(args.baseline.resolve(), Path(temporary), args.pairs)
