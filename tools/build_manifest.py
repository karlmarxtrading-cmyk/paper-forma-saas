"""Create a deterministic digest inventory of a built directory."""
import argparse
import hashlib
import json
from pathlib import Path
p = argparse.ArgumentParser(description=__doc__)
p.add_argument('directory', type=Path)
p.add_argument('output', type=Path)
a = p.parse_args()
if not a.directory.is_dir():
    p.error('Build directory is missing.')
rows = {}
for f in sorted(a.directory.rglob('*')):
    if f.is_symlink():
        raise SystemExit('Build symlinks are not accepted: ' + str(f))
    if f.is_file():
        rows[f.relative_to(a.directory).as_posix()] = hashlib.sha256(f.read_bytes()).hexdigest()
if not rows or 'manifest.json' not in rows:
    raise SystemExit('Missing Vite manifest or empty build.')
a.output.parent.mkdir(parents=True, exist_ok=True)
a.output.write_text(json.dumps(rows, indent=2, sort_keys=True) + '\n')
print(f'{len(rows)} build files inventoried.')
