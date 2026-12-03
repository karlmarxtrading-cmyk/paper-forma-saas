// Production studio interaction contract. The key/mouse paths use trusted
// renderer input from DevTools Protocol; they do not operate browser chrome.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {mkdir,mkdtemp,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname,join,resolve} from 'node:path';
import {pathToFileURL} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {unzipSync} from 'fflate';
import {launch} from '../e2e/lib.mjs';
import {candidateSha256,distTreeSha256} from '../../scripts/fingerprint.mjs';

const dist=process.env.PF_IG_DIST || 'dist';
const out=resolve(process.env.PF_IG_OUT || 'evidence/local15/interaction');
const sha=bytes=>createHash('sha256').update(bytes).digest('hex');
const ids=Array.from({length:11},(_,i)=>'IG-'+String(i+1).padStart(2,'0'));
const result={contract:'PF-LOCAL-IG-1.0',runId:process.env.PF_RUN_ID || null,candidateSha256:candidateSha256(),distTreeSha256:distTreeSha256(dist),
  command:'node tests/local14/interaction-firefox.mjs && node tests/local14/interaction-production.mjs',platform:process.platform,started:new Date().toISOString(),
  status:'NOT_RUN',rows:ids.map(id=>({id,status:'NOT_RUN',subcases:[]})),platformLimits:[
    {scope:'Windows/macOS keyboard hardware and AT, desktop browser menus, browser chrome interception',status:'NOT_RUN',explanation:'These controls are outside the Linux Chromium renderer exercised here. A delivered event does not establish whether an operating-system shortcut can be intercepted.'}
  ]};
