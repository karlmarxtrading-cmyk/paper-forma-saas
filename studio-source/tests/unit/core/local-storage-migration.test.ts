import 'fake-indexeddb/auto';
import { openDB } from 'idb';
import { expect, it } from 'vitest';
import { IdbProjectStorage } from '../../../src/core/storage';
import { createProject, commitRevision } from '../../../src/core/projects';
import { canonicalJson, sha256HexSync } from '../../../src/core/hash';

it('authenticates the original RC13 record before local-policy migration and preserves concurrent edits', async () => {
  const name = 'pf-local-migration-' + crypto.randomUUID();
  const store = new IdbProjectStorage(indexedDB, name);
  expect(await store.available()).toBe(true);
  const raw = createProject({ source: '# Catatan\n\n![aset](https://example.invalid/gambar.png)\n\n```js\n\nx\n\n```' });
  raw.settings = { ...raw.settings, allowExternalImages: true };
  const token = sha256HexSync(canonicalJson({
    ...raw, history: raw.history.map(h => sha256HexSync(canonicalJson(h))), assets: [],
  }));
  const db = await openDB(name, 1);
  try {
    await db.put('projects', { ...raw, _saveToken: token });
    const first = await store.load(raw.projectId);
    const second = await store.load(raw.projectId);
    expect(first?.settings.allowExternalImages).toBe(false);
    expect(first?.source).toBe(raw.source);
    expect(first?.revision).toBe(raw.revision + 1);
    expect((await db.get('projects', raw.projectId))._saveToken).toBe(token);
    if (!first || !second) throw Error('Expected RC13 project in both tabs');
    const edit = commitRevision(first, { source: raw.source + '\nA' }, 'Tab A');
    const other = commitRevision(second, { source: raw.source + '\nB' }, 'Tab B');
    expect((await store.save(edit)).status).toBe('saved');
    const conflict = await store.save(other);
    expect(conflict.status).toBe('conflict');
    expect((await store.load(conflict.recoveryId!))?.source).toBe(other.source);
    expect((await store.load(raw.projectId))?.source).toBe(edit.source);
    await db.put('projects', { ...raw, source: raw.source + '\nwrong', _saveToken: token });
    expect(await store.load(raw.projectId)).toBeNull();
  } finally { db.close(); await store.close(); }
});
