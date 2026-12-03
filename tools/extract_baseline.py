"""Extract only authenticated baseline distribution bytes into a new directory."""
import argparse
import json
import zipfile
from hashlib import file_digest, sha256
from pathlib import Path

parser = argparse.ArgumentParser(description=__doc__)
parser.add_argument('archive', type=Path)
parser.add_argument('destination', type=Path)
args = parser.parse_args()
root = Path(__file__).resolve().parents[1]
destination = args.destination.resolve()
if destination.is_relative_to(root) or destination.exists():
    parser.error('Choose a new directory outside the candidate.')
manifest = json.loads((root/'evidence/CORE_FROZEN_MANIFEST.json').read_text())
with args.archive.open('rb') as stream:
    if file_digest(stream,'sha256').hexdigest() != manifest['archive_sha256']:
        parser.error('Unexpected baseline archive digest.')
    stream.seek(0)
    with zipfile.ZipFile(stream) as archive:
        destination.mkdir()
        for row in manifest['files']:
            name = row['path']
            if not name.startswith('dist/'):
                continue
            data = archive.read(name)
            if sha256(data).hexdigest() != row['sha256']:
                raise SystemExit(f'Invalid baseline member: {name}')
            path = destination / name
            path.parent.mkdir(parents=True, exist_ok=True)
            with path.open('xb') as output:
                output.write(data)
