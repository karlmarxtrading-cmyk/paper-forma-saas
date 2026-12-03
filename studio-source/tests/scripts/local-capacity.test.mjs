import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtempSync,mkdirSync,readFileSync,rmSync,writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {dirname,join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkReplay,recountRawSeries,verifyCapacityClaim} from '../../scripts/local-capacity.mjs';
import {generateStress} from '../../scripts/generate-stress.mjs';

const project=fileURLToPath(new URL('../../',import.meta.url));
const read=p=>JSON.parse(readFileSync(join(project,p)));
const sha=data=>createHash('sha256').update(data).digest('hex');
const steps=['previewMs','workerParseRenderMs','workerCharsMs','workerIntegrityModelMs','workerReferencesMs','analyzeWallMs','mainFinishMs','mainIntegrityMs','composeMs','layoutWallMs','paginatePassesMs','contentVerifyMs','flattenMs','printReadyMs','pdfExportMs','pdfBytes','reeditPreviewMs','maximumSampledTargetHeapBytes','heapAfterGcBytes','closedProjectHeapAfterGcBytes'];
const phases=['preview','layout','reedit'];
const yes=names=>Object.fromEntries(names.map(k=>[k,true]));
function synthetic() {
  const policy=read('tests/bench/performance-protocol.json').capacity;
  const bind=(s,d)=>({candidateSha256:s.repeat(64),distTreeSha256:d.repeat(64),manifestSha256:'c'.repeat(64),version:'3.0.0-rc.15'});
  const context={policy,runId:'synthetic-only',production:bind('a','b'),qa:bind('a','d'),protocolSha:'e'.repeat(64)};
  const before={candidate:context.production,qa:context.qa,protocol:context.protocolSha};
  const summaryOf=v=>({n:5,min:v,median:v,p95:v,max:v});
  const rows=policy.sections.map(sections=>{
    const source=generateStress(sections), sourceSha256=sha(source), pdfSha256=sha('synthetic '+sections);
    const prose=sha([...source.matchAll(/^Paragraf \d{4}\.\d+: (.*)$/gm)].map(m=>m[1].trimEnd()).join('\n'));
    const runs=Array.from({length:5},(_,i)=>{
      const r={...Object.fromEntries(steps.map(k=>[k,1])),sections,rep:i+1,pages:sections,sourceSha256,sourceBytes:Buffer.byteLength(source),pdfSha256,
        printReadyMs:2,layoutStatus:'done',verification:'pass',errors:[],blocking:[],engineMode:'worker',cancelToIdleMs:1,
        cancelOutcome:'cancelled',printSessionAfterCancel:null,cancelPreservedSource:true,editedSourceAfterCancelSha256:sha(source+'\n\nParagraf tambahan setelah suntingan.'),
        progressEvents:[{ms:1,text:'checking'}],firstProgressMs:1,maxProgressGapMs:1,maxEventLoopGapMs:{preview:1,layout:1,reedit:1},
        heapSamples:[{requestedMs:0,tMs:0,bytes:1},{requestedMs:2,tMs:2,bytes:1}],longTasks:{preview:{count:0,maxMs:0},layout:{count:0,maxMs:0}},
        SLA:yes(['sourceAfterCancel','preview','reedit','print','firstProgress','progressGap','cancel','responsiveness','observedHeap'])};
      r.physical={sections,rep:i+1,pages:r.pages,bytes:r.pdfBytes,pdfSha256,expectedMarkers:16*sections,observedMarkers:16*sections,
        expectedCells:8*sections,observedCells:8*sections,expectedParagraphs:6*sections,physicalParagraphs:6*sections,
        expectedProseSha256:prose,physicalProseSha256:prose,sentences:60*sections,physicalSentenceStarts:60*sections,
        physicalSentenceEnds:60*sections,fontNames:['SyntheticFont'],pass:true,
        checks:yes(['pdfDigest','pdfBytes','sourceDigest','physicalPages','orderedMarkers','orderedTableValues','sentenceStartsAndEnds','completeOrderedProse','embeddedFonts'])};return r;
    });
    const summary=Object.fromEntries(steps.map(k=>[k,summaryOf(runs[0][k])]));
    summary.maxEventLoopGapMs=Object.fromEntries(phases.map(k=>[k,summaryOf(1)]));
    summary.longTaskMaxMs={preview:summaryOf(0),layout:summaryOf(0)};
    return {sections,runs,reps:5,pages:sections,allVerified:true,failures:[],summary,closedProjectHeapDriftBytes:0,closedProjectDriftWithinSla:true,cancel:{ms:1,outcome:'cancelled',sessionLeft:null}};
  });
  return {context,doc:{schema:2,mode:'G10',tool:'tests/e2e/perf-matrix.mjs',runId:context.runId,protocol:policy,before,after:structuredClone(before),
    candidateSha256:context.production.candidateSha256,distQaTreeSha256:context.qa.distTreeSha256,rows,status:'PASS',
    physicalOracle:{engine:'PyMuPDF',version:'test',negativeControls:yes(['alteredSection','alteredSignedCell','alteredInternalWord','incorrectPageCount'])}}};
}
test('LOC-07 independently computes five synthetic samples per scheduled group',()=>{
  const {doc,context}=synthetic();
  assert.deepEqual(recountRawSeries('formal',doc,context).groups.map(g=>g.allThresholdsAndPhysical),[5,5,5]);
});
test('LOC-07 refuses missing/duplicate schedules, wrong bindings, nonfinite metrics and contradictory raw aggregates',async t=>{
  const mutations={
    'one late heartbeat behind green flags':d=>{d.rows[0].runs[2].maxEventLoopGapMs.preview=1001;},
    'regression in print arithmetic':d=>{d.rows[0].runs[2].printReadyMs=3;},
    'timing missing':d=>{delete d.rows[0].runs[0].previewMs;},
    'null latency':d=>{d.rows[0].runs[0].previewMs=null;},
    NaN:d=>{d.rows[0].runs[0].cancelToIdleMs=NaN;},
    Infinity:d=>{d.rows[0].runs[0].reeditPreviewMs=Infinity;},
    'negative gap':d=>{d.rows[0].runs[0].maxEventLoopGapMs.layout=-1;},
    'missing repetition':d=>{d.rows[0].runs.pop();}, 'duplicate repetition':d=>{d.rows[0].runs[1].rep=1;},
    'duplicate size':d=>{d.rows[1]=d.rows[0];}, 'wrong kind':d=>{d.mode='extended';},
    'foreign run':d=>{d.runId='other';}, 'foreign source':d=>{d.candidateSha256='0'.repeat(64);},
    'foreign QA':d=>{d.distQaTreeSha256='0'.repeat(64);}, 'version mismatch':d=>{d.after.candidate.version='other';},
    'threshold changed':d=>{d.protocol={...d.protocol,maxEventLoopGapMs:2000};},
    'regressed threshold in contract and raw':(d,c)=>{c.policy=d.protocol={...d.protocol,firstProgressMs:9000};},
    'edited source lost':d=>{d.rows[0].runs[1].editedSourceAfterCancelSha256='0'.repeat(64);},
    'missing progress':d=>{d.rows[0].runs[0].progressEvents=[];}, 'wrong heap peak':d=>{d.rows[0].runs[0].maximumSampledTargetHeapBytes=99;},
    'incorrect heap drift':d=>{d.rows[1].closedProjectHeapDriftBytes=32;},
    'digest disagreement':d=>{d.rows[0].runs[0].physical.pdfSha256='f'.repeat(64);},
    'lost font':d=>{d.rows[0].runs[0].physical.fontNames=[];},
    'missing ordered word':d=>{d.rows[2].runs[0].physical.physicalProseSha256='f'.repeat(64);},
    'group median unchanged samples':d=>{d.rows[0].summary.previewMs.median=0;},
    'false group completion':d=>{d.rows[0].allVerified=false;},
    'incorrect decision':d=>{d.status='FAIL';},'missing negative control':d=>{delete d.physicalOracle.negativeControls.alteredInternalWord;},
  };
  for(const [name,mutate] of Object.entries(mutations)) await t.test(name,()=>{
    const {doc,context}=synthetic();mutate(doc,context);assert.throws(()=>recountRawSeries('formal',doc,context));
  });
});
test('LOC-07 never promotes a contradicted summary even with unchanged support hashes',()=>{
  const identity={version:'3.0.0-rc.15',candidateSha256:sha('s'),distTreeSha256:sha('d')};
  const actual={checks:{formalCapacity:true,fullExtended:false},support:[{path:'evidence/test/raw.json',sha256:sha('raw')} ]};
  const proof={...identity,runId:'synthetic',profile:'PF-LOCAL-1.0',...structuredClone(actual)};
  assert.equal(verifyCapacityClaim(proof,actual,identity,'synthetic').fullExtended,false);
  proof.checks.fullExtended=true;
  assert.throws(()=>verifyCapacityClaim(proof,actual,identity,'synthetic'),/summary checks/);
  proof.checks.fullExtended=false;proof.support[0].sha256=sha('different');
  assert.throws(()=>verifyCapacityClaim(proof,actual,identity,'synthetic'),/support inventory/);
  proof.support=actual.support;proof.runId='stale';assert.throws(()=>verifyCapacityClaim(proof,actual,identity,'synthetic'),/identity/);
});
test('public historical RC14 data still fail three 1000-page heartbeats',()=>{
  const hist='evidence/rc14/', start=read(hist+'acceptance/start.json'), policy=read('tests/bench/performance-protocol.json').capacity;
  const raw=read(hist+'performance/capacity.json'), ext=read(hist+'performance/capacity-extended.json');
  const context={policy,runId:start.runId,production:raw.before.candidate,qa:raw.before.qa,protocolSha:start.identity.settingsSha256};
  assert.equal(start.identity.version,'3.0.0-rc.14');
  assert.equal(recountRawSeries('formal',raw,context).pass,true);
  const checked=recountRawSeries('extended',ext,context);assert.equal(checked.pass,false);
  const failed=checked.groups.at(-1).repetitions.filter(r=>!r.pass);
  assert.deepEqual(failed.map(r=>[r.rep,ext.rows.at(-1).runs[r.rep-1].maxEventLoopGapMs.preview]),[[3,1097],[4,1044],[5,1047]]);
});
test('physical replay requires identical actual file bytes and a matching reopen per repetition',t=>{
  const root=mkdtempSync(join(tmpdir(),'pf-replay-unit-'));t.after(()=>rmSync(root,{recursive:true,force:true}));
  const src=read('evidence/rc14/performance/capacity-extended.json').rows.at(-1).runs[0];
  const original=readFileSync(join(project,src.retainedPdf)), path='examples/rc15/capacity/extended/stress-590-rep1.pdf';
  mkdirSync(dirname(join(root,path)),{recursive:true});writeFileSync(join(root,path),original);
  const run={...src,retainedPdf:path}, raw={rows:[{runs:[run]}],physicalOracle:{version:'test'}};
  const entry={sections:590,rep:1,path,pdfSha256:src.pdfSha256,pdfBytes:original.length,sourceSha256:src.sourceSha256,physical:structuredClone(src.physical),matchesRecorded:true};
  const check=rows=>checkReplay(root,{readerVersion:'test',extended:rows},raw,'extended','rc15');
  assert.doesNotThrow(()=>check([entry]));assert.throws(()=>check([]));assert.throws(()=>check([entry,entry]));
  assert.throws(()=>check([{...entry,rep:2}]));assert.throws(()=>check([{...entry,physical:{...entry.physical,pages:2}}]));
  assert.throws(()=>check([{...entry,path:'../outside.pdf'}]));
  writeFileSync(join(root,path),Buffer.from('altered bytes'));assert.throws(()=>check([entry]),/PDF bytes/);
});

