// @vitest-environment jsdom
import {describe, expect, it} from 'vitest';
import {htmlToMarkdown} from '../../../src/core/clipboard';
import {clipboardMathInventory, clipboardMathMatches} from '../../../src/core/clipboard-fidelity';
import {parseHtmlWithinBudget} from '../../../src/core/html';
import {parseMarkdown} from '../../../src/core/markdown';
import {PasteLedger} from '../../../src/core/paste';
import {exportHtml} from '../../../src/render/exports';
import {composeBook} from '../../../src/render/flow-book';
import {buildPrintPayload} from '../../../src/render/print-payload';
import {nodeFontSource, realDoc} from './helpers';

const parse = (html: string) => new DOMParser().parseFromString(html, 'text/html');
const codeValues = (doc: Document) => Array.from(doc.querySelectorAll('pre'), node => node.textContent);
function converted(html: string) {
  const result = htmlToMarkdown(html);
  if (!result.ok) throw new Error(result.message);
  return result;
}
async function publish(markdown: string) {
  const doc = await realDoc(markdown, 'BUS-01', {cover:false, toc:false});
  const html = await exportHtml({...doc, profile:'standalone', fontSource:nodeFontSource});
  expect(html.status).toBe('pass');
  const print = await buildPrintPayload(doc.snapshot, doc.body, {fontSource:nodeFontSource});
  return [doc.body.html, html.html!, print.bodyInner, await composeBook(print)].map(parse);
}

describe('DOC-02 clipboard PRE contents', () => {
  it('preserves exact code from sanitized input through Markdown, preview, HTML and both print paths', async () => {
    const input = '<h1>Code Samples</h1><p>Before</p>' + [
      '<pre><code></code></pre>',
      '<pre><code>x</code></pre>',
      '<pre><code>x\n</code></pre>',
      '<pre><code>x\n\n</code></pre>',
      '<pre><code>\nx</code></pre>',
      '<pre><code>\n\nx</code></pre>',
      '<pre><code>\n\n</code></pre>',
      '<pre><code class="language-js">\n\tlet x = 42;  \n\n  return x;\t\n\n</code></pre>',
      '<pre><code class="language-unknown"><span>x</span> &amp; &lt;  \n\t\n</code></pre>',
      '<pre>\n\nraw\n\n</pre>',
      '<pre><code>literal <script>removed()</script>&#96;&#96;&#96;\n</code></pre>',
    ].join('') + '<p>After</p>';
    const original = parse(input);
    original.querySelector('script')!.remove();
    const expected = codeValues(original);
    const output = converted(input);
    expect(output.issues.map(i=>i.code)).toContain('SECURITY_ELEMENT_REMOVED');
    expect(output.markdown).not.toContain('removed()');
    expect(parseMarkdown(output.markdown).tree.children.flatMap(n=>n.type === 'code' ? [n.value] : [])).toEqual(expected);
    for (const doc of await publish(output.markdown)) {
      expect(codeValues(doc)).toEqual(expected);
      expect(doc.body.textContent).toContain('Before');
      expect(doc.body.textContent).toContain('After');
    }
  });

  it('keeps the raw paste and preformatted text alongside math, hard breaks and tables', async () => {
    const html = '<p>Begin<br><span data-tex=" y ">y</span><br>Next</p>' +
      '<table><tr><td>Cell</td><td>42</td></tr></table><pre><code>\nA\n\nB  \t\n\n</code></pre><p>End</p>';
    const original = parse(html);
    const ledger = new PasteLedger();
    const paste = ledger.pasteAtCursor({start:0,end:0}, {plain:'Begin Next Cell 42 A B End',html});
    if (!paste.ok) throw new Error(paste.message);
    const result = ledger.convertFragment(paste.fragment.id);
    if (!result.ok) throw new Error(result.message);
    expect(ledger.fragment(paste.fragment.id)?.rawHtml).toBe(html);
    for (const doc of await publish(ledger.text)) {
      expect(codeValues(doc)).toEqual(codeValues(original));
      expect(doc.querySelector('.pf-math')?.getAttribute('data-tex')).toBe(' y ');
      expect(doc.querySelector('.pf-math')?.closest('p')?.querySelectorAll('br')).toHaveLength(2);
      expect(Array.from(doc.querySelectorAll('td'), cell=>cell.textContent)).toEqual(['Cell','42']);
    }
  });

  it('keeps formula-like attributes inside PRE literal when actual math is present elsewhere', async () => {
    const input = '<pre><code><span data-tex="x">x</span>\n\n</code></pre>' +
      '<pre><code data-pf-formula="inline">y\n\n</code></pre><p>Result <span data-tex="z">z</span></p>';
    const original = parse(input);
    for (const doc of await publish(converted(input).markdown)) {
      expect(codeValues(doc)).toEqual(codeValues(original));
      expect(Array.from(doc.querySelectorAll('.pf-math'), n=>n.getAttribute('data-tex'))).toEqual(['z']);
    }
  });

  it('keeps the raw HTML and the previous editor text if a literal CR cannot survive the conversion', () => {
    const html = '<pre><code>a&#13;b</code></pre>';
    const ledger = new PasteLedger();
    const paste = ledger.pasteAtCursor({start:0,end:0}, {plain:'original',html});
    if (!paste.ok) throw new Error(paste.message);
    expect(ledger.convertFragment(paste.fragment.id)).toMatchObject({ok:false,code:'CLIPBOARD_INTEGRITY'});
    expect(ledger.text).toBe('original');
    expect(ledger.fragment(paste.fragment.id)?.rawHtml).toBe(html);
  });

  it('rejects a missing or extra line, a reordered block and a trimmed code payload against the original HTML', () => {
    const html = '<pre><code>x\n\n</code></pre><pre><code>\ty  </code></pre>';
    const original = parseHtmlWithinBudget(html);
    if (!original.ok) throw new Error(original.budget.message);
    const expected = clipboardMathInventory(original.tree, new WeakMap());
    const markdown = converted(html).markdown;
    expect(clipboardMathMatches(expected, markdown)).toBe(true);
    for (const altered of [markdown.replace('x\n\n', 'x\n'), markdown.replace('x\n', 'x\n\n'),
      markdown.replace('\ty  ', 'y'), converted('<pre><code>\ty  </code></pre><pre><code>x\n\n</code></pre>').markdown]) {
      expect(clipboardMathMatches(expected, altered)).toBe(false);
    }
  });
});
