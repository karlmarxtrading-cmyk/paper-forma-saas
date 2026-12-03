// Independent release-side interpretation of the frozen capacity contract.
// No runner verdict is used as an input to a numerical decision.
import { createHash } from 'node:crypto';
import { readFileSync, realpathSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { fileURLToPath } from 'node:url';
import { generateStress } from './generate-stress.mjs';
import { release } from './release-paths.mjs';

const limits = {
  sections: [6,30,118], reps: 5, previewMs: 10000, reeditPreviewMs: 10000,
  printReadyMs: 60000, maxEventLoopGapMs: 1000, firstProgressMs: 2000,
  maxProgressGapMs: 5000, cancelToIdleMs: 2000, afterCloseRetainedDriftBytes: 8388608,
  heapIntervalMs: 200,
};
const series = { formal: limits.sections, extended: [6,30,59,118,295,590] };
const phases = ['preview','layout','reedit'];
const fields = ['previewMs','workerParseRenderMs','workerCharsMs','workerIntegrityModelMs','workerReferencesMs',
  'analyzeWallMs','mainFinishMs','mainIntegrityMs','composeMs','layoutWallMs','paginatePassesMs',
  'contentVerifyMs','flattenMs','printReadyMs','pdfExportMs','pdfBytes','reeditPreviewMs',
  'maximumSampledTargetHeapBytes','heapAfterGcBytes','closedProjectHeapAfterGcBytes'];
const controls = ['alteredSection','alteredSignedCell','alteredInternalWord','incorrectPageCount'];
const physicalChecks = ['pdfDigest','pdfBytes','sourceDigest','physicalPages','orderedMarkers',
  'orderedTableValues','sentenceStartsAndEnds','completeOrderedProse','embeddedFonts'];
const editedSuffix = '\n\nParagraf tambahan setelah suntingan.';
const hash = value => createHash('sha256').update(value).digest('hex');
const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);
const ms = value => Number.isFinite(value) && value >= 0;
const count = value => Number.isSafeInteger(value) && value > 0;
const all = checks => Object.values(checks).every(value => value === true);
function requireValue(value, message) { if (!value) throw Error(message); }
function same(actual, expected, label) { requireValue(equal(actual,expected), 'Contradictory capacity evidence: '+label); }
function bytes(root, path) {
  requireValue(typeof path==='string' && !path.split('/').some(p=>!p || p==='.' || p==='..') && !path.includes('\\'), 'Invalid capacity artifact path');
  const target=resolve(root,path);
  requireValue(realpathSync(target)===target,'Linked capacity artifact: '+path);
  return readFileSync(target);
}
const read = (root,path) => JSON.parse(bytes(root,path));
const ref = (root,path) => ({path,sha256:hash(bytes(root,path))});
const flags = (value, names) => equal(value,Object.fromEntries(names.map(name=>[name,true])));

function fixture(sections) {
  const src=generateStress(sections);
  const paragraphs=[...src.matchAll(/^Paragraf \d{4}\.\d+: (.*)$/gm)].map(m=>m[1].trimEnd());
  return { hash:hash(src), bytes:Buffer.byteLength(src), edited:hash(src+editedSuffix),
    prose:hash(paragraphs.join('\n')), paragraphs:paragraphs.length,
    sentences:src.match(/Kalimat contoh/g).length, cells:src.match(/\| S\d{4}R\d{2} \| -?\d+ \|/g).length,
    markers:src.match(/START_SECTION_\d{4}|END_SECTION_\d{4}|Paragraf \d{4}\.\d+:|S\d{4}R\d{2}/g).length };
}

function statistics(values) {
  requireValue(values.length===5 && values.every(ms), 'Five finite, nonnegative metric samples required');
  const sorted=[...values].sort((a,b)=>a-b);
  return {n:5,min:sorted[0],median:sorted[2],p95:sorted[4],max:sorted[4]};
}

function physicalMatches(r, f) {
  const p=r.physical;
  if (!p || typeof p !== 'object') return false;
  const expected={sections:r.sections,rep:r.rep,pages:r.pages,bytes:r.pdfBytes,pdfSha256:r.pdfSha256,
    expectedMarkers:f.markers,observedMarkers:f.markers,expectedCells:f.cells,observedCells:f.cells,
    expectedParagraphs:f.paragraphs,physicalParagraphs:f.paragraphs,expectedProseSha256:f.prose,physicalProseSha256:f.prose,
    sentences:f.sentences,physicalSentenceStarts:f.sentences,physicalSentenceEnds:f.sentences};
  return sha(r.pdfSha256) && count(r.pdfBytes) && count(r.pages)
    && Object.entries(expected).every(([k,v])=>p[k]===v) && flags(p.checks,physicalChecks) && p.pass===true
    && Array.isArray(p.fontNames) && p.fontNames.length>0 && p.fontNames.every(n=>typeof n==='string' && n.trim().length>0);
}

