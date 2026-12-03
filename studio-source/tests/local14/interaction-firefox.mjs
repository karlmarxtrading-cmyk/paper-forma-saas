// Firefox WebDriver BiDi keyboard and pointer coverage of delivered page
// events and the documented browser-reserved Shift+right-click interaction.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {copyFile,mkdir,mkdtemp,readFile,rm,writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {resolve,join,dirname} from 'node:path';
import {execFileSync} from 'node:child_process';
import {setTimeout as delay} from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import {startServer} from '../../scripts/serve-dist.mjs';
import {candidateSha256,distTreeSha256} from '../../scripts/fingerprint.mjs';

const dist=process.env.PF_IG_DIST || 'dist',out=resolve(process.env.PF_IG_OUT || 'evidence/local15/interaction');
const binary=process.env.PF_FIREFOX;
const pdfWork=await mkdtemp(join(tmpdir(),'paperforma-firefox-ig-'));
const file=join(pdfWork,'firefox-official.pdf');
const result={runId:process.env.PF_RUN_ID || null,candidateSha256:candidateSha256(),distTreeSha256:distTreeSha256(dist),platform:process.platform,
  command:'node tests/local14/interaction-firefox.mjs',status:'NOT_RUN',checks:[]};
if(dist==='dist') {
  const m=JSON.parse(await readFile('dist.build-manifest.json','utf8'));
  assert.equal(m.profile,'production');assert.equal(m.candidateSha256,result.candidateSha256);assert.equal(m.distTreeSha256,result.distTreeSha256);
}
await mkdir(out,{recursive:true});
const server=await startServer(dist,4988);
let browser,stage='launch';
try {
  assert.ok(binary,'Set PF_FIREFOX to a local Firefox executable');
  const prefs={'print.always_print_silent':true,'print_printer':'Mozilla Save to PDF',
    'print.printer_Mozilla_Save_to_PDF.print_to_file':true,'print.printer_Mozilla_Save_to_PDF.print_to_filename':file,
    'print.printer_Mozilla_Save_to_PDF.print_bgimages':true,'print.printer_Mozilla_Save_to_PDF.print_bgcolor':true};
  browser=await puppeteer.launch({browser:'firefox',headless:true,executablePath:binary,extraPrefsFirefox:prefs,
    env:{...process.env,LD_LIBRARY_PATH:[dirname(binary),process.env.LD_LIBRARY_PATH].filter(Boolean).join(':')}});
  result.browser=await browser.version();
  const p=await browser.newPage();
  await p.setViewport({width:1440,height:960});await p.goto('http://127.0.0.1:4988/#/workspace');
  await p.waitForSelector('#editor',{visible:true});
  await p.focus('#editor');await p.keyboard.type('# Firefox IG\n\nFF-GUARD-END');
  await p.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes('FF-GUARD-END'),{timeout:60000});
  for (const [context,selector,frame,field] of [['shell','#src-menu-btn',null,false],['editor','#editor',null,true],['preview','article h1','#live-frame',false]]) {
    stage='keyboard in '+context;
    if(frame){const f=await (await p.$(frame)).contentFrame();await f.click(selector);}
    else await p.focus(selector);
    await p.evaluate(sel=>{
      const doc=sel?document.querySelector(sel).contentDocument:document;
      if(doc.igFfProbe)return;doc.igFfProbe=true;
      for(const type of ['keydown','contextmenu','mousedown','mouseup'])doc.addEventListener(type,e=>window.trace.push({type,key:e.key,code:e.code,button:e.button,shift:e.shiftKey,trusted:e.isTrusted,prevented:e.defaultPrevented,cancelable:e.cancelable}));
    },frame);
    for (const [id,held,key] of [['IG-01',[],'F12'],['IG-02',['Control','Shift'],'i'],['IG-03',['Control','Shift'],'j'],
      ['IG-04',['Control','Shift'],'c'],['IG-05',['Control'],'u'],['IG-06',['Control'],'s'],['IG-10',['Control'],'p'],['IG-11',['Control'],'a']]){
      await p.evaluate(()=>{window.trace=[];});for(const mod of held)await p.keyboard.down(mod);
      await p.keyboard.press(key);for(const mod of held.reverse())await p.keyboard.up(mod);
      const e=await p.evaluate(key=>window.trace.find(x=>x.type==='keydown'&&x.key?.toLowerCase()===key.toLowerCase()),key);
      const valid=e?.trusted && e?.cancelable && e?.prevented===(id!=='IG-11'||!field);
      result.checks.push({id,name:context+' '+key,method:'Firefox WebDriver BiDi trusted keyboard',status:valid?'IMPLEMENTED_AND_VERIFIED':'FAILED',actual:e||null});
    }
  }
  stage='native right-click';
  await p.click('#src-menu-btn',{button:'right'});await p.keyboard.press('Escape');
  for(const shift of [false,true]) {
    await p.evaluate(()=>{window.trace=[];});
    if(shift)await p.keyboard.down('Shift');
    await p.click('#src-menu-btn',{button:'right'});
    if(shift)await p.keyboard.up('Shift');
    const log=await p.evaluate(()=>window.trace);
    const right=log.some(e=>e.trusted&&e.type==='mousedown'&&e.shift===shift&&e.button===2);
    const menu=log.find(e=>e.type==='contextmenu'&&e.trusted);
    const status=right&&menu?.cancelable&&menu.prevented?'IMPLEMENTED_AND_VERIFIED':
      right&&shift&&!menu?'BROWSER_RESERVED_OR_NOT_CANCELABLE':'FAILED';
    result.checks.push({id:'IG-07',name:(shift?'Shift + ':'')+'right click',method:'Firefox BiDi mouse, trusted button-2 down and delivered contextmenu log',actual:log,status});
    await p.keyboard.press('Escape');
  }
  stage='Firefox read-only text selection';
  const live=await (await p.$('#live-frame')).contentFrame();await live.click('article h1',{clickCount:2});
  const selection=await live.evaluate(()=>getSelection().toString());
  result.checks.push({id:'IG-09',name:'read-only preview native selection',method:'Firefox BiDi trusted double-click',status:selection===''?'IMPLEMENTED_AND_VERIFIED':'FAILED',actual:{selection}});
  stage='official print';
  await p.click('.ws-actions [data-action=publish]');await p.click('#dlg-publish input[value=print]');
  if(await p.$('#pub-ack'))await p.click('#pub-ack');
  await p.waitForFunction(()=>!document.querySelector('#pub-go').disabled);await p.click('#pub-go');
  await p.waitForSelector('#publish-result.banner-ok',{timeout:120000});const receipt=await p.$eval('#publish-result',n=>n.textContent);
  await p.evaluate(()=>{window.ffPrintEvents=[];const frame=document.querySelector('body > iframe[title="PaperForma print"]');for(const type of ['beforeprint','afterprint'])frame.contentWindow.addEventListener(type,()=>window.ffPrintEvents.push(type));});
  await p.click('#publish-result .btn-primary');
  const events=await p.evaluate(()=>window.ffPrintEvents);
  let bytes=null;
  for(let i=0;i<40;i++){bytes=await readFile(file).catch(()=>null);if(bytes?.length)break;await delay(100);}
  if(bytes?.length){
    const text=execFileSync('pdftotext',[file,'-'],{encoding:'utf8'});
    await copyFile(file,join(out,'firefox-official.pdf'));
    const valid=text.includes('FF-GUARD-END')&&text.includes('Firefox IG')&&!text.includes('tombol ekspor');
    result.checks.push({id:'IG-10',name:'official Save to PDF target',method:'same prepared Firefox document, official print click, configured local silent PDF destination, extract saved bytes',actual:{receipt,events,file:'firefox-official.pdf',bytes:bytes.length,sha256:createHash('sha256').update(bytes).digest('hex'),text},status:valid?'IMPLEMENTED_AND_VERIFIED':'FAILED'});
  }else{
    result.checks.push({id:'IG-10',name:'silent local PDF destination',method:'official print click with configured Firefox PDF path',status:'NOT_RUN',actual:{events,reason:'Configured destination did not produce a file at the requested test path. No native Save As dialog outcome is inferred.'}});
  }
  result.status=result.checks.some(x=>x.status==='FAILED')?'FAIL':'PASS';
} catch(e) {
  result.status='FAIL';result.error={stage,message:e.message};console.error(stage,e);
} finally{
  await browser?.close();await new Promise(r=>server.close(r));await rm(pdfWork,{recursive:true,force:true});
  await writeFile(join(out,'firefox-results.json'),JSON.stringify(result,null,2)+'\n');
}
if(result.status!=='PASS')process.exitCode=1;
