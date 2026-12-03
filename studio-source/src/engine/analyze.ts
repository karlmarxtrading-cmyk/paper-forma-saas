/**
 * MESIN-36 — pekerjaan analisis tanpa DOM. Dijalankan di Web Worker (engine.worker.ts) atau, bila Worker tidak
 * tersedia, di thread utama dengan jeda antar-fase (client.ts). Modul ini TIDAK boleh menyentuh `document`/`window`:
 * dibuktikan oleh tests/unit/engine/worker-handler.test.ts yang berjalan di lingkungan Node tanpa DOM.
 */
import { renderStage1, type CoreRenderOptions, type RenderStage1 } from '../core/render';
import type { IntegrityExpectation } from '../core/integrity';
import { parseForEditor } from '../core/markdown';
import { LONG_DOCUMENT_CHARS } from '../core/limits';
import { readSource, checkSourceImages, type ModelTask } from './source-model';
import { analyzeChars, type CharAnalysis } from '../core/chars';
import type { CoreIssue } from '../core/util';
import type { AssetPreflight } from '../core/assets';
export type { CharAnalysis };
import type { AssetRecord } from '../core/contracts';

/** Aset tanpa byte: tahap 1 hanya butuh id/path/mime/dimensi (src diisi di thread utama). */
export type AssetMeta = Omit<AssetRecord, 'bytes'> & { embeddedPixels?: number };
export interface AnalyzeInput { source: string; options: Omit<CoreRenderOptions, 'assets'> & { assets: AssetMeta[] } }

export interface AnalyzeResult { stage1: RenderStage1; expected: IntegrityExpectation; assets: AssetPreflight; chars: CharAnalysis; issues: CoreIssue[]; timings: Record<string, number> }

export type Phase = 'chars' | 'render' | 'integrity-model' | 'references';
export const PHASES: Phase[] = ['chars', 'render', 'integrity-model', 'references'];

export interface PhaseHooks { editorCheckpoint?: () => Promise<void>; startIndependentModel?: (input: AnalyzeInput) => ModelTask | undefined; onPhase?: (phase: Phase, index: number) => void | Promise<void>; checkpoint?: () => void | Promise<void> }

/** Jalankan seluruh fase analisis. `checkpoint` dipanggil di antara fase (pembatalan / jeda ke event loop). */
export async function analyze(input: AnalyzeInput, hooks: PhaseHooks = {}): Promise<AnalyzeResult> {
  const timings: Record<string, number> = {};
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());
  let t = now();
  await hooks.onPhase?.('chars', 0);
  const chars = analyzeChars(input.source);
  timings.chars = now() - t;
  await hooks.checkpoint?.();
  t = now();
  await hooks.onPhase?.('render', 1);
  const task = input.source.length >= LONG_DOCUMENT_CHARS ? hooks.startIndependentModel?.(input) : undefined;
  try {
    if (task) {
      // Start the independent parser before synchronous rendering occupies the parent worker.
      await task.started;
      await hooks.checkpoint?.();
    }
    const prepare = () => hooks.editorCheckpoint && !input.options.conversation && input.source.length >= LONG_DOCUMENT_CHARS
      ? parseForEditor(input.source, hooks.editorCheckpoint) : undefined;
    const stage1 = await renderStage1(input.source, input.options as unknown as CoreRenderOptions, await prepare(), hooks.editorCheckpoint);
    timings.render = now() - t;
    await hooks.checkpoint?.();
    t = now();
    await hooks.onPhase?.('integrity-model', 2);
    const concurrent = await task?.result;
    if (task) await hooks.checkpoint?.();
    const serial = concurrent ? undefined : readSource(input, await prepare());
    const expected = concurrent?.expected ?? serial!.expected;
    timings.integrityModel = concurrent?.integrityMs ?? (now() - t);
    await hooks.checkpoint?.();
    t = now();
    await hooks.onPhase?.('references', 3);
    const assets = concurrent?.assets ?? checkSourceImages(input, serial?.parsed);
    timings.references = concurrent?.referencesMs ?? (now() - t);
    return { stage1, expected, assets, chars, issues: [], timings };
  } finally { task?.dispose(); }
}
