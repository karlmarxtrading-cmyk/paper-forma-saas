"""Read-only verification of the installed staging distribution."""
import argparse
import json
from hashlib import file_digest
from pathlib import Path

root = Path(__file__).resolve().parents[1]
parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('--private', type=Path, default=root / 'private')
parser.add_argument('--manifest', type=Path, default=root / 'evidence/STAGING_DIST.json')
args = parser.parse_args()
expected = json.loads(args.manifest.read_text())
actual = {}
for path in (args.private / 'dist').rglob('*'):
    if path.is_symlink():
        raise SystemExit(f'Unexpected symlink: {path}')
    if path.is_file():
        with path.open('rb') as stream:
            actual[path.relative_to(args.private).as_posix()] = file_digest(stream, 'sha256').hexdigest()
errors = sorted(key for key in actual.keys() | expected.keys() if actual.get(key) != expected.get(key))
if errors:
    raise SystemExit('Distribution mismatch: ' + ', '.join(errors))
print(f'{len(actual)} staging files verified.')
