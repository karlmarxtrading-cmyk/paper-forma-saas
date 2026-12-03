import { expect, it } from 'vitest';
import { createAssetRecord } from '../../../src/core/assets';
import { makeSnapshot } from '../../../src/core/hash';
import { createProject, historyStateJson, commitRevision, exportBundle, importBundle, restoreRevisionChanges } from '../../../src/core/projects';
import { fxBytes } from './fx';

it('verifies portable content, preserves local assets and typography, resets sender permission including in historical revisions', async () => {
  const owner = createProject({ source: '![Chart](chart.png)' });
  const image = await createAssetRecord(fxBytes('assets/chart.png'), 'chart.png', 'upload');
  if (!image.ok) throw new Error(image.message);
  const original = commitRevision(owner, { assets: [image.asset], settings: {
    ...owner.settings, allowExternalImages: true, paper: 'A5',
  } }, 'allow-image');
  const edited = commitRevision(original, { source: '# Report\n\n' + original.source }, 'heading');
  const imported = await importBundle((await exportBundle(edited)).bytes);
  if (!imported.ok) throw new Error(imported.message);
  expect(edited.settings.allowExternalImages).toBe(false);
  expect(imported.project.settings).toEqual({ ...edited.settings, allowExternalImages: false });
  expect(imported.project.source).toBe(edited.source);
  expect(imported.project.assets[0]!.bytes).toEqual(image.asset.bytes);
  const restored = restoreRevisionChanges(imported.project, original.revision);
  expect(restored.changes.source).toBe(original.source);
  expect(restored.changes.settings?.allowExternalImages).toBe(false);
  const consentedHere = commitRevision(imported.project, { settings: {
    ...imported.project.settings, allowExternalImages: true,
  } }, 'recipient opted in');
  expect(restoreRevisionChanges(consentedHere, original.revision).changes.settings?.allowExternalImages).toBe(false);
});

it('freezes a legacy project and restores its historical settings without reviving network grants', async () => {
  const current = createProject({ source: '# Notes\n\n![Chart](https://example.invalid/chart.png)' });
  const legacy = { ...current, settings: { ...current.settings, allowExternalImages: true } };
  const historical = historyStateJson(legacy);
  legacy.history = [{ revision: 0, at: legacy.createdAt, label: 'legacy grant', source: legacy.source, stateJson:historical }];
  const view = await makeSnapshot(legacy);
  expect(view.source).toBe(legacy.source);
  expect(view.settings).toEqual({ ...legacy.settings, allowExternalImages:false });
  const next = commitRevision(legacy, { source: legacy.source+'\n\nRevised' }, 'edit');
  expect(next.settings.allowExternalImages).toBe(false);
  const restored = restoreRevisionChanges(next,0);
  expect(restored.changes.source).toBe(legacy.source);
  expect(restored.changes.settings?.allowExternalImages).toBe(false);
  expect(next.history[0]?.stateJson).toBe(historical);
  expect(legacy.settings.allowExternalImages).toBe(true);
});
