#!/usr/bin/env python3
"""Verifier struktur arsip hasil akhir ChatGPT Work (bukan pengganti tes runtime)."""
import hashlib, sys, zipfile
from pathlib import PurePosixPath

def main():
    if len(sys.argv)!=2:
        print('Pemakaian: python 09_VERIFIKATOR_ZIP_REPO.py <ZIP_FINAL_APLIKASI>');return 2
    path=sys.argv[1]
    mandatory={'artisan','composer.json','composer.lock','README.md','.env.example',
        'studio-source/package.json','studio-source/package-lock.json',
        'release/CONTRACT_COMPLIANCE.md','release/PERFORMANCE_REPORT.md',
        'release/TEST_RESULTS.md','release/DEPLOY_LARAVEL_CLOUD.md',
        'release/ROLLBACK_AND_DATA.md','release/SOURCE_PROVENANCE.json','SHA256SUMS'}
    prefixes=['app/','routes/','database/migrations/','resources/','public/','studio-source/src/',
              'studio-source/dist/','tests/','deploy/','.github/workflows/']
    forbidden_exact={'.env','app/.env','.git/config','database/database.sqlite','app/database/database.sqlite'}
    forbidden_folder={'node_modules','vendor','.git'}
    with zipfile.ZipFile(path) as z:
        files=[i.filename for i in z.infolist() if not i.is_dir()]
        bad_crc=z.testzip();bad_names=[];dupes=[];seen=set()
        for name in files:
            if name in seen:dupes.append(name)
            seen.add(name)
            p=PurePosixPath(name)
            if name.startswith('/') or '\\' in name or '..' in p.parts:bad_names.append(name)
        missing=sorted(mandatory-set(files))
        absent=[pre for pre in prefixes if not any(x.startswith(pre) for x in files)]
        forbidden=[x for x in files if x in forbidden_exact or any(seg in forbidden_folder for seg in PurePosixPath(x).parts)]
        extra_wrapper=all(f.startswith('app/') for f in files)
    with open(path,'rb') as f:h=hashlib.file_digest(f,'sha256').hexdigest()
    print('ZIP:',path,'\nSHA256:',h,'\nfiles:',len(files))
    print('CRC:', 'FAIL '+str(bad_crc) if bad_crc else 'OK')
    print('missing must-have:',missing,'\nmissing dirs:',absent,'\nunsafe paths:',bad_names[:8],
          '\nduplicates:',dupes[:8], '\nforbidden:',forbidden[:16],'\nextra app/ wrapper:',extra_wrapper)
    # Require user to verify nested release SHA256SUMS and run runtime tests after extraction.
    return 1 if bad_crc or missing or absent or bad_names or dupes or forbidden or extra_wrapper else 0
if __name__=='__main__':raise SystemExit(main())
