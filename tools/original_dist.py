"""Verify the input of the historical RC15 worker diagnostic."""
import argparse
import hashlib
import json
from pathlib import Path


def verify(directory):
    directory = directory.resolve(strict=True)
    manifest = Path(__file__).resolve().parents[1] / 'evidence/CORE_FROZEN_MANIFEST.json'
    expected = {r['path'][5:]: r['sha256'] for r in json.loads(manifest.read_text())['files']
                if r['path'].startswith('dist/')}
    actual = {}
    for path in directory.rglob('*'):
        if path.is_symlink():
            raise ValueError('Historical baseline cannot contain symlinks.')
        if path.is_file():
            actual[path.relative_to(directory).as_posix()] = hashlib.sha256(path.read_bytes()).hexdigest()
    if not expected or actual != expected:
        raise ValueError('Historical diagnostic requires the complete original RC15 dist. Use --candidate with probe_offline.py for staging.')
    return directory


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--original-dist', required=True, type=Path)
    try:
        print(verify(parser.parse_args().original_dist))
    except (OSError, ValueError) as error:
        parser.exit(2, str(error) + '\n')
