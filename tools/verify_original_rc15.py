"""Verify the complete original RC15 archive without extracting or rewriting it."""
import argparse
import hashlib
import json
import time
import zipfile
from pathlib import Path, PurePosixPath

ROOT = Path(__file__).resolve().parents[1]


def verify(archive_path, manifest_path):
    started = time.monotonic()
    manifest = json.loads(manifest_path.read_text())
    entries = manifest['files']
    expected = {row['path']: row['sha256'] for row in entries}
    if len(entries) != 9020 or len(expected) != len(entries):
        raise ValueError('Expected 9020 unique original RC15 members.')
    with archive_path.open('rb') as stream:
        digest = hashlib.file_digest(stream, 'sha256').hexdigest()
    if digest != manifest['archive_sha256']:
        raise ValueError('Original archive SHA-256 differs from the preserved baseline manifest.')
    actual = {}
    total = 0
    with zipfile.ZipFile(archive_path) as archive:
        for entry in archive.infolist():
            name = entry.filename
            path = PurePosixPath(name)
            if path.is_absolute() or '..' in path.parts or '\\' in name or ':' in name or name in actual:
                raise ValueError('Unsafe or duplicate archive path.')
            if entry.is_dir() or ((entry.external_attr >> 16) & 0o170000) == 0o120000:
                raise ValueError('Unexpected directory/symlink member.')
            if name not in expected:
                raise ValueError('Unexpected archive member.')
            with archive.open(entry) as stream:
                actual[name] = hashlib.file_digest(stream, 'sha256').hexdigest()
            total += entry.file_size
    if actual != expected:
        raise ValueError('Original member set or member SHA-256 differs from baseline.')
    return {'result': 'PASS', 'archive_sha256': digest, 'members': len(actual),
            'uncompressed_bytes': total, 'all_member_sha256_equal': True, 'crc_read_complete': True,
            'archive_mutated': False, 'seconds': round(time.monotonic() - started, 3)}


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('archive', type=Path)
    parser.add_argument('--manifest', type=Path, default=ROOT/'evidence/CORE_FROZEN_MANIFEST.json')
    parser.add_argument('--output', type=Path)
    args = parser.parse_args()
    result = verify(args.archive, args.manifest)
    text = json.dumps(result, indent=2)+'\n'
    if args.output:
        args.output.write_text(text)
    print(text)
