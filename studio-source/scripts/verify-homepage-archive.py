"""Validate a release ZIP against its clean extraction; never trust an empty manifest."""
import hashlib
import re
import stat
import sys
from pathlib import Path, PurePosixPath
from zipfile import ZipFile

REQUIRED = {
    'package.json', 'package-lock.json', 'dist.build-manifest.json', 'src/ui/main.ts', 'dist/index.html',
    'scripts/homepage-gates.mjs', 'scripts/verify-homepage-archive.py',
    'evidence/homepage/observations.json', 'evidence/homepage/documents.json',
}

def verify(archive_path, root):
    with ZipFile(archive_path) as archive:
        names = set()
        insensitive = set()
        for item in archive.infolist():
            name = item.filename.rstrip('/')
            path = PurePosixPath(name)
            if (not name or str(path) != name or path.is_absolute() or '..' in path.parts
                    or '\\' in name or ':' in name or name.casefold() in insensitive
                    or stat.S_ISLNK(item.external_attr >> 16)):
                raise ValueError('Unsafe or duplicate archive member: '+name)
            insensitive.add(name.casefold())
            if not item.is_dir():
                names.add(name)
        if not REQUIRED.union({'SHA256SUMS'}) <= names:
            raise ValueError('Missing mandatory source, distribution, verifier or evidence')
        checks = {}
        for line in archive.read('SHA256SUMS').decode('utf-8').splitlines():
            match = re.fullmatch(r'([0-9a-f]{64})  (.+)', line)
            if not match or match[2] in checks:
                raise ValueError('Invalid or repeated checksum')
            checks[match[2]] = match[1]
        if set(checks) != names - {'SHA256SUMS'}:
            raise ValueError('Incomplete checksum inventory')
        for name, digest in checks.items():
            path = root / name
            if any(part.is_symlink() for part in [path, *path.parents] if part.is_relative_to(root)):
                raise ValueError('Symlink in extraction: '+name)
            with path.open('rb') as source:
                extracted_hash = hashlib.file_digest(source, 'sha256').hexdigest()
            if hashlib.sha256(archive.read(name)).hexdigest() != digest or extracted_hash != digest:
                raise ValueError('Content mismatch: '+name)
        print(f'{len(checks)} files match archive and extraction')

if __name__ == '__main__':
    verify(sys.argv[1], Path(sys.argv[2]).resolve() if len(sys.argv)>2 else Path(__file__).resolve().parents[1])
