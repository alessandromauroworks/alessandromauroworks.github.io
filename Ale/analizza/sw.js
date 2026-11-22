self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    const chiavi = await caches.keys();
    await Promise.all(chiavi.map((k) => caches.delete(k)));
    await self.registration.unregister();
    const finestre = await self.clients.matchAll({ type: 'window' });
    finestre.forEach((c) => c.navigate('https://convertitore-alessandro.alessandromauro.workers.dev/'));
  })());
});
