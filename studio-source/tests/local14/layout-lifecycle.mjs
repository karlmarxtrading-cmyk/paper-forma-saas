import assert from 'node:assert/strict';
import { launch, openStudio, page, setSource, waitReady } from '../e2e/lib.mjs';

const env = await launch({port: Number(process.env.PF_LAYOUT_LIFECYCLE_PORT || 4397)});
try {
  const p = await page(env);
  await p.evaluateOnNewDocument(() => {
    const Base = window.ResizeObserver;
    const watched = new WeakSet();
    window.viewerObservers = { installed: 0, released: 0 };
    window.ResizeObserver = class extends Base {
      observe(element, options) {
        if (element.matches?.('#p-pages iframe') && !watched.has(this)) { watched.add(this); window.viewerObservers.installed++; }
        return super.observe(element, options);
      }
      disconnect() {
        if (watched.delete(this)) window.viewerObservers.released++;
        return super.disconnect();
      }
    };
  });
  await openStudio(p,env.base);
  await setSource(p, '# First\n\nBefore the edit.');
  await waitReady(p);
  await p.click('#t-pages');
  await p.waitForFunction(() => window.__pf.state().layout.status === 'done');
  const old = await p.evaluate(() => ({ id:window.__pf.state().layout.jobId, proof:window.__pf.flattened().verification.status, ...window.viewerObservers }));
  assert.equal(old.proof, 'pass');
  assert.ok(old.installed > old.released);
  await p.click('#t-live');
  await setSource(p, '# Second\n\nAfter the edit.');
  const afterEdit = await p.evaluate(() => ({ proof:window.__pf.flattened(), frames:document.querySelectorAll('#p-pages iframe').length, ...window.viewerObservers }));
  assert.equal(afterEdit.proof, null);
  assert.equal(afterEdit.frames, 0);
  assert.equal(afterEdit.installed, afterEdit.released);
  await waitReady(p);
  await p.click('#t-pages');
  await p.waitForFunction(() => window.__pf.state().layout.status === 'done');
  const next = await p.evaluate(() => ({ id:window.__pf.state().layout.jobId, html:window.__pf.flattened().html, proof:window.__pf.flattened().verification.status }));
  assert.ok(next.id > old.id);
  assert.equal(next.proof, 'pass');
  assert.ok(next.html.includes('After the edit'));
  assert.ok(!next.html.includes('Before the edit'));
  console.log(JSON.stringify({pass:true,oldId:old.id,newId:next.id,afterEdit}));
} finally {await env.close();}
