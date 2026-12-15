/* Lettore delle foto dei disegni per lo Scanner (fase 2-3, 15/12/2026).
   PP-OCRv3 (rilevamento + verso) e riconoscitore riallenato da Officina su fogli finti, in ONNX Runtime Web
   (WebAssembly, 1 thread), tutto nel browser: la foto non esce dal computer.
   Stessa catena del banco di prova (matrici/scanner-disegni/allenamento/leggi-posizioni.py):
   1) raddrizza la pagina (0/90/180/270°); 2) trova le scritte; 3) per le scatole quasi quadrate o verticali
   prova i 4 versi e tiene la lettura nettamente più sicura; 4) restituisce testo, posizione e verso. */
(function (radice) {
  'use strict';
  var S = { det: null, cls: null, rec: null, car: null, base: '' };
  function pausa() { return new Promise(function (r) { setTimeout(r, 0); }); }

  async function carica(base, avviso) {
    if (S.det) return 0;
    if (!radice.ort) throw new Error('Motore di lettura non caricato');
    var t0 = performance.now(); S.base = base;
    radice.ort.env.wasm.wasmPaths = new URL(base + 'ort/', location.href).href;
    radice.ort.env.wasm.numThreads = 1;
    var opz = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    if (avviso) avviso('Scarico il lettore (la prima volta circa 29 MB)…');
    S.det = await radice.ort.InferenceSession.create(base + 'modelli/ch_PP-OCRv3_det_infer.onnx', opz);
    S.cls = await radice.ort.InferenceSession.create(base + 'modelli/ch_ppocr_mobile_v2.0_cls_infer.onnx', opz);
    S.rec = await radice.ort.InferenceSession.create(base + 'modelli/rec-officina-1.onnx', opz);
    var testo = await (await fetch(base + 'modelli/caratteri.txt')).text();
    S.car = ['blank'].concat(testo.split('\n'), [' ']);
    return performance.now() - t0;
  }

  function dimensioni(src) { return { w: src.naturalWidth || src.width, h: src.naturalHeight || src.height }; }
  function tela(w, h) { var c = document.createElement('canvas'); c.width = w; c.height = h; return c; }
  function canvasDa(src, w, h, sx, sy, sw, sh) {
    var c = tela(w, h), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    if (sw != null) x.drawImage(src, sx, sy, sw, sh, 0, 0, w, h); else x.drawImage(src, 0, 0, w, h);
    return c;
  }
  function ruota(src, gradi) {   /* senso orario */
    var d = dimensioni(src);
    if (!gradi) return canvasDa(src, d.w, d.h);
    var c = gradi === 180 ? tela(d.w, d.h) : tela(d.h, d.w), x = c.getContext('2d');
    x.translate(c.width / 2, c.height / 2); x.rotate(gradi * Math.PI / 180); x.drawImage(src, -d.w / 2, -d.h / 2);
    return c;
  }
  function tensore(c, media, dev, larghezzaPiena) {
    var w = c.width, h = c.height, W = larghezzaPiena || w;
    var d = c.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, w, h).data;
    var out = new Float32Array(3 * h * W), piano = h * W;
    for (var y = 0; y < h; y++) for (var x = 0; x < w; x++) {
      var i = (y * w + x) * 4, j = y * W + x;
      out[j] = (d[i + 2] / 255 - media[0]) / dev[0];
      out[piano + j] = (d[i + 1] / 255 - media[1]) / dev[1];
      out[2 * piano + j] = (d[i] / 255 - media[2]) / dev[2];
    }
    return new radice.ort.Tensor('float32', out, [1, 3, h, W]);
  }

  async function rileva(src) {
    var d = dimensioni(src), r = 1;
    if (Math.min(d.w, d.h) < 736) r = 736 / Math.min(d.w, d.h);
    var w = Math.max(32, Math.round(d.w * r / 32) * 32), h = Math.max(32, Math.round(d.h * r / 32) * 32);
    var out = await S.det.run({ x: tensore(canvasDa(src, w, h), [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]) });
    return scatole(out[Object.keys(out)[0]].data, w, h, d.w / w, d.h / h);
  }
  function scatole(p, w, h, kx, ky) {
    var n = w * h, bin = new Uint8Array(n), dil = new Uint8Array(n), i, x, y;
    for (i = 0; i < n; i++) bin[i] = p[i] > 0.3 ? 1 : 0;
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      if (bin[i] || (x > 0 && bin[i - 1]) || (y > 0 && bin[i - w]) || (x > 0 && y > 0 && bin[i - w - 1])) dil[i] = 1;
    }
    var vista = new Uint8Array(n), res = [], pila = new Int32Array(n);
    for (i = 0; i < n; i++) {
      if (!dil[i] || vista[i]) continue;
      var sp = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0, somma = 0, riga = {};
      pila[sp++] = i; vista[i] = 1;
      while (sp) {
        var k = pila[--sp], kx2 = k % w, ky2 = (k / w) | 0;
        area++; somma += p[k];
        if (kx2 < x0) x0 = kx2; if (kx2 > x1) x1 = kx2; if (ky2 < y0) y0 = ky2; if (ky2 > y1) y1 = ky2;
        var rr = riga[ky2]; if (!rr) riga[ky2] = [kx2, kx2]; else { if (kx2 < rr[0]) rr[0] = kx2; if (kx2 > rr[1]) rr[1] = kx2; }
        var vic = [k - 1, k + 1, k - w, k + w];
        for (var v = 0; v < 4; v++) {
          var q = vic[v];
          if (q < 0 || q >= n || vista[q] || !dil[q]) continue;
          if ((v === 0 && kx2 === 0) || (v === 1 && kx2 === w - 1)) continue;
          vista[q] = 1; pila[sp++] = q;
        }
      }
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.min(bw, bh) < 3 || somma / area < 0.5) continue;
      var R = rettangoloMinimo(riga);
      if (Math.min(R.a, R.b) < 3) continue;
      var dist = (R.a * R.b * 1.6) / (2 * (R.a + R.b));
      var A = R.a + 2 * dist, Bb = R.b + 2 * dist;
      if (Math.min(A, Bb) < 5) continue;
      /* lato «larghezza» = quello più vicino all'orizzontale */
      var ang = R.ang, ww = A, hh = Bb;
      while (ang > Math.PI / 4) { ang -= Math.PI / 2; var t1 = ww; ww = hh; hh = t1; }
      while (ang <= -Math.PI / 4) { ang += Math.PI / 2; var t2 = ww; ww = hh; hh = t2; }
      var cxs = R.cx * kx, cys = R.cy * ky, ws = ww * kx, hs = hh * ky;
      var ex = Math.abs(ws * Math.cos(ang)) + Math.abs(hs * Math.sin(ang)), ey = Math.abs(ws * Math.sin(ang)) + Math.abs(hs * Math.cos(ang));
      res.push({ x: cxs - ex / 2, y: cys - ey / 2, w: ex, h: ey, cx: cxs, cy: cys, rw: ws, rh: hs, ang: ang });
    }
    res.sort(function (a, b) { return Math.abs(a.y - b.y) < 10 ? a.x - b.x : a.y - b.y; });
    return res;
  }
  /* rettangolo di area minima che contiene la componente (inviluppo convesso + lati dell'inviluppo) */
  function rettangoloMinimo(riga) {
    var pt = [];
    Object.keys(riga).forEach(function (y) { var r = riga[y]; y = +y; pt.push([r[0], y], [r[0], y + 1], [r[1] + 1, y], [r[1] + 1, y + 1]); });
    pt.sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cr(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lo = [], up = [], i;
    for (i = 0; i < pt.length; i++) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], pt[i]) <= 0) lo.pop(); lo.push(pt[i]); }
    for (i = pt.length - 1; i >= 0; i--) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], pt[i]) <= 0) up.pop(); up.push(pt[i]); }
    var hull = lo.slice(0, -1).concat(up.slice(0, -1)), best = null;
    for (i = 0; i < hull.length; i++) {
      var p0 = hull[i], p1 = hull[(i + 1) % hull.length], ang = Math.atan2(p1[1] - p0[1], p1[0] - p0[0]), c = Math.cos(ang), s = Math.sin(ang);
      var mnu = 1e9, mxu = -1e9, mnv = 1e9, mxv = -1e9;
      hull.forEach(function (q) { var u = q[0] * c + q[1] * s, v = -q[0] * s + q[1] * c; if (u < mnu) mnu = u; if (u > mxu) mxu = u; if (v < mnv) mnv = v; if (v > mxv) mxv = v; });
      var ar = (mxu - mnu) * (mxv - mnv);
      if (!best || ar < best.ar) { var mu = (mnu + mxu) / 2, mv = (mnv + mxv) / 2; best = { ar: ar, a: mxu - mnu, b: mxv - mnv, ang: ang, cx: mu * c - mv * s, cy: mu * s + mv * c }; }
    }
    return best || { a: 0, b: 0, ang: 0, cx: 0, cy: 0 };
  }
  /* ritaglio raddrizzato della scatola ruotata */
  function ritaglioRuotato(img, b) {
    if (b.rw == null) return canvasDa(img, Math.max(1, Math.round(b.w)), Math.max(1, Math.round(b.h)), b.x, b.y, b.w, b.h);
    var c = tela(Math.max(1, Math.round(b.rw)), Math.max(1, Math.round(b.rh))), x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height);
    x.translate(c.width / 2, c.height / 2); x.rotate(-b.ang); x.drawImage(img, -b.cx, -b.cy);
    return c;
  }
  function gira90(c) { var r = tela(c.height, c.width), x = r.getContext('2d'); x.translate(0, r.height); x.rotate(-Math.PI / 2); x.drawImage(c, 0, 0); return r; }
  function gira180(c) { var r = tela(c.width, c.height), x = r.getContext('2d'); x.translate(c.width, c.height); x.rotate(Math.PI); x.drawImage(c, 0, 0); return r; }
  function riduci(c, H, Wmax) { return canvasDa(c, Math.min(Wmax, Math.max(1, Math.ceil(H * c.width / c.height))), H); }
  async function verso(c) {
    var o = await S.cls.run({ x: tensore(riduci(c, 48, 192), [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], 192) });
    var p = o[Object.keys(o)[0]].data;
    return p[1] > p[0] && p[1] > 0.9 ? gira180(c) : c;
  }
  async function leggiRitaglio(c) {
    var r = riduci(c, 48, 2400);
    var o = await S.rec.run({ x: tensore(r, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], Math.max(320, r.width)) });
    var out = o[Object.keys(o)[0]], T = out.dims[1], K = out.dims[2], d = out.data, testo = '', prev = 0, sc = 0, nsc = 0;
    for (var i = 0; i < T; i++) {
      var best = 0, bv = -1;
      for (var k = 0; k < K; k++) { var v = d[i * K + k]; if (v > bv) { bv = v; best = k; } }
      if (best !== 0 && best !== prev) { var ch = S.car[best] || ''; testo += ch === 'Φ' ? 'Ø' : ch; sc += bv; nsc++; }
      prev = best;
    }
    return { testo: testo, punti: nsc ? sc / nsc : 0 };
  }
  function larghe(lista) { return lista.filter(function (b) { return (b.rw || b.w) > 1.5 * (b.rh || b.h); }); }

  async function raddrizza(src) {
    var d = dimensioni(src), k = Math.min(1, 1300 / Math.max(d.w, d.h));
    var piccola = canvasDa(src, Math.round(d.w * k), Math.round(d.h * k));
    var a0 = larghe(await rileva(piccola)), a90 = larghe(await rileva(ruota(piccola, 90)));
    var coppia = a0.length >= a90.length ? [0, 180] : [90, 270], meglio = coppia[0], punti = -1;
    for (var g = 0; g < 2; g++) {
      var im = ruota(piccola, coppia[g]);
      var bx = larghe(await rileva(im)).sort(function (a, b) { return (b.rw || b.w) - (a.rw || a.w); }).slice(0, 12);
      if (!bx.length) continue;
      var s = 0;
      for (var i = 0; i < bx.length; i++) s += (await leggiRitaglio(ritaglioRuotato(im, bx[i]))).punti;
      if (s / bx.length > punti) { meglio = coppia[g]; punti = s / bx.length; }
    }
    return meglio;
  }

  /* lettura completa: { giro, W, H, testi: [{ t, s, x, y, w, h, verso }], tempi } */
  async function leggi(src, avviso) {
    var t0 = performance.now();
    if (avviso) avviso('Raddrizzo la pagina…'); await pausa();
    var giro = await raddrizza(src), img = ruota(src, giro), t1 = performance.now();
    if (avviso) avviso('Cerco le scritte…'); await pausa();
    var sc = await rileva(img), testi = [];
    for (var i = 0; i < sc.length; i++) {
      if (avviso && i % 5 === 0) { avviso('Leggo le scritte… ' + (i + 1) + ' di ' + sc.length); await pausa(); }
      var b = sc[i], bw = b.rw != null ? b.rw : b.w, bh = b.rh != null ? b.rh : b.h, rap = bh / Math.max(bw, 1);
      var c = ritaglioRuotato(img, b);
      var base = rap >= 1.5 ? gira90(c) : c;
      var prove = [{ c: base, v: rap >= 1.5 ? 'v' : 'o' }];
      if (rap >= 0.8) {
        var g = gira90(c);
        /* verso della quota sul disegno: scatola alta = verticale; quasi quadrata = verticale solo se vince la lettura girata */
        /* prima la lettura dal basso verso l'alto (regola dei disegni: quote verticali leggibili da destra), poi le altre */
        prove.push({ c: gira180(g), v: 'v' }, { c: g, v: 'v' }, { c: gira180(base), v: prove[0].v });
      }
      var migliore = null;
      for (var p = 0; p < prove.length; p++) {
        var l = await leggiRitaglio(await verso(prove[p].c));
        if (!migliore || l.punti > migliore.punti + 0.08) migliore = { testo: l.testo, punti: l.punti, v: prove[p].v };
      }
      if (migliore.testo && migliore.punti >= 0.5) testi.push({ t: migliore.testo, s: Math.round(migliore.punti * 1000) / 1000, x: b.cx != null ? b.cx : b.x + b.w / 2, y: b.cy != null ? b.cy : b.y + b.h / 2, w: bw, h: bh, verso: migliore.v, ang: b.ang ? Math.round(b.ang * 180 / Math.PI) : 0 });
    }
    return { giro: giro, W: img.width, H: img.height, testi: testi, tempi: { raddrizza: t1 - t0, totale: performance.now() - t0 } };
  }

  radice.LF = { carica: carica, leggi: leggi, pronto: function () { return !!S.det; } };
})(window);