// Model the old released branch with the same generic trueChecks function it
// called, then assert the current numerical evaluator on identical inputs.
test('the former summary-only rule and the release capacity rule disagree on a contradicted synthetic receipt',async()=>{
  const {trueChecks}=await import('../../scripts/verify-local-release.mjs');
  const raw={checks:{fullExtended:false},support:[{path:'fixtures/unit/capacity',sha256:sha('same bytes')}]};
  const identity={candidateSha256:sha('synthetic candidate'),distTreeSha256:sha('synthetic distribution')};
  const proof={...identity,runId:'example',profile:'PF-LOCAL-1.0',support:structuredClone(raw.support),checks:{fullExtended:true}};
  assert.equal(trueChecks(proof,'fullExtended')[0].status,'PASS');
  assert.throws(()=>verifyCapacityClaim(proof,raw,identity,'example'),/summary checks/);
});
test('additional native controls reject pilot runs, old runs and summaries without native measurements',async()=>{
  const {verifyNativeReport}=await import('../../scripts/local-native-proofs.mjs');
  const identity={candidateSha256:sha('synthetic candidate'),distTreeSha256:sha('synthetic distribution')};
  const correct={...identity,status:'PASS',runId:'fresh',checks:{}};
  for (const kind of ['large','mixed','fallback']) {
    assert.throws(()=>verifyNativeReport(project,kind,{...correct,runId:'old'},identity,'fresh'),/current successful native receipt/);
    assert.throws(()=>verifyNativeReport(project,kind,{...correct,scope:'development',pilot:true},identity,'fresh'),/production native|qualified native/);
  }
  assert.throws(()=>verifyNativeReport(project,'large',{...correct,pilot:false,checks:{productionGuard:true}},identity,'fresh'),/production native/);
});
