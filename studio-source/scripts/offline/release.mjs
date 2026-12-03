import { createHash } from 'node:crypto';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

const digest = data => createHash('sha256').update(data).digest('hex');
const workerFile = new URL('./worker.js', import.meta.url);

async function webFiles(dir, relative = '') {
  const result = [];
  for (const item of await readdir(join(dir, relative), { withFileTypes: true })) {
    const path = relative ? relative + '/' + item.name : item.name;
    if (item.isDirectory()) result.push(...await webFiles(dir, path));
    else if (item.isFile() && !['_headers', 'sw.js', 'offline-inventory.json'].includes(path) && !path.endsWith('.map')) result.push(path);
  }
  return result.sort();
}

// Hash the actual emitted bytes, including public files and Vite's worker/lazy outputs.
export async function writeOfflineRelease(directory, version) {
  const entries = [];
  for (const file of await webFiles(directory)) {
    const bytes = await readFile(join(directory, file));
    entries.push({ path: '/studio/' + file, bytes: bytes.length, sha256: digest(bytes) });
  }
  const source = await readFile(workerFile, 'utf8');
  const inventory = { schema: 1, base: '/studio/', version, headersSha256: digest(await readFile(join(directory, '_headers'))), entries };
  const release = { ...inventory, id: digest(JSON.stringify(inventory) + '\n' + source) };
  const serialized = JSON.stringify(release);
  await writeFile(join(directory, 'offline-inventory.json'), serialized + '\n');
  await writeFile(join(directory, 'sw.js'), source.replace('/* INJECT_RELEASE */ null', () => serialized));
  return release;
}
