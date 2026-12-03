"""Capture dependency names, versions, origins, hashes and declared licenses from locked inputs."""
import argparse
import hashlib
import json
from pathlib import Path

ROOT=Path(__file__).resolve().parents[1]
parser=argparse.ArgumentParser(description=__doc__)
parser.add_argument('--output',type=Path,required=True)
args=parser.parse_args()
composer=json.loads((ROOT/'composer.lock').read_text())
npm=json.loads((ROOT/'package-lock.json').read_text())
components=[]
for section,scope in [('packages','production'),('packages-dev','development')]:
    for package in composer[section]:
        components.append({'ecosystem':'composer','name':package['name'],'version':package['version'],
            'scope':scope,'licenses':package.get('license',[]),'source':package.get('source'),
            'distribution':package.get('dist')})
for path,package in npm['packages'].items():
    if path:
        components.append({'ecosystem':'npm','path':path,'name':package.get('name',path.rsplit('node_modules/',1)[-1]),
            'version':package['version'],'scope':'development' if package.get('dev') else 'production-or-build',
            'license':package.get('license'),'integrity':package.get('integrity'),'resolved':package.get('resolved'),
            'optional':package.get('optional',False)})
report={'schema':'paperforma-dependency-inventory/1',
    'lock_sha256':{name:hashlib.sha256((ROOT/name).read_bytes()).hexdigest() for name in ['composer.lock','package-lock.json']},
    'components':components,'frozen_core_notices':'private/dist/licenses/THIRD_PARTY_NOTICES.txt',
    'license_review_scope':'Declared licenses and retained notices, not a legal approval or warranty. Flux free package is proprietary; no flux-pro package or activation secret is included.'}
args.output.write_text(json.dumps(report,indent=2)+'\n')
print(json.dumps({'components':len(components),'output':str(args.output)}))
