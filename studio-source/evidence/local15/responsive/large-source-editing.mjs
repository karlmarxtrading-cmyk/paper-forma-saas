import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdtemp,mkdir,readFile,readdir,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join,resolve} from 'node:path';
import {createRequire} from 'node:module';
import {pathToFileURL} from 'node:url';
const require=createRequire(pathToFileURL(resolve('package.json')));
const {unzipSync}=require('fflate');
const {launch,page,setSource}=await import(pathToFileURL(resolve('tests/e2e/lib.mjs')));
const {generateStress}=await import(pathToFileURL(resolve('scripts/generate-stress.mjs')));
const {candidateSha256,distTreeSha256}=await import(pathToFileURL(resolve('scripts/fingerprint.mjs')));
const read=async p=>JSON.parse(await readFile(p,'utf8'));
const sha=s=>createHash('sha256').update(s).digest('hex');
const accepted=await read('evidence/rc15/acceptance/start.json'),prod=await read('dist.build-manifest.json'),qa=await read('dist-qa.build-manifest.json');
const out='evidence/local15/responsive/large-source-editing.json';
const root=await mkdtemp(join(tmpdir(),'pf-final-native-editor-'));
const same=()=>{assert.equal(accepted.identity.candidateSha256,candidateSha256());assert.equal(prod.candidateSha256,qa.candidateSha256);assert.equal(prod.candidateSha256,accepted.identity.candidateSha256);assert.equal(prod.distTreeSha256,distTreeSha256('dist'));assert.equal(qa.distTreeSha256,distTreeSha256('dist-qa'));assert.equal(prod.distTreeSha256,accepted.identity.distTreeSha256);};same();
const record={status:'RUNNING',runId:accepted.runId,version:prod.version,candidateSha256:prod.candidateSha256,distTreeSha256:prod.distTreeSha256,qaDistTreeSha256:qa.distTreeSha256,started:new Date().toISOString(),results:[],errors:[]};
const save=async()=>{await mkdir('evidence/local15/responsive',{recursive:true});await writeFile(out,JSON.stringify(record,null,2)+'\n');};
const short='النص العربي — שלום עולם — 日本語 — Καλημέρα — Bahasa Indonesia.';
const long='# Unicode\n\n'+short+'\n\n'+generateStress(28)+'\n\n'+short;
const idx=long.indexOf('END_SECTION_0014'),final=long.slice(0,idx)+'日本語'+long.slice(idx+3);
const wait=async(p,s)=>p.waitForFunction((h,s)=>document.querySelector('#editor').value===s&&document.querySelector('#src-hash').textContent.includes('raw '+h),{timeout:90000},sha(s).slice(0,10),s);
const shape=async p=>p.$eval('#editor',e=>{const s=getComputedStyle(e),r=e.getBoundingClientRect();return {width:r.width,height:r.height,innerWidth:e.clientWidth,innerHeight:e.clientHeight,font:s.fontFamily,gutter:s.scrollbarGutter,bidi:s.unicodeBidi,direction:s.direction,contain:s.contain,overflow:s.overflow};});
try{
 for(const [profile,dir,manifest] of [['production','dist',prod],['qa','dist-qa',qa]]){
  const inventory=await read(join(dir,'offline-inventory.json'));const entry=inventory.entries.find(e=>/\/main-[^/]+\.css$/.test(e.path));
  const css=await readFile(join(dir,entry.path.slice(1)));assert.equal(sha(css),entry.sha256);assert(css.toString().includes(':is(#main-ws:has(#empty-state:not([hidden])) #editor)'));
  const env=await launch({dir,port:4936});record.browser=await env.browser.version();
  try {
   for(const width of [390,1366]){
    const p=await page(env,{width,height:900});const downloadDir=join(root,profile+'-'+width);await mkdir(downloadDir);
    try{
     const client=await env.browser.target().createCDPSession();const browserDownloads=[];client.on('Browser.downloadWillBegin',e=>browserDownloads.push({filename:e.suggestedFilename}));client.on('Browser.downloadProgress',e=>{if(e.state!=='inProgress')browserDownloads.push({state:e.state});});await client.send('Browser.setDownloadBehavior',{behavior:'allow',downloadPath:downloadDir,eventsEnabled:true});
     await p.goto(env.base+'/#/workspace');await wait(p,'');
     if(width===390)await p.click('[data-mtab="left"]');
     const api=await p.evaluate(()=>!!window.__pf);assert.equal(api,profile==='qa');
     const empty=await shape(p);await setSource(p,short);await wait(p,short);const small=await shape(p);
     const rtl=await p.$eval('#editor',(e,text)=>{e.focus();const at=e.value.indexOf(text);e.setSelectionRange(at,at+text.length);return e.value.slice(e.selectionStart,e.selectionEnd);},'שלום');assert.equal(rtl,'שלום');
     await setSource(p,long);await wait(p,long);const big=await shape(p);
     for(const k of ['font','gutter','contain','overflow','direction','bidi'])assert.equal(empty[k],big[k]);
     assert.equal(empty.overflow,'scroll');assert(small.font!==big.font);assert(small.width===big.width&&small.height===big.height);
     await p.click('#editor');await p.keyboard.down('Control');await p.keyboard.press('a');await p.keyboard.up('Control');assert(await p.$eval('#editor',(e,size)=>document.activeElement===e&&e.selectionStart===0&&e.selectionEnd===size,long.length));
     const sp=await p.$eval('#editor',(e,at)=>{e.setSelectionRange(at,at+3);e.scrollTop=e.scrollHeight;e.scrollLeft=e.scrollWidth;window.pfImeEvents=[];for(const t of ['compositionstart','compositionupdate','compositionend'])e.addEventListener(t,()=>window.pfImeEvents.push(t));const selector=':is(#main-ws:paperforma-unavailable-pseudo #editor),#editor.long-source';const sheet=new CSSStyleSheet();sheet.replaceSync(selector+'{scrollbar-gutter:stable}');return {x:e.scrollLeft,y:e.scrollTop,selection:e.value.slice(e.selectionStart,e.selectionEnd),fallback:sheet.cssRules.length===1&&e.matches(selector)};},idx);assert(sp.x>0&&sp.y>0&&sp.selection==='END'&&sp.fallback);
     const ime=await p.createCDPSession();await ime.send('Input.imeSetComposition',{text:'日本語',selectionStart:3,selectionEnd:3});await ime.send('Input.insertText',{text:'日本語'});await ime.detach();await wait(p,final);
     const edit=await p.$eval('#editor',e=>({caret:e.selectionEnd,focus:document.activeElement===e,ime:window.pfImeEvents,model:window.__pf?window.__pf.state().source===e.value:null}));assert.equal(edit.caret,idx+3);assert(edit.focus&&edit.ime[0]==='compositionstart'&&edit.ime.includes('compositionupdate')&&edit.ime.at(-1)==='compositionend');if(api)assert.equal(edit.model,true);
     await p.click('#src-menu-btn');await p.click('#src-menu [data-action="save-bundle"]');
     let file;for(let i=0;i<300&&!file;i++){file=(await readdir(downloadDir)).find(n=>n.endsWith('.pfproj'));if(!file)await new Promise(r=>setTimeout(r,100));}
     if(!file)throw Error('No native .pfproj after menu click '+JSON.stringify({browserDownloads,files:await readdir(downloadDir),renderStatus:await p.$eval('#render-state',x=>x.textContent),notices:await p.$eval('#notices',x=>x.textContent)}));await client.detach();const bytes=await readFile(join(downloadDir,file)),bundle=unzipSync(bytes);assert.equal(Buffer.from(bundle['source.md']).toString('utf8'),final);assert.equal(JSON.parse(Buffer.from(bundle['project.json']).toString('utf8')).source,final);
     assert.deepEqual(p.log.errors,[]);assert.deepEqual(p.log.external,[]);
     record.results.push({profile,width,profileDistTreeSha256:manifest.distTreeSha256,registeredCss:{path:entry.path,sha256:entry.sha256,id:inventory.id},empty,small,big,rtl,selectAll:true,scrollAndSelection:sp,edit,sourceSha256:sha(final),fullSourceAndBundleExact:true,bundleSha256:sha(bytes),errors:p.log.errors});await save();console.log(profile,width,'source, registered CSS, native typing and bundle PASS');
    }finally{await p.close();}
   }
  }finally{await env.close();}
 }
 same();record.status='PASS';
}catch(e){record.status='FAIL';record.errors.push(String(e.stack||e));throw e;}
finally{record.finished=new Date().toISOString();await save();await rm(root,{recursive:true,force:true});}