if (dist==='dist') {
  const manifest=JSON.parse(await readFile('dist.build-manifest.json','utf8'));
  assert.equal(manifest.profile,'production');assert.equal(result.candidateSha256,manifest.candidateSha256);assert.equal(result.distTreeSha256,manifest.distTreeSha256);
}
await mkdir(out,{recursive:true});
const tmp=await mkdtemp(join(tmpdir(),'paperforma-interaction-')),env=await launch({dir:dist,port:4986});
const ctx=await env.browser.createBrowserContext(),page=await ctx.newPage();
const cdp=await page.createCDPSession();
await ctx.overridePermissions(env.base,['clipboard-read','clipboard-write','clipboard-sanitized-write']);
await ctx.setDownloadBehavior({policy:'allow',downloadPath:tmp});
await page.setViewport({width:1440,height:960});
const errors=[];page.on('pageerror',e=>errors.push(e.message));
result.browser=await env.browser.version();
let stage='open studio';
function record(id,name,method,actual,valid) {
  result.rows[ids.indexOf(id)].subcases.push({name,method,actual,status:valid?'IMPLEMENTED_AND_VERIFIED':'FAILED'});
}
function check(id,name,method,actual,ok) {record(id,name,method,actual,ok);assert.ok(ok,name+': '+JSON.stringify(actual));}
async function chord(keys){
  const held=keys.slice(0,-1);
  for(const k of held)await page.keyboard.down(k);
  try{await page.keyboard.press(keys.at(-1));}finally{for(const k of held.reverse())await page.keyboard.up(k);}
}
const bindings=[
  ['IG-01',['F12']],['IG-02',['Control','Shift','KeyI']],['IG-03',['Control','Shift','KeyJ']],
  ['IG-04',['Control','Shift','KeyC']],['IG-05',['Control','KeyU']],['IG-06',['Control','KeyS']],
  ['IG-10',['Control','KeyP']],['IG-11',['Control','KeyA']],
];
async function trace(frame=null){
  await page.evaluate(f=>{
    const doc=f?document.querySelector(f)?.contentDocument:document;
    if(!doc)throw Error('no document for '+f);
    window.igJournal=[];
    if(doc.igNativeProbe)return;
    doc.igNativeProbe=true;
    for(const type of ['keydown','contextmenu','selectstart','dragstart','drop','compositionstart','compositionend','beforeinput','input']){
      doc.addEventListener(type,e=>{
        window.igJournal.push({type,key:e.key,code:e.code,prevented:e.defaultPrevented,trusted:e.isTrusted,
          cancelable:e.cancelable,composing:e.isComposing,compositionType:e.inputType,target:e.composedPath()[0]?.nodeName});
      });
    }
  },frame);
}
async function keyMatrix(name,selector,frame=null,field=false){
  stage=name+' keyboard';
  const context=frame?await (await page.$(frame)).contentFrame():page;
  if(frame)await context.click(selector);else await page.focus(selector);
  await trace(frame);
  for(const [id,keys] of bindings){
    await page.evaluate(()=>{window.igJournal=[];});await chord(keys);
    const code=keys.at(-1);
    const events=await page.evaluate(n=>window.igJournal.filter(e=>e.type==='keydown'&&e.code===n),code);
    const blocked=id!=='IG-11'||!field;
    check(id,name+' '+keys.join('+'),'trusted renderer keyboard / delivered event',events,
      events.length===1&&events[0].trusted&&events[0].cancelable&&events[0].prevented===blocked);
  }
}
async function rightClick(name,selector,frame=null,expected=true){
  const context=frame?await (await page.$(frame)).contentFrame():page;
  await trace(frame);await context.click(selector,{button:'right'});
  const events=await page.evaluate(()=>window.igJournal.filter(e=>e.type==='contextmenu'));
  check('IG-07',name,'trusted mouse right button / delivered contextmenu',events,
    events.length===1&&events[0].trusted&&events[0].cancelable&&events[0].prevented===expected);
  await page.keyboard.press('Escape');
}
async function preview(text){
  await page.waitForFunction(t=>{const d=document.querySelector('#live-frame')?.contentDocument;return d?.readyState==='complete'&&d.querySelector('article')?.textContent.includes(t)&&document.querySelector('#stale-banner').hidden;},{timeout:60000,polling:75},text);
}
async function downloadExt(extension,action){
  const before=new Set(await readdir(tmp));await action();
  for(let i=0;i<180;i++){const f=(await readdir(tmp)).find(name=>name.endsWith(extension)&&!before.has(name));if(f)return join(tmp,f);await delay(100);}
  throw Error('missing download '+extension);
}
async function publish(mode,enhance=false) {
  await page.click('.ws-actions [data-action=publish]');await page.click('#dlg-publish input[value="'+mode+'"]');
  if(enhance)await page.click('#pub-enhance');
  if(await page.$('#pub-ack'))await page.click('#pub-ack');
  await page.waitForFunction(()=>!document.querySelector('#pub-go').disabled);
  await page.click('#pub-go');await page.waitForSelector('#publish-result:not([hidden])',{timeout:90000});
  if(await page.$('#pub-review-ack')){await page.click('#pub-review-ack');await page.click('#publish-result .btn-primary');}
  await page.waitForSelector('#publish-result.banner-ok',{timeout:60000});
}
let pdfEvidence;
try {
  await page.evaluateOnNewDocument(()=>{
    if(window!==top)return;
    window.igDocumentBindings=new WeakMap();
    document.addEventListener('load',e=>{
      const f=e.target;
      if(f?.id!=='live-frame'||!f.contentDocument)return;
      const d=f.contentDocument;
      if(window.igDocumentBindings.has(d))return;
      const seen=[];window.igDocumentBindings.set(d,seen);
      const original=d.addEventListener;
      d.addEventListener=function(type,listener,opts){
        if(opts?.capture&&opts.signal)seen.push({type,signal:opts.signal});
        return original.call(this,type,listener,opts);
      };
    },true);
  });
  await page.goto(env.base+'/#/workspace');await page.waitForSelector('#editor',{visible:true});
  const fixture='# IG begin\n\nSensitive boundary data stays local.\n\n```js\nlet visible = 42;\n```\n\n[Inside](#end)\n\n## End\n\nIG_END_CONTENT';
  const sourceFile=join(tmp,'ig-source.md');await writeFile(sourceFile,fixture);
  stage='official import';
  await (await page.$('#file-open')).uploadFile(sourceFile);await preview('IG_END_CONTENT');
  check('IG-08','file picker path preserves complete source','real input file selection + production dispatcher',await page.$eval('#editor',e=>e.value),await page.$eval('#editor',(e,s)=>e.value===s,fixture));
  await keyMatrix('shell','#src-menu-btn');await keyMatrix('editor','#editor',null,true);await keyMatrix('title form','#doc-title',null,true);
  await keyMatrix('read-only preview','article h1','#live-frame');
  await rightClick('shell','#src-menu-btn');await rightClick('editor native menu','#editor',null,false);
  await rightClick('form native menu','#doc-title',null,false);await rightClick('read-only preview','article h1','#live-frame');
  stage='user selections';
  await page.focus('#editor');await chord(['Control','KeyA']);await chord(['Control','KeyC']);
  const copied=await page.evaluate(async()=>navigator.clipboard.readText());
  check('IG-04','plain Ctrl+C copies exact selected source','native editor selection plus clipboard read',sha(copied),copied===fixture);
  check('IG-11','Ctrl+A selects only active editor','native selectionStart/End',await page.$eval('#editor',e=>[e.selectionStart,e.selectionEnd]),await page.$eval('#editor',e=>e.selectionStart===0&&e.selectionEnd===e.value.length));
  await chord(['Control','KeyX']);await page.waitForFunction(()=>document.querySelector('#editor').value==='');
  await chord(['Control','KeyV']);await preview('IG_END_CONTENT');
  check('IG-07','cut and paste preserve bytes','trusted Ctrl+X/V and system clipboard',await page.$eval('#editor',e=>e.value),await page.$eval('#editor',(e,s)=>e.value===s,fixture));
  await page.keyboard.press('End');await page.keyboard.type('Q');await chord(['Control','KeyZ']);
  await page.waitForFunction(s=>document.querySelector('#editor').value===s,{},fixture);await chord(['Control','KeyY']);
  await page.waitForFunction(s=>document.querySelector('#editor').value===s+'Q',{},fixture);
  check('IG-09','user editing and project undo/redo','trusted keyboard + editor state',await page.$eval('#editor',e=>e.value.slice(-18)),true);
  await page.keyboard.press('End');await trace();await cdp.send('Input.imeSetComposition',{text:'漢字',selectionStart:2,selectionEnd:2});
  await cdp.send('Input.insertText',{text:'漢字'});
  const ime=await page.evaluate(()=>({events:window.igJournal.filter(x=>x.type.startsWith('composition')),source:document.querySelector('#editor').value}));
  check('IG-09','IME intermediate and committed source','native Chromium Input.imeSetComposition and insertText',{events:ime.events,sourceTail:ime.source.slice(-25)},ime.events.some(e=>e.trusted&&e.type==='compositionstart')&&ime.events.some(e=>e.type==='compositionend'&&!e.prevented)&&ime.source.endsWith('Q漢字'));
  await page.keyboard.press('Backspace');await page.keyboard.press('Backspace');await page.keyboard.press('Backspace');await chord(['Control','End']);await page.keyboard.press('Enter');await page.keyboard.press('Enter');await page.keyboard.type('EDIT_PHASE_DONE');await preview('EDIT_PHASE_DONE');
  stage='trusted selection and drag';
  const frame=await (await page.$('#live-frame')).contentFrame();
  async function pointerSelect(context,selector,frameSelector){
    await trace(frameSelector);await context.click(selector,{clickCount:2});
    return context.evaluate(()=>({selected:getSelection().toString(),events:window.top.igJournal.filter(e=>e.type==='selectstart')}));
  }
  const liveSelection=await pointerSelect(frame,'article h1','#live-frame');
  check('IG-09','read-only double-click selection','trusted double click and actual browser selection',liveSelection,liveSelection.selected===''&&liveSelection.events.some(e=>e.trusted&&e.prevented));
  const shellSelection=await pointerSelect(page,'#src-stats',null);
  check('IG-09','protected shell text','trusted double-click plus screen CSS',shellSelection,shellSelection.selected==='');
  async function dragLink(context,selector,frameSelector){
    await trace(frameSelector);
    const links=await context.$$(selector);let b;
    for(const el of links){
      await el.scrollIntoView();b=await el.boundingBox();if(b?.width&&b?.height)break;
    }
    if(!b?.width||!b?.height)throw Error('missing visible link '+selector+' '+JSON.stringify(await context.evaluate(s=>({html:document.querySelector('article')?.innerHTML.slice(-1500),links:[...document.querySelectorAll(s)].map(a=>[a.textContent,a.getAttribute('href'),a.getBoundingClientRect().toJSON()]),size:[innerWidth,innerHeight]}),selector)));
    const x=b.x+b.width/2,y=b.y+b.height/2;
    await page.mouse.move(x,y);await page.mouse.down();await page.mouse.move(x+45,y+15,{steps:12});await page.mouse.up();
    return page.evaluate(()=>window.igJournal.filter(x=>x.type==='dragstart'));
  }
  const drag=await dragLink(frame,'article a[href]','#live-frame');
  check('IG-08','protected preview link drag','trusted pointer movement followed by dragstart',drag,drag.some(e=>e.trusted&&e.prevented));
  const shellDrag=await dragLink(page,'.ws-bar .brand',null);
  check('IG-08','protected shell link drag','trusted pointer movement followed by dragstart',shellDrag,shellDrag.some(e=>e.trusted&&e.prevented));
  stage='modal and search';
  await page.click('#src-menu-btn');await page.click('#src-menu [data-action=paste]');
  await keyMatrix('paste modal field','#paste-area',null,true);await rightClick('paste modal native menu','#paste-area',null,false);
  await page.keyboard.press('Escape');await page.click('#t-checks');await page.focus('#check-q');
  await page.keyboard.type('find value');await chord(['Control','KeyA']);await page.keyboard.type('term');
  const query=await page.$eval('#check-q',e=>e.value);
  check('IG-11','search/replace active search field','trusted focus and select-all typing',query,query==='term');
  await trace();await chord(['Control','KeyF']);
  const find=await page.evaluate(()=>window.igJournal.find(e=>e.code==='KeyF'));
  check('IG-09','browser Find shortcut remains available to browser','trusted renderer input / default treatment',find,find?.trusted&&!find.prevented);
  await page.keyboard.press('Escape');
  stage='frame lifecycle';
  const captureCounts=old=>page.evaluate(old=>{
    const d=old?window.igOldDoc:document.querySelector('#live-frame').contentDocument;
    const list=window.igDocumentBindings.get(d)||[];
    return Object.fromEntries(['keydown','contextmenu','selectstart','dragstart','dragover','drop'].map(type=>[type,list.filter(l=>l.type===type&&!l.signal.aborted).length]));
  },old);
  const initialListeners=await captureCounts(false);
  await page.evaluate(()=>{const f=document.querySelector('#live-frame');f.dispatchEvent(new Event('load'));f.dispatchEvent(new Event('load'));});
  const repeatListeners=await captureCounts(false);
  check('IG-01','one capturing handler per protected event across repeated loads','observe actual listener registrations and AbortSignals on real frame / two duplicate load notices',{initialListeners,repeatListeners},
    Object.values(initialListeners).every(count=>count===1)&&JSON.stringify(initialListeners)===JSON.stringify(repeatListeners));
  await page.evaluate(()=>{window.igOldDoc=document.querySelector('#live-frame').contentDocument;});
  await page.focus('#editor');await chord(['Control','End']);await page.keyboard.type('R');await preview('EDIT_PHASE_DONER');
  const released=await page.evaluate(()=>{
    const old=window.igOldDoc,ev=new Event('contextmenu',{cancelable:true});
    const replaced=document.querySelector('#live-frame').contentDocument!==old;
    const allowed=old.dispatchEvent(ev);
    return {replaced,allowed,prevented:ev.defaultPrevented,ready:document.querySelector('#live-frame').contentDocument.readyState,oldUrl:old.URL};
  });
  check('IG-07','old srcdoc listener released','detached native document + synthetic cancellation diagnostic',released,released.replaced&&!released.prevented);
  const nextListeners=await captureCounts(false);const staleListeners=await captureCounts(true);
  check('IG-01','new document owns guards and old frame listeners are gone','native capture registrations and real aborted vs. active AbortSignals over a frame replacement',{nextListeners,staleListeners},Object.values(nextListeners).every(n=>n===1)&&Object.values(staleListeners).every(n=>n===0));
  await page.evaluate(()=>{window.igOldDoc=null;});
  await keyMatrix('rebuilt read-only preview','article h1','#live-frame');
  await page.focus('#editor');await chord(['Control','End']);await page.keyboard.press('Backspace');await preview('IG_END_CONTENT');
  await page.click('#t-checks');await page.click('#p-checks .layout-btn');
  await page.waitForFunction(()=>{const f=document.querySelector('#p-pages iframe');return f?.tabIndex===0&&!f.hasAttribute('aria-hidden')&&f.contentDocument?.querySelector('.pagedjs_page h1');},{timeout:120000,polling:100});
  await keyMatrix('paginated viewer','.pagedjs_page h1','#p-pages iframe');
  await rightClick('paginated viewer','.pagedjs_page h1','#p-pages iframe');
  const pages=await (await page.$('#p-pages iframe')).contentFrame(),pageSelection=await pointerSelect(pages,'.pagedjs_page h1','#p-pages iframe');
  check('IG-09','paginated text selection','trusted double click and native selection',pageSelection,pageSelection.selected===''&&pageSelection.events.some(e=>e.trusted&&e.prevented));
  stage='raw review';
  await page.click('#src-menu-btn');await page.click('#src-menu [data-action=view-raw]');await page.focus('#raw-view');
  await chord(['Control','KeyA']);const raw=await page.evaluate(()=>getSelection().toString());
  check('IG-09','recovery text selects its own contents','trusted Ctrl+A in raw review',sha(raw),raw===fixture);
  await chord(['Control','KeyC']);const rawCopied=await page.evaluate(()=>navigator.clipboard.readText());
  check('IG-04','copy recovery text','trusted copy command and system clipboard',sha(rawCopied),rawCopied===fixture);
  await page.keyboard.press('Escape');
  stage='official downloads';
  const bundle=await downloadExt('.pfproj',async()=>{await page.click('#src-menu-btn');await page.click('#src-menu [data-action=save-bundle]');});
  const bundleBytes=await readFile(bundle),files=unzipSync(bundleBytes);
  check('IG-06','official project bundle save','real browser download + read ZIP entries',{bytes:bundleBytes.length,hash:sha(bundleBytes),entries:Object.keys(files)},Object.values(files).some(bytes=>Buffer.from(bytes).includes('IG_END_CONTENT')));
  const standalone=await downloadExt('.html',()=>publish('html-standalone'));
  const html=await readFile(standalone,'utf8');
  check('IG-06','official standalone download contains source and no studio guard','real downloaded HTML',sha(html),html.includes('IG_END_CONTENT')&&!html.includes('To print your document or save a PDF')&&!html.includes('interaction-guard'));
  await page.click('#pub-close');
  const publication=await downloadExt('.zip',()=>publish('html-publication',true));
  const delivered=unzipSync(await readFile(publication)),pub=join(tmp,'publication');await mkdir(pub);
  for(const [name,bytes] of Object.entries(delivered)){
    assert.ok(!name.startsWith('/')&&!name.includes('..')&&!name.includes('\\'));
    const path=join(pub,name);
    if(name.endsWith('/'))await mkdir(path,{recursive:true});
    else{await mkdir(dirname(path),{recursive:true});await writeFile(path,bytes);}
  }
  const exported=await ctx.newPage();await exported.goto(pathToFileURL(join(pub,'index.html')).href);
  await exported.bringToFront();const copyButton=await exported.waitForSelector('button.pf-copy');
  await copyButton.click();
  const settled=await exported.waitForFunction(()=>{
    const code=document.querySelector('pre code').textContent,selected=getSelection().toString(),button=document.querySelector('.pf-copy').textContent;
    return (/Tersalin|Copied/i.test(button)||selected===code) && {button,selected,code};
  },{polling:40,timeout:5000});
  const text=await settled.jsonValue();
  await page.bringToFront();const cc=await page.evaluate(()=>navigator.clipboard.readText());
  check('IG-04','official copy-code control in offline publication','downloaded ZIP enhancement / user click / clipboard or selection fallback',text,cc===text.code||text.selected===text.code);
  await exported.close();await page.bringToFront();await page.click('#pub-close');
  stage='official print';
  await page.evaluate(()=>addEventListener('message',e=>{
    const fr=document.querySelector('body > iframe[title="PaperForma print"]');
    if(e.origin===location.origin&&e.source===fr?.contentWindow&&e.data?.type==='pf-print-result')window.igPrint={html:e.data.result.flattenedHtml,verification:e.data.result.verification.status,pages:e.data.result.pageCount};
  }));
  await publish('print');
  const printed=await page.evaluate(()=>window.igPrint),screenReceipt=await page.$eval('#publish-result',n=>n.textContent);
  assert.ok(printed&&printed.verification==='pass'&&screenReceipt.includes(sha(printed.html)));
  const flat=join(out,'verified-print.html'),pdf=join(out,'document.pdf'),shellPdf=join(out,'studio-instruction.pdf');
  await writeFile(flat,printed.html);
  const pdfView=await ctx.newPage();await pdfView.setOfflineMode(true);await pdfView.goto(pathToFileURL(flat).href);await pdfView.evaluate(()=>document.fonts.ready);
  await pdfView.pdf({path:pdf,printBackground:true,preferCSSPageSize:true});await pdfView.close();await page.bringToFront();
  const pdfText=execFileSync('pdftotext',['-layout',pdf,'-'],{encoding:'utf8'});
  {
    pdfEvidence={pdfSha256:sha(await readFile(pdf)),verifiedHtmlSha256:sha(printed.html),pages:printed.pages,verification:printed.verification};
    check('IG-10','verified PDF has document content','public prepare-print, hash check, local Chromium PDF renderer, Poppler extraction',pdfEvidence,['IG begin','IG_END_CONTENT','let visible = 42;'].every(s=>pdfText.includes(s))&&!pdfText.includes('tombol ekspor'));
  }
  await page.evaluate(()=>{window.igPrintEvents=[];const fr=document.querySelector('body > iframe[title="PaperForma print"]');for(const kind of ['beforeprint','afterprint'])fr.contentWindow.addEventListener(kind,()=>window.igPrintEvents.push(kind));});
  await page.click('#publish-result .btn-primary');
  const printEvents=await page.evaluate(()=>({events:window.igPrintEvents,state:document.querySelector('.print-state').textContent}));
  check('IG-10','official print button invokes prepared document','click real print button and observe frame print lifecycle',printEvents,printEvents.events.includes('beforeprint'));
  await page.pdf({path:shellPdf,printBackground:true});const shellText=execFileSync('pdftotext',[shellPdf,'-'],{encoding:'utf8'});
  check('IG-10','browser printing the shell gives only instructions','print shell via PDF renderer, inspect extracted text',shellText,shellText.includes('PaperForma')&&/PDF/.test(shellText)&&!shellText.includes('IG_END_CONTENT'));
  await page.click('#pub-close');
  stage='accessible form and keyboard controls';
  await page.click('#t-settings');const range=await page.$('#s-leading');
  await range.evaluate(e=>{if(e.closest('details'))e.closest('details').open=true;});
  await range.scrollIntoView();const rect=await range.boundingBox();
  const before=await range.evaluate(e=>Number(e.value));
  const y=rect.y+rect.height/2,x=rect.x+(before>1.6?.1:.9)*rect.width;
  await page.mouse.move(rect.x+rect.width/2,y);await page.mouse.down();await page.mouse.move(x,y,{steps:12});await page.mouse.up();
  const after=await range.evaluate(e=>Number(e.value));
  check('IG-08','slider remains adjustable with pointer drag','real studio line-height control / trusted mouse',{before,after},before!==after);
  await page.focus('#t-settings');await page.keyboard.press('ArrowRight');
  const tab=await page.evaluate(()=>document.activeElement.id);
  check('IG-09','keyboard tab navigation remains operable','trusted ArrowRight between actual studio tab controls',tab,tab==='t-checks');
  await page.evaluate(()=>{const h=document.createElement('div');h.id='ig-editable-fixture';h.contentEditable='true';h.innerHTML='<strong>Editable contents</strong>';document.querySelector('.ws-actions').append(h);h.focus();});
  await chord(['Control','KeyA']);await page.keyboard.type('replacement');
  const editable=await page.$eval('#ig-editable-fixture',e=>{const text=e.textContent;e.remove();return text;});
  check('IG-11','nested contenteditable selection and typing','explicit DOM fixture inside production shell / trusted input',editable,editable==='replacement');
  stage='outside drop and official native drag-in';
  const oldValue=await page.$eval('#editor',e=>e.value);
  const outside=await page.evaluate(()=>{
    const dt=new DataTransfer();dt.items.add(new File(['unwanted source'],'outside.md',{type:'text/markdown'}));
    const evt=new DragEvent('drop',{dataTransfer:dt,cancelable:true,bubbles:true});document.querySelector('#src-menu-btn').dispatchEvent(evt);
    return {canceled:evt.defaultPrevented,source:document.querySelector('#editor').value};
  });
  check('IG-08','drop outside official overlay cancels navigation and preserves manuscript','DOM drop negative control without drag-in overlay',{canceled:outside.canceled,same:outside.source===oldValue},outside.canceled&&outside.source===oldValue);
  const fresh=await ctx.newPage();await fresh.setViewport({width:1440,height:960});await fresh.goto(env.base+'/#/workspace');await fresh.waitForSelector('#editor',{visible:true});await fresh.bringToFront();
  const freshCdp=await fresh.createCDPSession(),dropFile=join(tmp,'drop-source.md');await writeFile(dropFile,'# Dropped\n\nDROP_END');
  const dragData={items:[],files:[dropFile],dragOperationsMask:1};
  await freshCdp.send('Input.dispatchDragEvent',{type:'dragEnter',x:120,y:70,data:dragData});await fresh.waitForSelector('#drop-overlay',{visible:true});
  await freshCdp.send('Input.dispatchDragEvent',{type:'dragCancel',x:120,y:70,data:dragData});
  await fresh.waitForFunction(()=>document.querySelector('#drop-overlay').hidden,{timeout:5000});
  const canceled=await fresh.$eval('#editor',e=>e.value);check('IG-08','cancel native external drag','Chromium dragCancel before import / workspace state',canceled,canceled==='');
  for(const type of ['dragEnter','dragOver','drop']){await freshCdp.send('Input.dispatchDragEvent',{type,x:120,y:70,data:dragData});if(type==='dragEnter')await fresh.waitForSelector('#drop-overlay',{visible:true});}
  await fresh.waitForFunction(()=>document.querySelector('#editor').value.includes('DROP_END'));
  check('IG-08','OS file import over official dropzone','trusted Chromium dragEnter/dragOver/drop with real local file',await fresh.$eval('#editor',e=>e.value),true);await fresh.close();
  stage='noncancelable and platform model';
  const boundary=await page.evaluate(()=>{const e=new KeyboardEvent('keydown',{key:'F12',bubbles:true,cancelable:false});const allowed=document.querySelector('#src-menu-btn').dispatchEvent(e);return {cancelable:e.cancelable,prevented:e.defaultPrevented,allowed};});
  assert.ok(!boundary.cancelable&&!boundary.prevented&&boundary.allowed);
  result.rows[0].subcases.push({name:'noncancelable dispatch',status:'BROWSER_RESERVED_OR_NOT_CANCELABLE',method:'DOM event semantics; intentionally noncancelable, no claim about OS hotkeys',actual:boundary});
  const macPage=await ctx.newPage();await macPage.setViewport({width:1440,height:960});await macPage.evaluateOnNewDocument(()=>Object.defineProperty(navigator,'platform',{get:()=>'MacIntel'}));
  await macPage.goto(env.base+'/#/workspace');await macPage.waitForSelector('#editor',{visible:true});await macPage.focus('#src-menu-btn');
  await macPage.evaluate(()=>{window.events=[];document.addEventListener('keydown',e=>window.events.push({code:e.code,trusted:e.isTrusted,prevented:e.defaultPrevented}));});
  for(const [id,keys] of bindings.filter(([id])=>id!=='IG-01')){
    const modifiers=['IG-02','IG-03','IG-04'].includes(id)?['Meta','Alt']:['Meta'];
    await macPage.evaluate(()=>{window.events=[];});for(const m of modifiers)await macPage.keyboard.down(m);await macPage.keyboard.press(keys.at(-1));for(const m of modifiers.reverse())await macPage.keyboard.up(m);
    const t=await macPage.evaluate(c=>window.events.filter(e=>e.code===c),keys.at(-1));
    check(id,'Mac modifier mapping in Linux renderer','emulated navigator.platform + trusted Meta/Option keyboard; not macOS hardware',t,t.length===1&&t[0].trusted&&t[0].prevented);
  }
  await macPage.close();
  stage='Firefox receipt binding';
  const firefox=JSON.parse(await readFile(join(out,'firefox-results.json'),'utf8'));
  if(dist==='dist')assert.equal(firefox.candidateSha256,result.candidateSha256);
  assert.equal(firefox.distTreeSha256,result.distTreeSha256);
  assert.equal(firefox.status,'PASS');assert.ok(firefox.checks.length>=27);
  const officialFirefox=firefox.checks.find(c=>c.id==='IG-10'&&c.actual?.sha256);
  assert.equal(sha(await readFile(join(out,'firefox-official.pdf'))),officialFirefox?.actual.sha256);
  for(const entry of firefox.checks)result.rows[ids.indexOf(entry.id)].subcases.push({name:firefox.browser+' '+entry.name,status:entry.status,method:entry.method,actual:entry.actual});
  result.firefox=firefox.browser;
  assert.deepEqual(errors,[]);
  result.status='PASS';
} catch(error) {
  result.status='FAIL';result.error={stage,message:error.message,stack:error.stack};console.error(stage,error);process.exitCode=1;
} finally {
  result.pageErrors=errors;
  for(const row of result.rows)row.status=row.subcases.some(c=>c.status==='FAILED')?'FAIL':result.status==='PASS'&&row.subcases.length?'PASS':'NOT_RUN';
  result.finished=new Date().toISOString();await writeFile(join(out,'results.json'),JSON.stringify(result,null,2)+'\n');
  await env.close();await rm(tmp,{recursive:true,force:true});
}
