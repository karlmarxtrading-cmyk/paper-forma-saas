"""Verify the authenticated RC13 distribution, its architecture audit and the detached RC14 candidate."""
import argparse
import hashlib
import json
from pathlib import Path
import runpy
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[2]
BASELINE = 'd09e731be69dc7ce501beb4c2dd9ef201c832746ba93b3695ea515f4f85d6b92'
AUDIT = 'aa6bf05475da31263ef0f941f50fe8335f6c5a7193f01f2e77e4d4c2013cd239'


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('source_zip', type=Path)
    parser.add_argument('audit_zip', type=Path)
    parser.add_argument('candidate_zip', type=Path)
    args = parser.parse_args()
    check = runpy.run_path(str(ROOT / 'scripts/verify-inputs.py'))['check']
    source = check(args.source_zip, BASELINE, 'SHA256SUMS')
    candidate = check(args.candidate_zip, hashlib.sha256(args.candidate_zip.read_bytes()).hexdigest(), 'SHA256SUMS')
    prefix = 'PAPERFORMA_RC13_ARSITEKTUR_LOKAL_20261129/'
    audit = check(args.audit_zip, AUDIT, prefix + 'SHA256SUMS')
    refs = ['fixtures/rc6/user-trigonometry.md', 'fixtures/rc6/user-trigonometry.expected.json',
            'examples/reference-rc6/RUMUS TRIGONOMETRI 1.html']
    refs.extend(str(p.relative_to(ROOT).as_posix()) for p in sorted((ROOT/'fixtures/rc9').glob('*-217850.md')))
    refs.extend(str(p.relative_to(ROOT).as_posix()) for p in sorted((ROOT/'examples/rc7/pdf').glob('trigonometry-*.pdf')))
    hashes = {}
    with ZipFile(args.source_zip) as archive:
        for ref in refs:
            data = (ROOT / ref).read_bytes()
            if data != archive.read(ref):
                raise ValueError(f'Reference differs from authenticated RC13: {ref}')
            hashes[ref] = hashlib.sha256(data).hexdigest()
    with ZipFile(args.audit_zip) as audit_zip, ZipFile(args.source_zip) as source_zip:
        audit_inventory = json.loads(audit_zip.read(prefix+'03_BUKTI_SEBELUMNYA/archive_inventory.json'))
        if audit_inventory['summary']['sha256'] != source['sha256']:
            raise ValueError('Audit does not name the authenticated RC13 source')
        rows = audit_inventory['files']
        expected = {row['path']: (row['bytes'], row['sha256']) for row in rows}
        actual = {
            item.filename: (item.file_size, hashlib.sha256(source_zip.read(item)).hexdigest())
            for item in source_zip.infolist() if not item.is_dir()
        }
        if len(expected) != len(rows) or actual != expected:
            raise ValueError('RC13 audit inventory does not describe the authenticated source ZIP')
    # Evidence is collected after this detached ZIP is prepared. Compare the application
    # files and distributions themselves before binding this separate archive to a run.
    entries = runpy.run_path(str(ROOT / 'scripts/package-release.py'))['project_files']()
    def app_file(name):
        return (name.startswith('docs/verification-tools/') or
                name.startswith('evidence/rc14/') and Path(name).suffix in ('.mjs','.cjs','.js','.py','.sh','.ts','.tsx') or
                name.startswith('evidence/rc14/browser/') and
                len(Path(name).parts) == 4 and Path(name).suffix in ('.mjs','.py','.html','.md') or
                not name.startswith(('evidence/', 'examples/', 'docs/')) and name != 'SHA256SUMS')
    expected = {name: path for name, path in entries.items() if app_file(name)}
    with ZipFile(args.candidate_zip) as archive:
        if {name for name in archive.namelist() if app_file(name)} != set(expected):
            raise ValueError('Detached candidate has a different application file inventory')
        for name, path in expected.items():
            if archive.read(name) != path.read_bytes():
                raise ValueError('Different candidate bytes in detached ZIP: ' + name)
    report = {'status': 'PASS', 'source': source, 'audit': audit, 'candidateArchive': candidate,
              'matchingApplicationFiles': len(expected), 'unchangedReferenceDigests': hashes}
    path = ROOT / 'evidence/rc14/input/identity.json'
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(report, indent=2) + '\n', encoding='utf-8')


if __name__ == '__main__':
    main()
