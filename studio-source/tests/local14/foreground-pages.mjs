import assert from 'node:assert/strict';
import { launch, page, openStudio, setSource, waitReady } from '../e2e/lib.mjs';
import { generateStress } from '../../scripts/generate-stress.mjs';

const env = await launch({ port: Number(process.env.PF_FOREGROUND_TEST_PORT || 4429) });
try {
  const p = await page(env,{lang:'en'});
  await p.evaluateOnNewDocument(() => {
    const Original = window.Worker, live = new Set();
    window.projectionWorkers = [];
    window.Worker = class extends Original {
      constructor(url, options) {
        super(url, options);
        if (options?.name === 'paperforma-print-projection') {
          live.add(this);
          window.projectionWorkers.push({event:'started', live:live.size, modal:document.querySelector('#dlg-publish')?.open});
        }
      }
      postMessage(message, ...args) {
        if (live.has(this) && message.type === 'print-projection') window.projectionWorkers.push({event:'source',live:live.size});
        return super.postMessage(message,...args);
      }
      terminate() {
        if (live.delete(this)) window.projectionWorkers.push({event:'released',live:live.size});
        return super.terminate();
      }
    };
  });
  await openStudio(p,env.base);
  await setSource(p,'# First\n\nOne.'); await waitReady(p);
  await p.click('#t-pages'); await p.waitForFunction(() => window.__pf.state().layout.status === 'done');

  // Open Publish as soon as the automatic Pages job for the next revision starts.
  await p.evaluate(() => {
    const revision=window.__pf.state().revision;
    const events=new MutationObserver(() => {
      const s=window.__pf.state();
      if (s.revision === revision || s.view.revision !== s.revision || s.layout.status !== 'running') return;
      events.disconnect(); window.autoJob=s.layout.jobId;
      document.querySelector('.ws-actions [data-action=publish]').click();
      document.querySelector('input[name=pub-kind][value=print]').click();
      document.querySelector('#pub-go').click();
    });
    events.observe(document.querySelector('#render-state'),{childList:true,subtree:true,characterData:true});
  });
  const source=generateStress(30);
  await setSource(p,source);
  await p.waitForFunction(() => window.projectionWorkers.some(e => e.event === 'source'));
  const behindModal=await p.evaluate(() => ({state:window.__pf.state().layout.status,frames:document.querySelectorAll('#p-pages iframe').length}));
  assert.deepEqual(behindModal,{state:'none',frames:0});
  await p.keyboard.press('Escape');
  await p.waitForFunction(() => /cancelled/i.test(document.querySelector('#publish-result').textContent));
  assert.equal(await p.$eval('#editor',e => e.value),source);
  const events=await p.evaluate(() => window.projectionWorkers);
  assert.equal(Math.max(...events.map(e => e.live)),1);
  assert.equal(events.filter(e => e.event === 'source').length,1);
  assert.equal(events.at(-1).live,0);
  await p.evaluate(() => document.querySelector('#dlg-publish').close());
  await p.waitForFunction(() => window.__pf.state().layout.status === 'done');
  const resumed=await p.evaluate(() => ({pages:window.__pf.state().layout.pages,proof:window.__pf.state().layout.verification?.status,
    previous:window.autoJob, current:window.__pf.state().layout.jobId, frames:document.querySelectorAll('#p-pages iframe').length}));
  assert.ok(resumed.current>resumed.previous && resumed.pages>1); assert.equal(resumed.proof,'pass'); assert.equal(resumed.frames,1);

  // Preserve an explicit Pages job when opening and closing the dialog.
  await p.click('#t-live'); await setSource(p,'# Separate revision\n\nManual pages.'); await waitReady(p);
  const explicit=await p.evaluate(() => {
    document.querySelector('#t-pages').click();
    const started=window.__pf.state().layout;
    document.querySelector('.ws-actions [data-action=publish]').click();
    const during=window.__pf.state().layout; document.querySelector('#dlg-publish').close();
    return {id:started.jobId,observed:during.jobId,status:during.status};
  });
  assert.equal(explicit.id,explicit.observed); assert.equal(explicit.status,'running');
  await p.waitForFunction(() => window.__pf.state().layout.status === 'done');

  const completed=await p.evaluate(() => {
    document.querySelector('.ws-actions [data-action=publish]').click();
    const s=window.__pf.state().layout; document.querySelector('#dlg-publish').close();
    return {status:s.status,id:s.jobId,verified:s.verification?.status,frames:document.querySelectorAll('#p-pages iframe').length};
  });
  assert.deepEqual(completed,{status:'done',id:explicit.id,verified:'pass',frames:1});

  await p.evaluate(() => document.querySelector('[data-action=new]').click());
  await p.waitForSelector('#dlg-choice[open] button[value=discard]'); await p.click('#dlg-choice button[value=discard]');
  await p.waitForFunction(() => window.__pf.state().revision === 0 && document.querySelector('#editor').value === ''); await waitReady(p);
  const empty=await p.evaluate(() => ({source:document.querySelector('#editor').value,status:window.__pf.state().layout.status,
    frames:document.querySelectorAll('#p-pages iframe').length}));
  assert.deepEqual(empty,{source:'',status:'none',frames:0});
  assert.deepEqual(p.log.errors,[]);
  console.log(JSON.stringify({pass:true,behindModal,events,resumed,explicit,completed,empty}));
} finally { await env.close(); }