function repetition(r, f, size, rep) {
  const label=size+'/'+rep;
  same([r.sections,r.rep,r.sourceBytes,r.sourceSha256],[size,rep,f.bytes,f.hash], 'schedule or fixture '+label);
  requireValue(fields.every(k=>ms(r[k])) && count(r.pages) && count(r.pdfBytes), 'Invalid numerical measurements '+label);
  same(r.printReadyMs,r.previewMs+r.layoutWallMs,'print readiness '+label);
  requireValue(r.engineMode==='worker' && Array.isArray(r.errors) && Array.isArray(r.blocking), 'Missing execution state '+label);
  const gaps=r.maxEventLoopGapMs;
  requireValue(gaps && phases.every(k=>ms(gaps[k])) && Object.values(gaps).every(ms), 'Invalid heartbeat '+label);
  requireValue(Array.isArray(r.progressEvents) && r.progressEvents.length>0,'Missing progress events '+label);
  let previous=0, largest=0;
  for(const event of r.progressEvents) {
    requireValue(ms(event.ms) && event.ms>=previous && event.ms<=r.layoutWallMs+2 && typeof event.text==='string' && event.text.trim(), 'Invalid progress sequence '+label);
    largest=Math.max(largest,event.ms-previous); previous=event.ms;
  }
  largest=Math.max(largest,r.layoutWallMs-previous);
  const first=r.progressEvents[0].ms;
  same([r.firstProgressMs,r.maxProgressGapMs],[first,largest],'progress arithmetic '+label);
  requireValue(Array.isArray(r.heapSamples) && r.heapSamples.length>=2,'Missing heap samples '+label);
  let clock=-1,peak=0;
  for(const s of r.heapSamples) {
    requireValue(count(s.bytes) && ms(s.requestedMs) && ms(s.tMs) && s.requestedMs>=clock && s.tMs>=s.requestedMs, 'Invalid heap sequence '+label);
    peak=Math.max(peak,s.bytes);clock=s.tMs;
  }
  requireValue(count(r.heapAfterGcBytes) && count(r.closedProjectHeapAfterGcBytes), 'Missing post-GC heap '+label);
  same(r.maximumSampledTargetHeapBytes,Math.max(peak,r.heapAfterGcBytes,r.closedProjectHeapAfterGcBytes),'sampled heap peak '+label);
  requireValue(ms(r.cancelToIdleMs) && typeof r.cancelOutcome==='string','Invalid cancellation measurement '+label);
  const preserved=r.editedSourceAfterCancelSha256===f.edited;
  same(r.cancelPreservedSource,preserved,'post-cancel source '+label);
  const cancel=r.printSessionAfterCancel===null && r.cancelToIdleMs<=limits.cancelToIdleMs && /dibatalkan|cancelled/i.test(r.cancelOutcome);
  const checks={completion:!r.error && r.layoutStatus==='done' && r.verification==='pass' && !r.errors.length && !r.blocking.length,
    pdf:physicalMatches(r,f),preview:r.previewMs<=limits.previewMs,reedit:r.reeditPreviewMs<=limits.reeditPreviewMs,
    printReady:r.printReadyMs<=limits.printReadyMs, firstProgress:first<=limits.firstProgressMs,
    progressGap:largest<=limits.maxProgressGapMs,responsiveness:phases.every(ph=>gaps[ph]<=limits.maxEventLoopGapMs),
    cancel:cancel && preserved,heap:true};
  same(r.SLA,{sourceAfterCancel:preserved,preview:checks.preview,reedit:checks.reedit,print:checks.printReady,
    firstProgress:checks.firstProgress,progressGap:checks.progressGap,cancel,responsiveness:checks.responsiveness,observedHeap:true},'individual SLA '+label);
  return {rep,pages:r.pages,pdf:checks.pdf,checks,pass:all(checks)};
}

