"""Read-only verification of the installed staging distribution."""
import argparse
import json
from hashlib import file_digest
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--directory', type=Path, default=root / 'public/studio')
parser.add_argument('--manifest', type=Path, default=root / 'bootstrap/studio-public.json')
args = parser.parse_args()
expected = json.loads(args.manifest.read_text())['files']
if not expected or args.directory.is_symlink():
    raise SystemExit('Invalid release directory or manifest')
actual = {}
for path in args.directory.rglob('*'):
    if path.is_symlink():
        raise SystemExit(f'Unexpected symlink: {path}')
    if path.is_file():
        with path.open('rb') as stream:
            actual[path.relative_to(args.directory).as_posix()] = file_digest(stream, 'sha256').hexdigest()
errors = sorted(key for key in actual.keys() | expected.keys() if actual.get(key) != expected.get(key))
if errors:
    raise SystemExit('Distribution mismatch: ' + ', '.join(errors))
print(f'{len(actual)} staging files verified.')
