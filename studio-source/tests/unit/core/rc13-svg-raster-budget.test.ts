// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { zipSync } from 'fflate';
import { AssetStore, assetDataUrl, createAssetRecord, pixelsOf, sanitizeSvgBytes } from '../../../src/core/assets';
import { LIMITS } from '../../../src/core/limits';
import { createProject, exportBundle, importBundle } from '../../../src/core/projects';
import { validateProject } from '../../../src/core/schema';
import { importZip } from '../../../src/core/zip';
import { assetMeta } from '../../../src/engine/client';
import { analyze } from '../../../src/engine/analyze';
import { DiagramRasterBudget } from '../../../src/render/diagram-raster';
import { exportHtml } from '../../../src/render/exports';
import { composeBook } from '../../../src/render/flow-book';
import { buildPrintPayload } from '../../../src/render/print-payload';
import { nodeFontSource, realDoc } from '../render/helpers';

const testBudget = vi.hoisted(() => ({ maxDimension: 32, maxPixels: 8, maxTotalPixels: 16 }));
vi.mock('../../../src/core/limits', async (load) => ({
  ...await load<typeof import('../../../src/core/limits')>(), IMAGE_BUDGET: testBudget,
}));

const raster = (n: number) => readFileSync('fixtures/rc12/raster/' + n + 'px.png');
const url = (n: number) => 'data:image/png;base64,' + raster(n).toString('base64');
const encode = (s: string) => new TextEncoder().encode(s);
const svg = (body: string) => encode('<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="8" height="1">' + body + '</svg>');
const image = (src: string, attr = 'href') => '<image ' + attr + '="' + src + '" width="8" height="1"/>';
async function asset(n: number, path: string) {
  const result = await createAssetRecord(svg(image(url(n))), path, 'upload');
  if (!result.ok) throw Error(result.message);
  return result.asset;
}
beforeEach(() => {
  Object.assign(testBudget, { maxDimension: 32, maxPixels: 8, maxTotalPixels: 16 });
});

