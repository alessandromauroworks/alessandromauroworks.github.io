/* Prova del lettore (fase 1 dello scanner di Officina).
   PP-OCRv3 det + cls + rec in ONNX Runtime Web (WebAssembly, 1 thread), tutto nel browser.
   Stessa catena di RapidOCR 1.2.3: rilevamento testi → ritaglio → verso (0/180) → lettura. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  var S = { det: null, cls: null, rec: null, car: null, img: null };

  /* testi giusti delle due foto di prova (solo misure, nessun dato del cliente) */
  var GIUSTI = {
    p1: ['50', '9,25', '31,50', '(9,25)', '90', '15', '48,50', '26,50', '6', '3x45°', '3x45°', '(4x)Ø6 PASSANTE', '4+4'],
    p2: ['□400', '340', '340', 'R170', '45°', '20x45°', 'Ø20 (x4)', 'M16 (x4)', '20', 'Part: 1', 'Q.tà: 1']
  };

  ort.env.wasm.wasmPaths = new URL('ort/', location.href).href;
  ort.env.wasm.numThreads = 1;

  function stato(t) { $('stato').textContent = t; }
  function ms(t) { return t < 1000 ? Math.round(t) + ' ms' : (t / 1000).toFixed(1).replace('.', ',') + ' s'; }
  var attesa = function () { return new Promise(function (r) { setTimeout(r, 0); }); };

  async function carica() {
    if (S.det) return 0;
    var t0 = performance.now();
    stato('Scarico motore e modelli (la prima volta circa 29 MB)…'); await attesa();
    var opz = { executionProviders: ['wasm'], graphOptimizationLevel: 'all' };
    S.det = await ort.InferenceSession.create('modelli/ch_PP-OCRv3_det_infer.onnx', opz);
    S.cls = await ort.InferenceSession.create('modelli/ch_ppocr_mobile_v2.0_cls_infer.onnx', opz);
    S.rec = await ort.InferenceSession.create('modelli/rec-officina-1.onnx', opz);
    var testo = await (await fetch('modelli/caratteri.txt')).text();
    S.car = ['blank'].concat(testo.split('\n'), [' ']);
    return performance.now() - t0;
  }

  function leggiFile(f) {
    return new Promise(function (ok, ko) {
      var u = URL.createObjectURL(f), im = new Image();
      im.onload = function () { ok(im); }; im.onerror = ko; im.src = u;
    });
  }

  function canvasDa(src, w, h, sx, sy, sw, sh) {
    var c = document.createElement('canvas'); c.width = w; c.height = h;
    var x = c.getContext('2d', { willReadFrequently: true });
    x.fillStyle = '#fff'; x.fillRect(0, 0, w, h);
    if (sw != null) x.drawImage(src, sx, sy, sw, sh, 0, 0, w, h); else x.drawImage(src, 0, 0, w, h);
    return c;
  }

  /* immagine → tensore [1,3,H,W] in ordine BGR come OpenCV */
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
    return new ort.Tensor('float32', out, [1, 3, h, W]);
  }

  /* ---------- rilevamento testi (DB) ---------- */
  async function rileva(img) {
    var W0 = img.naturalWidth, H0 = img.naturalHeight, r = 1;
    if (Math.min(W0, H0) < 736) r = 736 / Math.min(W0, H0);
    var w = Math.max(32, Math.round(W0 * r / 32) * 32), h = Math.max(32, Math.round(H0 * r / 32) * 32);
    var c = canvasDa(img, w, h);
    var t = tensore(c, [0.485, 0.456, 0.406], [0.229, 0.224, 0.225]);
    var out = await S.det.run({ x: t });
    var mappa = out[Object.keys(out)[0]].data;
    return { scatole: scatole(mappa, w, h, W0 / w, H0 / h), w: w, h: h };
  }

  function scatole(p, w, h, kx, ky) {
    var n = w * h, bin = new Uint8Array(n), i, x, y;
    for (i = 0; i < n; i++) bin[i] = p[i] > 0.3 ? 1 : 0;
    /* dilatazione 2x2 come use_dilation */
    var dil = new Uint8Array(n);
    for (y = 0; y < h; y++) for (x = 0; x < w; x++) {
      i = y * w + x;
      if (bin[i] || (x > 0 && bin[i - 1]) || (y > 0 && bin[i - w]) || (x > 0 && y > 0 && bin[i - w - 1])) dil[i] = 1;
    }
    var vista = new Uint8Array(n), res = [], pila = new Int32Array(n);
    for (i = 0; i < n; i++) {
      if (!dil[i] || vista[i]) continue;
      var sp = 0, x0 = w, y0 = h, x1 = 0, y1 = 0, area = 0, somma = 0;
      pila[sp++] = i; vista[i] = 1;
      while (sp) {
        var k = pila[--sp], kx2 = k % w, ky2 = (k / w) | 0;
        area++; somma += p[k];
        if (kx2 < x0) x0 = kx2; if (kx2 > x1) x1 = kx2; if (ky2 < y0) y0 = ky2; if (ky2 > y1) y1 = ky2;
        var vic = [k - 1, k + 1, k - w, k + w];
        for (var v = 0; v < 4; v++) {
          var q = vic[v];
          if (q < 0 || q >= n || vista[q] || !dil[q]) continue;
          if ((v === 0 && kx2 === 0) || (v === 1 && kx2 === w - 1)) continue;
          vista[q] = 1; pila[sp++] = q;
        }
      }
      var bw = x1 - x0 + 1, bh = y1 - y0 + 1;
      if (Math.min(bw, bh) < 3) continue;
      if (somma / area < 0.5) continue;
      /* allargamento (unclip 1,6) */
      var dist = (bw * bh * 1.6) / (2 * (bw + bh));
      var ax0 = Math.max(0, x0 - dist), ay0 = Math.max(0, y0 - dist), ax1 = Math.min(w - 1, x1 + dist), ay1 = Math.min(h - 1, y1 + dist);
      if (Math.min(ax1 - ax0, ay1 - ay0) < 5) continue;
      res.push({ x: ax0 * kx, y: ay0 * ky, w: (ax1 - ax0) * kx, h: (ay1 - ay0) * ky });
    }
    res.sort(function (a, b) { return Math.abs(a.y - b.y) < 10 ? a.x - b.x : a.y - b.y; });
    return res;
  }

  /* ---------- ritaglio, verso, lettura ---------- */
  function gira90(c) {   /* 90° in senso antiorario, come np.rot90 */
    var r = document.createElement('canvas'); r.width = c.height; r.height = c.width;
    var x = r.getContext('2d'); x.translate(0, r.height); x.rotate(-Math.PI / 2); x.drawImage(c, 0, 0); return r;
  }
  function ritaglia(img, s) {
    var c = canvasDa(img, Math.max(1, Math.round(s.w)), Math.max(1, Math.round(s.h)), s.x, s.y, s.w, s.h);
    return c.height / c.width >= 1.5 ? gira90(c) : c;
  }
  function gira180(c) {
    var r = document.createElement('canvas'); r.width = c.width; r.height = c.height;
    var x = r.getContext('2d'); x.translate(c.width, c.height); x.rotate(Math.PI); x.drawImage(c, 0, 0); return r;
  }
  function riduci(c, H, Wmax) {
    var w = Math.min(Wmax, Math.max(1, Math.ceil(H * c.width / c.height)));
    return canvasDa(c, w, H);
  }
  async function verso(c) {
    var r = riduci(c, 48, 192);
    var t = tensore(r, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], 192);
    var o = await S.cls.run({ x: t }); var p = o[Object.keys(o)[0]].data;
    return p[1] > p[0] && p[1] > 0.9 ? gira180(c) : c;
  }
  async function leggi(c) {
    var r = riduci(c, 48, 2400);
    var W = Math.max(320, r.width);
    var t = tensore(r, [0.5, 0.5, 0.5], [0.5, 0.5, 0.5], W);
    var o = await S.rec.run({ x: t }); var out = o[Object.keys(o)[0]];
    var T = out.dims[1], K = out.dims[2], d = out.data, testo = '', prev = 0, sc = 0, nsc = 0;
    for (var i = 0; i < T; i++) {
      var best = 0, bv = -1;
      for (var k = 0; k < K; k++) { var v = d[i * K + k]; if (v > bv) { bv = v; best = k; } }
      if (best !== 0 && best !== prev) { var ch = S.car[best] || ''; testo += ch === 'Φ' ? 'Ø' : ch; sc += bv; nsc++; }   /* il modello scrive Ø come Φ */
      prev = best;
    }
    return { testo: testo, punti: nsc ? sc / nsc : 0 };
  }

  /* ---------- confronto con le quote giuste ---------- */
  function norma(t) {
    /* stesso valore = giusto: punto o virgola decimale, accenti e parentesi non contano */
    return String(t).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[\s（）【】()\[\]]/g, '').replace(/×/g, 'x').replace(/[⌀@]/g, 'ø').replace(/口/g, '□').replace(/：/g, ':').replace(/(\d)\.(\d)/g, '$1,$2');
  }
  function confronta(letti, giusti) {
    var usati = {}, righe = [], ok = 0;
    giusti.forEach(function (g) {
      var ng = norma(g), trovato = -1;
      for (var i = 0; i < letti.length; i++) if (!usati[i] && norma(letti[i]) === ng) { trovato = i; break; }
      if (trovato < 0) for (i = 0; i < letti.length; i++) if (!usati[i] && norma(letti[i]).indexOf(ng) >= 0) { trovato = i; break; }
      if (trovato >= 0) { usati[trovato] = 1; ok++; righe.push([g, letti[trovato], true]); }
      else righe.push([g, '—', false]);
    });
    var extra = letti.filter(function (_, i) { return !usati[i]; });
    return { ok: ok, tot: giusti.length, righe: righe, extra: extra };
  }

  async function vai() {
    var f = $('foto').files[0]; if (!f) return;
    $('vai').disabled = true; $('risultato').hidden = true;
    try {
      var tCarica = await carica();
      stato('Apro la foto…'); await attesa();
      var img = await leggiFile(f);
      var t0 = performance.now();
      stato('Cerco i testi…'); await attesa();
      var r = await rileva(img);
      var t1 = performance.now();
      var letti = [], cornici = [];
      for (var i = 0; i < r.scatole.length; i++) {
        if (i % 4 === 0) { stato('Leggo i testi… ' + (i + 1) + ' di ' + r.scatole.length); await attesa(); }
        var c = await verso(ritaglia(img, r.scatole[i]));
        var l = await leggi(c);
        /* scatole quasi quadrate o verticali (quote in verticale, es. «90», «48,50»): prova gli altri versi e tieni la lettura più sicura */
        var sb = r.scatole[i], rap = sb.h / sb.w;
        if (rap >= 0.8) {
          var g1 = gira90(c), alt = [g1, gira180(g1), gira180(c)];
          for (var a = 0; a < alt.length; a++) { var l2 = await leggi(await verso(alt[a])); if (l2.punti > l.punti) l = l2; }
        }
        if (l.testo && l.punti >= 0.5) { letti.push(l.testo); cornici.push(r.scatole[i]); }
      }
      var t2 = performance.now();
      mostra(img, letti, cornici, { carica: tCarica, rileva: t1 - t0, leggi: t2 - t1, totale: t2 - t0, n: r.scatole.length });
      stato('Fatto.');
    } catch (e) {
      stato('Errore: ' + (e && e.message ? e.message : e));
    }
    $('vai').disabled = false;
  }

  function mostra(img, letti, cornici, T) {
    var mem = performance.memory ? Math.round(performance.memory.usedJSHeapSize / 1048576) + ' MB (solo JavaScript)' : 'non disponibile in questo browser';
    var righe = [
      ['Foto', img.naturalWidth + ' × ' + img.naturalHeight + ' pixel'],
      ['Processori visti dal browser', String(navigator.hardwareConcurrency || '?') + ' (la prova ne usa 1)'],
      ['Scaricare e preparare i modelli', T.carica ? ms(T.carica) : 'già pronti'],
      ['Trovare i testi', ms(T.rileva)],
      ['Leggere i testi (' + T.n + ' zone)', ms(T.leggi)],
      ['TOTALE per la foto', ms(T.totale)],
      ['Memoria', mem]
    ];
    $('tempi').innerHTML = '';
    righe.forEach(function (r) { var tr = document.createElement('tr'); tr.innerHTML = '<th></th><td></td>'; tr.children[0].textContent = r[0]; tr.children[1].textContent = r[1]; if (r[0].indexOf('TOTALE') === 0) tr.children[1].className = 'grande'; $('tempi').appendChild(tr); });
    $('testi').innerHTML = '';
    letti.forEach(function (t) { var s = document.createElement('span'); s.textContent = t; $('testi').appendChild(s); });
    var q = $('quale').value;
    if (GIUSTI[q]) {
      var c = confronta(letti, GIUSTI[q]);
      $('punteggio').textContent = 'Letti giusti ' + c.ok + ' su ' + c.tot + ' (' + Math.round(100 * c.ok / c.tot) + '%)';
      $('punteggio').dataset.ok = c.ok; $('punteggio').dataset.tot = c.tot;
      $('confronto').innerHTML = '';
      c.righe.forEach(function (r) { var tr = document.createElement('tr'); tr.innerHTML = '<td></td><td></td><td></td>'; tr.children[0].textContent = r[0]; tr.children[1].textContent = r[1]; tr.children[2].textContent = r[2] ? 'giusto' : 'sbagliato o mancante'; tr.children[2].className = r[2] ? 'ok' : 'err'; $('confronto').appendChild(tr); });
      $('extra').textContent = c.extra.length ? 'Altri testi letti (scritte del cartiglio o numeri in più): ' + c.extra.join(' · ') : '';
      $('boxConfronto').hidden = false;
    } else $('boxConfronto').hidden = true;
    var cv = $('vista'), k = Math.min(1, 900 / img.naturalWidth);
    cv.width = Math.round(img.naturalWidth * k); cv.height = Math.round(img.naturalHeight * k);
    var x = cv.getContext('2d'); x.drawImage(img, 0, 0, cv.width, cv.height);
    x.strokeStyle = '#c2410c'; x.lineWidth = 2;
    cornici.forEach(function (s) { x.strokeRect(s.x * k, s.y * k, s.w * k, s.h * k); });
    $('risultato').hidden = false;
  }

  $('foto').addEventListener('change', function () { $('vai').disabled = !this.files.length; stato(this.files.length ? 'Pronta: premi «Leggi».' : ''); });
  $('vai').addEventListener('click', vai);
})();
