"""Two fresh locked development builds plus a fresh production/no-database build."""
import argparse
import base64
import datetime as dt
import hashlib
import json
import os
import secrets
import shutil
import socket
import subprocess
import tempfile
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]


def digest(path):
    with path.open('rb') as stream:
        return hashlib.file_digest(stream, 'sha256').hexdigest()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--output', type=Path, required=True)
    parser.add_argument('--retain-build', type=Path, help='Copy the proven public portal build to a new destination')
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=False)
    listed = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=ROOT)
    paths = sorted({name.decode() for name in listed.split(b'\0') if name and (ROOT/name.decode()).is_file()})
    if any((ROOT/name).is_symlink() for name in paths):
        raise RuntimeError('Source snapshots do not permit symlinks.')
    before = {name:digest(ROOT/name) for name in paths}
    (args.output/'source-input.json').write_text(json.dumps(before, indent=2)+'\n')
    app_key = 'base64:'+base64.b64encode(secrets.token_bytes(32)).decode()
    env = {k:v for k,v in os.environ.items() if not k.startswith(('APP_', 'DB_', 'SESSION_', 'CACHE_', 'QUEUE_', 'MAIL_', 'VITE_', 'PAPERFORMA_'))}
    env.update({'APP_NAME':'PaperForma','APP_ENV':'production','APP_DEBUG':'false','APP_KEY':app_key,
                'APP_URL':'https://portal.example.test','DB_CONNECTION':'mysql','DB_HOST':'127.0.0.1',
                'DB_PORT':'9','DB_DATABASE':'paperforma_build_no_database','DB_USERNAME':'unavailable',
                'DB_PASSWORD':'','DB_URL':'','SESSION_DRIVER':'database','CACHE_STORE':'database',
                'QUEUE_CONNECTION':'database','MAIL_MAILER':'array','PAPERFORMA_CHECKOUT_ENABLED':'false',
                'PAPERFORMA_REVIEW_ENABLED':'false','PAPERFORMA_STUDIO_PRODUCTION_APPROVED':'false',
                'NODE_ENV':'production','VITE_APP_NAME':'PaperForma'})
    try:
        with socket.create_connection(('127.0.0.1', 9), timeout=0.5):
            raise RuntimeError('The deliberately unavailable build database target unexpectedly accepts TCP.')
    except OSError:
        pass
    report = {'result':'RUNNING','started_utc':dt.datetime.now(dt.timezone.utc).isoformat(),
              'scope':'three new directories; locked dependency installs; no available DB at configured build target',
              'source_files':len(paths),'build_database_target_tcp_refused':True,'runs':[]}
    manifests = []
    started = time.monotonic()
    with tempfile.TemporaryDirectory(prefix='pf-clean-builds-') as tmp:
        for name, dev in [('dev-a',True),('dev-b',True),('production',False)]:
            folder = Path(tmp)/name
            folder.mkdir()
            for relative in paths:
                target = folder/relative
                target.parent.mkdir(parents=True,exist_ok=True)
                shutil.copy2(ROOT/relative,target)
            for relative in ['bootstrap/cache','storage/framework/views','storage/framework/cache/data','storage/framework/sessions','storage/logs']:
                (folder/relative).mkdir(parents=True,exist_ok=True)
            output = args.output/name
            output.mkdir()
            run = {'name':name,'fresh_vendor':not (folder/'vendor').exists(),'fresh_node_modules':not (folder/'node_modules').exists(),'steps':[]}
            report['runs'].append(run)
            commands = [
                ('locks',['php','tools/check_lockfiles.php']),
                ('composer-validate',['composer','validate','--strict','--no-check-publish']),
                ('composer-install',['composer','install','--prefer-dist','--no-interaction','--optimize-autoloader']+([] if dev else ['--no-dev'])),
                ('platform',['composer','check-platform-reqs']+([] if dev else ['--no-dev'])),
                ('npm-ci',['npm','ci','--include=dev','--no-fund']),
                ('portal-build',['npm','run','build']),
                ('core',['php','tools/verify_core.php']),
                ('config-cache',['php','artisan','config:cache']),
                ('route-cache',['php','artisan','route:cache']),
                ('view-cache',['php','artisan','view:cache']),
            ]
            if not dev:
                commands.append(('no-dev-inventory',['composer','show','--format=json']))
            for label,command in commands:
                tick = time.monotonic()
                result = subprocess.run(command,cwd=folder,env=env,text=True,capture_output=True,timeout=600)
                log = (result.stdout+result.stderr).replace(app_key,'[REDACTED]')
                (output/(label+'.log')).write_text(log)
                step = {'label':label,'command':command,'exit_code':result.returncode,'seconds':round(time.monotonic()-tick,3)}
                run['steps'].append(step)
                print(json.dumps({'run':name,**step}),flush=True)
                if result.returncode:
                    report.update(result='FAIL',failed_run=name,failed_step=label)
                    (args.output/'summary.json').write_text(json.dumps(report,indent=2)+'\n')
                    print(log[-5000:],flush=True)
                    return 1
            after = {relative:digest(folder/relative) for relative in paths}
            if before != after:
                report.update(result='FAIL',failed_run=name,failed_step='source mutation')
                run['changed_inputs'] = [relative for relative in paths if before[relative]!=after[relative]]
                (args.output/'summary.json').write_text(json.dumps(report,indent=2)+'\n')
                return 1
            build = folder/'public/portal/build'
            manifest = {p.relative_to(build).as_posix():digest(p) for p in sorted(build.rglob('*')) if p.is_file()}
            if 'manifest.json' not in manifest or 'fonts-manifest.json' not in manifest:
                raise RuntimeError('Build did not emit its required manifests.')
            manifests.append(manifest)
            (output/'portal-build-manifest.json').write_text(json.dumps(manifest,indent=2)+'\n')
            run['input_hashes_unchanged'] = True
            run['portal_build_files'] = len(manifest)
            run['database_access_required'] = False
            if not dev:
                inventory=json.loads(result.stdout)
                dev_names={p['name'] for p in json.loads((folder/'composer.lock').read_text())['packages-dev']}
                installed={p['name'] for p in inventory['installed']}
                if dev_names & installed:
                    raise RuntimeError('Development dependencies leaked into production vendor inventory.')
                run['development_packages_installed'] = 0
                run['installed_packages'] = len(installed)
                if args.retain_build:
                    shutil.copytree(build,args.retain_build)
    report['build_manifests_identical'] = manifests[0] == manifests[1] == manifests[2]
    current_list = subprocess.check_output(['git', 'ls-files', '-z', '--cached', '--others', '--exclude-standard'], cwd=ROOT)
    current_paths = sorted({name.decode() for name in current_list.split(b'\0') if name and (ROOT/name.decode()).is_file()})
    report['source_unchanged_during_qualification'] = before == {name:digest(ROOT/name) for name in current_paths}
    report['result'] = 'PASS' if report['build_manifests_identical'] and report['source_unchanged_during_qualification'] else 'INCONCLUSIVE'
    report['seconds'] = round(time.monotonic()-started,3)
    report['finished_utc'] = dt.datetime.now(dt.timezone.utc).isoformat()
    (args.output/'summary.json').write_text(json.dumps(report,indent=2)+'\n')
    print(json.dumps({'result':report['result'],'seconds':report['seconds']}),flush=True)
    return 0 if report['result']=='PASS' else 1


if __name__ == '__main__':
    raise SystemExit(main())
