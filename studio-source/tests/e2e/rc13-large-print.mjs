// Exercise page numbering and the complete source text after staged layout.
// Only the public paragraph fixture and temporary physical PDF are used here.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { launch } from './lib.mjs';

const sourceFile = 'fixtures/rc9/paragraphs-217850.md';
const source = await readFile(sourceFile, 'utf8');
const tokens = value => value.match(/kata\d{6}/g) ?? [];
const hash = value => createHash('sha256').update(value).digest('hex');
const expected = tokens(source);
const expectedHash = hash(expected.join('\n'));
const receipt = process.argv[2] ?? 'evidence/rc15-work/release-prerequisites/ordinary-large-print.json';
const build = JSON.parse(await readFile('dist.build-manifest.json', 'utf8'));
const dir = await mkdtemp(join(tmpdir(), 'paperforma-ordinary-book-'));
const env = await launch({dir:'dist', port:4879});

try {
  const studio = await env.browser.newPage();
  studio.setDefaultTimeout(180000);
  await studio.goto(env.base + '/#/workspace');
  await studio.waitForFunction(() => /rev \d+/.test(document.querySelector('#src-hash')?.textContent ?? ''));
  await studio.$eval('#editor', (editor, text) => {
    editor.value = text;
    editor.dispatchEvent(new Event('input', {bubbles:true}));
  }, source);
  await studio.waitForFunction(last => document.querySelector('#live-frame')?.contentDocument
    ?.querySelector('article')?.textContent.includes(last), {}, expected.at(-1));

  await studio.evaluate(() => {
    window.addEventListener('message', event => {
      const frame = document.querySelector('iframe[title="PaperForma print"]');
      if (event.origin === location.origin && event.source === frame?.contentWindow &&
          event.data?.type === 'pf-print-result') window.ordinaryPrintResult = event.data.result;
    }, true);
  });
  await studio.click('.ws-actions [data-action=publish]');
  await studio.click('input[value="print"]');
  if (await studio.$('#pub-ack')) await studio.click('#pub-ack');
  await studio.click('#pub-go');
  await studio.waitForFunction(() => window.ordinaryPrintResult, {timeout:900000});
  const {status, verification, pageCount, flattenedHtml} = await studio.evaluate(() => window.ordinaryPrintResult);
  assert.equal(status, 'ok');
  assert.equal(verification.status, 'pass');
  assert.equal(verification.lostBlocks, 0);
  assert.equal(verification.inventory.length, 0);
  assert.equal(verification.structure.length, 0);
  assert.ok(pageCount >= 128);
  assert.doesNotMatch(flattenedHtml, /data-pf-reopen-pages|data-pf-prelayout/);

  // Reopen the exact export with no app scripts, then check physical footers on
  // every page and compare every generated token against the original Markdown.
  const print = await env.browser.newPage();
  await print.setContent(flattenedHtml);
  await print.evaluate(() => document.fonts.ready);
  const path = join(dir, 'print.pdf');
  await print.pdf({path, preferCSSPageSize:true, printBackground:true, timeout:300000});
  const extracted = execFileSync('pdftotext', ['-layout', '-enc', 'UTF-8', path, '-'], {encoding:'utf8', maxBuffer:32<<20});
  const pages = extracted.split('\f');
  if (!pages.at(-1).trim()) pages.pop();
  assert.equal(pages.length, pageCount);
  for (const [index, text] of pages.entries()) {
    assert.equal(text.trimEnd().match(/(?:^|\s)(\d+)$/)?.[1], String(index + 1), 'Physical footer page ' + (index + 1));
  }
  const actual = tokens(extracted);
  assert.equal(actual.length, expected.length);
  assert.equal(hash(actual.join('\n')), expectedHash);
  assert.ok(extracted.includes('Dokumen Diagnostik') && extracted.includes('Kendali') && extracted.includes('utuh'));
  await mkdir(dirname(receipt), {recursive:true});
  await writeFile(receipt, JSON.stringify({build, browser:await env.browser.version(), sourceFile, sourceSha256:hash(source),
    pdfSha256:hash(await readFile(path)), pages:pageCount, verifiedFooterPages:pages.length, oracleTokens:expected.length,
    confirmedTokens:actual.length, orderedTokensSha256:expectedHash, verification, pass:true}, null, 2) + '\n');
  console.log('Verified source token order and physical footers for', pageCount, 'pages.');
} finally {
  await env.close();
  await rm(dir, {recursive:true, force:true});
}
