"""Recount deployment, guest/account/export and recovery evidence for one release."""
import argparse
from datetime import datetime, timezone
import hashlib
import json
import re
import subprocess
import sys
from pathlib import Path
from urllib.parse import urlparse
from zipfile import BadZipFile, ZipFile

APP = 'paperforma-saas'
ENV = 'paperforma-staging'
DEFAULT_ORIGIN = 'https://ai-to-pdf.laravel.cloud'
OFFLINE = set('inventoryHashes installVerified offlineReload coldRestart firstVisitOffline localImport edit templateAndFonts math mermaid pagination htmlExport zipExport publicationExport enhancedPublication book projectSaveRestore pdfOutput networkAllowlist noProjectEgress allTargetsObserved failedInstallAtomic updateWaits rollback cacheRepair quota storageDenied'.split())
STEPS = {'loginForm-id','loginForm-en','guestStudio-id','guestStudio-en','registrationLanding','nonPremiumStudio','preview','autosaveReload','htmlExport','freshProjectRestore','logoutEndsSession','wrongPasswordRejected','loginAgain','servedRelease'}
SCOPE = ('candidateSha256','distTreeSha256','version')
PORTAL_INPUTS = ('app','bootstrap/app.php','bootstrap/providers.php','composer.lock','config','database/migrations','lang','package-lock.json','public/index.php','public/portal','resources','routes')


def portal_identity(app):
    files=[]
    for name in PORTAL_INPUTS:
        path=app/name
        require(path.exists(), 'Missing portal runtime input: '+name)
        files.extend([path] if path.is_file() else [p for p in path.rglob('*') if p.is_file()])
    aggregate=hashlib.sha256()
    for path in sorted(files,key=lambda p:p.relative_to(app).as_posix()):
        aggregate.update((path.relative_to(app).as_posix()+'\0'+digest(path.read_bytes())+'\n').encode())
    return aggregate.hexdigest()


def require(condition, message):
    if not condition:
        raise ValueError(message)


def load(path):
    return json.loads(path.read_bytes())


def digest(data):
    return hashlib.sha256(data).hexdigest()


def instant(value):
    timestamp=datetime.fromisoformat(value.replace('Z','+00:00'))
    require(timestamp.tzinfo is not None, 'Timestamp has no timezone')
    return timestamp.astimezone(timezone.utc)


def same(record, expected):
    return all(record.get(key)==expected[key] for key in SCOPE)

def deployment_id(value):
    require(isinstance(value,(int,str)) and not isinstance(value,bool), 'Missing deployment ID')
    value=str(value)
    if re.fullmatch(r'[1-9][0-9]*',value):
        return value
    require(re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_-]{4,127}',value) and not value.isdigit()
        and value.lower() not in ('unknown','pending','blocked','example','not-applicable','not-run','not-deployed','placeholder','redacted','none','unavailable','undefined','missing','draft','false','true'),
        'Unrecognized deployment ID')
    return value


def local_recovery(offline, retained, expected, catalog):
    require(same(offline,expected) and offline.get('profile')=='production' and offline.get('status')=='PASS' and offline.get('errors')==[], 'Offline results incomplete or from a different release')
    checks=offline['checks']
    require(OFFLINE.issubset(checks) and all(v is True for v in checks.values()), 'Offline recovery or rollback did not pass')
    require(retained['current']==expected['version'] and retained['prior']!=retained['current'] and retained['status']=='PASS','Wrong version or result on retained-generation response test')
    require(same(retained['currentBuild'],expected) and retained['priorBuild']['version']==retained['prior'],'Retained HTTP test identifies a different release')
    rows={item['path']:item for item in retained['rows']}
    now=rows['/studio/print.html?release='+retained['current']]
    old=rows['/studio/print.html?release='+retained['prior']]
    missing=rows['/studio/print.html?release=0.0.0-unavailable']
    require(now['status']==old['status']==200 and now['sha256']==catalog['files']['print.html']['sha256'] and re.fullmatch(r'[0-9a-f]{64}',old['sha256']), 'Retained print response identity missing')
    require(missing['status']==404 and rows['/studio/']['sha256']==catalog['files']['index.html']['sha256'],'Unrecognized generation or current index returned wrong response')


