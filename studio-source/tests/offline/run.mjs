import assert from 'node:assert/strict';
import {mkdtemp,mkdir,readFile,writeFile,rm,symlink,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve,relative} from 'node:path';
import {createHash} from 'node:crypto';
import puppeteer from 'puppeteer-core';
import {startServer} from '../../scripts/serve-dist.mjs';
import {findChromium} from '../../scripts/browser-path.mjs';
import {candidateSha256,treeHash} from '../../scripts/fingerprint.mjs';
import {observeNetwork} from './network-observer.mjs';
import {exerciseDocument,legacyOnline,markers} from './workflow.mjs';
import {lifecycle,install} from './lifecycle.mjs';

const dir=resolve(process.argv[2]||'dist'), out=resolve(process.argv[3]||'evidence/local15/offline');
const root=await mkdtemp(join(tmpdir(),'pf-offline-native-'));
const profile=join(root,'browser-profile'),webRoot=join(root,'web'),port=Number(process.env.PF_OFFLINE_PORT||4582),origin='http://127.0.0.1:'+port,base=origin+'/studio';
await mkdir(out,{recursive:true});await symlink(dir,webRoot,'dir');
const inventory=JSON.parse(await readFile(join(dir,'offline-inventory.json'),'utf8'));
const sha=data=>createHash('sha256').update(data).digest('hex');
const capture={markers,targets:[],requests:[],frames:[],transports:[],serverRequests:[]};
const names=['inventoryHashes','installVerified','offlineReload','coldRestart','firstVisitOffline','localImport','edit','templateAndFonts','math','mermaid','pagination','htmlExport','zipExport','publicationExport','enhancedPublication','book','projectSaveRestore','pdfOutput','networkAllowlist','noProjectEgress','allTargetsObserved','failedInstallAtomic','updateWaits','rollback','cacheRepair','quota','storageDenied'];
const report={candidateSha256:candidateSha256(),distTreeSha256:treeHash([relative(process.cwd(),dir)],resolve('.')).sha256,profile:'production',releaseId:inventory.id,version:inventory.version,inventory:{files:inventory.entries.length,bytes:inventory.entries.reduce((n,x)=>n+x.bytes,0)},checks:Object.fromEntries(names.map(n=>[n,false])),details:{},errors:[],status:'RUNNING',started:new Date().toISOString()};
let phaseName='online install',browser,observer,server;
const phase=name=>{phaseName=name;console.log('Phase',name);};
async function save(final=false){
  const raw=JSON.stringify(capture,null,2)+'\n';await writeFile(join(out,'network.json'),raw);
  if(final){
    await writeFile(join(out,'inventory.json'),await readFile(join(dir,'offline-inventory.json')));
    report.support=[];
    for(const file of ['network.json','inventory.json','offline-synthetic.pdf','synthetic-book.pdf','online-control/offline-synthetic.pdf','online-control/synthetic-book.pdf']){
      try {const path=join(out,file);report.support.push({path:relative(process.cwd(),path).split('\\').join('/'),sha256:sha(await readFile(path))});}
      catch(error){if(error.code!=='ENOENT')throw error;}
    }
  }
  await writeFile(join(out,'results.json'),JSON.stringify(report,null,2)+'\n');
}
async function serve(){
  server=await startServer(webRoot,port);
  server.prependListener('request',req=>{const row={phase:phaseName,method:req.method,url:req.url,bytes:0,hasCookie:Boolean(req.headers.cookie),markerInHeaders:markers.some(m=>JSON.stringify(req.headers).includes(m))};capture.serverRequests.push(row);let body='';req.on('data',chunk=>{row.bytes+=chunk.length;body+=chunk.toString();});req.on('end',()=>{row.markerInBody=markers.some(s=>body.includes(s));});});
}
async function stopServer(){ if(server){const old=server;server=undefined;await new Promise(r=>{old.close(r);old.closeAllConnections();});} }
async function launch(userDataDir,blocked=false){
  browser=await puppeteer.launch({executablePath:findChromium(),userDataDir,headless:true,args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-application-cache','--no-first-run','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',...(blocked?['--proxy-server=http://127.0.0.1:1']:[])]});
  report.browser=await browser.version();observer=await observeNetwork(browser,capture,()=>phaseName,blocked);
  return browser;
}
async function shutdown(){if(observer){await observer.close();observer=undefined;}if(browser){await browser.close();browser=undefined;}}
async function checkReady(page){await page.waitForFunction(()=>document.querySelector('[data-offline-panel]')?.dataset.offlineState==='ready'&&!!navigator.serviceWorker.controller,{timeout:45000});}
try{
  if(dir===resolve('dist')){
    const manifest=JSON.parse(await readFile('dist.build-manifest.json','utf8'));
    assert.equal(manifest.profile,'production');assert.equal(manifest.candidateSha256,report.candidateSha256);assert.equal(manifest.distTreeSha256,report.distTreeSha256);
  }
  const inventoryPaths=inventory.entries.map(e=>e.path).sort();
  const emitted=await readdir(dir,{recursive:true,withFileTypes:true});
  const runtimeFiles=emitted.filter(f=>f.isFile()).map(f=>'/'+relative(dir,join(f.parentPath,f.name)).split('\\').join('/')).filter(f=>!['/_headers','/sw.js','/offline-inventory.json'].includes(f)&&!f.endsWith('.map')).sort();
  assert.deepEqual(inventoryPaths,runtimeFiles.map(path=>'/studio'+path));
  for(const entry of inventory.entries){const bytes=await readFile(join(dir,entry.path.slice(8)));assert.equal(bytes.length,entry.bytes);assert.equal(sha(bytes),entry.sha256);}
  for(const name of ['/index.html','/print.html','/src/render/mermaid-frame.html'])assert.ok(inventory.entries.some(x=>x.path==='/studio'+name));
  assert.ok(inventory.entries.some(x=>x.path.includes('engine.worker-'))&&inventory.entries.some(x=>x.path.endsWith('.woff2')));
  report.checks.inventoryHashes=true;
  await serve();await launch(profile);phase('online legacy import');await legacyOnline(browser,base,report);phase('online install');let page=await browser.newPage();await page.goto(base+'/');
  assert.ok(['ready','reopen'].includes(await install(page)));report.checks.installVerified=true;
  const firstPid=browser.process().pid;
  const inspector=await page.createCDPSession();await inspector.send('Network.clearBrowserCache');
  await page.setOfflineMode(true);await stopServer();phase('offline reload');await page.reload({waitUntil:'load'});await checkReady(page);report.checks.offlineReload=true;
  await shutdown();
  phase('first visit offline');await launch(join(root,'empty-profile'),true);page=await browser.newPage();
  let coldError='';try{await page.goto(base+'/',{timeout:12000});}catch(error){coldError=String(error.message);}
  assert.ok(coldError && !await page.$('#editor'));report.details.firstVisit={originServerStopped:true,error:coldError};report.checks.firstVisitOffline=true;await shutdown();
  phase('offline restart');await launch(profile,true);page=await browser.newPage();await page.goto(base+'/#/workspace',{waitUntil:'load'});await checkReady(page);
  assert.notEqual(firstPid,browser.process().pid);report.details.restart={priorPid:firstPid,newPid:browser.process().pid,sameProfile:true,clearedHttpCacheBeforeShutdown:true,originServerStopped:true,networkEmulation:'Offline where the target supports emulation; per-target results are in network.json. Origin listener stopped for every target.',proxy:'unavailable loopback proxy for nonlocal hosts'};
  report.checks.coldRestart=true;
  try{await exerciseDocument({browser,page,root,out,report,phase});}catch(error){report.errors.push({phase:phaseName,error:String(error.stack)});console.error(error); } await save();
  await shutdown();
  phase('online uninstalled document');await serve();await launch(join(root,'online-control'));
  const onlineRoot=join(root,'online');const onlineOutput=join(out,'online-control');await mkdir(onlineRoot,{recursive:true});await mkdir(onlineOutput,{recursive:true});
  const control={checks:{},details:{}};const online=await browser.newPage();await online.goto(base+'/#/workspace');
  assert.equal(await online.evaluate(async()=>!!(await navigator.serviceWorker.getRegistration('/studio/'))),false);
  try {await exerciseDocument({browser,page:online,root:onlineRoot,out:onlineOutput,report:control,phase:()=>phase('online uninstalled document')});}
  catch(error){report.errors.push({phase:phaseName,error:String(error.stack)});console.error(error);}
  report.details.onlineWithoutInstallation=control;await shutdown();
  phase('online recovery');await launch(profile);
  try{await lifecycle({browser,dir,root,webRoot,base,inventory,report,phase});}catch(error){report.errors.push({phase:phaseName,error:String(error.stack)});console.error(error);}
} catch(error){report.errors.push({phase:phaseName,error:String(error.stack)});console.error(error);}
finally{
  await shutdown();await stopServer();
  const allowed=new Set([...inventory.entries.map(e=>e.path),'/studio/','/studio/sw.js','/studio/offline-inventory.json',...inventory.entries.filter(e=>e.path.endsWith('.html')).map(e=>e.path.slice(0,-5))]);
  const validQuery=u=>!u.search||(['/studio/print.html','/studio/src/render/mermaid-frame.html'].includes(u.pathname)&&u.search==='?release='+encodeURIComponent(inventory.version));
  const bad=capture.requests.filter(r=>/^https?:/.test(r.url)).filter(r=>{const u=new URL(r.url);return u.origin!==origin||!validQuery(u)||!allowed.has(u.pathname)||!['GET','HEAD'].includes(r.method)||r.hasBody;});
  const badServer=capture.serverRequests.filter(r=>!['GET','HEAD'].includes(r.method)||r.bytes||!validQuery(new URL(r.url,origin))||!allowed.has(new URL(r.url,origin).pathname));
  const offlineRows=capture.requests.filter(r=>r.phase==='offline document');
  const activeTargets=new Set(capture.targets.filter(t=>t.networkEnabled).map(t=>t.type));
  const uncovered=capture.targets.filter(t=>['page','iframe','worker','service_worker'].includes(t.type)&&!t.networkEnabled);
  const onlineRows=capture.requests.filter(r=>r.phase==='online uninstalled document'&&/^https?:/.test(r.url));
  report.details.network={observation:'All discovered CDP page/frame/worker targets and static origin server request log; separately classified browser-managed sw.js update checks. Server stopped during restart and all document operations.',raw:'network.json',requests:capture.requests.length,serverRequests:capture.serverRequests.length,unexpected:bad,unexpectedTransports:capture.transports,unexpectedServer:badServer,types:[...activeTargets],uncoveredTargets:uncovered,onlineUninstalledRequests:onlineRows.length,offlineFromServiceWorker:offlineRows.filter(r=>r.fromWorker).length,offlineFrames:[...new Set(capture.frames.filter(f=>f.phase==='offline document').map(x=>x.url).filter(x=>x.startsWith(base)))]};
  const usedBefore=new Set(capture.requests.filter(r=>r.phase==='online install'&&r.target!=='service_worker').map(r=>r.url));
  const firstUsed=offlineRows.filter(r=>r.target!=='service_worker'&&/^https?:/.test(r.url)&&!usedBefore.has(r.url)).map(r=>new URL(r.url).pathname);
  report.details.network.coldFeatureFonts=[...new Set(firstUsed.filter(f=>f.endsWith('.woff2')))].sort();
  report.details.network.coldFeatureScripts=[...new Set(firstUsed.filter(f=>f.endsWith('.js')))].sort();
  report.details.network.staticWorkerUpdateRequests=capture.serverRequests.filter(r=>r.url==='/studio/sw.js').length;
  report.checks.templateAndFonts=report.checks.templateAndFonts&&report.details.network.coldFeatureFonts.length>0;
  report.checks.networkAllowlist=!!capture.requests.length&&!bad.length&&!badServer.length&&!capture.transports.length;
  report.checks.noProjectEgress=report.details.legacyNetwork?.originalConsent===true&&report.details.onlineWithoutInstallation?.checks?.projectSaveRestore===true&&onlineRows.length>0&&report.checks.coldRestart&&offlineRows.length>0&& !capture.requests.some(r=>r.markerInBody||r.markerInHeaders||r.markerInHttpUrl) && !capture.serverRequests.some(r=>r.markerInBody||r.markerInHeaders||markers.some(m=>r.url.includes(m)));
  report.checks.allTargetsObserved=!uncovered.length&&['page','worker','service_worker'].every(t=>activeTargets.has(t))&&['/print.html','/src/render/mermaid-frame.html'].every(path=>capture.frames.some(f=>f.phase==='offline document'&&f.url.split('?')[0]===base+path));
  report.status=Object.values(report.checks).every(Boolean)&&!report.errors.length?'PASS':'FAIL';report.finished=new Date().toISOString();if(dir===resolve('dist')&&(candidateSha256()!==report.candidateSha256||treeHash(['dist']).sha256!==report.distTreeSha256)){report.status='FAIL';report.errors.push({phase:'identity',error:'Candidate or build changed during observation'});}await save(true);
  if(!process.env.PF_KEEP_OFFLINE_TEST)await rm(root,{recursive:true,force:true});
  console.log(relative(process.cwd(),out),report.status,Object.entries(report.checks).filter(([,v])=>!v).map(([k])=>k));process.exitCode=report.status==='PASS'?0:1;
}
