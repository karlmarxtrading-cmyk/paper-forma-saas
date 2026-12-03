// Run against the built QA client using the real textarea, worker and sandboxed preview.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { launch, openStudio, page, setSource, waitReady } from '../e2e/lib.mjs';

const env = await launch({ port: Number(process.env.PF_RENDER_TEST_PORT || 4398) });
try {
  const p = await page(env);
  await openStudio(p, env.base);
  await setSource(p, '# Initial');
  await waitReady(p);
  const prior = await p.evaluate(() => window.__pf.state().view.revision);
  await p.evaluate(() => {
    const editor = document.querySelector('#editor');
    editor.dispatchEvent(new CompositionEvent('compositionstart', { bubbles: true }));
    editor.value += ' 日本語';
    editor.dispatchEvent(new InputEvent('input', { bubbles: true, isComposing: true, data: '日本語' }));
  });
  await new Promise(resolve => setTimeout(resolve, 380));
  assert.equal(await p.evaluate(() => window.__pf.state().view.revision), prior);
  await p.evaluate(() => document.querySelector('#editor').dispatchEvent(new CompositionEvent('compositionend', { bubbles: true, data: '日本語' })));
  await waitReady(p);
  assert.equal(await p.$eval('#editor', ed => ed.value), '# Initial 日本語');

  const source = readFileSync('fixtures/rc6/user-trigonometry.md', 'utf8');
  await setSource(p, source);
  await waitReady(p);
  const digest = createHash('sha256').update(source).digest('hex').slice(0, 10);
  assert.match(await p.$eval('#src-hash', el => el.textContent), new RegExp(digest));
  await p.waitForFunction(() => document.querySelector('#live-frame').contentDocument?.querySelectorAll('.pf-math[data-tex]').length === 231);
  const result = await p.evaluate(async () => {
    const doc = document.querySelector('#live-frame').contentDocument;
    await doc.fonts.ready;
    const formulas = [...doc.querySelectorAll('.pf-math[data-tex]')];
    const last = formulas.at(-1);
    last.scrollIntoView();
    await new Promise(resolve => doc.defaultView.requestAnimationFrame(() => doc.defaultView.requestAnimationFrame(resolve)));
    return { styled: !!doc.querySelector('style[data-pf="long-preview"]'), count: formulas.length, visibleLast: last.getBoundingClientRect().width > 0 };
  });
  assert.deepEqual(result, { styled: true, count: 231, visibleLast: true });
  const longSource = '# Long\n\n' + 'ordinary words '.repeat(7200);
  await setSource(p, longSource);
  await waitReady(p);
  assert.equal(await p.$eval('#editor', (ed, expected) => ed.classList.contains('long-source') && ed.value === expected, longSource), true);
  await setSource(p, '# Small\n\nA single $x$ formula.');
  await waitReady(p);
  await p.waitForFunction(() => {
    const doc = document.querySelector('#live-frame').contentDocument;
    return doc?.querySelectorAll('.pf-math[data-tex]').length === 1 && !doc.querySelector('style[data-pf="long-preview"]');
  });
  assert.equal(await p.$eval('#editor', ed => ed.classList.contains('long-source')), false);
  assert.deepEqual(p.log.errors, []);
  console.log(JSON.stringify({ pass: true, preview: result, compositionPreserved: true, smallDocumentRestored: true }));
} finally { await env.close(); }