def validate_target(folder, expected, catalog, commit, origin, portal_digest):
    require(re.fullmatch(r'[0-9a-f]{40}',commit) is not None,'Supply the exact approved application commit')
    require(urlparse(origin).scheme=='https' and urlparse(origin).netloc and urlparse(origin).path=='','Expected a canonical HTTPS origin')
    cloud=load(folder/'control-plane.json')
    require(cloud['application']==APP and cloud['environment']==ENV and cloud['origin']==origin,'Cloud target differs')
    require(cloud['commit']==commit and cloud['status'] in ('deployed','active','successful','succeeded'),'Cloud commit or deployment state differs')
    deployment=deployment_id(cloud['deploymentId'])
    raw=(folder/'control-plane-observation.txt').read_bytes()
    require(digest(raw)==cloud['observationSha256'],'Raw control-plane observation digest differs')
    observation=raw.decode('utf-8')
    require(all(token in observation for token in (APP,ENV,commit,deployment,origin)), 'Original operator observation omits target, commit, URL or deployment ID')
    browser=load(folder/'journey.json')
    require(browser['portal']['sha256']==portal_digest, 'Portal and browser harness source/build differ')
    require(browser['scope']=='staging' and browser['status']=='PASS' and browser['errors']==[] and same(browser['build'],expected),'A successful staging browser session bound to this build is required')
    require(deployment_id(browser['deploymentId'])==deployment and browser['origin']==origin and browser['commit']==commit,'Browser and Cloud identities differ')
    require(instant(cloud['completedAt'])<=instant(browser['startedAt'])<=instant(browser['finishedAt']), 'Browser capture predates deployment')
    steps={s['name']:s for s in browser['steps']}
    require(STEPS.issubset(steps),'Missing end-to-end browser steps')
    for key in ('guestStudio-id','guestStudio-en','nonPremiumStudio'):
        require(steps[key]['url']==origin+'/studio/#/workspace','Wrong Studio destination')
        links=steps[key].get('links',[])
        require(bool(links) and all(x['destination']==steps[key]['url'] and x['label'].strip() for x in links),'Studio CTA observations are incomplete')
    for key in ('loginAgain','registrationLanding'):
        require(steps[key]['path'] in ('/account','/dashboard'),'Account landing not reached')
    require(steps['logoutEndsSession']['path']=='/login','Anonymous access after logout unconfirmed')
    traffic={(r['method'],r['path'],r['status']) for r in browser['http']}
    require(all(any((method,path,status) in traffic for status in statuses) for method,path,statuses in [
        ('GET','/login',[200]),('POST','/login',[302,303]),('GET','/register',[200]),('POST','/register',[302,303]),
        ('GET','/account',[200]),('POST','/logout',[302,303]),('GET','/studio/',[200])]), 'Missing HTTP route observations')
    catalog_rows=load(folder/'http-assets.json');files=catalog['files']
    require(len(catalog_rows)==len(files) and set(r['name'] for r in catalog_rows)==set(files),'Incomplete served inventory')
    for row in catalog_rows:
        entry=files[row['name']]
        require(row['url']==origin+'/studio/'+row['name'] and row['status']==200 and row['sha256']==entry['sha256'] and row['bytes']==entry['size'] and row['mime'].split(';')[0].strip()==entry['headers']['Content-Type'].split(';')[0].strip(),'Served asset digest, MIME or size differs: '+row['name'])
    require(steps['servedRelease']['files']==len(files),'Incomplete final servedRelease step')
    exports=browser['exports']
    project=folder/'normalized.pfproj';html=(folder/'normalized.html').read_bytes()
    require(digest(project.read_bytes())==exports['projectSha256'] and digest(html)==exports['htmlSha256'],'Actual export digest differs')
    with ZipFile(project) as z:
        source=z.read('source.md')
    marker=exports['marker'].encode()
    require(marker==('PFS-'+browser['runId']).encode() and marker in source and marker in html,'Export marker missing or from another journey')
    require(digest(source)==exports['sourceSha256']==steps['autosaveReload']['sourceSha256']==steps['freshProjectRestore']['sourceSha256'],'Restored source differs from working .pfproj')
    require(all(browser['screenshots'].get(name)==digest((folder/name).read_bytes()) for name in ['login-id.png','login-en.png','registered.png','studio.png','restored.png']), 'Screenshot bytes missing or altered')


def gate(app, offline_path, retained_path, folder, commit, origin):
    build=load(app/'studio-source/dist.build-manifest.json')
    catalog=load(app/'studio-source/http-manifest.json')
    require(build['profile']=='production' and build['version']==catalog['version'], 'Final build and HTTP catalog differ')
    studio=(app/'studio-source').resolve()
    observed=subprocess.run(['node',str(studio/'scripts/fingerprint.mjs')],cwd=studio,capture_output=True,text=True)
    require(observed.returncode==0, 'Unable to read canonical source/dist identities')
    calculated=json.loads(observed.stdout)
    if any(calculated.get(key)!=build[key] for key in ('candidateSha256','distTreeSha256')):
        return {'status':'FAIL','detail':'Canonical fingerprint of source/lockfile or distribution differs from the build.'}
    dist=(app/'studio-source/dist').resolve()
    require(bool(catalog['files']), 'Empty HTTP catalog')
    for name,entry in catalog['files'].items():
        path=(dist/name).resolve()
        require(path.is_relative_to(dist) and path.is_file(), 'Missing or invalid catalog member')
        data=path.read_bytes()
        require(digest(data)==entry['sha256'], 'Delivered file differs from catalog: '+name)
        entry['size']=len(data)
    if not offline_path.is_file() or not retained_path.is_file():
        return {'status':'NOT_RUN','detail':'Current offline and retained-version recovery evidence is incomplete.'}
    try:
        local_recovery(load(offline_path),load(retained_path),build,catalog)
    except (ValueError,KeyError,TypeError,OSError,BadZipFile) as exc:
        return {'status':'FAIL','detail':str(exc)}
    if not folder.is_dir() or not (folder/'control-plane.json').is_file():
        return {'status':'BLOCKED','detail':'Local recovery passed. Final deployment receipt and target journey are pending.'}
    try:
        validate_target(folder,build,catalog,commit or '',origin,portal_identity(app))
    except (ValueError,KeyError,TypeError,OSError,BadZipFile) as exc:
        return {'status':'FAIL','detail':str(exc)}
    return {'status':'PASS','detail':'Cloud target, commit, served bytes, account journey, saved HTML/project and release recovery agree.'}


if __name__=='__main__':
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--app',type=Path,required=True)
    parser.add_argument('--offline',type=Path,required=True)
    parser.add_argument('--retained',type=Path,required=True)
    parser.add_argument('--deployment',type=Path,required=True)
    parser.add_argument('--commit')
    parser.add_argument('--origin',default=DEFAULT_ORIGIN)
    args=parser.parse_args()
    try:
        result=gate(args.app,args.offline,args.retained,args.deployment,args.commit,args.origin)
    except (ValueError,KeyError,OSError,TypeError,BadZipFile) as exc:
        result={'status':'FAIL','detail':str(exc)}
    print(json.dumps(result))
    sys.exit(0 if result['status']=='PASS' else 1)
