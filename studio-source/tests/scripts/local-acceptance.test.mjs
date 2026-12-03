import {test} from 'node:test';
import assert from 'node:assert/strict';
import {joinOutcomes,interactionResult,trueChecks} from '../../scripts/verify-local-release.mjs';
import {verifyRehearsal} from '../../scripts/rehearsal-proof.mjs';
import {mkdtempSync,mkdirSync,writeFileSync,rmSync} from 'node:fs';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createHash} from 'node:crypto';

test('fails closed for partial local evidence and honors real failures with external blockers',()=>{
  assert.equal(joinOutcomes(['PASS','FAIL','BLOCKED']),'FAIL');
  assert.equal(joinOutcomes(['PASS','BLOCKED']),'BLOCKED');
  assert.equal(joinOutcomes(['PASS','NOT_RUN']),'NOT_RUN');
  assert.equal(joinOutcomes([]),'NOT_RUN');
  assert.throws(()=>joinOutcomes(['PASS','anything']));
  assert.deepEqual(trueChecks({checks:{a:true,b:false}},'a b c').map(x=>x.status),['PASS','FAIL','NOT_RUN']);
});
test('a reserved browser shortcut alone cannot qualify the interaction gate',()=>{
  const controllable={name:'key received on protected preview',status:'IMPLEMENTED_AND_VERIFIED'};
  const boundary={name:'noncancelable event',status:'BROWSER_RESERVED_OR_NOT_CANCELABLE'};
  assert.equal(interactionResult({id:'IG-08',status:'PASS',subcases:[controllable]}),'NOT_RUN');
  assert.equal(interactionResult({status:'PASS',subcases:[boundary]}),'NOT_RUN');
  assert.equal(interactionResult({status:'PASS',subcases:[controllable,boundary]}),'PASS');
  assert.equal(interactionResult({status:'PASS',subcases:[controllable,{status:'NOT_RUN'}]}),'NOT_RUN');
  assert.equal(interactionResult({status:'PASS',subcases:[controllable,{status:'FAILED'}]}),'FAIL');
});
test('promotion rejects wrong rehearsal mode, missing proof, stale identity and altered build log',t=>{
  const path=mkdtempSync(join(tmpdir(),'pf-local-rehearsal-'));t.after(()=>rmSync(path,{recursive:true,force:true}));
  const dir=join(path,'evidence/local15/rehearsal');mkdirSync(dir,{recursive:true});
  const identity={candidateSha256:'a'.repeat(64),distTreeSha256:'b'.repeat(64)};
  const q={runId:'example',identity,eligibleForRehearsal:true};
  const record={...identity,runId:q.runId,localProfile:'PF-LOCAL-1.0',passed:24,mode:'preview-rehearsal',branch:'test-rehearsal',commit:'c'.repeat(40),url:'https://example.invalid'};
  const seed=()=>{const log='PAPERFORMA_PAGES_BUILD '+JSON.stringify(record);writeFileSync(join(dir,'pages-build.log'),log);writeFileSync(join(dir,'pages-deployment.json'),JSON.stringify({url:record.url,environment:'preview',branch:record.branch,commit:record.commit,deploymentId:'test-only',buildStatus:'success',logSha256:createHash('sha256').update(log).digest('hex')}));};
  assert.throws(()=>verifyRehearsal(path,q,record.branch));seed();
  assert.equal(verifyRehearsal(path,q,record.branch).status,'PASS');
  assert.throws(()=>verifyRehearsal(path,q,'another-branch'));
  assert.throws(()=>verifyRehearsal(path,{...q,runId:'different'},record.branch));
  record.mode='preview';seed();assert.throws(()=>verifyRehearsal(path,q,record.branch));
  record.mode='preview-rehearsal';seed();writeFileSync(join(dir,'pages-build.log'),'different');assert.throws(()=>verifyRehearsal(path,q,record.branch));
});
