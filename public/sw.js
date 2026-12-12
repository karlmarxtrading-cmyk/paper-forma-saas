// Retire PaperForma application caches only. IndexedDB and local project files are untouched.
self.addEventListener('install', event => event.waitUntil(self.skipWaiting()));
self.addEventListener('activate', event => event.waitUntil((async () => {
    await self.registration.unregister();
    for (const name of await caches.keys()) {
        if (name.startsWith('paperforma-release-') || name.startsWith('paperforma.studio.offline.v1.') || name === 'paperforma.studio.offline.state.v1') await caches.delete(name);
    }
})()));
