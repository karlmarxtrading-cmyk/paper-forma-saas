import assert from 'node:assert/strict';
import {cp,mkdir,mkdtemp,readFile,readdir,rename,rm,symlink,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import {findChromium} from '../../scripts/browser-path.mjs';
import {startServer} from '../../scripts/serve-dist.mjs';
import {writeOfflineRelease} from '../../scripts/offline/release.mjs';
import {install,switchRelease} from './lifecycle.mjs';
import {observeNetwork} from './network-observer.mjs';
import {identity,entryPath,sha,readJson,writeJson,verifiedPdf,isolatedNetwork} from './native-proof.mjs';

const dist=process.argv[2]||'dist',out=resolve(process.argv[3]||'evidence/local15/mixed-recovery');
const build=await identity(dist),root=await mkdtemp(join(tmpdir(),'pf-mixed-recovery-')),b=resolve(dist);
const port=Number(process.env.PF_MIXED_PORT||4611),base='http://127.0.0.1:'+port,host=join(root,'site');
const marker='PF-LOCAL-RECOVERY-82031',source='# Recoverable project\n\n'+marker+'\n\n| Item | Total |\n|---|---|\n| Local | 7538 |';
const report={...build,status:'RUNNING',started:new Date().toISOString(),origin:base,cases:[],checks:{},errors:[]};
const network={markers:[marker],targets:[],frames:[],requests:[],transports:[],serverRequests:[]};
await mkdir(out,{recursive:true});let server,phase,hostId;
const synthetic=!process.env.PF_OFFLINE_PREVIOUS_DIST;
const a=synthetic?join(root,'previous'):resolve(process.env.PF_OFFLINE_PREVIOUS_DIST);
if(synthetic){
  await cp(b,a,{recursive:true});const old=await entryPath(b),moved=old.replace(/\.js$/,'-previous.js');
  await rename(join(a,old),join(a,moved));await writeFile(join(a,moved),(await readFile(join(a,moved),'utf8'))+'\n/* prior local test release */\n');
  // Repoint Vite's back-references as well, so the historical fixture is a complete release on its own.
  for (const file of await readdir(join(a,'assets'))) {
    if (!file.endsWith('.js')) continue;
    const path=join(a,'assets',file),body=await readFile(path,'utf8');
    const name=old.split('/').at(-1),replacement=moved.split('/').at(-1);
    if(body.includes(name))await writeFile(path,body.replaceAll(name,replacement));
  }
  const html=await readFile(join(a,'index.html'),'utf8');await writeFile(join(a,'index.html'),html.replace(old,moved).replace('</head>','<meta name="pf-prior-release" content="true"></head>'));
  await writeOfflineRelease(a,'previous-test-installation');
}
const invA=await readJson(join(a,'offline-inventory.json')),invB=await readJson(join(b,'offline-inventory.json'));
const entryA=await entryPath(a);assert.notEqual(invA.id,invB.id);
report.releases={previous:invA.id,previousVersion:invA.version,current:invB.id,currentVersion:invB.version,syntheticPrevious:synthetic,entryA,entryB:await entryPath(b),previousWorkerSha256:sha(await readFile(join(a,'sw.js'))),currentWorkerSha256:sha(await readFile(join(b,'sw.js')))};
const stored=page=>page.evaluate(async()=>new Promise((done,fail)=>{
  const conn=indexedDB.open('paperforma2');
  conn.onerror=()=>fail(conn.error);conn.onsuccess=()=>{const db=conn.result,req=db.transaction('projects').objectStore('projects').getAll();
    req.onsuccess=()=>{db.close();done(req.result);};req.onerror=()=>{db.close();fail(req.error);};};
}));
async function active(page,which='active'){
  return page.evaluate(async which=>{
    const reg=await navigator.serviceWorker.getRegistration('/'),worker=reg?.[which];
    if(!worker)return null;
    return new Promise((ok,no)=>{const c=new MessageChannel(),t=setTimeout(()=>no(Error('worker verify timeout')),30000);
      c.port1.onmessage=e=>{clearTimeout(t);c.port1.close();ok(e.data);};worker.postMessage('pf-offline-verify',[c.port2]);});
  },which);
}
async function scenario(fault){
  const profile=join(root,'profile-'+fault);
  const browser=await puppeteer.launch({executablePath:findChromium(),userDataDir:profile,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  const observer=await observeNetwork(browser,network,()=>phase,false,true);
  const row={fault,checks:{},profile:'separate persistent Chromium profile',hostBStaysFrom:null};report.cases.push(row);
  let reopened;
  try {
    phase=fault+' install A';console.log(phase);hostId=invA.id;await switchRelease(host,a);const seed=await browser.newPage();await seed.goto(base);await install(seed);await seed.reload({waitUntil:'load'});await seed.goto(base+'/#/workspace');
    await seed.waitForFunction(()=>navigator.serviceWorker.controller && document.querySelector('#src-hash')?.textContent.includes('rev'));
    const beforeWorker=await active(seed);assert.ok(beforeWorker.ready&&beforeWorker.id===invA.id);
    await seed.$eval('#editor',(e,s)=>{e.value=s;e.dispatchEvent(new Event('input',{bubbles:true}));},source);
    await seed.$eval('#doc-title',field=>{field.value='Recovery proof 82031';field.dispatchEvent(new Event('change',{bubbles:true}));});
    await seed.click('#save-status');await seed.click('#opt-localsave');await seed.click('#dlg-projects button[value=ok]');
    await seed.waitForFunction(()=>document.querySelector('#save-status').dataset.state==='saved',{timeout:30000});
    const previous=(await stored(seed)).find(v=>v.source===source);assert.ok(previous);
    row.projectId=previous.projectId;row.beforeProjectSha256=sha(JSON.stringify(previous));row.sourceSha256=sha(source);
    phase=fault+' B permanent';console.log(phase);await switchRelease(host,b);hostId=invB.id;row.hostBStaysFrom=network.serverRequests.length;
    const asset=fault==='index'?'/index.html':entryA;const oldEntry=invA.entries.find(e=>e.path===asset);assert.ok(oldEntry);
    await seed.evaluate(async({id,path})=>{const cache=await caches.open('paperforma.offline.v1.'+id);if(!await cache.delete(path))throw Error('cached target was not present');},{id:invA.id,path:asset});
    const oldRepair=await active(seed);assert.equal(oldRepair.ready,false);
    const blocked=await browser.newPage();const responses=[];blocked.on('response',r=>responses.push(r));
    await blocked.goto(base+'/#/workspace',{waitUntil:'load'});await blocked.waitForFunction(()=>!document.querySelector('#src-hash')?.textContent.includes('rev'));
    const refused=responses.find(r=>r.fromServiceWorker()&&r.status()===503&&new URL(r.url()).pathname===(fault==='index'?'/':asset));assert.ok(refused,'A must refuse the absent or different B resource');
    console.log(fault,'refused old asset');row.refused={url:refused.url(),status:refused.status(),fromWorker:refused.fromServiceWorker(),responseSha256:sha(await refused.buffer()),expectedASha256:oldEntry.sha256,hostBSha256:invB.entries.find(e=>e.path===asset)?.sha256??null};row.checks.refusedMixedBytes=true;
    // Use a normal browser reload. The browser's service-worker update check bypasses the failed application shell.
    await blocked.reload({waitUntil:'load'});await blocked.waitForFunction(async()=>!!(await navigator.serviceWorker.getRegistration('/'))?.waiting,{timeout:45000,polling:200});
    console.log(fault,'new worker installed');const awaiting=await active(blocked,'waiting');assert.ok(awaiting.ready&&awaiting.id===invB.id);
    assert.equal((await active(blocked)).id,invA.id);await seed.close();await blocked.close();await delay(400);
    reopened=await browser.newPage();await reopened.bringToFront();await reopened.goto(base+'/#/workspace');await reopened.waitForFunction(()=>document.querySelector('#src-hash')?.textContent.includes('rev')&&navigator.serviceWorker.controller);
    const afterWorker=await active(reopened);assert.ok(afterWorker.ready&&afterWorker.id===invB.id);
    const cacheProof=await reopened.evaluate(async (release,entryPath)=>{
      const name='paperforma.offline.v1.'+release.id,cache=await caches.open(name),keys=await cache.keys();const rows=[];
      for(const entry of release.entries){
        const response=await cache.match(entry.path),bytes=await response.arrayBuffer();
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
        if(hash!==entry.sha256||bytes.byteLength!==entry.bytes)throw Error('cache byte mismatch: '+entry.path);
        rows.push({path:entry.path,sha256:hash,bytes:bytes.byteLength});
      }
      const state=await (await caches.match('/.paperforma/offline-state',{cacheName:'paperforma.offline.state.v1'})).json();
      const localInventory=await (await fetch('/offline-inventory.json')).json();
      const delivered=[];
      for(const path of ['/index.html',entryPath]){
        const response=await fetch(path),bytes=await response.arrayBuffer();
        const hash=Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',bytes)),v=>v.toString(16).padStart(2,'0')).join('');
        delivered.push({path,sha256:hash,bytes:bytes.byteLength,status:response.status});
      }
      return {keyCount:keys.length,rows,delivered,state,controlledInventory:localInventory.id,controller:navigator.serviceWorker.controller.scriptURL};
    },invB,report.releases.entryB);
    for(const response of cacheProof.delivered){
      const expected=invB.entries.find(e=>e.path===response.path);
      assert.ok(expected&&response.status===200&&response.bytes===expected.bytes&&response.sha256===expected.sha256);
    }
    assert.equal(cacheProof.keyCount,invB.entries.length);assert.equal(cacheProof.controlledInventory,invB.id);assert.equal(cacheProof.state.active,'paperforma.offline.v1.'+invB.id);
    assert.equal(cacheProof.state.previous,'paperforma.offline.v1.'+invA.id);row.cache=cacheProof;row.checks.verifiedBytes=true;
    const preserved=(await stored(reopened)).find(v=>v.projectId===previous.projectId);assert.ok(preserved);row.afterProjectSha256=sha(JSON.stringify(preserved));assert.equal(row.afterProjectSha256,row.beforeProjectSha256);
    // Open the named item in the real project list, including when another tab has a newer blank draft.
    await reopened.click('#save-status');await reopened.waitForFunction(name=>[...document.querySelectorAll('#proj-list li')].some(li=>li.querySelector('strong')?.textContent===name),{polling:100},previous.name);
    await reopened.evaluate(name=>[...document.querySelectorAll('#proj-list li')].find(li=>li.querySelector('strong')?.textContent===name).querySelector('button').click(),previous.name);
    await reopened.waitForFunction(s=>document.querySelector('#editor').value===s&&document.querySelector('#live-frame')?.contentDocument?.body.textContent.includes('7538'),{timeout:40000,polling:100},source);
    row.checks.projectStorageIntact=true;row.pdf=await verifiedPdf(browser,reopened,join(out,fault+'.pdf'),[marker,'7538']);row.checks.physicalPdf=true;
    row.checks.versionCoherence=network.serverRequests.slice(row.hostBStaysFrom).every(r=>r.release===invB.id);assert.ok(row.checks.versionCoherence);
    row.worker={before:beforeWorker,waiting:awaiting,after:afterWorker};row.pass=true;report.browser=await browser.version();
  } catch(error) {
    if(reopened)row.diagnostic=await reopened.evaluate(()=>({url:location.href,sourceLength:document.querySelector('#editor')?.value.length,sourceTail:document.querySelector('#editor')?.value.slice(-36),render:document.querySelector('#render-state')?.textContent,hash:document.querySelector('#src-hash')?.textContent,stale:document.querySelector('#stale-banner')?.textContent,preview:document.querySelector('#live-frame')?.contentDocument?.body.textContent.slice(-220),dialogs:[...document.querySelectorAll('dialog[open]')].map(d=>[d.id,d.textContent.slice(0,220)]),errors:[...document.querySelectorAll('[role=alert]')].map(n=>n.textContent.slice(0,180))})).catch(()=>null);
    throw error;
  } finally {await observer.close();await browser.close();}
}
try {
  await symlink(a,host,'dir');server=await startServer(host,port);server.on('request',(req,res)=>{const r={phase,release:hostId,path:req.url,method:req.method};network.serverRequests.push(r);res.on('finish',()=>{r.status=res.statusCode;});});
  for(const fault of ['index','entry']){try{await scenario(fault);}catch(e){report.errors.push({fault,message:String(e.stack)});}}
  for(const fault of ['index','entry'])report.checks[fault+'Recovers']=report.cases.some(r=>r.fault===fault&&r.pass);
  for(const k of ['versionCoherence','projectStorageIntact','verifiedBytes','physicalPdf'])report.checks[k]=report.cases.length===2&&report.cases.every(r=>r.checks[k]);
  report.checks.localOnly=isolatedNetwork(network,base);assert.ok(report.checks.localOnly);
  assert.deepEqual(await identity(dist),build);
} catch(e){report.errors.push({phase,error:String(e.stack)});}
finally{
  if(server)await new Promise(done=>{server.close(done);server.closeAllConnections();});
  report.status=Object.values(report.checks).every(Boolean)&&!report.errors.length?'PASS':'FAIL';report.finished=new Date().toISOString();
  await writeJson(join(out,'network.json'),network);report.networkSha256=sha(await readFile(join(out,'network.json')));await writeJson(join(out,'results.json'),report);await rm(root,{recursive:true,force:true});
  console.log('mixed-recovery',report.status,report.errors);process.exitCode=report.status==='PASS'?0:1;
}
