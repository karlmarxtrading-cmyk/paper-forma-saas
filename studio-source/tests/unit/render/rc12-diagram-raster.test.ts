// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { createAssetRecord, inspectInlineImage } from '../../../src/core/assets';
import { listExternalImages, preflightImageSources } from '../../../src/core/preflight';
import { LIMITS } from '../../../src/core/limits';
import { DiagramRasterBudget } from '../../../src/render/diagram-raster';
import { checkedDiagram } from '../../../src/render/diagram-policy';

const bytes = (width: number) => readFileSync('fixtures/rc12/raster/' + width + 'px.png');
const png = (width: number) => 'data:image/png;base64,' + bytes(width).toString('base64');

describe('raster admission for Mermaid', () => {
  it('enforces each dimension, byte and pixel boundary using ordinary tiny PNGs', () => {
    for (const n of [7, 8, 9]) {
      expect(inspectInlineImage(png(n), LIMITS, {maxDimension: 8, maxPixels: 50}).ok).toBe(n <= 8);
      expect(inspectInlineImage(png(n), LIMITS, {maxDimension: 100, maxPixels: 8}).ok).toBe(n <= 8);
    }
    for (const delta of [-1, 0, 1]) {
      expect(inspectInlineImage(png(8), {...LIMITS, assetBytes: bytes(8).length + delta}).ok).toBe(delta >= 0);
    }
  });
  it('rejects MIME mismatches, invalid base64 and unreadable headers on the detached SVG', () => {
    for (const url of [png(7).replace('/png', '/jpeg'), 'data:image/png;base64,...', 'data:image/png;base64,AAAA']) {
      expect(() => checkedDiagram('<svg xmlns="http://www.w3.org/2000/svg"><image href="' + url + '"/></svg>', document)).toThrow();
    }
  });
  it('charges unique pixel and byte totals across diagrams, including ordinary document images', async () => {
    for (const kind of ['pixels','bytes']) for (const delta of [-1,0,1]) {
      const root = document.createElement('div'); root.innerHTML = '<img src="' + png(7) + '">';
      const ledger = new DiagramRasterBudget(kind === 'pixels' ? 15 + delta : 100, kind === 'bytes' ? bytes(7).length + bytes(8).length + delta : 1000);
      ledger.seed(root, []);
      const first = ledger.begin();
      expect((await first.resolve(png(7))).width).toBe(7);
      first.commit();
      const second = ledger.begin();
      const next = second.resolve(png(8));
      if (delta < 0) await expect(next).rejects.toThrow(/batas proyek/);
      else { expect((await next).width).toBe(8); second.commit(); }
    }
  });
  it('resolves project-relative diagram images and tracks only image fields in preflight', async () => {
    const source = [
      '```mermaid', 'flowchart LR', 'a@{ label: "image, img: ignored.png", img: "chart.png" }',
      'b@{ img: "http://example.invalid/p.png" }', 'c@{ img: "//example.invalid/q.png" }', '```',
      '[Site](https://example.invalid/guide)',
    ].join('\n');
    const row = await createAssetRecord(bytes(7), 'chapters/chart.png', 'upload');
    if (!row.ok) throw Error(row.message);
    const ledger = new DiagramRasterBudget();
    ledger.seed(document.createElement('div'), [row.asset], 'chapters/index.md');
    expect((await ledger.begin().resolve('chart.png')).dataUrl).toBe(png(7));
    const refs = listExternalImages(source);
    expect(refs.map(r=>[r.url,r.line])).toEqual([['http://example.invalid/p.png',4],['//example.invalid/q.png',5]]);
    const report = preflightImageSources([source], [row.asset], 'chapters/index.md');
    expect(report).toMatchObject({ total:3, resolved:['chart.png'], missing:[] });
  });
  it('uses only inspected project bytes and preserves quota after a failed transaction', async () => {
    const src = 'https://example.invalid/swatch.png';
    const ledger = new DiagramRasterBudget(7,512);
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    try {
      await expect(ledger.begin().resolve(src)).rejects.toThrow(/salinan lokal/);
      await expect(ledger.begin().resolve(png(8))).rejects.toThrow(/batas proyek/);
      const result = await createAssetRecord(bytes(7), src, 'remote-copy');
      if (!result.ok) throw Error(result.message);
      ledger.seed(document.createElement('div'), [result.asset]);
      const transaction = ledger.begin();
      expect(await transaction.resolve(src)).toMatchObject({ width:7, dataUrl:png(7) });
      expect(await transaction.resolve(png(7))).toBe(await transaction.resolve(src));
      transaction.commit();
      await expect(ledger.begin().resolve(png(8))).rejects.toThrow(/batas proyek/);
      expect(fetchSpy).not.toHaveBeenCalled();
    } finally { fetchSpy.mockRestore(); }
  });
});
