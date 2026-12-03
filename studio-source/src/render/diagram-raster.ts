import { assetDataUrl, resolveAsset, inspectInlineImage, pixelsOf, type InlineImageInspection } from '../core/assets';
import type { AssetRecord } from '../core/contracts';
import { IMAGE_BUDGET, LIMITS } from '../core/limits';

type Accepted = Extract<InlineImageInspection, {ok: true}>;
type Resource = Pick<Accepted, 'id' | 'pixels' | 'byteLength'>;
export type DiagramRaster = Pick<Accepted, 'width' | 'height'> & { dataUrl: string };
/** One ledger per render. Project assets, ordinary inline images and diagram
 * rasters share their content digests. A failed diagram reserves no quota. */
export class DiagramRasterBudget {
  private ids = new Set<string>();
  private pixels = 0;
  private bytes = 0;
  private assets: readonly AssetRecord[] = [];
  private sourcePath?: string;
  constructor(private maxPixels = Number(IMAGE_BUDGET.maxTotalPixels), private maxBytes = LIMITS.totalProjectBytes) {}

  seed(root: HTMLElement, assets: readonly AssetRecord[], sourcePath?: string): void {
    this.assets = assets;
    this.sourcePath = sourcePath;
    for (const asset of assets) {
      this.ids.add(asset.id);
      this.pixels += pixelsOf(asset);
      this.bytes += asset.bytes.byteLength;
    }
    for (const img of root.querySelectorAll('img[src]')) {
      const src = img.getAttribute('src') || '';
      if (!/^data:image\/(png|jpeg|gif|webp);/i.test(src)) continue;
      const result = inspectInlineImage(src);
      if (result.ok) this.add(result);
    }
  }

  private add(row: Resource): void {
    if (this.ids.has(row.id)) return;
    this.ids.add(row.id); this.pixels += row.pixels; this.bytes += row.byteLength;
  }

  begin() {
    const pending = new Map<string, Resource>();
    const byUrl = new Map<string, Promise<DiagramRaster>>();
    const snapshots = new Map<string, DiagramRaster>();
    // Mermaid may lay out sibling nodes concurrently. Inspect one raster at a time and
    // stop the queue on failure.
    let previous: Promise<unknown> = Promise.resolve();
    let pixels = this.pixels, bytes = this.bytes;
    const inspect = (url: string): DiagramRaster => {
      if (pixels > this.maxPixels || bytes > this.maxBytes)
        throw new Error('Jumlah piksel atau byte gambar dokumen melewati batas proyek.');
      let dataUrl = url;
      if (!/^data:/i.test(url)) {
        const asset = resolveAsset(this.assets, url, this.sourcePath);
        if (!asset) throw new Error('Gambar diagram memerlukan salinan lokal. Unggah berkas melalui Aset.');
        dataUrl = assetDataUrl(asset);
      }
      const row = inspectInlineImage(dataUrl);
      if (!row.ok) throw new Error(row.message);
      if (!this.ids.has(row.id) && !pending.has(row.id)) {
        if (pixels + row.pixels > this.maxPixels || bytes + row.byteLength > this.maxBytes)
          throw new Error('Jumlah piksel atau byte gambar dokumen melewati batas proyek.');
        pixels += row.pixels; bytes += row.byteLength; pending.set(row.id, row);
      }
      const snapshot = snapshots.get(row.id) ?? {width: row.width, height: row.height, dataUrl};
      snapshots.set(row.id, snapshot);
      return snapshot;
    };
    return {
      resolve: (url: string): Promise<DiagramRaster> => {
        let result = byUrl.get(url);
        if (!result) {
          result = previous.then(() => inspect(url));
          byUrl.set(url, result); previous = result;
        }
        return result;
      },
      commit: () => { for (const row of pending.values()) this.add(row); },
    };
  }
}
