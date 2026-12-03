// Exercise the independent print-source check on a medium manuscript inside
// the production workspace. The print worker always receives the real source.
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {mkdir, writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {generateStress} from '../../scripts/generate-stress.mjs';
import {launch} from './lib.mjs';

const source = generateStress(30);
assert.ok(source.length >= 100_000 && source.length < 1_000_000);
const folder = process.env.PF_PROJECTION_OUTPUT || 'evidence/rc15-work/medium-print-projection';
await mkdir(folder, {recursive:true});
const env = await launch({dir:process.env.PF_PROJECTION_DIST || 'dist', port:4983});
const report = {browser:await env.browser.version(), sourceChars:source.length, checks:[]};
const printed = {};
try {
  for (const mode of ['worker','fallback']) {
    const ctx = await env.browser.createBrowserContext();
    try {
      const p = await ctx.newPage();
      await p.setViewport({width:1440,height:960});
      await p.evaluateOnNewDocument(disable => {
        if (window !== top) return;
        window.printProbe = {requested:0, blocked:0, results:[]};
        const probe = window.printProbe;
        const Original = window.Worker;
        if (disable) window.Worker = class extends Original {
          constructor(url,options) {
            if (options?.name === 'paperforma-print-projection') {
              probe.blocked++;
              throw new DOMException('Worker unavailable for this test','SecurityError');
            }
            super(url,options);
          }
        };
        const send = Original.prototype.postMessage;
        Original.prototype.postMessage = function(message,...args) {
          if (message?.type === 'print-projection') {
            probe.requested++;
            const action = probe.action;
            probe.action = null;
            // Use the real UI with the source-validation worker in flight.
            if (action === 'cancel') setTimeout(()=>document.querySelector('#pub-cancel').click(),0);
            if (action === 'stale') setTimeout(()=>{
              const editor = document.querySelector('#editor');
              editor.value += '\nNEW-REVISION';
              editor.dispatchEvent(new Event('input',{bubbles:true}));
            },0);
          }
          return send.call(this,message,...args);
        };
        window.addEventListener('message',e=>{
          if (e.origin !== location.origin || e.data?.type !== 'pf-print-result') return;
          probe.results.push({pages:e.data.result.pageCount, verified:e.data.result.verification?.status,
            fallback:e.data.result.issues.some(i=>i.code === 'PRINT_PROJECTION_FALLBACK')});
        });
      },mode === 'fallback');
      await p.goto(env.base+'/#/workspace');
      await p.waitForSelector('#editor',{visible:true});
      const set = async value => {
        await p.$eval('#editor',(ed,s)=>{ed.value=s;ed.dispatchEvent(new Event('input',{bubbles:true}));},value);
        await p.waitForFunction(() => {
          const t=document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent;
          return t?.includes('END_SECTION_0030') && !t.includes('NEW-REVISION');
        },{timeout:60000,polling:100});
      };
      await set(source);
      if (mode === 'worker') for (const action of ['cancel','stale']) {
        await p.click('[data-action=publish]');await p.click('#dlg-publish input[value=print]');
        if (await p.$('#pub-ack')) await p.click('#pub-ack');
        await p.waitForFunction(()=>!document.querySelector('#pub-go').disabled);
        await p.evaluate(a=>{window.printProbe.action=a;},action);
        await p.click('#pub-go');
        await p.waitForSelector('#publish-result:not([hidden])',{timeout:45000});
        const result=await p.evaluate(()=>({outcome:document.querySelector('#publish-result').textContent,
          frames:document.querySelectorAll('iframe[title="PaperForma print"]').length,
          source:document.querySelector('#editor').value, finished:window.printProbe.results.length,
          requests:window.printProbe.requested}));
        assert.ok(result.requests>0);assert.equal(result.finished,0);assert.equal(result.frames,0);
        assert.match(result.outcome,/dibatalkan|cancelled|berubah|changed|usang|stale/i);
        assert.equal(result.source,action === 'cancel' ? source : source+'\nNEW-REVISION');
        report.checks.push({mode,action,status:'PASS',requests:result.requests,frames:result.frames});
        await p.click('#pub-close');
        if (action === 'stale') {
          await p.waitForFunction(()=>document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes('NEW-REVISION'),{polling:100});
          await set(source);
        }
      }
      await p.click('#t-checks');await p.click('#p-checks .layout-btn');
      await p.waitForFunction(()=>document.querySelector('#p-pages iframe')?.tabIndex===0&&!document.querySelector('#p-pages iframe')?.hasAttribute('aria-hidden'),{polling:100,timeout:120000});
      const frame=await (await p.$('#p-pages iframe')).contentFrame();
      const projection=await frame.evaluate(()=>Array.from(document.querySelectorAll('.pagedjs_page_content [data-block-id]'),n=>[n.dataset.blockId,n.textContent]));
      const text=projection.map(x=>x[1]).join('\n');
      for (let i=1;i<=30;i++) {
        const id=String(i).padStart(4,'0');
        assert.ok(text.includes('START_SECTION_'+id) && text.includes('END_SECTION_'+id));
        for(let r=1;r<=8;r++)assert.ok(text.includes('S'+id+'R'+String(r).padStart(2,'0')));
      }
      const stats=await p.evaluate(()=>window.printProbe);
      const final=stats.results.at(-1);
      assert.equal(final.verified,'pass');assert.equal(final.fallback,mode==='fallback');assert.ok(final.pages>1);
      if (mode==='fallback') assert.ok(stats.blocked>0 && stats.requested===0);
      else assert.ok(stats.requested>=3);
      printed[mode]={pages:final.pages,blocks:projection.length,
        hash:createHash('sha256').update(JSON.stringify(projection)).digest('hex')};
      report.checks.push({mode,action:'validate',status:'PASS',...printed[mode]});
    } finally {await ctx.close();}
  }
  assert.deepEqual(printed.fallback,printed.worker);
  report.status='PASS';
} finally {
  await env.close();
  await writeFile(join(folder,'results.json'),JSON.stringify(report,null,2)+'\n');
}
