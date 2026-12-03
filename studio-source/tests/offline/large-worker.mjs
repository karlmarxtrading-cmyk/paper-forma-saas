// Test the source parser started by the running engine, including a real
// second browser process with the installation's static origin disconnected.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,relative,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import {zipSync,strToU8} from 'fflate';
import {findChromium} from '../../scripts/browser-path.mjs';
import {startServer} from '../../scripts/serve-dist.mjs';
import {candidateSha256,treeHash} from '../../scripts/fingerprint.mjs';
import {install} from './lifecycle.mjs';
import {observeNetwork} from './network-observer.mjs';

const dir=resolve(process.argv[2]||'dist'),out=resolve(process.argv[3]||'evidence/local15/offline-large');
const root=await mkdtemp(join(tmpdir(),'paperforma-offline-large-')),profile=join(root,'profile');
const port=Number(process.env.PF_OFFLINE_LARGE_PORT||4594),base='http://127.0.0.1:'+port;
const inventory=JSON.parse(await readFile(join(dir,'offline-inventory.json'),'utf8'));
const engine=inventory.entries.find(x=>/\/engine\.worker-[^/]+\.js$/.test(x.path));assert.ok(engine);
const sha=data=>createHash('sha256').update(data).digest('hex');
const markers=['PFLOCAL-LARGE-TITLE-1087','PFLOCAL-LARGE-OPEN-2719','PFLOCAL-LARGE-MIDDLE-3691','PFLOCAL-LARGE-CLOSE-4799','PFLOCAL-LARGE-ASSET-5021'];
const code='\n\treturn 801;  \n\n',formula='y^2+71',lastCell='Tile 8701';
const paragraphs=Array.from({length:180},(_,i)=>'Text '+String(i).padStart(3,'0')+': '+('Ordinary local manuscript text for proofreading, sorting and measuring the original paragraphs. '.repeat(8)).trimEnd());
const source=['# '+markers[0],markers[1],...paragraphs.slice(0,90),markers[2],'$'+formula+'$',
  '| Fixture | Value |\n|---|---|\n| Sample | '+lastCell+' |','```text\n'+code+'\n```',
  '!['+markers[4]+']('+markers[4]+'.png)',...paragraphs.slice(90),markers[3]].join('\n\n');
assert.ok(source.length>100000);
const png=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ncgAAAABJRU5ErkJggg==','base64');
const manuscript=join(root,'fixture.zip');await writeFile(manuscript,zipSync({'document.md':strToU8(source),[markers[4]+'.png']:png}));
const candidateId=candidateSha256(),distId=treeHash([relative(process.cwd(),dir)],resolve('.')).sha256;
const capture={markers,targets:[],requests:[],frames:[],transports:[],serverRequests:[]};
const report={candidateSha256:candidateId,distTreeSha256:distId,status:'RUNNING',command:'node tests/offline/large-worker.mjs',releaseId:inventory.id,
  started:new Date().toISOString(),checks:{},details:{sourceChars:source.length,sourceSha256:sha(source),paragraphs:paragraphs.length,engineAsset:engine},errors:[]};
