// Exercise the user action after Pages has started a job for a newer revision.
import assert from 'node:assert/strict';
import { launch, openStudio, page, setSource, waitReady } from '../e2e/lib.mjs';
import { generateStress } from '../../scripts/generate-stress.mjs';

const env = await launch({ port: Number(process.env.PF_PROGRESS_TEST_PORT || 4399) });
try {
  const p = await page(env, { width: 400, height: 800, lang: 'en' });
  await openStudio(p, env.base);
  await setSource(p, '# Warmup');
  await waitReady(p);
  await p.evaluate(() => document.querySelector('#t-pages').click());
  await p.waitForFunction(() => window.__pf.state().layout.status === 'done');

  await p.evaluate(() => {
    const startRevision = window.__pf.state().revision;
    const status = document.querySelector('#render-state');
    const check = document.querySelector('#p-checks .layout-btn');
    const observer = new MutationObserver(() => {
      const before = window.__pf.state();
      if (before.revision === startRevision || before.view.revision !== before.revision || before.layout.status !== 'running') return;
      observer.disconnect();
      const prior = status.textContent;
      const writes = new MutationObserver(() => {});
      writes.observe(status, { childList: true, subtree: true, characterData: true });
      document.querySelector('#t-checks').click();
      const fromChecks = status.textContent;
      check.click();
      const joined = status.textContent;
      const firstWrites = writes.takeRecords().length;
      check.click();
      const repeatedWrites = writes.takeRecords().length;
      writes.disconnect();
      window.observedJoin = { revision: before.revision, id: before.layout.jobId, joinedId: window.__pf.state().layout.jobId,
        prior, fromChecks, joined, firstWrites, repeatedWrites, screen: document.querySelector('#main-ws').dataset.mobile,
        description: document.querySelector('#p-pages').getAttribute('aria-describedby') };
    });
    observer.observe(status, { childList: true, subtree: true, characterData: true });
  });
  await setSource(p, generateStress(30));
  await p.waitForFunction(() => !!window.observedJoin);
  const join = await p.evaluate(() => window.observedJoin);
  assert.equal(join.id, join.joinedId);
  assert.equal(join.screen, 'center');
  assert.equal(join.description, 'render-state');
  assert.equal(join.joined, `Page check for revision ${join.revision} (302 blocks) · ${join.prior}`);
  assert.equal(join.fromChecks, join.joined);
  assert.equal(join.firstWrites, 1);
  assert.equal(join.repeatedWrites, 0);

  // Replacing an in-flight revision must clear its detailed status and old job.
  await setSource(p, '# Replacement\n\nA short current revision.');
  await waitReady(p);
  await p.waitForFunction(() => {
    const s = window.__pf.state();
    return s.layout.status === 'done' && s.layout.hash === s.view.hash;
  });
  const final = await p.evaluate(() => ({ state: window.__pf.state(), text: document.querySelector('#render-state').textContent }));
  assert.ok(final.state.layout.jobId > join.id);
  assert.equal(final.state.layout.verification.status, 'pass');
  assert.match(final.text, new RegExp('Revision ' + final.state.revision));
  assert.deepEqual(p.log.errors, []);
  console.log(JSON.stringify({ pass: true, join, finalRevision: final.state.revision, finalJob: final.state.layout.jobId }));
} finally { await env.close(); }
