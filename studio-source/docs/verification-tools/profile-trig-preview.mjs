// Development-only matched production traces. Use taskset -c 0-2 for both builds.
import {readFile,writeFile,mkdir,cp} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {resolve,join} from 'node:path';
import puppeteer from 'puppeteer-core';
import {startServer} from '../../scripts/serve-dist.mjs';
import {treeHash} from '../../scripts/fingerprint.mjs';
const [runDir,projectPath,baselinePath] = process.argv.slice(2);
if (!runDir || !projectPath || !baselinePath) throw new Error('profile-trig-preview.mjs NEW_SCRATCH_OUTPUT CURRENT_PROJECT BASELINE_PROJECT');
const here=resolve(runDir), candidate=resolve(projectPath), baseline=resolve(baselinePath);
const text=await readFile(join(candidate,'fixtures/rc6/user-trigonometry.md'),'utf8'), hash=createHash('sha256').update(text).digest('hex');
const outputs={},contexts={},pages={},servers=[],results=[];
const out=join(here,'measurements');
await mkdir(out,{recursive:true});
const identities = {};
for (const [label, dir] of [['candidate', candidate], ['baseline', baseline]]) {
  const digest = treeHash(['dist'], dir);
  identities[label] = { distTreeSha256: digest.sha256, distFiles: digest.files };
  try {
    identities[label].manifest = JSON.parse(await readFile(join(dir, 'dist.build-manifest.json')));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
const affinity = process.platform === 'linux'
  ? (await readFile('/proc/self/status', 'utf8')).match(/^Cpus_allowed_list:\s*(.*)$/m)?.[1]
  : null;
const browser=await puppeteer.launch({executablePath:process.env.PF_CHROME,headless:true,pipe:true,args:['--no-sandbox','--disable-gpu','--disable-dev-shm-usage','--lang=id-ID']});
async function measure(doc,label,index) {
  return await doc.evaluate(async (src,digest,label,index)=>{
    const t=x=>Math.round(x*10)/10, events={}, round=() => t(performance.now()-begin);let begin,inter;
    const ed=document.querySelector('#editor'),preview=document.querySelector('#live-frame');
    const workerPost=Worker.prototype.postMessage, srcdoc=Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype,'srcdoc');
    const triggers=[];
    Worker.prototype.postMessage=function(...args){
      const info=args[0];
      if(info?.type==='job'&&info.input?.source===src){
        events.send=round();
        const log=ev=>{
          if(ev.data?.jobId!==info.jobId)return;
          if(ev.data.type==='progress')triggers.push([ev.data.phase,round()]);
          if(ev.data.type==='result'){
            events.result=round();events.workerPhases=ev.data.result.timings;events.workerTotal=ev.data.ms;
            this.removeEventListener('message',log,true);
          }
        };
        this.addEventListener('message',log,true);
      }
      return workerPost.apply(this,args);
    };
    Object.defineProperty(HTMLIFrameElement.prototype,'srcdoc',{...srcdoc,set(value){
      if(this===preview)events.assign=round();
      return srcdoc.set.call(this,value);
    }});
    const editor=async()=>{
      await preview.contentDocument.fonts.ready;
      begin=performance.now();
      ed.value=src;ed.dispatchEvent(new Event('input',{bubbles:true}));events.dispatch=round();
      while(!document.querySelector('#src-hash')?.textContent?.includes(digest.slice(0,10))){
        await new Promise(r=>setTimeout(r,12));if(performance.now()-begin>30000)throw Error('source');
      }
      events.hashSeen=round();
      while(preview.contentDocument?.querySelectorAll('.pf-math[data-tex]').length!==231){
        await new Promise(r=>setTimeout(r,12));if(performance.now()-begin>30000)throw Error('preview');
      }
      events.formulasSeen=round();await preview.contentDocument.fonts.ready;events.fontsReady=round();
      return {index,label,sourceLength:src.length,formulaCount:preview.contentDocument.querySelectorAll('.pf-math[data-tex]').length,events,progress:triggers};
    };
    try{return await editor();}finally{Worker.prototype.postMessage=workerPost;Object.defineProperty(HTMLIFrameElement.prototype,'srcdoc',srcdoc);}
  },text,hash,label,index);
}
try {
 for(const [label,project] of [['candidate',candidate],['rc6',baseline]]){
   const dir=join(here,label);await mkdir(dir,{recursive:true}); await cp(join(project,'dist'),dir,{recursive:true});
   await writeFile(join(dir,'diag.html'),'<!doctype html><meta charset="utf-8"><title>Diagnostic</title><main></main>');
   const server=await startServer(dir,0);servers.push(server);outputs[label]='http://127.0.0.1:'+server.address().port;
   const context=await browser.createBrowserContext();contexts[label]=context;const page=await context.newPage();pages[label]=page;
   await page.setViewport({width:1366,height:900});await page.goto(outputs[label]+'/diag.html');
 }
 for(const [index,label] of ['rc6','candidate','candidate','rc6','rc6','candidate','candidate','rc6','rc6','candidate','candidate','rc6'].entries()){
   const page=pages[label];await page.bringToFront();
   await page.evaluate(()=>{const app=document.createElement('iframe');app.width=1366;app.height=900;app.src='/index.html#/workspace';document.querySelector('main').replaceChildren(app);});
   await page.waitForFunction(()=>{const doc=document.querySelector('iframe')?.contentDocument;return /rev\s*0/i.test(doc?.querySelector('#src-hash')?.textContent??'')&&doc?.querySelector('#live-frame')?.contentDocument?.querySelector('.pf-doc');});
   const frame=page.frames().find(x=>x.url().includes('index.html#/workspace'));
   const result=await measure(frame,label,index);results.push(result);console.log(JSON.stringify(result));
 }
}finally {await browser.close(); for(const server of servers)await new Promise(r=>server.close(r));
 await writeFile(join(out,'stage-samples.json'),JSON.stringify({schema:1,sourceSha256:hash,candidate:identities.candidate,baseline:identities.baseline,diagnostic:'Browser instrumented worker message and srcdoc assignment boundaries on original production files, 6 fresh iframe loads, independent from G09 lifecycle, no official samples altered.',browser:process.env.PF_CHROME,affinity,results},null,2)+'\n');}
