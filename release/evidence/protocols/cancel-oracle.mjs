import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const out=resolve(process.argv[2]);
const {verifyResponsiveness}=await import(pathToFileURL(resolve('scripts/large-observations.mjs')).href);
const {verifyLifecycle}=await import(pathToFileURL(resolve('scripts/trace-acceptance.mjs')).href);
const json=name=>JSON.parse(readFileSync(join(out,name)));
const id=JSON.parse(readFileSync('dist.build-manifest.json'));
const fixtureHash=createHash('sha256').update(readFileSync('fixtures/rc9/paragraphs-217850.md')).digest('hex');
const results={oracle:'scripts/large-observations.mjs#verifyResponsiveness',candidateSha256:id.candidateSha256,distTreeSha256:id.distTreeSha256,fixtureHash,cases:{}};
try{
  const def=json('cancel-default.json'),large=json('cancel-large.json'),control=json('client-timing.json');
  for(const [name,caseReport] of Object.entries({default:def,large})){
    try{verifyLifecycle(caseReport,control);results.cases[name]={status:'PASS'};}
    catch(error){results.cases[name]={status:'FAIL',error:error.message};}
    results.cases[name].rows=caseReport.rows.map(r=>({phase:r.phase,passFunctional:r.pass,cancelToIdleMs:r.elapsed,
      maximumEventLoopGapMs:r.loop?Math.max(...r.loop.slice(1).map((x,i)=>x-r.loop[i])):null,
      initialProgressMs:r.progress?.[0]?.ms,peakProgressGapMs:r.progress?.length?Math.max(0,...r.progress.slice(1).map((x,i)=>x.ms-r.progress[i].ms)):null,
      retainedHeapDeltaBytes:r.heapAfter-r.heapBefore}));
  }
  verifyResponsiveness(def,control,large,id,fixtureHash);results.status='PASS';
}catch(error){results.status='FAIL';results.reason=String(error);process.exitCode=1;}
writeFileSync(join(out,'cancel-oracle.json'),JSON.stringify(results,null,2));console.log(results.status,results.reason||'');
