import { integrityExpectation, integrityFromParsed, type IntegrityExpectation } from '../core/integrity';
import { parseMarkdown } from '../core/markdown';
import { assetPreflight, preflightImageSources } from '../core/preflight';
import type { AssetRecord } from '../core/contracts';
import type { AssetPreflight } from '../core/assets';
import type { AnalyzeInput } from './analyze';

export function readSource(input: AnalyzeInput, prepared?: ReturnType<typeof parseMarkdown>) {
  // The source model is always parsed independently of the renderer tree.
  const { conversation, idPrefix } = input.options;
  const parsed = conversation ? undefined : prepared ?? parseMarkdown(input.source);
  const expected = parsed ? integrityFromParsed(parsed, idPrefix) : integrityExpectation(input.source, { conversation, idPrefix });
  return { expected, parsed };
}

export function checkSourceImages(input: AnalyzeInput, parsed: ReturnType<typeof parseMarkdown> | undefined): AssetPreflight {
  const { conversation, sourcePath } = input.options;
  const assets = input.options.assets as AssetRecord[];
  return parsed ? preflightImageSources([parsed], assets, sourcePath) : assetPreflight({ source: input.source, sourcePath, assets, conversation });
}

export interface IndependentModel {
  expected: IntegrityExpectation;
  assets: AssetPreflight;
  integrityMs: number;
  referencesMs: number;
}

export interface ModelTask {
  started: Promise<void>;
  result: Promise<IndependentModel | undefined>;
  dispose(): void;
}

export interface ModelRequest { type: 'source-model'; input: AnalyzeInput }
export type ModelReply = { kind: 'started' } | { kind: 'result'; value: IndependentModel } | { kind: 'failed' };
