"""Run the RC16.1 mixed fallback and lifecycle protocol against the frozen final distribution."""
from pathlib import Path
import subprocess, os, json, sys, hashlib, time
root=Path(__file__).resolve().parents[2]
core=Path(os.environ.get('PF_STUDIO_SOURCE',root/'work/app/studio-source')).resolve()
out=Path(os.environ.get('PF_CAPACITY_OUT',root/'results/capacity')).resolve();out.mkdir(exist_ok=True,parents=True)
qa=Path(os.environ.get('PF_REPLAY_SCRIPTS',root/'work/qa')).resolve()
identity=json.loads((core/'evidence/rc15/acceptance/start.json').read_text())
env=dict(os.environ,PF_RUN_ID=identity['runId'],PF_ACCEPTANCE_START=str(core/'evidence/rc15/acceptance/start.json'))
sha=lambda f:hashlib.sha256(Path(f).read_bytes()).hexdigest()
calls=[]
def execute(label,cmd,extra=None):
    logfile=out/(label+'.log')
    if logfile.exists():raise RuntimeError(f'Previous attempt exists at {logfile}')
    t=time.time()
    with logfile.open('w') as log:
        proc=subprocess.run(cmd,cwd=core,stdout=log,stderr=subprocess.STDOUT,env=env | (extra or {}))
    calls.append(dict(label=label,args=cmd,environment=extra or {},returncode=proc.returncode,elapsedSeconds=round(time.time()-t,2)))
    print(label,proc.returncode,calls[-1]['elapsedSeconds'],flush=True)
    (out/'g5-executions.json').write_text(json.dumps({'runId':identity['runId'],'identity':identity['identity'],'calls':calls},indent=2))
print('START',time.strftime('%FT%TZ',time.gmtime()),flush=True)
for name in sys.argv[1:]:
    if name=='cancel':
        harness=core/'docs/verification-tools/cancel-stages.mjs'
        text=harness.read_text()
        for src in ('tests/e2e/lib.mjs','scripts/fingerprint.mjs'):
            before="'../../"+src+"'";assert text.count(before)==1
            text=text.replace(before,repr((core/src).as_uri()))
        # Browser navigation uses the public application's actual /studio/ mount.
        before="env.base+'/#/workspace'";assert text.count(before)==1
        text=text.replace(before,"env.base+'/studio/#/workspace'")
        runner=out/'cancel-final.mjs';runner.write_text(text)
        fixture=core/'fixtures/rc9/paragraphs-217850.md'
        protocol={'upstream':'docs/verification-tools/cancel-stages.mjs','sourceHash':sha(harness),'replayHash':sha(runner),'changes':['resolve the same two modules from the core directory','open /studio/#/workspace at the production mount'],'fixture':str(fixture.relative_to(core)),'fixtureSha256':sha(fixture),'unchangedPhases':11}
        (out/'cancel-protocol.json').write_text(json.dumps(protocol,indent=2))
        execute('cancel-large',['node',str(runner)],{'PF_LIFECYCLE_SOURCE':str(fixture),'PF_LIFECYCLE_OUTPUT':str(out/'cancel-large.json'),'PF_LIFECYCLE_PORT':'4935'})
        execute('cancel-default',['node',str(runner)],{'PF_LIFECYCLE_OUTPUT':str(out/'cancel-default.json'),'PF_LIFECYCLE_PORT':'4935'})
        execute('cancel-control',['node','docs/verification-tools/client-timing.mjs'],{'PF_TRACE_OUT':str(out)})
        execute('cancel-oracle',['node',str(Path(__file__).resolve().with_name('cancel-oracle.mjs')),str(out)])
    else:
        number=int(name);assert number in (6,28,30,59,118,295,590)
        execute('mixed-'+name,['python',str(qa/'fallback-mixed.py'),name,str(out/'mixed'/name)],{'PF_FALLBACK_PORT':'4934'})
raise SystemExit(any(x['returncode'] for x in calls))
