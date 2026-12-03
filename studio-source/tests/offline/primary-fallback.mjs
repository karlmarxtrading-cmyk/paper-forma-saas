import assert from 'node:assert/strict';
import {execFileSync} from 'node:child_process';
import {cp,mkdir,mkdtemp,rename,rm,readFile,readdir,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import {findChromium} from '../../scripts/browser-path.mjs';
import {startServer} from '../../scripts/serve-dist.mjs';
import {generateStress} from '../../scripts/generate-stress.mjs';
import {observeNetwork} from './network-observer.mjs';
import {identity,readJson,sha,verifiedPdf,isolatedNetwork,writeJson} from './native-proof.mjs';

const sizeFlag=process.argv.find(arg=>arg.startsWith('--sections='));
const sections=sizeFlag?Number(sizeFlag.slice(11)):process.argv.includes('--extended-590')?590:28;
assert.ok([6,28,30,59,118,295,590].includes(sections),'Unsupported documented fixture size');
const extended=process.argv.includes('--extended-590');
assert.ok(!extended || sections===590,'Extended receipt is reserved for 590 sections');
const args=process.argv.slice(2).filter(arg=>arg!=='--extended-590'&&arg!==sizeFlag);
const dist=args[0]||'dist',out=resolve(args[1]||('evidence/local15/primary-fallback'+(sections===28?'':'-'+sections+(extended?'':'-qualified')))),build=await identity(dist);
const deadline=sections>=295?300000:90000;
const root=await mkdtemp(join(tmpdir(),'pf-primary-fallback-')),site=join(root,'static'),downloads=join(root,'downloads');
const port=Number(process.env.PF_FALLBACK_PORT||4612),base='http://127.0.0.1:'+port;
const inventory=await readJson(join(dist,'offline-inventory.json')),engine=inventory.entries.find(e=>/\/engine\.worker-[^/]+\.js$/.test(e.path));
assert.ok(engine);const stale='PF-FALLBACK-SUPERSEDED-4201',last='PF-FALLBACK-CURRENT-8216';
const manuscript=generateStress(sections),initial=manuscript+'\n\n'+stale,source=manuscript+'\n\n'+last;
const sourceLines=manuscript.split('\n');
const expected={paragraphs:sourceLines.filter(s=>s.startsWith('Paragraf ')).map(s=>s.trimEnd()),cells:sourceLines.filter(s=>/^\| S\d+R\d+ /.test(s)).map(s=>s.split('|').slice(1,-1).map(x=>x.trim())),headings:sourceLines.filter(s=>s.startsWith('## ')).map(s=>s.slice(3))};
const capture={markers:[last,stale],targets:[],requests:[],frames:[],transports:[],serverRequests:[]};
const report={...build,status:'RUNNING',origin:base,started:new Date().toISOString(),releaseId:inventory.id,checks:{},errors:[],
  tested:{sections,characters:source.length,bytes:Buffer.byteLength(source),sourceSha256:sha(source),engine,maximumEventLoopGapMs:1000,maximumCancelMs:2000,scope:'Local primary module Worker load failure. Only the measured fixture and binary are covered.'}};
let phase='setup',server,browser,observer,p;
const clock=performance.now(),instrumented=process.env.PF_NATIVE_PILOT!=='1'||extended;
report.diagnostic=extended;report.milestones=[];
async function milestone(name){
  phase=name;report.milestones.push({phase,elapsedMs:Math.round(performance.now()-clock)});
  if(instrumented)await writeJson(join(out,'progress.json'),report);
}
const check=(name,value)=>{report.checks[name]=!!value;assert.ok(value,name);};
await mkdir(out,{recursive:true});await mkdir(downloads);await cp(resolve(dist),site,{recursive:true});
await rename(join(site,engine.path.slice(inventory.base.length)),join(root,'held-primary.js'));assert.equal(sha(await readFile(join(root,'held-primary.js'))),engine.sha256);
try{
  server=await startServer(site,port);server.on('request',(req,res)=>{const row={phase,path:req.url,method:req.method};capture.serverRequests.push(row);res.on('finish',()=>{row.status=res.statusCode;});});
  browser=await puppeteer.launch({headless:true,protocolTimeout:deadline,executablePath:findChromium(),args:['--no-sandbox','--disable-dev-shm-usage','--disable-background-networking','--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1']});
  observer=await observeNetwork(browser,capture,()=>phase,false,true);report.browser=await browser.version();
  await milestone('production studio open');p=await browser.newPage();await p.setViewport({width:1366,height:900});
  await p.goto(base+'/studio/#/workspace');await p.waitForFunction(()=>document.querySelector('#src-hash')?.textContent.includes('rev'));
  const edit=(s)=>p.$eval('#editor',(field,text)=>{field.focus();field.value=text;field.dispatchEvent(new Event('input',{bubbles:true}));},s);
  await edit('# Local fallback warmup');await p.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelector('h1')?.textContent==='Local fallback warmup');
  report.mode=await p.$eval('#compat-banner',e=>({visible:!e.hidden,text:e.textContent}));
  check('primaryWorkerFailed',capture.serverRequests.some(r=>r.path===engine.path&&r.status===404));
  check('fallbackVisible',report.mode.visible&&/thread utama|main thread/i.test(report.mode.text)&&/worker-load-failed/.test(report.mode.text));
  await milestone('fallback preview and supersession');
  await p.evaluate(({stale,last})=>{
    const observation={ticks:[],longGaps:[],progress:[],frames:[],changed:null,t0:performance.now(),last:performance.now(),priorState:''};
    const track=()=>{
      const now=performance.now(),gap=now-observation.last,state=document.querySelector('#render-state').textContent;
      observation.ticks.push(gap);
      if(gap>=100)observation.longGaps.push({fromMs:observation.last-observation.t0,toMs:now-observation.t0,gapMs:gap,before:observation.priorState,after:state});
      observation.last=now;observation.priorState=state;
    };
    observation.timer=setInterval(track,25);window.pfPrimaryObservation=observation;
    const render=document.querySelector('#render-state');
    const view=new MutationObserver(()=>{
      const txt=render.textContent,t=performance.now()-observation.t0;
      if(!observation.progress.length||observation.progress.at(-1).text!==txt)observation.progress.push({t,text:txt});
      const current=document.querySelector('#editor');
      if(!observation.changed && current.value.endsWith(stale) && /(?:tahap|step) [1-4]\/4/.test(txt)){
        observation.changed={requested:t,currentTag:current.localName};
      }
    });view.observe(render,{childList:true,characterData:true,subtree:true});
    document.querySelector('#live-frame').addEventListener('load',()=>{
      const a=document.querySelector('#live-frame')?.contentDocument?.querySelector('article');
      if(a)observation.frames.push({time:performance.now()-observation.t0,stale:a.textContent.includes(stale),current:a.textContent.includes(last)});
    });
  },{stale,last});
  await edit(initial);
  await p.waitForFunction(()=>Number.isFinite(window.pfPrimaryObservation?.changed?.requested),{timeout:deadline,polling:12});
  await p.evaluate(({stale,last})=>{
    const field=document.querySelector('#editor'),observation=window.pfPrimaryObservation;
    if(!field.isConnected||!field.value.endsWith(stale))throw Error('The current editing field lacks the initial full manuscript');
    field.focus();field.setSelectionRange(field.value.length-stale.length,field.value.length);
    const start=field.selectionStart,end=field.selectionEnd;
    if(field.value.slice(start,end)!==stale)throw Error('Native selection did not identify the exact marker');
    observation.changed.nativeSelection={start,end,selectedCharacters:end-start,tag:field.localName};
    field.addEventListener('input',e=>{
      observation.changed.applied=performance.now()-observation.t0;
      observation.changed.trustedInput=e.isTrusted;
      observation.changed.replacedMarker=field.value.endsWith(last);
    },{once:true});
  },{stale,last});
  await p.keyboard.sendCharacter(last);
  await p.waitForFunction(marker=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes(marker),{timeout:deadline,polling:25},last);
  const raw=await p.evaluate(()=>{const o=window.pfPrimaryObservation;clearInterval(o.timer);o.ticks.push(performance.now()-o.last);return {gapsMs:o.ticks,longGaps:o.longGaps,progress:o.progress,revisionEdit:o.changed,frames:o.frames,elapsedMs:performance.now()-o.t0};});
  report.preview=raw;report.preview.maxGapMs=Math.max(...raw.gapsMs);
  check('progressObserved',new Set(raw.progress.map(x=>x.text.match(/(?:tahap|step) (\d)\/4/)?.[1]).filter(Boolean)).size>=3);
  check('eventLoopMeasured',raw.gapsMs.length>=5&&Number.isFinite(raw.revisionEdit?.applied));
  const withinGap=report.preview.maxGapMs<=report.tested.maximumEventLoopGapMs;
  if(extended)report.observedWithin1000Ms=withinGap;
  else check('responsiveWithinTestedScope',withinGap);
  await milestone('latest source revision preview complete');
  const expectedSource=await p.$eval('#editor',e=>e.value);check('sourceExact',expectedSource===source);
  assert.ok(!raw.frames.some(f=>f.stale));assert.ok(raw.revisionEdit.applied>=raw.revisionEdit.requested);
  const captureArticle=article=>({paragraphs:[...article.querySelectorAll('p')].map(n=>n.textContent.trimEnd()).filter(t=>t.startsWith('Paragraf ')),
    cells:[...article.querySelectorAll('tbody tr')].map(r=>[...r.querySelectorAll('td')].map(v=>v.textContent.trim())),
    headings:[...article.querySelectorAll('h2')].map(h=>h.textContent).filter(x=>x.startsWith('Bagian '))});
  const article=await (await p.$('#live-frame')).contentFrame();assert.deepEqual(await article.$eval('article',captureArticle),expected);
  await milestone('explicit print cancellation');
  await p.click('.ws-actions [data-action=publish]');await p.click('input[name=pub-kind][value=print]');
  if(await p.$('#pub-ack'))await p.click('#pub-ack');await p.click('#pub-go');await p.waitForSelector('iframe[title="PaperForma print"]',{timeout:deadline});
  const cancelAt=await p.$eval('#pub-cancel',b=>{const at=performance.now();b.click();return at;});
  await p.waitForFunction(()=>/dibatalkan|cancelled|canceled/i.test(document.querySelector('#publish-result')?.textContent||'')&&!document.querySelector('iframe[title="PaperForma print"]'),{timeout:10000,polling:20});
  const cancelElapsed=await p.evaluate(t=>performance.now()-t,cancelAt);report.cancel={actualMs:cancelElapsed,kind:'visible publish Cancel during real print job',sourceUnmodified:(await p.$eval('#editor',e=>e.value))===source};
  report.cancel.within2000Ms=cancelElapsed<=report.tested.maximumCancelMs;check('cancelObserved',extended||report.cancel.within2000Ms);check('cancelPreservedSource',report.cancel.sourceUnmodified);
  await p.evaluate(()=>document.querySelector('#dlg-publish').close());await milestone('recovered local exports');
  const dl=await browser.target().createCDPSession();await dl.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloads});
  await p.click('.ws-actions [data-action=publish]');await p.click('input[name=pub-kind][value=html-standalone]');
  if(await p.$('#pub-ack'))await p.click('#pub-ack');await p.click('#pub-go');await p.waitForSelector('#publish-result:not([hidden])',{timeout:deadline});
  if(await p.$('#pub-review-ack')){await p.click('#pub-review-ack');await p.click('#publish-result .btn-primary');}
  let htmlFile;for(let i=0;i<150&&!htmlFile;i++){htmlFile=(await readdir(downloads)).find(s=>s.endsWith('.html'));if(!htmlFile)await delay(100);}
  assert.ok(htmlFile);const htmlBytes=await readFile(join(downloads,htmlFile));await cp(join(downloads,htmlFile),join(out,'recovered.html'));const html=await browser.newPage();
  await html.setContent(htmlBytes.toString(),{waitUntil:'load'});assert.deepEqual(await html.$eval('article',captureArticle),expected);
  assert.ok(await html.$eval('article',(e,t)=>e.textContent.includes(t),last));await html.close();await dl.detach();
  report.html={sha256:sha(htmlBytes),bytes:htmlBytes.length};await p.evaluate(()=>document.querySelector('#dlg-publish').close());
  await milestone('physical PDF after real cancellation');const tail=String(sections).padStart(4,'0');
  report.pdf=await verifiedPdf(browser,p,join(out,'recovered.pdf'),[last,'START_SECTION_0001','END_SECTION_'+tail,'S'+tail+'R08'],deadline);
  await milestone('independent full physical readback');
  const physicalInput={sections,rep:1,sourceSha256:sha(source),pdfSha256:report.pdf.sha256,pdfBytes:report.pdf.bytes,pages:report.pdf.pages};
  await writeFile(join(root,sections+'.md'),source);await cp(join(out,'recovered.pdf'),join(root,sections+'-r1.pdf'));
  await writeJson(join(root,'physical-input.json'),{rows:[{runs:[physicalInput]}]});
  const physical=JSON.parse(execFileSync(process.env.PF_PYTHON||'python3',['tests/e2e/capacity-physical.py',root,join(root,'physical-input.json')],{encoding:'utf8'}));
  await writeJson(join(out,'physical.json'),physical);report.physicalSha256=sha(await readFile(join(out,'physical.json')));assert.ok(physical.reports[0].pass&&Object.values(physical.negativeControls).filter(Boolean).length===4);
  check('recoveryOutputComplete',report.pdf.pages>1&&expected.paragraphs.length===sections*6&&expected.cells.length===sections*8);
  report.tested.actualPdfPages=report.pdf.pages;report.tested.paragraphs=expected.paragraphs.length;report.tested.tableRows=expected.cells.length;
  check('localOnly',isolatedNetwork(capture,base)&&!capture.serverRequests.some(r=>r.path.includes(last)||r.path.includes(stale)||!['GET','HEAD'].includes(r.method)));
  assert.deepEqual(await identity(dist),build);
} catch(error){
  report.errors.push({phase,error:String(error.stack)});
  if(p)report.lastBrowserState=await p.evaluate(()=>{
    const o=window.pfPrimaryObservation,field=document.querySelector('#editor');
    return {sourceChars:field?.value.length,rawHash:document.querySelector('#src-hash')?.textContent,
      render:document.querySelector('#render-state')?.textContent,publish:document.querySelector('#publish-result')?.textContent.slice(0,240),
      observedProgress:o?.progress,observedLongGaps:o?.longGaps,sourceChange:o?.changed};
  }).catch(error=>({unavailable:String(error)}));
}
finally{
  if(browser?.connected){
    try{await observer?.close();}catch(error){report.errors.push({phase:'network observer close',error:String(error)});}
    try{await browser.close();}catch(error){report.errors.push({phase:'browser close',error:String(error)});}
  }
  if(server)await new Promise(done=>{server.close(done);server.closeAllConnections();});
  report.status=Object.keys(report.checks).length===(extended?9:10)&&Object.values(report.checks).every(Boolean)&&!report.errors.length?(extended?'DIAGNOSTIC_COMPLETE':'PASS'):'FAIL';
  report.finished=new Date().toISOString();await writeJson(join(out,'network.json'),capture);report.networkSha256=sha(await readFile(join(out,'network.json')));await writeJson(join(out,'results.json'),report);await rm(root,{recursive:true,force:true});
  console.log('primary fallback',report.status,report.errors);process.exitCode=['PASS','DIAGNOSTIC_COMPLETE'].includes(report.status)?0:1;
}
