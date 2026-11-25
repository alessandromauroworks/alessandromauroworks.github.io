/* Officina: service worker minimo.
   Fa UNA cosa sola: riceve ciò che Antonio condivide da WhatsApp (POST a ./condividi),
   lo mette da parte in IndexedDB e rimanda alla pagina. Niente cache, niente offline:
   tutte le altre richieste vanno dritte alla rete. */
var DB = 'officina-condiviso', STORE = 'condivisi';

function apriDb() {
  return new Promise(function (ok, ko) {
    var r = indexedDB.open(DB, 1);
    r.onupgradeneeded = function () { r.result.createObjectStore(STORE, { keyPath: 'id' }); };
    r.onsuccess = function () { ok(r.result); };
    r.onerror = function () { ko(r.error); };
  });
}
function salvaRecord(rec) {
  return apriDb().then(function (db) {
    return new Promise(function (ok, ko) {
      var tx = db.transaction(STORE, 'readwrite');
      tx.objectStore(STORE).put(rec);
      tx.oncomplete = function () { db.close(); ok(); };
      tx.onerror = function () { db.close(); ko(tx.error); };
      tx.onabort = function () { db.close(); ko(tx.error); };
    });
  });
}
async function gestisci(req) {
  var dest = new URL('./?condiviso=1', self.registration.scope).href;
  try {
    var fd = await req.formData();
    var files = fd.getAll('file').filter(function (f) { return f && typeof f === 'object' && 'size' in f && f.size > 0; })
      .map(function (f) { return { name: f.name || 'file', type: f.type || '', blob: f }; });
    await salvaRecord({
      id: Date.now() + '-' + Math.random().toString(16).slice(2, 8),
      ts: Date.now(),
      title: String(fd.get('title') || ''), text: String(fd.get('text') || ''), url: String(fd.get('url') || ''),
      files: files
    });
  } catch (e) { /* se qualcosa va storto si apre comunque l'app */ }
  return Response.redirect(dest, 303);
}

self.addEventListener('install', function () { self.skipWaiting(); });
self.addEventListener('activate', function (ev) { ev.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', function (ev) {
  var req = ev.request;
  if (req.method !== 'POST') return;
  var u = new URL(req.url);
  if (u.origin !== self.location.origin) return;
  if (u.pathname !== new URL('./condividi', self.registration.scope).pathname) return;
  ev.respondWith(gestisci(req));
});
