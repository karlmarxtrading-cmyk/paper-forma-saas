"""Read back raw evidence and bind every generated PDF and HTML to this candidate."""
from pathlib import Path
from hashlib import sha256
import json, subprocess, os
root=Path(__file__).resolve().parents[2]
core=Path(os.environ.get('PF_STUDIO_SOURCE',root/'work/app/studio-source')).resolve()
out=Path(os.environ.get('PF_CAPACITY_OUT',root/'results/capacity')).resolve()
load=lambda p:json.loads(Path(p).read_text())
start=load(core/'evidence/rc15/acceptance/start.json')
identity={k:start['identity'][k] for k in ['candidateSha256','distTreeSha256']}
digest=lambda p:sha256(Path(p).read_bytes()).hexdigest()
report={'runId':start['runId'],**identity,'fallback':[],'notRerun':['G09 paired RC6 cohorts','15 formal capacity repetitions: 6/30/118 sections x 5','30 extended capacity repetitions: 6/30/59/118/295/590 x 5','dependency advisory and secret scan (outside this functional witness)'],'lockfileSha256':digest(core/'package-lock.json')}
def readtext(path):
    return subprocess.check_output(['pdftotext','-raw',str(path),'-']).decode()
for size in [6,28,30,59,118,295,590]:
    d=out/'mixed'/str(size); file=d/'results.json'
    if not file.exists():
        report['fallback'].append(dict(sections=size,status='NOT_RUN'))
        continue
    x=load(file);status=x['status']; row=dict(sections=size,status=status,runId=x['runId'],**{k:x[k] for k in identity},error=x['errors'],checks=x['checks'],maxPreviewGapMs=x.get('preview',{}).get('maxGapMs'),maxPermittedGapMs=x['tested']['maximumEventLoopGapMs'],cancelMs=x.get('cancel',{}).get('actualMs'),maximumCancelMs=x['tested']['maximumCancelMs'])
    if x['status']=='PASS':
        physical=load(d/'physical.json'); pdf=d/'recovered.pdf'
        tests=dict(
            identityMatches=all(x[k]==v for k,v in identity.items()) and x['runId']==start['runId'],
            physicalHashMatches=digest(pdf)==physical['reports'][0]['pdfSha256']==x['pdf']['sha256'],
            htmlHashMatches=digest(d/'recovered.html')==x['html']['sha256'],
            observedPagesMatch=int(subprocess.check_output(['pdfinfo',str(pdf)]).decode().split('Pages:')[1].split()[0])==x['tested']['actualPdfPages']==physical['reports'][0]['pages'],
            physicalAndFourControls=physical['reports'][0]['pass'] and len(physical['negativeControls'])==4 and all(physical['negativeControls'].values()),
            unicodeAndMathChecked=all(z['found'] for z in x['mixedPDFText']) and '👩‍💻' in readtext(pdf) and all(x[m]['typeset']>0 and x[m]['text'] for m in ['mixedPreview','mixedReopenedHTML']))
        row.update(pdfSha256=digest(pdf),htmlSha256=x['html']['sha256'],physicalPages=x['tested']['actualPdfPages'],independentChecks=tests)
        if not all(tests.values()):row['status']='FAIL'
    report['fallback'].append(row)
for source,n in [('storage/results.json','localStorage'),('storage-denial/result.json','storageDenied'),('lazy-print.json','lazyPrint')]:
    if (out/source).is_file():
        x=load(out/source);report[n]={'status':x['status'], 'checks':x['checks'],'boundToCurrentBuild':all(x.get('build',x).get(k)==v for k,v in identity.items()),'source':source}
cancel=out/'cancel-large.json'
if cancel.exists():
    x=load(cancel);report['extendedCancel']={'status':'PASS' if x.get('pass') and len(x['rows'])==11 and all(v['pass'] for v in x['rows']) else 'FAIL','upstreamFixtureSha256':x['source'],'identityMatches':all(x['identity'].get(k)==v for k,v in identity.items()),'phases':[{k:v.get(k) for k in ['phase','pass','elapsed','frames','error']} for v in x['rows']]}
if (out/'cancel-oracle.json').exists():
    oracle=load(out/'cancel-oracle.json')
    report['lifecycleAcceptance']={'status':oracle['status'],'reason':oracle.get('reason'),'source':'cancel-oracle.json'}
g09_exit=out/'g09/run.exit'
if g09_exit.exists():
    report['notRerun'].remove('G09 paired RC6 cohorts')
    summary=out/'g09/performance/cohort-recount.json'
    execution=out/'g09/performance/execution.json'
    result=load(summary) if summary.is_file() else {}
    runs=load(execution) if execution.is_file() else {}
    cohorts=result.get('cohorts',{})
    verified=(g09_exit.read_text().strip()=='0' and result.get('status')=='PASS' and
        all(result.get(k)==v for k,v in identity.items()) and runs.get('runId')==start['runId'] and
        len(cohorts)==4 and all(v.get('recountStatus')=='PASS' for v in cohorts.values()))
    report['g09']={'status':'PASS' if verified else 'FAIL','verifierExit':g09_exit.read_text().strip(),
        'cohorts':{k:{field:v.get(field) for field in ('runId','rows','failedRows','affinity','harnessStatus','recountStatus','errors')} for k,v in cohorts.items()},
        'source':'g09/performance/cohort-recount.json','execution':'g09/performance/execution.json'}
(out/'recount.json').write_text(json.dumps(report,ensure_ascii=False,indent=2)+'\n')
