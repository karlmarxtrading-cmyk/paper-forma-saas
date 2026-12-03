// The build embeds the inventory here. This file runs only inside a browser ServiceWorker.
const RELEASE = /* INJECT_RELEASE */ null;
const BASE = RELEASE.base;
const NAME = 'paperforma.studio.offline.v1.' + RELEASE.id;
const STATE = 'paperforma.studio.offline.state.v1';
const STATE_KEY = new URL(BASE + '.paperforma/offline-state', self.location).href;
const ORIGIN = self.location.origin;
const entries = new Map(RELEASE.entries.map(entry => [entry.path, entry]));
const aliases = new Map([[BASE, BASE + 'index.html']]);
for (const {path} of RELEASE.entries) {
  if (path.endsWith('.html') && path !== BASE + 'index.html') aliases.set(path.slice(0, -5), path);
}
const key = entry => ORIGIN + entry.path;
const text = (body, status = 503) => new Response(body, {status, headers: {'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'}});
const digestHex = async bytes => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)), b => b.toString(16).padStart(2, '0')).join('');

async function matches(response, entry) {
  if (!response || (!response.ok && !(entry.path === BASE + '404.html' && response.status === 404))) return false;
  const bytes = await response.clone().arrayBuffer();
  return bytes.byteLength === entry.bytes && await digestHex(bytes) === entry.sha256;
}

async function download(entry) {
  const options = {cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer', redirect:'manual', mode:'same-origin'};
  let response = await fetch(key(entry), options);
  // Some static hosts canonicalize HTML URLs. Never follow an arbitrary Location.
  if (response.type === 'opaqueredirect' && entry.path.endsWith('.html')) {
    const clean = entry.path === BASE + 'index.html' ? BASE : entry.path.slice(0, -5);
    response = await fetch(ORIGIN + clean, {...options, redirect:'error'});
  }
  if (!await matches(response, entry)) throw new Error('ASSET_MISMATCH');
  // A Cache entry may have a clean-URL response URL. Keep content/framing headers from the host.
  return response;
}

async function walkInventory(repair) {
  const cache = await caches.open(NAME);
  // Each group settles before any failure is returned; a failed install cannot leave writers behind.
  for (let i = 0; i < RELEASE.entries.length; i += 6) {
    const batch = RELEASE.entries.slice(i, i + 6);
    const done = await Promise.allSettled(batch.map(async entry => {
      if (await matches(await cache.match(key(entry)), entry)) return;
      if (!repair) throw new Error('INCOMPLETE');
      await cache.put(key(entry), await download(entry));
      if (!await matches(await cache.match(key(entry)), entry)) throw new Error('INCOMPLETE');
    }));
    const failed = done.find(result => result.status === 'rejected');
    if (failed) throw failed.reason;
  }
}

const info = {version:RELEASE.version, id:RELEASE.id, files:entries.size, bytes:RELEASE.entries.reduce((total, entry) => total + entry.bytes, 0)};
const errorCode = error => error?.name === 'QuotaExceededError' ? 'QUOTA' : error?.name === 'SecurityError' ? 'DENIED' : 'INCOMPLETE';

async function releaseState() {
  const stored = await caches.match(STATE_KEY, {cacheName:STATE});
  if (!stored) return {};
  try { return await stored.json() || {}; } catch { return {}; }
}

self.addEventListener('install', event => event.waitUntil((async () => {
  let committed;
  try { committed = await releaseState(); await walkInventory(true); }
  catch (error) {
    if (committed && committed.active !== NAME && committed.previous !== NAME) {
      try { await caches.delete(NAME); } catch { /* Storage itself may be denied. */ }
    }
    for (const client of await self.clients.matchAll({includeUncontrolled:true,type:'window'})) {
      client.postMessage({type:'pf-offline-install-failed',code:errorCode(error)});
    }
    throw error;
  }
  // Updates remain waiting while any editor or print frame still uses the previous worker.
})()));

self.addEventListener('activate', event => event.waitUntil((async () => {
  const state = await caches.open(STATE);
  const previous = await releaseState();
  if (previous.active !== NAME) {
    await state.put(STATE_KEY, Response.json({active:NAME,previous:previous.active ?? null}));
    if (previous.previous && previous.previous !== NAME && previous.previous !== previous.active &&
        /^paperforma\.studio\.offline\.v1\.[a-f0-9]{64}$/.test(previous.previous)) await caches.delete(previous.previous);
  }
  // Do not claim uncontrolled clients, which may have loaded a different HTML version.
})()));

let repairing;
const repair = () => repairing ??= walkInventory(true).finally(() => { repairing = undefined; });
self.addEventListener('message', event => {
  const port = event.ports[0];
  if (event.origin !== ORIGIN || !port || !['pf-offline-verify','pf-offline-repair'].includes(event.data)) return;
  event.waitUntil((async () => {
    try {
      if (event.data === 'pf-offline-repair') await repair();
      else { if (repairing) await repairing; await walkInventory(false); }
      port.postMessage({...info,ready:true});
    } catch (error) { port.postMessage({...info,ready:false,code:errorCode(error)}); }
  })());
});

async function serve(entry, request) {
  try {
    const cache = await caches.open(NAME);
    let response = await cache.match(key(entry));
    if (!await matches(response, entry)) {
      response = await download(entry);
      await cache.put(key(entry), response.clone());
    }
    return request.method === 'HEAD' ? new Response(null,{status:response.status,headers:response.headers}) : response;
  } catch {
    for (const client of await self.clients.matchAll({type:'window'})) client.postMessage({type:'pf-offline-assets-missing'});
    // Only application bytes are repaired, never IndexedDB projects or user files.
    return text('PaperForma — Berkas aplikasi luring tidak lengkap. Sambungkan kembali lalu buka ulang untuk memulihkan aplikasi. / Offline application file unavailable. Reconnect and reopen to repair the installation.');
  }
}
self.addEventListener('fetch', event => {
  const request = event.request, url = new URL(request.url);
  if (!['http:','https:'].includes(url.protocol)) return;
  // A user-initiated, explicit top-level external link is a browser navigation, outside this app.
  if (request.mode === 'navigate' && request.destination === 'document' && url.origin !== ORIGIN) return;
  if (url.origin === ORIGIN && !url.pathname.startsWith(BASE)) return;
  const releaseFrame = [BASE+'print.html', BASE+'src/render/mermaid-frame.html'].includes(url.pathname)
    && url.search === '?release='+encodeURIComponent(RELEASE.version);
  if (url.origin !== ORIGIN || (url.search && !releaseFrame) || !['GET','HEAD'].includes(request.method)) {
    event.respondWith(text('Resource unavailable', 403)); return;
  }
  if (url.pathname === BASE + 'offline-inventory.json') {
    event.respondWith(new Response(request.method === 'HEAD' ? null : JSON.stringify(RELEASE)+'\n',{headers:{'Content-Type':'application/json','Cache-Control':'no-cache'}})); return;
  }
  const entry = entries.get(aliases.get(url.pathname) ?? url.pathname);
  event.respondWith(entry ? serve(entry, request) : text('Resource unavailable', 404));
});
