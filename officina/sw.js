/* Officina: service worker.
   1) Riceve ciò che Antonio condivide da WhatsApp (POST a ./condividi), lo mette da parte in IndexedDB e rimanda alla pagina.
   2) Tiene in cache SOLO l'involucro dell'app (pagina, motore dei disegni lettore-dxf.js, manifest, icone e le due librerie locali con versione esatta),
      così l'app installata si apre anche senza rete. La pagina si aggiorna da sola in sottofondo («stale-while-revalidate»):
      la versione nuova arriva al prossimo avvio e la pagina avvisa con «C'è una versione nuova».
   REGOLA DI SICUREZZA: niente di Supabase, nessuna foto, nessun file dei clienti e nessuna richiesta con Authorization
   passa mai dalla cache: tutto il resto va dritto alla rete.
   A ogni rilascio cambia VERSIONE: il nome della cache cambia e le cache vecchie si cancellano in «activate». */
var VERSIONE = '2026-12-29.4';
var PREFISSO = 'officina-involucro-';
var CACHE = PREFISSO + VERSIONE;
var BASE = self.registration.scope;
var INDEX = new URL('./index.html', BASE).href;
/* le due librerie ora sono copie locali (cartella librerie/): stanno nell'involucro come tutto il resto, niente più internet */
var INVOLUCRO = [INDEX, new URL('./lettore-dxf.js', BASE).href, new URL('./controlli.js', BASE).href, new URL('./pezzi.js', BASE).href, new URL('./comando.js', BASE).href, new URL('./lettura.js', BASE).href, new URL('./scanner.js', BASE).href, new URL('./lettore-foto.js', BASE).href, new URL('./compositore.js', BASE).href, new URL('./preventivi.js', BASE).href, new URL('./vista3d.js', BASE).href, new URL('./quote.js', BASE).href, new URL('./suoni.js', BASE).href, new URL('./cad3d.js', BASE).href, new URL('./cad2d.js', BASE).href, new URL('./manifest.webmanifest', BASE).href, new URL('./icone/officina-v2-16.png', BASE).href, new URL('./icone/officina-v2-32.png', BASE).href, new URL('./icone/officina-v2-48.png', BASE).href, new URL('./icone/officina-v2-192.png', BASE).href, new URL('./icone/officina-v2-apple-180.png', BASE).href, new URL('./img/home-laser.png', BASE).href,
  new URL('./librerie/supabase-js-2.45.4.umd.js', BASE).href, new URL('./librerie/three-0.160.0.module.min.js', BASE).href];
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

/* ---- cache dell'involucro ---- */
self.addEventListener('install', function (ev) {
  ev.waitUntil((async function () {
    var primaVolta = !(await caches.keys()).some(function (n) { return n.indexOf(PREFISSO) === 0; });
    var c = await caches.open(CACHE);
    await Promise.all(INVOLUCRO.map(function (u) { return c.add(new Request(u, { cache: 'reload' })); }));
    /* prima installazione dell'involucro: si attiva subito. Dopo, aspetta il «Aggiorna» di Antonio: niente ricariche a sorpresa */
    if (primaVolta) await self.skipWaiting();
  })());
});
self.addEventListener('activate', function (ev) {
  ev.waitUntil((async function () {
    var nomi = await caches.keys();
    await Promise.all(nomi.filter(function (n) { return n.indexOf(PREFISSO) === 0 && n !== CACHE; }).map(function (n) { return caches.delete(n); }));
    await self.clients.claim();
  })());
});
self.addEventListener('message', function (ev) { if (ev.data && ev.data.tipo === 'attiva') self.skipWaiting(); });

function avvisaNuova() {
  self.clients.matchAll({ type: 'window' }).then(function (cs) { cs.forEach(function (c) { c.postMessage({ tipo: 'nuova-versione' }); }); });
}
/* la pagina: si risponde subito con la copia, intanto si controlla la rete e si aggiorna la copia */
async function rispondiPagina(ev) {
  var cache = await caches.open(CACHE);
  var vecchia = await cache.match(INDEX);
  var rete = fetch(INDEX, { cache: 'no-cache' }).then(async function (r) {
    if (r && r.ok) {
      var cambiata = true;
      if (vecchia) { try { cambiata = (await vecchia.text()) !== (await r.clone().text()); } catch (e) { cambiata = true; } }
      await cache.put(INDEX, r.clone());
      if (vecchia && cambiata) avvisaNuova();
    }
    return r;
  }).catch(function () { return null; });
  if (vecchia) { ev.waitUntil(rete); return vecchia.clone(); }   /* alla pagina va una copia: l'originale serve per il confronto */
  var r = await rete;
  return r || new Response('Senza rete e senza copia salvata: apri il pannello una volta con la rete.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
}
async function daCache(req, ev) {
  var cache = await caches.open(CACHE);
  var c = await cache.match(req.url);
  var rete = fetch(req).then(function (r) { if (r && r.ok) cache.put(req.url, r.clone()); return r; }).catch(function () { return null; });
  if (c) { ev.waitUntil(rete); return c; }
  var r = await rete;
  return r || Response.error();
}

self.addEventListener('fetch', function (ev) {
  var req = ev.request, u = new URL(req.url);
  /* condividi da WhatsApp: com'era */
  if (req.method === 'POST') {
    if (u.origin !== self.location.origin) return;
    if (u.pathname !== new URL('./condividi', self.registration.scope).pathname) return;
    ev.respondWith(gestisci(req));
    return;
  }
  if (req.method !== 'GET') return;
  if (req.headers.has('authorization') || /supabase\.co$/.test(u.hostname)) return;   /* mai in cache */
  if (u.origin === self.location.origin) {
    if ((req.mode === 'navigate' && u.pathname === new URL('./', BASE).pathname) || u.pathname === new URL('./index.html', BASE).pathname) { ev.respondWith(rispondiPagina(ev)); return; }
    if (INVOLUCRO.indexOf(u.origin + u.pathname) !== -1) { ev.respondWith(daCache(req, ev)); return; }
    return;
  }
});