// Kept independent of filesystem retention: the original RC14 measurements can be
// replayed numerically even though its historical delivery retained only two PDFs.
export function recountRawSeries(name, doc, context) {
  const sizes=series[name];
  requireValue(sizes && doc.schema===2,'Unknown capacity report');
  same(doc.mode,name==='formal'?'G10':'extended','series mode');
  same(doc.protocol,context.policy,'capacity policy');
  for (const [key,value] of Object.entries(limits)) same(doc.protocol[key],value,'frozen limit '+key);
  same(doc.before,doc.after,'before/after identity');
  same(doc.before.candidate,context.production,'production binding');
  same(doc.before.qa,context.qa,'QA binding');
  same([doc.before.protocol,doc.candidateSha256,doc.distQaTreeSha256,doc.runId],
    [context.protocolSha,context.production.candidateSha256,context.qa.distTreeSha256,context.runId],'source, run and distributions');
  requireValue(doc.tool==='tests/e2e/perf-matrix.mjs' && Array.isArray(doc.rows),'Wrong measurement producer');
  same(doc.rows.map(r=>r.sections),sizes,'size schedule');
  const groups=doc.rows.map(row=>{
    const f=fixture(row.sections), runs=row.runs;
    requireValue(Array.isArray(runs) && runs.length===limits.reps,'Missing repetitions '+row.sections);
    const reps=runs.map((r,i)=>repetition(r,f,row.sections,i+1));
    const metricSummary=Object.fromEntries(fields.map(k=>[k,statistics(runs.map(r=>r[k]))]));
    metricSummary.maxEventLoopGapMs=Object.fromEntries(phases.map(ph=>[ph,statistics(runs.map(r=>r.maxEventLoopGapMs[ph]))]));
    metricSummary.longTaskMaxMs=Object.fromEntries(['preview','layout'].map(ph=>[ph,statistics(runs.map(r=>r.longTasks?.[ph]?.maxMs))]));
    same(row.summary,metricSummary,'reported statistics '+row.sections);
    const delta=runs.at(-1).closedProjectHeapAfterGcBytes-runs[0].closedProjectHeapAfterGcBytes;
    const driftOk=delta<=limits.afterCloseRetainedDriftBytes;
    same([row.reps,row.pages,row.closedProjectHeapDriftBytes,row.closedProjectDriftWithinSla],[5,runs[0].pages,delta,driftOk],'group totals '+row.sections);
    const completed=reps.every(r=>r.checks.completion);
    same(row.allVerified,completed,'group completion '+row.sections);
    same(row.failures,runs.filter((_,i)=>!reps[i].checks.completion).map(r=>r.error??r.blocking),'group failures '+row.sections);
    same(row.cancel,{ms:runs[0].cancelToIdleMs,outcome:runs[0].cancelOutcome,sessionLeft:runs[0].printSessionAfterCancel},'group cancel '+row.sections);
    const retainedExamples=runs.filter(r=>r.retainedPdf).map(r=>({path:r.retainedPdf,sha256:r.pdfSha256}));
    return {sections:row.sections,pagesObserved:[...new Set(reps.map(r=>r.pages))].sort((a,b)=>a-b),
      scheduled:reps.length,physicalPdfs:reps.filter(r=>r.pdf).length,allThresholdsAndPhysical:reps.filter(r=>r.pass).length,
      closedProjectHeapDriftBytes:delta,heapDriftPass:driftOk,retainedExamples,repetitions:reps,pass:driftOk && reps.every(r=>r.pass)};
  });
  requireValue(doc.physicalOracle?.engine==='PyMuPDF' && typeof doc.physicalOracle.version==='string' && doc.physicalOracle.version.length>0,'Missing physical reader identity');
  requireValue(flags(doc.physicalOracle.negativeControls,controls),'Missing physical negative controls');
  const pass=groups.every(g=>g.pass);
  same(doc.status,pass?'PASS':'FAIL','raw series status');
  return {groups,negativeControls:doc.physicalOracle.negativeControls,pass};
}

