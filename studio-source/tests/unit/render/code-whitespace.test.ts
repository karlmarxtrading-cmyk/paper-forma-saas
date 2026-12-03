// @vitest-environment jsdom
import { describe, it, expect, afterAll } from 'vitest';
import { writeFileSync } from 'node:fs';
import { parseMarkdown } from '../../../src/core/markdown';
import { renderStage1 } from '../../../src/core/render';
import { checkRenderIntegrity } from '../../../src/core/integrity';
import { exportHtml } from '../../../src/render/exports';
import { buildPrintPayload } from '../../../src/render/print-payload';
import { composeBook } from '../../../src/render/flow-book';
import { nodeFontSource, realDoc } from './helpers';

const parser = new DOMParser();
const codeTexts = (html: string) => Array.from(
  parser.parseFromString(html, 'text/html').querySelectorAll('pre'), pre => pre.textContent);
const options = { fontSource: nodeFontSource, renderMermaid: false };
const observations: Record<string, unknown> = {};
afterAll(() => {
  if (process.env.PF_CODE_WHITESPACE_EVIDENCE) {
    writeFileSync(process.env.PF_CODE_WHITESPACE_EVIDENCE, JSON.stringify({
      environment: 'Vitest / jsdom', observations,
    }, null, 2) + '\n');
  }
});

function fences(value: string, language = '') {
  return '```' + language + '\n' + value + '\n```';
}

describe('code whitespace from original input through final document parsing', () => {
  it('retains a leading LF in the minimal Markdown through both print formats', async () => {
    const source = fences('\nx', 'text');
    const expected = ['\nx'];
    const parsed = parseMarkdown(source).tree.children;
    const ast = parsed.map(node => node.type === 'code' && node.value);
    const stage = await renderStage1(source, { template: 'EDU-01', assets: [], allowExternalImages: false });
    const doc = await realDoc(source, 'EDU-01', { cover: false, toc: false });
    const integrity = checkRenderIntegrity(source, doc.body);
    const outcomes: Record<string, unknown> = {
      source, expected, ast, stage: codeTexts(stage.html), render: codeTexts(doc.body.html),
      issues: integrity.issues.map(issue => issue.code),
    };
    observations.minimal = outcomes;
    const errorCode = (error: unknown) => (error as { code?: string }).code ?? String(error);
    try {
      const output = await exportHtml({ ...doc, ...options, profile: 'standalone' });
      outcomes.html = codeTexts(output.html!);
    } catch (error) { outcomes.html = errorCode(error); }
    try {
      const payload = await buildPrintPayload(doc.snapshot, doc.body, options);
      outcomes.print = codeTexts(payload.bodyInner);
      outcomes.book = codeTexts(await composeBook(payload));
    } catch (error) { outcomes.print = errorCode(error); }
    expect(outcomes).toEqual({
      source, expected, ast: expected, stage: expected, render: expected, issues: [],
      html: expected, print: expected, book: expected,
    });
  });

  it('preserves edge and internal whitespace for all code representations after a heading', async () => {
    const cases: Array<[string, string]> = [];
    for (const prefix of ['', '\n', '\n\n']) {
      for (const suffix of ['', '\n', '\n\n']) {
        const value = prefix + '\tconst n = 1;  \n\n  return n;\t' + suffix;
        for (const lang of ['', 'text', 'javascript', 'paperforma-unknown']) {
          cases.push([fences(value, lang), value]);
        }
        // Use the original HTML parser's DOM before PaperForma parses or sanitizes it.
        for (const raw of [`<pre>${value}</pre>`, `<pre><code>${value}</code></pre>`]) {
          cases.push([raw, codeTexts(raw)[0]!]);
        }
      }
    }
    for (const value of ['', '\n', '\n\n', '  ', '\t', '<tag>&"']) cases.push([fences(value), value]);
    const source = ['# Code', ...cases.map(([md]) => md)].join('\n\n');
    const expected = cases.map(([, value]) => value);
    const ast = parseMarkdown(source).tree.children.filter(node => node.type === 'code').map(node => node.value);
    expect(ast).toEqual(cases.filter(([md]) => md.startsWith('```')).map(([, value]) => value));
    const stage = await renderStage1(source, { template: 'EDU-01', assets: [], allowExternalImages: false });
    const doc = await realDoc(source, 'EDU-01', { cover: false, toc: false });
    expect(codeTexts(stage.html)).toEqual(expected);
    expect(codeTexts(doc.body.html)).toEqual(expected);
    expect(checkRenderIntegrity(source, doc.body).ok).toBe(true);
    const html = await exportHtml({ ...doc, ...options, profile: 'standalone' });
    const print = await buildPrintPayload(doc.snapshot, doc.body, options);
    for (const output of [html.html!, print.bodyInner, await composeBook(print)]) {
      expect(codeTexts(output)).toEqual(expected);
    }
    observations.matrix = { blocks: cases.length, passed: true, expected };
  });

  it('still blocks removal of a real LF after rendering', async () => {
    const source = fences('x\n\ny', 'text');
    const doc = await realDoc(source, 'EDU-01', { cover: false, toc: false });
    const root = parser.parseFromString(doc.body.html, 'text/html').body;
    root.querySelector('pre code')!.textContent = 'x\ny';
    const body = { ...doc.body, html: root.innerHTML };
    expect(checkRenderIntegrity(source, body).issues.map(i => i.code)).toContain('INTEGRITY_CODE_CHANGED');
    await expect(exportHtml({ ...doc, body, ...options, profile: 'standalone' })).rejects.toMatchObject({ code: 'EXPORT_BLOCKED' });
    await expect(buildPrintPayload(doc.snapshot, body, options)).rejects.toMatchObject({ code: 'PRINT_BLOCKED' });
    observations.mutation = { expected: 'x\n\ny', changed: 'x\ny', blocked: true };
  });
});