await mkdir(out,{recursive:true});
let server,browser,observer,phase='installation';
function verify(key,actual){report.checks[key]=!!actual;assert.ok(actual,key);}
async function launch(blocked){
  browser=await puppeteer.launch({executablePath:findChromium(),userDataDir:profile,headless:true,
    args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--disable-application-cache','--no-first-run',
      '--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1',...(blocked?['--proxy-server=http://127.0.0.1:1']:[])]});
  observer=await observeNetwork(browser,capture,()=>phase,blocked,true);report.browser=await browser.version();
}
async function closeBrowser(){
  if(observer){await observer.close();observer=undefined;}
  if(browser){await browser.close();browser=undefined;}
}
async function stopOrigin(){
  if(server){const active=server;server=undefined;await new Promise(done=>{active.close(done);active.closeAllConnections();});}
}
async function startWorkspace(mode){
  const page=await browser.newPage();await page.setViewport({width:1440,height:960});
  await page.goto(base+'/#/workspace',{waitUntil:'load'});
  await page.waitForFunction(()=>document.querySelector('[data-offline-panel]')?.dataset.offlineState==='ready'&&!!navigator.serviceWorker.controller,{timeout:60000});
  // Prime only the primary, reusable engine with a short, unrelated public input.
  await page.$eval('#editor',e=>{e.value='# Warm local engine';e.dispatchEvent(new Event('input',{bubbles:true}));});
  await page.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article h1')?.textContent==='Warm local engine',{timeout:60000});
  const parent=page.workers().find(w=>new URL(w.url()).pathname===engine.path);
  assert.ok(parent,'main Dedicated Worker must be active before import');
  const hardware=await parent.evaluate(()=>navigator.hardwareConcurrency);
  verify(mode+'HasParallelCapableDevice',hardware>=3);
  await parent.evaluate(({mode,markers,code,formula,lastCell})=>{
    const original=globalThis.Worker;
    const rows=[];
    globalThis.offlineWorkerProof={rows,hardware:navigator.hardwareConcurrency};
    // A transparent wrapper observes the parent/child protocol. For the serial
    // branch only, reject creation of this named child. No replies are mocked.
    globalThis.Worker=new Proxy(original,{construct(target,args,newTarget){
      const [url,options]=args;
      if(options?.name!=='paperforma-source-model')return Reflect.construct(target,args,newTarget);
      const row={requestedUrl:String(url),type:options.type,request:false,started:false,result:false,blocked:mode==='serial'};
      rows.push(row);
      if(mode==='serial')throw new DOMException('Controlled local child construction failure','NotSupportedError');
      const w=Reflect.construct(target,args,newTarget),send=w.postMessage;
      w.postMessage=function(m,...rest){
        if(m?.type==='source-model'){
          row.request=true;row.sourceLength=m.input.source.length;row.inputMarkers=markers.map(t=>m.input.source.includes(t));
        }
        return send.call(this,m,...rest);
      };
      w.addEventListener('message',e=>{
        if(e.data?.kind==='started')row.started=true;
        if(e.data?.kind!=='result')return;
        const expected=e.data.value.expected.blocks;
        row.result=true;row.blockCount=expected.length;row.assetComplete=e.data.value.assets.complete;
        row.resolvedAssets=e.data.value.assets.resolved.length;
        row.markers=markers.slice(0,4).map(t=>expected.findIndex(b=>b.text.includes(t)));
        row.code=expected.some(b=>b.kind==='code'&&b.code===code);
        row.formula=expected.some(b=>b.math?.includes(formula));
        row.table=expected.some(b=>b.cells?.flat().includes(lastCell));
        row.image=expected.some(b=>b.images?.some(path=>path.includes(markers[4])));
      });
      return w;
    }});
  },{mode,markers,code,formula,lastCell});
  // The existing source opens a replace/import dialog; open the real file
  // and choose the UI's explicit replacement when needed.
  await (await page.$('#file-open')).uploadFile(manuscript);
  await page.waitForSelector('#dlg-confirm[open] #zip-pick',{timeout:30000});
  await page.select('#zip-pick','0');await page.click('#dlg-confirm button[value=ok]');
  await page.waitForFunction(t=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes(t),{timeout:120000,polling:150},markers[3]);
  const input=await page.$eval('#editor',e=>e.value);verify(mode+'ExactSource',input===source);
  const actual=await page.evaluate(async({markers,code,formula,lastCell})=>{
    const d=document.querySelector('#live-frame').contentDocument,a=d.querySelector('article');
    await Promise.all([...a.querySelectorAll('img')].map(i=>i.decode()));
    return {paragraphs:[...a.querySelectorAll('p')].map(x=>x.textContent).filter(s=>/^Text \d{3}:/.test(s)),
      markers:markers.slice(0,4).map(t=>a.textContent.indexOf(t)),code:[...a.querySelectorAll('pre')].some(e=>e.textContent===code),
      formula:[...a.querySelectorAll('.pf-math annotation')].some(e=>e.textContent===formula),
      table:[...a.querySelectorAll('td')].some(e=>e.textContent===lastCell),
      image:[...a.querySelectorAll('img')].some(e=>e.alt===markers[4]&&e.naturalWidth===1)};
  },{markers,code,formula,lastCell});
  assert.deepEqual(actual.paragraphs,paragraphs);
  verify(mode+'DeliveredIndependentContent',actual.code&&actual.formula&&actual.table&&actual.image&&actual.markers.every((v,i,arr)=>v>=0&&(!i||v>arr[i-1])));
  const {rows}=await parent.evaluate(()=>globalThis.offlineWorkerProof);const seen=rows.at(-1);
  assert.ok(seen&&new URL(seen.requestedUrl).pathname===engine.path&&seen.type==='module');
  if(mode==='parallel'){
    verify('nestedSourceModelFromRealWorker',seen.request&&seen.started&&seen.result&&!seen.blocked&&seen.sourceLength===source.length&&seen.inputMarkers.every(Boolean));
    verify('sourceModelMatchesIndependentFixture',seen.code&&seen.formula&&seen.table&&seen.image&&seen.assetComplete&&seen.resolvedAssets===1&&seen.markers.every((n,i,a)=>n>=0&&(!i||n>a[i-1])));
  }else verify('realSerialFallback',seen.blocked&&!seen.started&&!seen.result);
  const summary={...actual,paragraphsSha256:sha(JSON.stringify(actual.paragraphs)),paragraphCount:actual.paragraphs.length};
  delete summary.paragraphs;
  report.details[mode]={hardwareConcurrency:hardware,rows,snapshot:summary};
  if(mode==='parallel'){
    const downloads=join(root,'downloads');await mkdir(downloads);
    const controller=await browser.target().createCDPSession();
    await controller.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
    await page.click('.ws-actions [data-action=publish]');await page.click('input[name=pub-kind][value=html-standalone]');
    if(await page.$('#pub-ack'))await page.click('#pub-ack');
    await page.waitForFunction(()=>!document.querySelector('#pub-go').disabled);await page.click('#pub-go');
    await page.waitForSelector('#publish-result:not([hidden])',{timeout:120000});
    if(await page.$('#pub-review-ack')){await page.click('#pub-review-ack');await page.click('#publish-result .btn-primary');}
    await page.waitForSelector('#publish-result.banner-ok',{timeout:120000});
    let saved;
    for(let i=0;i<100&&!saved;i++){saved=(await readdir(downloads)).find(n=>n.endsWith('.html'));if(!saved)await delay(100);}
    assert.ok(saved,'actual standalone download');
    const bytes=await readFile(join(downloads,saved));
    const publication=await page.evaluate(({html,markers})=>{
      const a=new DOMParser().parseFromString(html,'text/html').querySelector('article');
      return {paragraphs:[...a.querySelectorAll('p')].map(n=>n.textContent).filter(x=>/^Text \d{3}:/.test(x)),
        markers:markers.slice(0,4).map(m=>a.textContent.indexOf(m)),code:a.querySelector('pre')?.textContent,
        tex:a.querySelector('.pf-math annotation')?.textContent,cells:[...a.querySelectorAll('td')].map(n=>n.textContent),
        image:a.querySelector('img')?.getAttribute('src')};
    },{html:bytes.toString('utf8'),markers});
    assert.deepEqual(publication.paragraphs,paragraphs);
    verify('offlineStandaloneExport',publication.code===code&&publication.tex===formula&&publication.cells.includes(lastCell)&&
      publication.markers.every((n,i,a)=>n>=0&&(!i||n>a[i-1]))&&publication.image==='data:image/png;base64,'+png.toString('base64'));
    await writeFile(join(out,'offline-large.html'),bytes);
    report.details.export={file:'offline-large.html',sha256:sha(bytes),bytes:bytes.length,paragraphCount:publication.paragraphs.length};
  }
  await page.close();
}
try{
  if(dir===resolve('dist')){
    const manifest=JSON.parse(await readFile('dist.build-manifest.json','utf8'));
    verify('productionIdentity',manifest.profile==='production'&&manifest.candidateSha256===candidateId&&manifest.distTreeSha256===distId);
  }
  server=await startServer(dir,port);server.prependListener('request',req=>{
    const row={url:req.url,method:req.method,bodyBytes:0,markerInHeaders:markers.some(m=>JSON.stringify(req.headers).includes(m))};capture.serverRequests.push(row);
    req.on('data',b=>{row.bodyBytes+=b.length;});
  });
  await launch(false);const initialPid=browser.process().pid,p=await browser.newPage();
  await p.goto(base);verify('installationComplete',['ready','reopen'].includes(await install(p)));
  const c=await p.createCDPSession();await c.send('Network.clearBrowserCache');
  await closeBrowser();await stopOrigin();
  let refused=false;try{await fetch(base);}catch(e){refused=e.cause?.code==='ECONNREFUSED';}
  verify('originStopped',refused);
  phase='offline restart';await launch(true);
  report.details.restart={firstPid:initialPid,secondPid:browser.process().pid,sameProfile:true,httpCacheCleared:true,originPort:port};
  verify('freshInstalledProcess',initialPid!==browser.process().pid);
  for(const mode of ['parallel','serial']){phase='offline '+mode;await startWorkspace(mode);}
  verify('equivalentOutputs',JSON.stringify(report.details.parallel.snapshot)===JSON.stringify(report.details.serial.snapshot));
  await delay(100);
} catch(e) {report.errors.push({phase,message:e.message,stack:e.stack});console.error(phase,e);}
finally{
  await closeBrowser();await stopOrigin();
  const allow=new Set(['/','/sw.js','/offline-inventory.json',...inventory.entries.map(e=>e.path)]);
  const bad=capture.requests.filter(r=>{
    if(r.markerInBody||r.markerInHttpUrl||r.markerInHeaders)return true;
    if(!/^https?:/.test(r.url))return !/^(?:blob|data|about):/.test(r.url);
    const u=new URL(r.url);return u.origin!==base||u.search||!allow.has(u.pathname)||r.hasBody||!['GET','HEAD'].includes(r.method);
  });
  const nested=capture.targets.filter(t=>t.type==='worker'&&t.networkEnabled&&t.phase==='offline parallel'&&capture.targets.some(parent=>parent.id===t.parentTargetId&&parent.type==='worker'&&parent.networkEnabled));
  const offline=capture.requests.filter(r=>r.phase.startsWith('offline'));
  report.checks.nestedNetworkTargetObserved=nested.some(t=>t.url===base+engine.path);
  report.checks.offlineStaticResponse=offline.some(r=>r.fromWorker&&r.status===200);
  const endpointsClean=!bad.length&&!capture.transports.length&&!capture.serverRequests.some(r=>r.bodyBytes||r.markerInHeaders||!['GET','HEAD'].includes(r.method)||!allow.has(r.url));
  report.checks.networkAllowlist=!!offline.length&&endpointsClean;
  const relevant=capture.targets.filter(t=>t.phase.startsWith('offline')&&['page','iframe','worker','service_worker'].includes(t.type));
  const uncovered=relevant.filter(t=>!t.networkEnabled);
  report.checks.observedDocumentTargets=['page','worker','service_worker'].every(type=>relevant.some(t=>t.type===type&&t.networkEnabled))&&!uncovered.length;
  report.checks.noProjectEgress=report.checks.originStopped===true&&report.checks.networkAllowlist&&report.checks.observedDocumentTargets&&report.checks.nestedNetworkTargetObserved;
  const raw=JSON.stringify(capture,null,2)+'\n';await writeFile(join(out,'network.json'),raw);
  report.details.network={requests:capture.requests.length,offline:offline.length,unexpected:bad,transports:capture.transports,nestedTargets:nested,uncoveredTargets:uncovered,rawSha256:sha(raw)};
  if(dir===resolve('dist'))report.checks.unchangedBuild=candidateSha256()===candidateId&&treeHash(['dist']).sha256===distId;
  report.status=!report.errors.length&&Object.values(report.checks).every(Boolean)?'PASS':'FAIL';report.finished=new Date().toISOString();
  await writeFile(join(out,'results.json'),JSON.stringify(report,null,2)+'\n');await rm(root,{recursive:true,force:true});
  console.log(report.status,report.checks);if(report.status!=='PASS')process.exitCode=1;
}
