import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {open,writeFile,mkdir,readFile} from 'node:fs/promises';
import fs from 'node:fs';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
const require=createRequire(import.meta.url);
const config=JSON.parse(process.argv[2]);
const root=resolve(config.root),dest=resolve(config.out);await mkdir(dest,{recursive:true});
const local=path=>pathToFileURL(join(root,path));
const {generateStress}=await import(local('scripts/generate-stress.mjs'));
const {startServer}=await import(local('scripts/serve-dist.mjs'));
const {distTreeSha256,candidateSha256}=await import(local('scripts/fingerprint.mjs'));
const pw = process.env.PF_PLAYWRIGHT || 'playwright';
const playwright=require(pw);
const hash=buf=>crypto.createHash('sha256').update(buf).digest('hex');
const src=generateStress(590),sourceHash=hash(src);
assert.equal(sourceHash,'eefd116818e339f7129735b07f43acb1080ea529c3726899108c7ee3db2a5cde');
const port=config.port||4527, dist=config.dist??'dist-qa', base='http://127.0.0.1:'+port;
const server=await startServer(join(root,dist),port);
const name=process.env.PF_CHROME;const browser=await playwright.chromium.launch({executablePath:name,headless:true,args:['--no-sandbox','--disable-gpu','--font-render-hinting=none','--lang=id-ID']});
const report={fixture:{bytes:Buffer.byteLength(src),sha256:sourceHash,sections:590},root:config.identity||'release',dist,distTreeSha256:distTreeSha256(dist),sourceSha256:candidateSha256(),browser:browser.version(),playwright:require(pw+'/package.json').version,browserSha256:hash(fs.readFileSync(name)),node:process.version,affinity:fs.readFileSync('/proc/self/status','utf8').split('\n').find(l=>l.startsWith('Cpus_allowed_list:')),arms:[]};
async function stopTrace(cdp,name){
 const done=new Promise(resolve=>cdp.once('Tracing.tracingComplete',resolve)); await cdp.send('Tracing.end');const {stream}=await done;
 const destfile=join(dest,name+'.trace.json.gz');const f=await open(destfile,'w');try{while(true){const b=await cdp.send('IO.read',{handle:stream,size:1024*1024});await f.write(Buffer.from(b.data,b.base64Encoded?'base64':'utf8'));if(b.eof)break;}}finally{await f.close();await cdp.send('IO.close',{handle:stream});}
 const bytes=await readFile(destfile);assert.equal(bytes[0],31);return {path:name+'.trace.json.gz',sha256:hash(bytes),bytes:bytes.length};
}
async function setup(page,variant,substitute,trace){
 await page.addInitScript(withMarkers=>{
  if(top!==window)return;
  const obs=window.pfProfile={active:false,beats:[],tasks:[],marks:[],timer:0,workerIds:new WeakMap()};
  const mark=(name)=>{if(obs.active){obs.marks.push([name,performance.now()]);performance.mark('PF15:'+name);}};window.pfStage=mark;
  if (!withMarkers) return;
  const setter=(cls,prop,predicate,prefix)=>{
   const d=Object.getOwnPropertyDescriptor(cls.prototype,prop);
   Object.defineProperty(cls.prototype,prop,{...d,set(v){const applies=obs.active&&predicate(this);if(applies)mark(prefix+'.begin');d.set.call(this,v);if(applies)mark(prefix+'.end');}});
  };
  setter(HTMLIFrameElement,'srcdoc',n=>n.id==='live-frame','srcdoc');
  setter(HTMLTextAreaElement,'value',n=>n.id==='editor','editorValue');
  const send=Worker.prototype.postMessage;
  Worker.prototype.postMessage=function(msg,...rest){if(msg?.type==='job'){mark('worker.dispatch');if(!obs.workerIds.has(this)){obs.workerIds.set(this,true);this.addEventListener('message',e=>{if(e.data?.type==='result')mark('worker.received');});}}return send.call(this,msg,...rest);};
  document.addEventListener('input',e=>{if(e.target.id==='editor')mark('input.capture');},true);
  document.addEventListener('input',e=>{if(e.target.id==='editor')mark('input.bubble');});
  document.addEventListener('load',e=>{if(e.target.id==='live-frame')mark('iframe.load');},true);
  new PerformanceObserver(list=>{if(obs.active)for(const x of list.getEntries())obs.tasks.push([x.startTime,x.duration]);}).observe({type:'longtask'});
 },Boolean(trace));
 await page.goto(base+'/#/workspace',{waitUntil:'load'});await page.waitForFunction(()=>/rev \d+/.test(document.querySelector('#src-hash')?.textContent||''));
 if(variant)await page.addStyleTag({content:variant});
 if(substitute) await page.evaluate(kind=>{
   const ed=document.querySelector('#editor'),desc=Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value');
   let alternate;Object.defineProperty(ed,'value',{configurable:true,get(){return desc.get.call(this);},set(value){
    if(value.length>2000000){
     if(!alternate){alternate=document.createElement('div');alternate.id='diagnostic-editor';alternate.setAttribute('contenteditable','plaintext-only');
      alternate.style.cssText='flex:1;min-height:240px;min-width:0;overflow:scroll;white-space:pre;tab-size:4;scrollbar-gutter:stable;contain:size layout paint;font:16px/1.55 monospace;font-kerning:none;font-variant-ligatures:none;text-rendering:optimizeSpeed;';
      this.before(alternate);this.style.display='none';if(kind==='empty-control') alternate.remove();}
     alternate.textContent=value;
    }
    desc.set.call(this,value);
   }});
 },substitute);
}
async function setSource(p,text){await p.evaluate(text=>{const ed=document.querySelector('#editor');ed.focus();ed.value=text;ed.dispatchEvent(new Event('input',{bubbles:true}));},text);}
async function waitReady(p,text){const digest=hash(text).slice(0,10);await p.waitForFunction(mark=>document.querySelector('#src-hash')?.textContent.includes(mark),digest,{timeout:120000,polling:17});}
async function describeEditor(cdp,p){
 const remote=await cdp.send('Runtime.evaluate',{expression:'document.querySelector("#editor")'});const {node}=await cdp.send('DOM.describeNode',{objectId:remote.result.objectId,depth:1,pierce:true});
 const vals=await p.locator('#editor').evaluate(e=>({id:e.id,tag:e.tagName,wrap:e.wrap,sourceLength:e.value.length,clientWidth:e.clientWidth,scrollHeight:e.scrollHeight,scrollWidth:e.scrollWidth,clientHeight:e.clientHeight,whiteSpace:getComputedStyle(e).whiteSpace,fontFamily:getComputedStyle(e).fontFamily,direction:getComputedStyle(e).direction}));
 const field={backendNodeId:node.backendNodeId,shadow:node.shadowRoots?.map(n=>({backendNodeId:n.backendNodeId,inner:n.children?.map(c=>({backendNodeId:c.backendNodeId,nodeName:c.nodeName,childNodeCount:c.childNodeCount}))})),...vals};
 await cdp.send('Runtime.releaseObject',{objectId:remote.result.objectId}); return field;
}
async function doArm(p,cdp,arm) {
 const {name,trace,history,pdf}=arm;
 if(history){await setSource(p,'# Riwayat publik\n\nDraf pertama.');await waitReady(p,'# Riwayat publik\n\nDraf pertama.');}
 if(pdf){
  // Complete genuine pagination and a browser-generated PDF before editing again.
  await setSource(p,src);await waitReady(p,src);await p.click('#t-checks');await p.click('#p-checks .layout-btn');
  await p.waitForFunction(()=>window.__pf?.state().layout.status==='done',undefined,{timeout:240000});const flat=await p.evaluate(()=>window.__pf.flattened());
  assert.equal(flat.verification.status,'pass');assert.equal(flat.pages,1000);
  const q=await p.context().newPage();await q.setContent(flat.html,{waitUntil:'load',timeout:120000});await q.evaluate(()=>document.fonts.ready);
  const bytes=await q.pdf({preferCSSPageSize:true,printBackground:true,timeout:240000});await q.close();
  arm.priorPdf={pages:flat.pages,bytes:bytes.length,sha256:hash(bytes)};
  await p.evaluate(()=>document.querySelector('[data-action=new]').click());await p.locator('#dlg-choice[open] button[value=discard]').click();
  await p.waitForFunction(()=>window.__pf.state().revision===0 && window.__pf.state().view.status==='ready' && !document.querySelector('#editor').value);
  await cdp.send('HeapProfiler.collectGarbage');
 }
 const editorBefore=await describeEditor(cdp,p);
 if(trace)await cdp.send('Tracing.start',{categories:'blink.user_timing,devtools.timeline,disabled-by-default-devtools.timeline,disabled-by-default-devtools.timeline.invalidationTracking,toplevel,v8,v8.execute',transferMode:'ReturnAsStream',streamFormat:'json',streamCompression:'gzip'});
 await p.evaluate(()=>{const o=window.pfProfile;o.active=true;o.beats=[];o.tasks=[];o.marks=[];o.last=performance.now();window.pfStage('begin');const beat=()=>{const n=performance.now();o.beats.push([o.last,n]);o.last=n;if(o.active)o.timer=setTimeout(beat,16);};o.timer=setTimeout(beat,16);});
 const t0=performance.now();await setSource(p,src);await waitReady(p,src);const wallMs=performance.now()-t0;
 const rec=await p.evaluate(()=>{window.pfStage('ready');const o=window.pfProfile;o.beats.push([o.last,performance.now()]);o.active=false;clearTimeout(o.timer);
  return {beats:o.beats,marks:o.marks,tasks:o.tasks,metrics:window.__pf?.metrics(),revision:window.__pf?.state().revision,
   hasEnd:document.querySelector('#live-frame').contentDocument?.querySelector('#pf-content')?.textContent.includes('END_SECTION_0590')};});
 assert.equal(rec.hasEnd,true);const tr=trace?await stopTrace(cdp,name):null;
 const editorAfter=await describeEditor(cdp,p);
 let domIds;
 if(trace){
  // Resolve backend node IDs after the timed interval. No text, attributes,
  // URLs or document source are retained in this cross-reference.
  const remote=await cdp.send('Runtime.evaluate',{expression:'document.querySelector("#editor")'});
  const {node}=await cdp.send('DOM.describeNode',{objectId:remote.result.objectId,depth:-1,pierce:true});
  await cdp.send('Runtime.releaseObject',{objectId:remote.result.objectId});
  const rows=[];const walk=(n,parent)=>{rows.push([n.backendNodeId,n.nodeName,parent]);for(const c of [...n.children||[],...n.shadowRoots||[]])walk(c,n.backendNodeId);};walk(node,0);
  const file=name+'.editor-nodes.json.gz', bytes=gzipSync(JSON.stringify(rows));await writeFile(join(dest,file),bytes);domIds={file,sha256:hash(bytes),nodes:rows.length};
 }
 const gap=rec.beats.reduce((a,b)=>b[1]-b[0]>a[1]-a[0]?b:a,[0,0]);
 const result={...arm,wallMs,maxEventLoopGapMs:gap[1]-gap[0],gap,editorBefore,editorAfter,domIds,trace:tr,...rec};
 await writeFile(join(dest,name+'.json'),JSON.stringify(result));console.log(name,Math.round(wallMs),Math.round(result.maxEventLoopGapMs),JSON.stringify(rec.marks));return {name,wallMs,maxEventLoopGapMs:result.maxEventLoopGapMs,trace:tr,raw:name+'.json',rawSha256:hash(JSON.stringify(result))};
}
try{
 for (const arm of config.arms){
  const ctx=await browser.newContext({viewport:{width:1366,height:900},locale:'id-ID'});try{
   const p=await ctx.newPage();await setup(p,arm.css,arm.substitute,arm.trace);const cdp=await ctx.newCDPSession(p);report.arms.push(await doArm(p,cdp,arm));
  }finally{await ctx.close();}
  await writeFile(join(dest,'profile.json'),JSON.stringify(report,null,2));
 }
}finally{await browser.close();await new Promise(r=>server.close(r));}
