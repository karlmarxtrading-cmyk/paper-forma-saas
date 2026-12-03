/** Observe print requests and recovery on the production UI. This test does not save a PDF. */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { launch } from './lib.mjs';
import { acceptance, evidence } from '../../scripts/release-paths.mjs';
import { candidateSha256, distTreeSha256 } from '../../scripts/fingerprint.mjs';

const start = JSON.parse(await readFile(join(acceptance, 'start.json'), 'utf8'));
assert.equal(start.identity.candidateSha256, candidateSha256());
assert.equal(start.identity.distTreeSha256, distTreeSha256());
const file = join(evidence, 'lifecycle', 'print-boundary.json');
await mkdir(dirname(file), {recursive:true});
const env = await launch({dir:'dist',port:4882});
const source = '# Print lifecycle\n\nA local print check with a signed value **−42**.';
const report = {runId:start.runId,identity:start.identity,browser:await env.browser.version(),
  sourceSha256:createHash('sha256').update(source).digest('hex'),status:'RUNNING',routes:[],
  method:'First click invokes the real browser print function. Explicitly labelled controlled platform responses then exercise errors, retries and cleanup. Saved file evidence is collected independently by the physical book and PDF oracles.'};

try {
  for (const kind of ['print','print-book']) {
    const tab = await env.browser.newPage();
    tab.setDefaultTimeout(120000);
    await tab.evaluateOnNewDocument(() => {
      localStorage.setItem('pf.ui.lang','en');
      const revoke=URL.revokeObjectURL.bind(URL);
      window.releaseObservations = new Set();
      URL.revokeObjectURL = url => { window.releaseObservations.add(url); return revoke(url); };
    });
    await tab.goto(env.base + '/#/workspace');
    await tab.waitForFunction(() => /rev \d+/.test(document.querySelector('#src-hash')?.textContent ?? ''));
    await tab.$eval('#editor',(ed,text) => {ed.value=text; ed.dispatchEvent(new Event('input',{bubbles:true}));},source);
    await tab.waitForFunction(() => document.querySelector('#live-frame')?.contentDocument?.querySelector('article')?.textContent.includes('−42'));
    await tab.click('.ws-actions [data-action=publish]');
    await tab.click('input[name=pub-kind][value="' + kind + '"]');
    const ack = await tab.$('#pub-ack');
    if (ack && await ack.isVisible() && !(await ack.evaluate(el=>el.checked))) await ack.click();
    await tab.waitForFunction(() => !document.querySelector('#pub-go').disabled);
    await tab.click('#pub-go');
    await tab.waitForSelector('#publish-result.banner-ok .print-state');
    const selector = kind === 'print-book' ? '#pf-book-print' : 'iframe[title="PaperForma print"]';
    const button = kind === 'print-book' ? '#book-open-print' : '#publish-result button.btn-primary';
    const row = {kind, preparedSha256:await tab.$eval('#publish-result',el=>el.textContent.match(/[a-f0-9]{64}/)?.[0])};
    report.routes.push(row);
    assert.match(row.preparedSha256 ?? '', /^[a-f0-9]{64}$/);
    await tab.evaluate(({selector,button})=>{
      const frame=document.querySelector(selector), win=frame.contentWindow;
      const events=[];
      for (const type of ['beforeprint','afterprint']) win.addEventListener(type,event=>events.push({type,trusted:event.isTrusted}));
      const native=win.print.bind(win);
      const probe={frame,win,events,button:document.querySelector(button),calls:0,url:frame.src};
      win.print=()=>{probe.calls++;return native();};
      window.printProbe=probe;
    },{selector,button});
    await tab.click(button);
    await tab.waitForFunction(()=>window.printProbe.events.some(e=>e.trusted && e.type==='beforeprint'));
    row.native=await tab.evaluate(()=>({calls:window.printProbe.calls,events:window.printProbe.events.slice(),
      visibleState:document.querySelector('.print-state').textContent}));
    assert.equal(row.native.calls,1);
    // A platform can send beforeprint but no afterprint. End this observed
    // request explicitly before testing platform-controlled responses.
    if (!row.native.events.some(e=>e.trusted && e.type==='afterprint'))
      await tab.evaluate(()=>window.printProbe.win.dispatchEvent(new Event('afterprint')));
    await tab.waitForFunction(()=>/cannot tell whether|tidak dapat mengetahui/i.test(document.querySelector('.print-state').textContent));
    await tab.evaluate(()=>{window.printProbe.win.print=()=>{throw new Error('Controlled unavailable print service');};});
    await tab.click(button);
    await tab.waitForFunction(()=>/not observable|tidak teramati/i.test(document.querySelector('.print-state').textContent));
    row.controlledUnknown=await tab.$eval('.print-state',el=>el.textContent);
    await tab.evaluate(()=>{
      const probe=window.printProbe;probe.retryCalls=0;
      probe.win.print=()=>{probe.retryCalls++;}; // outstanding dialog, awaiting controlled afterprint
      probe.button.click();probe.button.click();
    });
    await tab.waitForFunction(()=>window.printProbe.retryCalls===1);
    await tab.click('#pub-close');
    await tab.waitForFunction(()=>!document.querySelector('#dlg-publish').open);
    row.retainedDuringDialog=await tab.evaluate(()=>window.printProbe.frame.isConnected);
    assert.equal(row.retainedDuringDialog,true);
    await tab.evaluate(()=>window.printProbe.win.dispatchEvent(new Event('afterprint')));
    await tab.waitForFunction(()=>!window.printProbe.frame.isConnected);
    row.controlledRetry=await tab.evaluate(()=>({calls:window.printProbe.retryCalls,
      disposed:!window.printProbe.frame.isConnected,blob:window.printProbe.url.startsWith('blob:'),
      blobRevoked:window.releaseObservations.has(window.printProbe.url),
      source:document.querySelector('#editor').value}));
    assert.equal(row.controlledRetry.calls,1);
    assert.equal(row.controlledRetry.source,source);
    row.controlledRetry.sourcePreserved=true; delete row.controlledRetry.source;
    if (kind==='print-book') assert.ok(row.controlledRetry.blob && row.controlledRetry.blobRevoked);
    row.status='PASS';
    await tab.close();
  }
  report.status='PASS';
} catch (error) {
  report.status='FAIL';report.error=String(error.stack);process.exitCode=1;
} finally {
  await env.close();
  await writeFile(file,JSON.stringify(report,null,2)+'\n');
  console.log(file,report.status);
}