describe('SEC-01 raster accounting using genuine 7, 8 and 9 pixel PNG files', () => {
  it.each(['href', 'xlink:href'])('applies the standalone raster limit inside SVG %s and preserves a safe image', async attr => {
    const below = await createAssetRecord(svg(image(url(7), attr)), 'portrait.svg', 'upload');
    expect(below.ok).toBe(true);
    if (!below.ok) throw Error(below.code);
    expect(pixelsOf(below.asset)).toBe(7);
    expect(atob(assetDataUrl(below.asset).split(',')[1]!)).toContain(url(7));
    expect(await createAssetRecord(raster(9), 'chart.png', 'upload')).toMatchObject({ok:false, code:'IMAGE_PIXELS_EXCEEDED'});
    expect(await createAssetRecord(svg(image(url(9), attr)), 'chart.svg', 'upload')).toMatchObject({ok:false, code:'IMAGE_PIXELS_EXCEEDED'});
  });
  it('validates MIME, bytes, dimensions, node type and supported encoding before producing an asset URL', async () => {
    const safe = url(8);
    const invalid = [
      image(safe.replace('image/png','image/jpeg')),
      image('data:image/png;base64,AA=='),
      image('data:image/png,plain'),
      '<feImage href="' + safe + '"/>',
      '<rect fill="url(' + safe + ')"/>',
      '<style>image{fill:url(' + safe + ')}</style>',
    ];
    for (const sample of invalid) expect(sanitizeSvgBytes(svg(sample))).toMatchObject({ok:false, code:'SVG_UNSAFE'});
    testBudget.maxDimension = 7;
    expect(await createAssetRecord(svg(image(safe)), 'chart.svg', 'upload')).toMatchObject({ok:false, code:'IMAGE_PIXELS_EXCEEDED'});
  });
  it('charges distinct rasters once within a wrapper and bounds repeated reference work', async () => {
    const safe = url(8);
    const repeated = svg(image(safe) + image(safe,'xlink:href') + '<use href="#local"/>');
    expect(sanitizeSvgBytes(repeated)).toMatchObject({ok:true, embeddedPixels:8});
    expect(sanitizeSvgBytes(svg(image(safe) + image(url(7))))).toMatchObject({ok:false, code:'IMAGE_PIXELS_EXCEEDED'});
    expect(sanitizeSvgBytes(svg(image(safe).repeat(257)))).toMatchObject({ok:false, code:'BUDGET_EXCEEDED'});
    expect(sanitizeSvgBytes(svg('<rect width="8" height="1"/>'))).toMatchObject({ok:true, embeddedPixels:0});
  });
  it('enforces container byte and markup limits before raster decoding', () => {
    const small = svg(image(url(7)));
    const decoder = vi.spyOn(globalThis, 'atob');
    try {
      expect(sanitizeSvgBytes(small, {...LIMITS, assetBytes:small.length - 1})).toMatchObject({ok:false, code:'BUDGET_EXCEEDED'});
      expect(sanitizeSvgBytes(small, {...LIMITS, maxNodes:2})).toMatchObject({ok:false, code:'BUDGET_EXCEEDED'});
      expect(decoder).not.toHaveBeenCalled();
    } finally { decoder.mockRestore(); }
  });
  it('keeps the current path intact on budget failure and enforces the project sum in ZIP and schema', async () => {
    const store = new AssetStore();
    const bytes = svg(image(url(8)));
    expect((await store.add(bytes, 'one.svg', 'upload')).ok).toBe(true);
    expect((await store.add(bytes, 'two.svg', 'upload')).ok).toBe(true);
    expect(await store.add(bytes, 'three.svg', 'upload')).toMatchObject({ok:false, code:'IMAGE_PIXELS_EXCEEDED'});
    expect(store.list().length).toBe(2);
    const entry = store.list()[0]!;
    expect(() => validateProject({...createProject(), assets:[...store.list(), {...entry,path:'third.svg'}]})).toThrow('asset.totalPixels');
    const zip = zipSync({'text.md': encode('OK'), 'one.svg':bytes, 'two.svg':bytes, 'three.svg':bytes}, {level:0});
    expect(await importZip(zip)).toMatchObject({ok:false, fatal:{code:'ASSET_REJECTED'}});
    expect((await store.add(svg(image(url(7))), 'one.svg', 'upload')).ok).toBe(true);
    expect(pixelsOf(store.get('one.svg')!)).toBe(7);
  });
  it('recomputes costs on .pfproj import even with old metadata and content aliases', async () => {
    const one = await asset(8,'one.svg');
    const project = {...createProject(), assets:[one, {...one,path:'two.svg'}]};
    const bundle = await exportBundle(project);
    const restored = await importBundle(bundle.bytes);
    if (!restored.ok) throw Error(restored.message);
    expect(restored.project.assets.map(pixelsOf)).toEqual([8,8]);
    testBudget.maxTotalPixels = 15;
    expect(await importBundle(bundle.bytes)).toMatchObject({ok:false});
    testBudget.maxPixels = 7;
    expect(await importBundle(bundle.bytes)).toMatchObject({ok:false});
  });
  it('shares the charged cost with ordinary inline images, the worker and the Mermaid quota', async () => {
    const one = await asset(8, 'one.svg'), aliases = [one, {...one,path:'two.svg'}];
    const metadata = assetMeta(aliases);
    expect(metadata.map(pixelsOf)).toEqual([8,8]);
    expect(metadata).not.toHaveProperty('0.bytes');
    const stage = await analyze({source:'![third](' + url(7) + ')', options:{assets:metadata,allowExternalImages:false,template:'BUS-01'}});
    expect(stage.stage1.issues).toContainEqual(expect.objectContaining({code:'IMAGE_PIXELS_EXCEEDED',blocking:true}));
    const ledger = new DiagramRasterBudget();
    ledger.seed(document.createElement('article'), aliases);
    await expect(ledger.begin().resolve(url(7))).rejects.toThrow();
  });
  it('retains a permitted raster in preview, standalone HTML and ordinary/book print payloads', async () => {
    const stored = await asset(8,'chart.svg');
    const doc = await realDoc('![Chart](chart.svg)','BUS-01',{cover:false,toc:false},1,[stored]);
    const opts = { fontSource:nodeFontSource };
    const out = await exportHtml({...doc,...opts,profile:'standalone'});
    const print = await buildPrintPayload(doc.snapshot, doc.body, opts);
    for (const html of [doc.body.html, out.html!, print.bodyInner, await composeBook(print)]) {
      const body = new DOMParser().parseFromString(html, 'text/html');
      const nested = body.querySelector('img')!.getAttribute('src')!;
      expect(atob(nested.split(',')[1]!)).toContain(url(8));
    }
  });
});
