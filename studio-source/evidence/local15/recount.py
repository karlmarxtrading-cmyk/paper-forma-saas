"""Recalculate the local capacity, distribution and documentation receipts from the active run."""
import argparse
import hashlib
import json
import subprocess
from pathlib import Path

root = Path(__file__).resolve().parents[2]
folder = root / 'evidence/local15'
old = root / 'evidence/rc15'
read = lambda p: json.loads(p.read_bytes())
digest = lambda p: hashlib.sha256(p.read_bytes()).hexdigest()
identity = {k:read(root/'dist.build-manifest.json')[k] for k in ['candidateSha256','distTreeSha256']}
start = read(old/'acceptance/start.json')
assert all(start['identity'][k] == v for k,v in identity.items())

def ref(path):
    if not path.is_file():
        raise ValueError('Bukti tidak ditemukan: '+str(path))
    return {'path':path.relative_to(root).as_posix(), 'sha256':digest(path)}

def bound(doc):
    return all(doc.get(k) == v for k,v in identity.items())

def command(job):
    path = folder/'commands'/(job+'.json')
    data = read(path)
    log = root/data['log']
    assert bound(data) and data['identityUnchanged'] and data['logSha256'] == digest(log)
    return data['exitCode'] == 0, [path,log]

def gate(name):
    path = old/'acceptance/receipts'/(name+'.json')
    data = read(path)
    assert data['id'] == name and data['runId'] == start['runId'] and data['identity'] == start['identity']
    return data['status'] == 'PASS',path

def local(name):
    path = folder/name/'results.json'
    data = read(path)
    assert bound(data)
    return data,path

def write(name, checks, support):
    assert checks and all(isinstance(v,bool) for v in checks.values())
    result = {**identity, 'runId':start['runId'], 'profile':'PF-LOCAL-1.0', 'checks':checks,
              'support':[ref(p) for p in dict.fromkeys(support)], 'command':'python3 evidence/local15/recount.py '+name}
    (folder/(name+'.json')).write_text(json.dumps(result,ensure_ascii=False,indent=2)+'\n')
    print(name,checks)

def capacity():
    result = subprocess.run(['node', 'scripts/local-capacity.mjs'], cwd=root, capture_output=True, text=True)
    if result.returncode:
        raise ValueError('Independent LOC-07 recount failed: ' + result.stderr.strip())
    measured = json.loads(result.stdout)
    write('capacity', measured['checks'], [root/item['path'] for item in measured['support']])

def distribution():
    clean_path=old/'build-tests/clean-receipt.json'
    clean=read(clean_path)
    assert bound(clean['build'])
    http_path=folder/'http-assets.json'
    http=read(http_path); assert bound(http)
    sec_path=root/'evidence/secret-scan.json'; sec=read(sec_path)
    assert sec['candidate']==identity['candidateSha256']
    static_ok, static_files=command('static')
    offline,path=local('offline')
    c=offline['checks']
    file_count=sum(p.is_file() for p in (root/'dist').rglob('*'))
    checks=dict(cleanBuild=clean['status']=='PASS' and clean['identicalDistFiles']==file_count,
                staticHeaders=http['pass'] is True and http['filesCompared']==http['expectedFiles'] and all(r['pass'] for r in http['results']),
                noBackend=static_ok and c['networkAllowlist'] and c['noProjectEgress'],
                noPrivateKeys=sec['status']=='PASS' and not sec['findingsInBuild'] and not sec['findingsOther'],
                cacheUpdate=c['failedInstallAtomic'] and c['updateWaits'],cacheRollback=c['rollback'] and c['cacheRepair'])
    write('distribution',checks,[clean_path,http_path,sec_path,path]+static_files)

def claims():
    ok,doc_outputs=command('active-docs')
    doc=read(doc_outputs[1]) if doc_outputs[1].suffix=='.json' else json.loads(doc_outputs[1].read_text().splitlines()[-1])
    contract_path=folder/'contract-before-testing.json'
    contract=read(contract_path); assert contract['createdBeforeTests'] is True
    changes=folder/'changes.json'
    hist=folder/'baseline.json'
    declared=read(folder/'claims-scope.json')
    assert bound(declared) and declared['runId']==start['runId']
    receipts=[old/'acceptance/receipts'/(g+'.json') for g in declared['legacyIds']]
    matches = all(read(p)['identity']==start['identity'] and read(p)['runId']==start['runId'] for p in receipts)
    rows = [folder/s/'results.json' for s in ['storage','resources','offline','offline-large','integrity','interaction']]
    matches = matches and all(bound(read(p)) for p in rows)
    sources=declared['scopeDocuments']
    assert all(digest(root/d['path'])==d['sha256'] for d in sources)
    report=(root/'docs/RELEASE_REPORT.md').read_text()
    scoped = all(k in report for k in declared['requiredText'])
    checks=dict(activeDocs=ok and not doc['problems'],commands=ok and len(doc['npmScripts'])>0,
                linkedEvidence=matches and doc['relativeLinks']>0,honestScope=scoped,
                historicalSeparated=(root/'docs/RELEASE_REPORT_RC13.md').is_file() and read(changes)['version']=='3.0.0-rc.15' and hist.is_file())
    write('claims',checks,doc_outputs+[contract_path,hist,changes,folder/'claims-scope.json']+receipts+rows)
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('part',choices=['claims','capacity','distribution']);getattr(__import__(__name__),p.parse_args().part)()