function buildContext(root, start, identity, versioned, references) {
  const productionPath='dist.build-manifest.json';
  const policyPath='tests/bench/performance-protocol.json';
  const qaPath=versioned+'/commands/build-qa.json';
  const prod=read(root,productionPath), qa=read(root,qaPath);
  references.push(qaPath,policyPath);
  same([prod.version,prod.candidateSha256,prod.distTreeSha256,prod.profile],
    [identity.version,identity.candidateSha256,identity.distTreeSha256,'production'],'current production manifest');
  same([qa.app,qa.version,qa.candidateSha256,qa.profile,qa.exitCode],
    [prod.app,identity.version,identity.candidateSha256,'qa',0],'current QA build receipt');
  requireValue(sha(qa.distTreeSha256),'Invalid QA tree hash');
  same(qa.log,versioned+'/commands/build-qa.log','QA build log path');
  same(hash(bytes(root,qa.log)),qa.logSha256,'QA build log hash');
  references.push(qa.log);
  // The public ZIP deliberately omits dist-qa. Its successful build receipt
  // contains every original manifest field; verify the hashes measured by the runner.
  const qaManifest=Object.fromEntries(Object.keys(prod).map(key=>[key,qa[key]]));
  const binding=(manifest,digest)=>({candidateSha256:manifest.candidateSha256,distTreeSha256:manifest.distTreeSha256,
    manifestSha256:digest,version:manifest.version});
  const protocolSha=hash(bytes(root,policyPath));
  same(start.identity.settingsSha256,protocolSha,'acceptance protocol hash');
  return {runId:start.runId,policy:read(root,policyPath).capacity,protocolSha,
    production:binding(prod,hash(bytes(root,productionPath))),qa:binding(qa,hash(JSON.stringify(qaManifest,null,2)+'\n'))};
}

export function checkReplay(root, replay, raw, kind, releaseId) {
  const repetitions=raw.rows.flatMap(group=>group.runs);
  const reopened=replay[kind];
  requireValue(Array.isArray(reopened) && reopened.length===repetitions.length,'Missing physical replay rows for '+kind);
  requireValue(replay.readerVersion===raw.physicalOracle.version,'Physical-reader version mismatch');
  for (const [i,r] of repetitions.entries()) {
    const path='examples/'+releaseId+'/capacity/'+kind+'/stress-'+r.sections+'-rep'+r.rep+'.pdf';
    same(r.retainedPdf,path,'retained PDF path '+kind+' '+r.sections+'/'+r.rep);
    const pdf=bytes(root,path);
    requireValue(pdf.length===r.pdfBytes && hash(pdf)===r.pdfSha256 && pdf.subarray(0,5).toString()==='%PDF-' &&
      pdf.subarray(-1024).includes(Buffer.from('%%EOF')),'Retained PDF bytes do not match '+path);
    const copy=reopened[i];
    const expected={sections:r.sections,rep:r.rep,path,pdfSha256:r.pdfSha256,pdfBytes:r.pdfBytes,sourceSha256:r.sourceSha256,
      physical:r.physical,matchesRecorded:true};
    for(const [key,value] of Object.entries(expected)) same(copy?.[key],value,'reopened '+path+' '+key);
  }
}

function checkObservation(root, path, start, name, source, mode, pass, references) {
  const o=read(root,path), expected=['node','tests/e2e/perf-matrix.mjs'];
  if (mode==='formal') expected.push('--acceptance');
  expected.push('--sizes',series[mode].join(','),'--reps','5');
  same([o.name,o.before,o.after,o.runId,o.command,o.signal,o.exitCode,o.failures],
    [name,start.identity,start.identity,start.runId,expected,null,pass?0:1,[]],'original capacity observation '+name);
  same(o.artifacts?.[source.path],source.sha256,'observed raw report '+name);
  same(o.log,path.replace(/\.json$/,'.log'),'observation transcript path');
  same(hash(bytes(root,o.log)),o.logSha256,'observation transcript '+name);
  references.push(path,o.log);
}

