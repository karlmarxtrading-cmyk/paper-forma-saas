"""Read-only verifier regression: digest, missing, extra and symlink faults."""
import argparse
import hashlib
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def snapshot():
    return {p.relative_to(ROOT/'public/studio').as_posix(): hashlib.sha256(p.read_bytes()).hexdigest()
            for p in (ROOT/'public/studio').rglob('*') if p.is_file()}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--implementation', choices=['python', 'php'], default='python')
    args = parser.parse_args()
    before = snapshot()
    original_manifest = ROOT/'bootstrap/studio-public.json'

    def command(private=ROOT/'public/studio', manifest=original_manifest):
        if args.implementation == 'php':
            return ['php', str(ROOT/'tools/verify_core.php'), str(private), str(manifest)]
        return [sys.executable, str(ROOT/'tools/verify_core.py'), '--directory', str(private), '--manifest', str(manifest)]

    subprocess.run(command(), check=True)
    with tempfile.TemporaryDirectory() as directory:
        invalid = Path(directory)/'manifest.json'
        wrong = dict(before)
        wrong['sw.js'] = '0'*64
        invalid.write_text(json.dumps({'files':wrong}))
        result = subprocess.run(command(manifest=invalid), capture_output=True, text=True)
        if result.returncode == 0:
            raise RuntimeError('Wrong digest unexpectedly passed.')
        for fault in ('missing', 'extra', 'symlink'):
            fixture = Path(directory)/fault
            shutil.copytree(ROOT/'public/studio', fixture)
            target = fixture/'print.html'
            if fault == 'missing':
                target.unlink()
            elif fault == 'extra':
                (fixture/'unexpected.txt').write_text('unapproved asset')
            else:
                target.unlink()
                target.symlink_to(ROOT/'public/studio/print.html')
            result = subprocess.run(command(private=fixture), capture_output=True, text=True)
            if result.returncode == 0:
                raise RuntimeError(f'{fault} unexpectedly passed.')
            print(f'{fault}: rejected; original distribution unchanged')
    if before != snapshot():
        raise RuntimeError('Regression fixture modified the actual distribution.')
    print(json.dumps({'result':'PASS', 'implementation':args.implementation, 'files':len(before),
                      'positive':1, 'negative':4, 'original_unchanged':True}))


if __name__ == '__main__':
    main()
