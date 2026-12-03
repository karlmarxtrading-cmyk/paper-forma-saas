import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, readFile, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { unzipSync, strFromU8 } from 'fflate';
import { launch, setSource } from '../e2e/lib.mjs';
import { candidateSha256, distTreeSha256 } from '../../scripts/fingerprint.mjs';

const folder='evidence/local15/storage';
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
const original=JSON.parse(await readFile('fixtures/local14/rc13-indexeddb.json','utf8'));
const manifest=JSON.parse(await readFile('dist.build-manifest.json','utf8'));
assert.equal(manifest.profile,'production');
assert.equal(manifest.candidateSha256,candidateSha256());
assert.equal(manifest.distTreeSha256,distTreeSha256());
const checks={legacyToken:false,readAndMigrate:false,committedSave:false,twoTabConflict:false,recoveryCopy:false,backup:false,restore:false,quota:false,sourceAfterFailure:false};
const result={...manifest,started:new Date().toISOString(),checks,metrics:{},procedure:'node tests/local14/storage.mjs'};
const work=await mkdtemp(join(tmpdir(),'pf14-storage-'));
const env=await launch({dir:'dist',port:Number(process.env.PF_STORAGE_PORT||4894)});
async function studio(ctx) {
  const p=await ctx.newPage();await p.setViewport({width:1440,height:900});
  await p.goto(env.base+'/studio/#/workspace');
  await p.waitForSelector('#editor',{visible:true});
  await p.waitForFunction(()=>/rev \d+/.test(document.querySelector('#src-hash')?.textContent||''));
  assert.equal(await p.evaluate(()=>typeof window.__pf),'undefined');
  return p;
}
async function records(page){
  return page.evaluate(()=>new Promise((resolve,reject)=>{
    const db=indexedDB.open('paperforma2');db.onerror=()=>reject(db.error);
    db.onsuccess=()=>{const req=db.result.transaction('projects').objectStore('projects').getAll();
      req.onsuccess=()=>{db.result.close();resolve(req.result)};req.onerror=()=>reject(req.error)};
  }));
}
async function opened(p,source) {
  await p.click('#save-status');await p.waitForSelector('#dlg-projects[open] #proj-list li button');
  await p.click('#proj-list li button');
  await p.waitForFunction(s=>document.querySelector('#editor').value===s,{},source);
}
async function saved(p,state) {
  await p.waitForFunction(want=>document.querySelector('#save-status').dataset.state===want,{timeout:25000,polling:70},state);
}
async function exportProject(p) {
  const pre=new Set(await readdir(work));await p.click('#src-menu-btn');await p.click('#src-menu [data-action=save-bundle]');
  for(let i=0;i<150;i++){
    const path=(await readdir(work)).find(n=>n.endsWith('.pfproj')&&!pre.has(n));
    if(path)return join(work,path);
    await new Promise(resolve=>setTimeout(resolve,100));
  }
  throw Error('Project file not downloaded');
}
try {
  result.browser=await env.browser.version();
  const context=await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:work}});
  const seed=await context.newPage();await seed.goto(env.base+'/404.html');
  await seed.evaluate(async record=>{
    const db=await new Promise((resolve,reject)=>{const o=indexedDB.open('paperforma2',1);o.onupgradeneeded=()=>{o.result.createObjectStore('projects',{keyPath:'projectId'});o.result.createObjectStore('tombstones');o.result.createObjectStore('brandkits',{keyPath:'id'})};o.onerror=()=>reject(o.error);o.onsuccess=()=>resolve(o.result)});
    await new Promise((resolve,reject)=>{const t=db.transaction('projects','readwrite');t.objectStore('projects').put(record);t.oncomplete=resolve;t.onerror=()=>reject(t.error)});db.close();localStorage.setItem('pf.store.enabled','1');
  },original);
  assert.equal((await records(seed))[0]._saveToken,original._saveToken);checks.legacyToken=true;
  const a=await studio(context);await opened(a,original.source);await saved(a,'saved');
  const migrated=(await records(a))[0];
  assert.equal(migrated.settings.allowExternalImages,false);assert.equal(migrated.source,original.source);
  assert.equal(migrated.projectId,original.projectId);assert.ok(migrated.revision>original.revision);assert.notEqual(migrated._saveToken,original._saveToken);
  checks.readAndMigrate=true;
  const b=await studio(context);await opened(b,migrated.source);await saved(b,'saved');
  const sourceA=original.source+'\nEDIT_A',sourceB=original.source+'\nEDIT_B';
  await setSource(a,sourceA);await saved(a,'saved');assert.equal((await records(a))[0].source,sourceA);checks.committedSave=true;
  await setSource(b,sourceB);await saved(b,'conflict');checks.twoTabConflict=true;
  const all=await records(b);assert.equal(all.find(r=>r.projectId===original.projectId)?.source,sourceA);
  const copy=all.find(r=>r.projectId.startsWith('recovery-'));assert.equal(copy?.source,sourceB);checks.recoveryCopy=true;
  const bundle=await exportProject(b);const bytes=await readFile(bundle);const files=unzipSync(bytes);
  assert.equal(strFromU8(files['source.md']),sourceB);checks.backup=true;
  const fresh=await env.browser.createBrowserContext({downloadBehavior:{policy:'allow',downloadPath:work}});const c=await studio(fresh);
  await (await c.$('#file-open')).uploadFile(bundle);await c.waitForFunction(s=>document.querySelector('#editor').value===s,{},sourceB);checks.restore=true;
  await rename(bundle,join(work,'validated-first-backup.zip'));
  const cdp=await c.createCDPSession();await cdp.send('Storage.overrideQuotaForOrigin',{origin:env.base,quotaSize:2048});
  const long=sourceB+'\n\n'+'Tetap lokal. '.repeat(20000);
  await setSource(c,long);await c.click('#save-status');await c.waitForSelector('#dlg-projects[open]');await c.click('#opt-localsave');
  await saved(c,'quota');checks.quota=true;await c.keyboard.press('Escape');
  const recovered=await exportProject(c);const recoveredFiles=unzipSync(await readFile(recovered));
  assert.equal(strFromU8(recoveredFiles['source.md']),long);assert.equal(await c.$eval('#editor',ed=>ed.value),long);
  checks.sourceAfterFailure=true;
  result.metrics={rc13Revision:original.revision,migratedRevision:migrated.revision,storedRecords:all.length,backupSha256:digest(bytes),restoredSourceSha256:digest(sourceB),quotaRecoverySourceSha256:digest(long),quotaBytes:2048};
  await fresh.close();await context.close();
} catch(error) {result.error=String(error.stack||error);console.error(result.error);process.exitCode=1}
finally{
  await env.close();await rm(work,{recursive:true,force:true});result.status=Object.values(checks).every(Boolean)?'PASS':'FAIL';
  result.finished=new Date().toISOString();await mkdir(folder,{recursive:true});await writeFile(folder+'/results.json',JSON.stringify(result,null,2)+'\n');
  console.log(result.status,checks);
}