// Return independently computed checks and the exact references used by both
// the proof writer and the public release decision. The caller may supply a
// different root for an authenticated historical extraction or a test fixture.
export function readCapacityEvidence(root, identity, runId, releaseId=release) {
  const e='evidence/'+releaseId, local='evidence/local'+releaseId.slice(2);
  const startPath=e+'/acceptance/start.json', rawLocPath=e+'/local-print-capacity/LOC-07.json';
  const replayPath=e+'/performance/capacity-replay.json';
  const start=read(root,startPath), verdict=read(root,rawLocPath);
  requireValue(typeof runId==='string' && runId.length>0 && identity.version===read(root,'package.json').version &&
    sha(identity.candidateSha256) && sha(identity.distTreeSha256),'Invalid release identity');
  same([start.runId,start.identity.version,start.identity.candidateSha256,start.identity.distTreeSha256],
    [runId,identity.version,identity.candidateSha256,identity.distTreeSha256],'active release run');
  same([verdict.id,verdict.profile,verdict.runId,verdict.candidateSha256,verdict.distTreeSha256],
    ['LOC-07','PF-LOCAL-1.0',runId,identity.candidateSha256,identity.distTreeSha256],'LOC receipt identity');
  const paths=[startPath,rawLocPath], context=buildContext(root,start,identity,local,paths);
  same(verdict.policy,{path:'tests/bench/performance-protocol.json',sha256:context.protocolSha},'LOC policy reference');
  const reports={}, raw={}, failedRepetitions=[];
  for(const kind of Object.keys(series)) {
    const path=e+'/performance/'+(kind==='formal'?'capacity.json':'capacity-extended.json');
    raw[kind]=read(root,path); const source=ref(root,path);
    const report=recountRawSeries(kind,raw[kind],context);
    reports[kind]={source,...report}; paths.push(path);
    same(verdict[kind],reports[kind],'LOC grouped '+kind+' results');
    for(const group of report.groups) for(const r of group.repetitions) {
      if(!r.pass) failedRepetitions.push({series:kind,sections:group.sections,rep:r.rep,failed:Object.keys(r.checks).filter(k=>!r.checks[k])});
    }
    const directory=e+'/acceptance/observations/';
    const candidates=readdirSync(resolve(root,directory)).filter(file=>file.endsWith('.json')).filter(file=>{
      const o=read(root,directory+file);
      return o.runId===runId && equal(o.before,start.identity) && equal(o.after,start.identity) &&
        o.command?.[1]==='tests/e2e/perf-matrix.mjs' && o.artifacts?.[source.path]===source.sha256;
    });
    requireValue(candidates.length===1,'Expected one authenticated observation for '+kind+', got '+candidates.length);
    const file=candidates[0];
    checkObservation(root,directory+file,start,file.slice(0,-5),source,kind,report.pass,paths);
  }
  const statuses={};
  for(const id of ['G09','G10','U02','U03','U04','U06']) {
    const path=e+'/acceptance/receipts/'+id+'.json', gate=read(root,path);
    same([gate.id,gate.runId,gate.identity],[id,runId,start.identity],'dependency receipt '+id);
    requireValue(['PASS','FAIL','BLOCKED','NOT_RUN'].includes(gate.status),'Invalid dependency status '+id);
    statuses[id]={id,status:gate.status,source:ref(root,path)};paths.push(path);
  }
  const admissions=['G09','G10','U02'].map(id=>statuses[id]);
  same(verdict.gates,admissions,'LOC dependency summary');
  same(verdict.status,reports.formal.pass && reports.extended.pass && admissions.every(g=>g.status==='PASS')?'PASS':'FAIL','LOC decision');
  try {
    const replay=read(root,replayPath);
    same([replay.schema,replay.runId,replay.candidateSha256,replay.distTreeSha256,replay.pass],
      [1,runId,identity.candidateSha256,identity.distTreeSha256,true],'independent PDF replay');
    for(const kind of Object.keys(series)) checkReplay(root,replay,raw[kind],kind,releaseId);
  } catch(error) {
    const missed=failedRepetitions.map(r=>r.series+' '+r.sections+'/'+r.rep+' '+r.failed.join(', '));
    throw Error([error.message,...missed].join(' | '));
  }
  paths.push(replayPath);
  const allReps=Object.values(reports).flatMap(r=>r.groups.flatMap(g=>g.repetitions));
  const checks={formalCapacity:reports.formal.pass,fullExtended:reports.extended.pass,pdfReadback:allReps.every(r=>r.checks.pdf),
    progress:allReps.every(r=>r.checks.firstProgress && r.checks.progressGap),
    cancel:allReps.every(r=>r.checks.cancel),recovery:['U03','U04','U06'].every(id=>statuses[id].status==='PASS')};
  return {checks,failedRepetitions,support:paths.map(path=>ref(root,path))};
}

export function verifyCapacityClaim(proof, actual, identity, runId) {
  same([proof.runId,proof.candidateSha256,proof.distTreeSha256,proof.profile],
    [runId,identity.candidateSha256,identity.distTreeSha256,'PF-LOCAL-1.0'],'capacity summary identity');
  same(proof.checks,actual.checks,'capacity summary checks');
  const sorted=refs=>refs.slice().sort((a,b)=>a.path.localeCompare(b.path,'en'));
  same(sorted(proof.support),sorted(actual.support),'capacity support inventory and hashes');
  return actual.checks;
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  try {
    const root=realpathSync(process.cwd()), start=read(root,'evidence/'+release+'/acceptance/start.json');
    console.log(JSON.stringify(readCapacityEvidence(root,start.identity,start.runId)));
  } catch(error) { console.error(error.message); process.exitCode=1; }
}
