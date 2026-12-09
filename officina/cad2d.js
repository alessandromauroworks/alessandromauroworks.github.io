/* =====================================================================
   Officina · Disegno 2D (blocco 1, 04/12/2026) — un piccolo AutoCAD dentro «CAD 2D e 3D».
   Strumenti: seleziona, linea, polilinea, rettangolo, cerchio, arco (3 punti), sposta, copia, cancella.
   Aiuti: aggancio a estremi, punti medi, centri, quadranti e incroci; orto (F8); griglia; misure scritte come in AutoCAD
   (100 · @100,50 · @100<45 · 300x200 · Ø50); annulla/ripeti; zoom con la rotella; trascina con il tasto centrale.
   Il DXF si scrive con lo STESSO scrittore del pannello (DIS.ScrittoreDxf) e si ricontrolla rileggendolo (DIS.analizza):
   se un contorno è aperto non si scarica e si vede dove.
   Niente eval, niente innerHTML con testo dell'utente: tutto con createElement e textContent.
   ===================================================================== */
(function (radice) {
  'use strict';
  var D = null, NS = 'http://www.w3.org/2000/svg', K_BOZZA = 'officina_cad2d_bozza';
  var MATERIALI = ['Ferro', 'Inox', 'Alluminio', 'Zincato', 'Bugnata', 'Mandorlato'];
  var STRUMENTI = [
    ['sel', 'Seleziona', 'Esc', 'M5 3l14 9-6 1.5L9.5 20z'],
    ['linea', 'Linea', 'L', 'M4 20L20 4'],
    ['poli', 'Polilinea', 'PL', 'M3 19l5-9 6 5 7-11'],
    ['rett', 'Rettangolo', 'REC', 'M4 6h16v12H4z'],
    ['cerchio', 'Cerchio', 'C', 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z'],
    ['arco', 'Arco (3 punti)', 'A', 'M4 18a9 9 0 0 1 16 0'],
    ['sposta', 'Sposta', 'M', 'M12 3v18M3 12h18M12 3l-3 3M12 3l3 3M12 21l-3-3M12 21l3-3M3 12l3-3M3 12l3 3M21 12l-3-3M21 12l-3 3'],
    ['copia', 'Copia', 'CO', 'M8 8h12v12H8zM4 16V4h12']
  ];
  var S = {
    ents: [], sel: {}, strum: 'sel', pti: [], mouse: null, snapP: null, orto: false, agganci: true, griglia: 10, vedGriglia: true,
    vista: { x: 0, y: 0, k: 1 }, W: 800, H: 520, storia: [], futuro: [], msg: '', err: '', box: null, pan: null, nome: '', sp: '', mat: 'Ferro', ultimoStrum: 'linea', host: null, svg: null, buchi: []
  };
  var id = 1;
  function nid() { return 'e' + (id++); }

  /* ---------------- geometria ---------------- */
  function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
  function rad(g) { return g * Math.PI / 180; }
  function gra(r) { var g = r * 180 / Math.PI; while (g < 0) g += 360; while (g >= 360) g -= 360; return g; }
  function arr(x) { return Math.round(x * 1000) / 1000; }
  function F(x) { return String(arr(x)).replace('.', ','); }
  function puntoArco(e, g) { return [e.c[0] + e.r * Math.cos(rad(g)), e.c[1] + e.r * Math.sin(rad(g))]; }
  function ampiezza(e) { var d = e.a1 - e.a0; while (d <= 0) d += 360; return d; }
  function sulArco(e, g) { var d = g - e.a0; while (d < 0) d += 360; return d <= ampiezza(e) + 1e-9; }
  function distSeg(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2 : 0;
    t = Math.max(0, Math.min(1, t)); return dist(p, [a[0] + t * dx, a[1] + t * dy]);
  }
  function distEnt(p, e) {
    if (e.t === 'L') return distSeg(p, e.a, e.b);
    var dc = Math.abs(dist(p, e.c) - e.r);
    if (e.t === 'C') return dc;
    var g = gra(Math.atan2(p[1] - e.c[1], p[0] - e.c[0]));
    return sulArco(e, g) ? dc : Math.min(dist(p, puntoArco(e, e.a0)), dist(p, puntoArco(e, e.a1)));
  }
  function boxEnt(e) {
    if (e.t === 'L') return [Math.min(e.a[0], e.b[0]), Math.min(e.a[1], e.b[1]), Math.max(e.a[0], e.b[0]), Math.max(e.a[1], e.b[1])];
    if (e.t === 'C') return [e.c[0] - e.r, e.c[1] - e.r, e.c[0] + e.r, e.c[1] + e.r];
    var ps = [puntoArco(e, e.a0), puntoArco(e, e.a1)];
    [0, 90, 180, 270].forEach(function (g) { if (sulArco(e, g)) ps.push(puntoArco(e, g)); });
    return [Math.min.apply(null, ps.map(function (p) { return p[0]; })), Math.min.apply(null, ps.map(function (p) { return p[1]; })), Math.max.apply(null, ps.map(function (p) { return p[0]; })), Math.max.apply(null, ps.map(function (p) { return p[1]; }))];
  }
  function boxTutto(lista) {
    var b = null; (lista || S.ents).forEach(function (e) { var x = boxEnt(e); b = b ? [Math.min(b[0], x[0]), Math.min(b[1], x[1]), Math.max(b[2], x[2]), Math.max(b[3], x[3])] : x; }); return b;
  }
  function cerchio3(p1, p2, p3) {
    var ax = p1[0], ay = p1[1], bx = p2[0], by = p2[1], cx = p3[0], cy = p3[1];
    var d = 2 * (ax * (by - cy) + bx * (cy - ay) + cx * (ay - by)); if (Math.abs(d) < 1e-9) return null;
    var ux = ((ax * ax + ay * ay) * (by - cy) + (bx * bx + by * by) * (cy - ay) + (cx * cx + cy * cy) * (ay - by)) / d;
    var uy = ((ax * ax + ay * ay) * (cx - bx) + (bx * bx + by * by) * (ax - cx) + (cx * cx + cy * cy) * (bx - ax)) / d;
    return { c: [ux, uy], r: dist([ux, uy], p1) };
  }
  function arcoDa3(p1, p2, p3) {
    var k = cerchio3(p1, p2, p3); if (!k) return null;
    var g1 = gra(Math.atan2(p1[1] - k.c[1], p1[0] - k.c[0])), g2 = gra(Math.atan2(p2[1] - k.c[1], p2[0] - k.c[0])), g3 = gra(Math.atan2(p3[1] - k.c[1], p3[0] - k.c[0]));
    var e = { t: 'A', c: k.c, r: k.r, a0: g1, a1: g3 };
    if (!sulArco(e, g2)) { e.a0 = g3; e.a1 = g1; }
    return e;
  }
  function incrocio(a, b, c, d) {
    var r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0]; if (Math.abs(den) < 1e-12) return null;
    var t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den, u = ((c[0] - a[0]) * r[1] - (c[1] - a[1]) * r[0]) / den;
    if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
    return [a[0] + t * r[0], a[1] + t * r[1]];
  }
  function lunghezza(e) { return e.t === 'L' ? dist(e.a, e.b) : e.t === 'C' ? 2 * Math.PI * e.r : rad(ampiezza(e)) * e.r; }

  /* ---------------- punti di aggancio ---------------- */
  function puntiAggancio() {
    var out = [];
    S.ents.forEach(function (e) {
      if (e.t === 'L') { out.push([e.a, 'Estremo'], [e.b, 'Estremo'], [[(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2], 'Punto medio']); }
      else { out.push([e.c, 'Centro']); [0, 90, 180, 270].forEach(function (g) { if (e.t === 'C' || sulArco(e, g)) out.push([puntoArco(e, g), 'Quadrante']); }); if (e.t === 'A') { out.push([puntoArco(e, e.a0), 'Estremo'], [puntoArco(e, e.a1), 'Estremo'], [puntoArco(e, e.a0 + ampiezza(e) / 2), 'Punto medio']); } }
    });
    var L = S.ents.filter(function (e) { return e.t === 'L'; });
    if (L.length <= 300) for (var i = 0; i < L.length; i++) for (var j = i + 1; j < L.length; j++) { var p = incrocio(L[i].a, L[i].b, L[j].a, L[j].b); if (p) out.push([p, 'Incrocio']); }
    return out;
  }
  /* dal punto del mouse al punto vero: aggancio, poi orto, poi griglia */
  function puntoVero(p) {
    S.snapP = null;
    if (S.agganci) {
      var tol = 12 / S.vista.k, best = null;
      puntiAggancio().forEach(function (q) { var d = dist(p, q[0]); if (d <= tol && (!best || d < best.d)) best = { d: d, p: q[0], tipo: q[1] }; });
      if (best) { S.snapP = { p: best.p.slice(), tipo: best.tipo }; return best.p.slice(); }
    }
    var ult = S.pti.length ? S.pti[S.pti.length - 1] : null;
    if (S.orto && ult && S.strum !== 'cerchio') { if (Math.abs(p[0] - ult[0]) >= Math.abs(p[1] - ult[1])) p = [p[0], ult[1]]; else p = [ult[0], p[1]]; }
    if (S.vedGriglia && S.griglia > 0) {
      var g = S.griglia;
      if (S.orto && ult) { if (p[1] === ult[1]) p = [ult[0] + Math.round((p[0] - ult[0]) / g) * g, p[1]]; else p = [p[0], ult[1] + Math.round((p[1] - ult[1]) / g) * g]; }
      else p = [Math.round(p[0] / g) * g, Math.round(p[1] / g) * g];
    }
    return p;
  }

  /* ---------------- storia (annulla / ripeti) e bozza ---------------- */
  function foto() { return JSON.stringify(S.ents); }
  function prima() { S.storia.push(foto()); if (S.storia.length > 200) S.storia.shift(); S.futuro = []; }
  function annulla() { if (!S.storia.length) { S.msg = 'Niente da annullare.'; return; } S.futuro.push(foto()); S.ents = JSON.parse(S.storia.pop()); S.sel = {}; S.msg = 'Annullato.'; salva(); }
  function ripeti() { if (!S.futuro.length) { S.msg = 'Niente da ripetere.'; return; } S.storia.push(foto()); S.ents = JSON.parse(S.futuro.pop()); S.sel = {}; S.msg = 'Ripetuto.'; salva(); }
  function salva() { try { localStorage.setItem(K_BOZZA, JSON.stringify({ ents: S.ents, nome: S.nome, sp: S.sp, mat: S.mat })); } catch (e) {} }
  function carica() {
    try { var b = JSON.parse(localStorage.getItem(K_BOZZA) || 'null'); if (b && Array.isArray(b.ents)) { S.ents = b.ents.filter(function (e) { return e && (e.t === 'L' || e.t === 'C' || e.t === 'A'); }); S.nome = b.nome || ''; S.sp = b.sp || ''; S.mat = b.mat || 'Ferro'; } } catch (e) {}
    S.ents.forEach(function (e) { if (!e.id) e.id = nid(); var n = parseInt(String(e.id).slice(1), 10); if (n >= id) id = n + 1; });
  }
  function aggiungi(e) { e.id = nid(); S.ents.push(e); }

  /* ---------------- comandi ---------------- */
  function numero(s) { var n = parseFloat(String(s).replace(',', '.')); return isFinite(n) ? n : null; }
  /* «x,y» assoluto · «@dx,dy» relativo · «@d<a» polare · «d» lungo la direzione del mouse */
  function puntoDaTesto(t, base) {
    t = String(t).trim().replace(/\s+/g, '');
    var m;
    if ((m = /^@(-?[\d.,]+)<(-?[\d.,]+)$/.exec(t)) && base) { var d = numero(m[1]), a = numero(m[2]); if (d == null || a == null) return null; return [base[0] + d * Math.cos(rad(a)), base[1] + d * Math.sin(rad(a))]; }
    if ((m = /^@(-?[\d.]+(?:,\d+)?);(-?[\d.]+(?:,\d+)?)$/.exec(t)) && base) return [base[0] + numero(m[1]), base[1] + numero(m[2])];
    if ((m = /^@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(t)) && base) return [base[0] + parseFloat(m[1]), base[1] + parseFloat(m[2])];
    if ((m = /^(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)$/.exec(t))) return [parseFloat(m[1]), parseFloat(m[2])];
    if ((m = /^(-?\d+(?:[.,]\d+)?)$/.exec(t)) && base) {
      var L = numero(m[1]), dir = S.mouse ? [S.mouse[0] - base[0], S.mouse[1] - base[1]] : [1, 0], n = Math.hypot(dir[0], dir[1]) || 1;
      if (!S.mouse || n < 1e-9) dir = [1, 0], n = 1;
      if (S.orto) { if (Math.abs(dir[0]) >= Math.abs(dir[1])) dir = [Math.sign(dir[0]) || 1, 0]; else dir = [0, Math.sign(dir[1]) || 1]; n = 1; }
      return [base[0] + L * dir[0] / n, base[1] + L * dir[1] / n];
    }
    return null;
  }
  var ALIAS = { l: 'linea', linea: 'linea', pl: 'poli', polilinea: 'poli', rec: 'rett', rett: 'rett', rettangolo: 'rett', c: 'cerchio', cerchio: 'cerchio', a: 'arco', arco: 'arco', m: 'sposta', sposta: 'sposta', co: 'copia', cp: 'copia', copia: 'copia', sel: 'sel' };
  function scegli(st) {
    S.strum = st; S.pti = []; S.err = ''; if (st !== 'sel') S.ultimoStrum = st;
    if ((st === 'sposta' || st === 'copia') && !nSel()) S.msg = 'Prima seleziona i pezzi da ' + (st === 'sposta' ? 'spostare' : 'copiare') + ' (clic o riquadro), poi scegli di nuovo «' + (st === 'sposta' ? 'Sposta' : 'Copia') + '».';
    else S.msg = suggerimento();
    if ((st === 'sposta' || st === 'copia') && !nSel()) S.strum = 'sel';
    disegna();
  }
  function suggerimento() {
    var n = S.pti.length;
    switch (S.strum) {
      case 'sel': return 'Clicca una linea per sceglierla, o trascina un riquadro. Canc cancella.';
      case 'linea': return n ? 'Punto dopo: clicca, oppure scrivi la lunghezza (es. 100) o @100<45. Invio o Esc per finire.' : 'Primo punto: clicca o scrivi x,y (es. 0,0).';
      case 'poli': return n ? 'Punto dopo: clicca o scrivi la lunghezza. «C» chiude, Invio finisce.' : 'Primo punto della polilinea: clicca o scrivi x,y.';
      case 'rett': return n ? 'Secondo angolo: clicca o scrivi le misure (es. 300x200 oppure @300,200).' : 'Primo angolo: clicca o scrivi x,y.';
      case 'cerchio': return n ? 'Raggio: clicca o scrivi il raggio (es. 25) o il diametro (es. Ø50).' : 'Centro del cerchio: clicca o scrivi x,y.';
      case 'arco': return ['Primo punto dell\'arco.', 'Un punto a metà dell\'arco.', 'Ultimo punto dell\'arco.'][Math.min(n, 2)];
      case 'sposta': case 'copia': return n ? 'Dove lo porti: clicca o scrivi @dx,dy (es. @100,0).' : 'Punto di partenza: clicca un punto (va bene un estremo).';
    }
    return '';
  }
  function nSel() { return Object.keys(S.sel).length; }
  function selezionati() { return S.ents.filter(function (e) { return S.sel[e.id]; }); }
  function sposta(e, d) {
    var m = function (p) { return [p[0] + d[0], p[1] + d[1]]; }, n = JSON.parse(JSON.stringify(e));
    if (n.t === 'L') { n.a = m(n.a); n.b = m(n.b); } else n.c = m(n.c);
    return n;
  }
  function punto(p) {
    var st = S.strum, n = S.pti.length, ult = n ? S.pti[n - 1] : null;
    S.err = '';
    if (st === 'sel') return;
    if (st === 'linea' || st === 'poli') {
      if (ult && dist(ult, p) < 1e-9) { S.err = 'È lo stesso punto di prima.'; return; }
      if (ult) { prima(); aggiungi({ t: 'L', a: ult.slice(), b: p.slice() }); salva(); }
      S.pti.push(p);
      if (st === 'linea' && S.pti.length > 1) S.pti = [p];
    } else if (st === 'rett') {
      if (!n) S.pti.push(p);
      else {
        if (Math.abs(p[0] - ult[0]) < 1e-9 || Math.abs(p[1] - ult[1]) < 1e-9) { S.err = 'Il rettangolo ha un lato a zero: scrivi due misure (es. 300x200).'; return; }
        prima(); var a = ult, c = p, b = [c[0], a[1]], d = [a[0], c[1]];
        [[a, b], [b, c], [c, d], [d, a]].forEach(function (s) { aggiungi({ t: 'L', a: s[0].slice(), b: s[1].slice() }); });
        S.pti = []; salva(); S.msg = 'Rettangolo ' + F(Math.abs(c[0] - a[0])) + ' × ' + F(Math.abs(c[1] - a[1])) + ' fatto.';
        disegna(); return;
      }
    } else if (st === 'cerchio') {
      if (!n) S.pti.push(p);
      else { var r = dist(ult, p); if (!(r > 1e-6)) { S.err = 'Il raggio deve essere più di zero.'; return; } prima(); aggiungi({ t: 'C', c: ult.slice(), r: r }); S.pti = []; salva(); S.msg = 'Cerchio Ø' + F(2 * r) + ' fatto.'; disegna(); return; }
    } else if (st === 'arco') {
      S.pti.push(p);
      if (S.pti.length === 3) { var e = arcoDa3(S.pti[0], S.pti[1], S.pti[2]); if (!e) { S.err = 'I tre punti sono in fila: non fanno un arco.'; S.pti.pop(); return; } prima(); aggiungi(e); S.pti = []; salva(); S.msg = 'Arco R' + F(e.r) + ' fatto.'; disegna(); return; }
    } else if (st === 'sposta' || st === 'copia') {
      if (!n) S.pti.push(p);
      else {
        var dd = [p[0] - ult[0], p[1] - ult[1]], sel = selezionati(); prima();
        if (st === 'sposta') S.ents = S.ents.map(function (e) { return S.sel[e.id] ? Object.assign(sposta(e, dd), { id: e.id }) : e; });
        else { var nuovi = {}; sel.forEach(function (e) { var c = sposta(e, dd); aggiungi(c); nuovi[c.id] = true; }); S.sel = nuovi; }
        S.msg = (st === 'sposta' ? 'Spostati ' : 'Copiati ') + sel.length + ' pezzi di X ' + F(dd[0]) + ', Y ' + F(dd[1]) + '.';
        S.pti = []; salva(); disegna(); return;
      }
    }
    S.msg = suggerimento(); disegna();
  }
  function fine() {
    if (S.strum === 'linea' || S.strum === 'poli' || S.strum === 'arco' || S.strum === 'rett' || S.strum === 'cerchio' || S.strum === 'sposta' || S.strum === 'copia') { S.pti = []; S.msg = suggerimento(); }
    disegna();
  }
  function chiudiPoli() {
    if (S.strum !== 'poli' || S.pti.length < 3) { S.err = 'Per chiudere servono almeno 3 punti.'; disegna(); return; }
    var a = S.pti[S.pti.length - 1], b = S.pti[0]; prima(); aggiungi({ t: 'L', a: a.slice(), b: b.slice() }); S.pti = []; salva(); S.msg = 'Polilinea chiusa.'; disegna();
  }
  function cancella() { var n = nSel(); if (!n) { S.msg = 'Seleziona prima cosa cancellare.'; disegna(); return; } prima(); S.ents = S.ents.filter(function (e) { return !S.sel[e.id]; }); S.sel = {}; salva(); S.msg = 'Cancellati ' + n + ' pezzi.'; disegna(); }
  /* la riga dei comandi: come la riga di AutoCAD */
  function comando(testo) {
    var t = String(testo || '').trim(), tl = t.toLowerCase();
    if (!t) { if (S.pti.length) fine(); else scegli(S.ultimoStrum); return; }
    if (tl === 'u' || tl === 'annulla') { annulla(); disegna(); return; }
    if (tl === 'esc') { S.pti = []; S.strum = 'sel'; S.msg = suggerimento(); disegna(); return; }
    if (tl === 'e' || tl === 'canc' || tl === 'cancella') { cancella(); return; }
    if (S.strum === 'poli' && (tl === 'c' || tl === 'chiudi')) { chiudiPoli(); return; }
    if (ALIAS[tl] && !(S.pti.length && /^\d/.test(tl))) { scegli(ALIAS[tl]); return; }
    var ult = S.pti.length ? S.pti[S.pti.length - 1] : null, m;
    if (S.strum === 'cerchio' && ult) {
      if ((m = /^(?:ø|d|diam(?:etro)?)\s*([\d.,]+)$/i.exec(t))) { var D2 = numero(m[1]); if (D2 > 0) { punto([ult[0] + D2 / 2, ult[1]]); return; } }
      if (radice.FILETTO && radice.FILETTO.info(t)) { S.err = t.toUpperCase() + ' è la vite, non il foro: tocca «Da filettare» o «Passante» qui sotto il comando, poi Invio.'; disegna(); return; }
      var R = numero(t); if (/^[\d.,]+$/.test(t) && R > 0) { punto([ult[0] + R, ult[1]]); return; }
    }
    if (S.strum === 'rett' && ult && (m = /^([\d.,]+)\s*[x×*]\s*([\d.,]+)$/i.exec(t))) { var w = numero(m[1]), hh = numero(m[2]); if (w > 0 && hh > 0) { punto([ult[0] + w, ult[1] + hh]); return; } }
    if (S.strum === 'sel') { S.err = 'Scegli prima uno strumento (es. L per la linea).'; disegna(); return; }
    var p = puntoDaTesto(t, ult);
    if (!p) { S.err = 'Non ho capito «' + t + '». Esempi: 0,0 · 100 · @100,50 · @100<45 · 300x200.'; disegna(); return; }
    punto(p);
  }

  /* ---------------- controllo del pezzo e DXF ---------------- */
  function dxfTesto() {
    var b = boxTutto(); if (!b) return null;
    var o = [b[0], b[1]], w = new D.DIS.ScrittoreDxf(), m = function (p) { return [p[0] - o[0], p[1] - o[1]]; };
    S.ents.forEach(function (e) {
      if (e.t === 'L') w.linea(m(e.a), m(e.b), 'TAGLIO');
      else if (e.t === 'C') w.cerchio(m(e.c), e.r, 'TAGLIO');
      else w.arco(m(e.c), e.r, e.a0, e.a1, 'TAGLIO');
    });
    return w.chiudi([0, 0, b[2] - b[0], b[3] - b[1]], [['TAGLIO', 7]], { mm: true });
  }
  function controlla() {
    var out = { ok: false, testo: '', A: null, righe: [], buchi: [] };
    if (!S.ents.length) { out.righe.push('Disegna il pezzo: il contorno esterno e, se servono, i fori.'); return out; }
    var t = dxfTesto(), A;
    try { A = D.DIS.analizza(t, { fattore: 1, pieghe: [] }); } catch (e) { out.righe.push('Non riesco a leggere il disegno: ' + (e && e.message || '')); return out; }
    out.testo = t; out.A = A;
    var b = boxTutto();
    if (A.aperti && A.aperti.length) {
      out.buchi = (A.buchi || []).map(function (x) { return [x.a[0] + b[0], x.a[1] + b[1]]; });
      out.righe.push('Il contorno è aperto in ' + out.buchi.length + (out.buchi.length === 1 ? ' punto' : ' punti') + ' (cerchi rossi): unisci le linee, l\'aggancio «Estremo» aiuta.');
      return out;
    }
    if (!A.pezzi || !A.pezzi.length) { out.righe.push('Non c\'è un contorno chiuso.'); return out; }
    var nF = A.pezzi.reduce(function (t2, p) { return t2 + (p.fori || []).length; }, 0);
    out.righe.push((A.pezzi.length === 1 ? '1 pezzo chiuso' : A.pezzi.length + ' pezzi chiusi') + (nF ? ', ' + nF + (nF === 1 ? ' foro' : ' fori') : ', senza fori') + '. Ingombro ' + F(A.L) + ' × ' + F(A.H) + ' mm.');
    if (A.sciolte && A.sciolte.length) out.righe.push('Attenzione: ' + A.sciolte.length + ' linee non fanno parte di un contorno.');
    var V; try { V = D.DIS.verificaDxf(t, D.DIS.attesoDaAnalisi(A), 0.01); } catch (e) { V = { ok: false }; }
    out.ok = !!(V && V.ok) && !(A.sciolte && A.sciolte.length);
    if (V && !V.ok) out.righe.push('Il DXF riletto non torna uguale: non lo scarico.');
    return out;
  }
  function nomeFile() { var n = String(S.nome || '').trim() || 'Disegno 2D'; return n.replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim() || 'Disegno 2D'; }
  function scaricaDxf() {
    var R = controlla(); S.buchi = R.buchi;
    if (!R.ok) { S.err = R.righe[R.righe.length - 1] || 'Il disegno non è pronto.'; disegna(); return false; }
    var nome = nomeFile() + '_LASER.dxf';
    var fatto = D.scarica ? D.scarica(nome, R.testo, 'application/dxf', D.DIS.attesoDaAnalisi(R.A)) : false;
    S.msg = fatto !== false ? 'DXF controllato, pronto per il laser: ' + nome + '. Se si apre la finestra, scegli la cartella del cliente e premi Salva.' : 'Non l\'ho scaricato: il controllo non torna.';
    if (fatto !== false && D.showSaved) D.showSaved('DXF controllato: ' + nome);
    disegna(); return fatto !== false;
  }
  function apriCompleto() {
    var R = controlla(); S.buchi = R.buchi;
    if (!R.ok) { S.err = R.righe[R.righe.length - 1] || 'Il disegno non è pronto.'; disegna(); return; }
    if (!D.apriFile) return;
    var f; try { f = new File([R.testo], nomeFile() + '.dxf', { type: 'application/dxf' }); } catch (e) { f = new Blob([R.testo], { type: 'application/dxf' }); f.name = nomeFile() + '.dxf'; }
    D.apriFile(f);
  }

  /* ---------------- vista ---------------- */
  function aSchermo(p) { return [(p[0] - S.vista.x) * S.vista.k + S.W / 2, S.H / 2 - (p[1] - S.vista.y) * S.vista.k]; }
  function aMondo(x, y) { return [(x - S.W / 2) / S.vista.k + S.vista.x, (S.H / 2 - y) / S.vista.k + S.vista.y]; }
  function zoomTutto() {
    var b = boxTutto(); if (!b) { S.vista = { x: 150, y: 100, k: Math.min(S.W / 400, S.H / 280) }; return; }
    var w = Math.max(b[2] - b[0], 10), h = Math.max(b[3] - b[1], 10);
    S.vista = { x: (b[0] + b[2]) / 2, y: (b[1] + b[3]) / 2, k: Math.min((S.W - 80) / w, (S.H - 80) / h) };
  }
  function el(t, at, txt) { var e = document.createElementNS(NS, t); Object.keys(at || {}).forEach(function (k) { if (at[k] != null) e.setAttribute(k, at[k]); }); if (txt != null) e.textContent = txt; return e; }
  function pathEnt(e) {
    if (e.t === 'L') { var a = aSchermo(e.a), b = aSchermo(e.b); return 'M' + a[0] + ' ' + a[1] + 'L' + b[0] + ' ' + b[1]; }
    var r = e.r * S.vista.k;
    if (e.t === 'C') { var c = aSchermo(e.c); return 'M' + (c[0] - r) + ' ' + c[1] + 'a' + r + ' ' + r + ' 0 1 0 ' + 2 * r + ' 0a' + r + ' ' + r + ' 0 1 0 ' + (-2 * r) + ' 0'; }
    var p0 = aSchermo(puntoArco(e, e.a0)), p1 = aSchermo(puntoArco(e, e.a1)), big = ampiezza(e) > 180 ? 1 : 0;
    return 'M' + p0[0] + ' ' + p0[1] + 'A' + r + ' ' + r + ' 0 ' + big + ' 0 ' + p1[0] + ' ' + p1[1];
  }
  function anteprima() {
    var n = S.pti.length, m = S.mouse; if (!n || !m) return null;
    var ult = S.pti[n - 1];
    if (S.strum === 'linea' || S.strum === 'poli') return { t: 'L', a: ult, b: m };
    if (S.strum === 'rett') return [{ t: 'L', a: ult, b: [m[0], ult[1]] }, { t: 'L', a: [m[0], ult[1]], b: m }, { t: 'L', a: m, b: [ult[0], m[1]] }, { t: 'L', a: [ult[0], m[1]], b: ult }];
    if (S.strum === 'cerchio') return { t: 'C', c: ult, r: Math.max(dist(ult, m), 1e-6) };
    if (S.strum === 'arco') return n === 2 ? (arcoDa3(S.pti[0], S.pti[1], m) || { t: 'L', a: ult, b: m }) : { t: 'L', a: ult, b: m };
    if (S.strum === 'sposta' || S.strum === 'copia') { var d = [m[0] - ult[0], m[1] - ult[1]]; return selezionati().map(function (e) { return sposta(e, d); }); }
    return null;
  }
  function etichettaMouse() {
    var n = S.pti.length, m = S.mouse; if (!m) return '';
    if (!n) return 'X ' + F(m[0]) + '  Y ' + F(m[1]);
    var u = S.pti[n - 1], d = dist(u, m), a = gra(Math.atan2(m[1] - u[1], m[0] - u[0]));
    if (S.strum === 'rett') return F(Math.abs(m[0] - u[0])) + ' × ' + F(Math.abs(m[1] - u[1]));
    if (S.strum === 'cerchio') return 'R ' + F(d) + '  Ø ' + F(2 * d);
    if (S.strum === 'sposta' || S.strum === 'copia') return 'X ' + F(m[0] - u[0]) + '  Y ' + F(m[1] - u[1]);
    return F(d) + ' mm  ' + F(a) + '°';
  }
  function disegnaSvg() {
    var svg = S.svg; if (!svg) return;
    var r = svg.getBoundingClientRect(); if (r.width > 10) { S.W = r.width; S.H = r.height; }
    svg.setAttribute('viewBox', '0 0 ' + S.W + ' ' + S.H);
    while (svg.firstChild) svg.removeChild(svg.firstChild);
    /* griglia */
    if (S.vedGriglia && S.griglia > 0) {
      var g = S.griglia; while (g * S.vista.k < 8) g *= 5;
      var a0 = aMondo(0, S.H), a1 = aMondo(S.W, 0), d = '';
      for (var x = Math.ceil(a0[0] / g) * g; x <= a1[0]; x += g) { var sx = aSchermo([x, 0])[0]; d += 'M' + sx + ' 0V' + S.H; }
      for (var y = Math.ceil(a0[1] / g) * g; y <= a1[1]; y += g) { var sy = aSchermo([0, y])[1]; d += 'M0 ' + sy + 'H' + S.W; }
      svg.append(el('path', { d: d, class: 'c2-griglia' }));
      var o = aSchermo([0, 0]); svg.append(el('path', { d: 'M' + o[0] + ' 0V' + S.H + 'M0 ' + o[1] + 'H' + S.W, class: 'c2-assi' }));
    }
    S.ents.forEach(function (e) { svg.append(el('path', { d: pathEnt(e), class: 'c2-ent' + (S.sel[e.id] ? ' sel' : ''), 'data-id': e.id })); });
    /* le misure dei pezzi scelti */
    selezionati().slice(0, 30).forEach(function (e) {
      var p = e.t === 'L' ? aSchermo([(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2]) : aSchermo(e.c);
      svg.append(el('text', { x: p[0] + 6, y: p[1] - 6, class: 'c2-misura' }, e.t === 'L' ? F(lunghezza(e)) : e.t === 'C' ? 'Ø' + F(2 * e.r) : 'R' + F(e.r)));
    });
    var pr = anteprima(); if (pr) (Array.isArray(pr) ? pr : [pr]).forEach(function (e) { svg.append(el('path', { d: pathEnt(e), class: 'c2-prova' })); });
    S.pti.forEach(function (p) { var s = aSchermo(p); svg.append(el('circle', { cx: s[0], cy: s[1], r: 3, class: 'c2-punto' })); });
    (S.buchi || []).forEach(function (p) { var s = aSchermo(p); svg.append(el('circle', { cx: s[0], cy: s[1], r: 10, class: 'c2-buco' })); });
    if (S.snapP) { var s2 = aSchermo(S.snapP.p); svg.append(el('rect', { x: s2[0] - 6, y: s2[1] - 6, width: 12, height: 12, class: 'c2-aggancio' })); svg.append(el('text', { x: s2[0] + 10, y: s2[1] + 18, class: 'c2-aggancio-t' }, S.snapP.tipo)); }
    if (S.box) { var b1 = S.box; svg.append(el('rect', { x: Math.min(b1[0], b1[2]), y: Math.min(b1[1], b1[3]), width: Math.abs(b1[2] - b1[0]), height: Math.abs(b1[3] - b1[1]), class: 'c2-riquadro' })); }
    if (S.mouse && S.mx != null) { var et = etichettaMouse(); if (et) svg.append(el('text', { x: S.mx + 14, y: S.my - 12, class: 'c2-dinamico', 'data-testid': 'c2-dinamico' }, et)); }
  }
  function infoTesto() {
    var R = controlla(); S.buchi = R.buchi;
    var righe = R.righe.slice(), sp = numero(S.sp);
    if (R.A && R.A.pezzi && R.A.pezzi.length && !R.buchi.length && sp > 0 && D.peso) {
      var kg = D.peso(D.DIS.areaNetta(R.A), sp, S.mat); if (kg != null) righe.push('Peso ' + String(Math.round(kg * 1000) / 1000).replace('.', ',') + ' kg (' + S.mat + ', ' + F(sp) + ' mm, teorico, fori tolti).');
    }
    return { R: R, righe: righe };
  }

  /* ---------------- interfaccia ---------------- */
  var U = {};
  function bottone(tid, testo, fn, extra) { var b = document.createElement('button'); b.type = 'button'; b.className = 'btn c2-b' + (extra ? ' ' + extra : ''); b.setAttribute('data-testid', tid); b.textContent = testo; b.addEventListener('click', fn); return b; }
  function icona(d) { var s = el('svg', { viewBox: '0 0 24 24', width: 22, height: 22, 'aria-hidden': 'true', class: 'c2-ico' }); s.append(el('path', { d: d })); return s; }
  function disegna() {
    if (!S.host || !S.host.isConnected) return;
    disegnaSvg();
    U.strum.forEach(function (b) { b.setAttribute('aria-pressed', b.dataset.st === S.strum ? 'true' : 'false'); });
    U.orto.setAttribute('aria-pressed', S.orto ? 'true' : 'false'); U.agg.setAttribute('aria-pressed', S.agganci ? 'true' : 'false'); U.gri.setAttribute('aria-pressed', S.vedGriglia ? 'true' : 'false');
    U.msg.textContent = S.err || S.msg || suggerimento(); U.msg.className = 'c2-msg' + (S.err ? ' err' : '');
    var I = infoTesto(); U.stato.replaceChildren(); I.righe.forEach(function (t) { var p = document.createElement('p'); p.textContent = t; U.stato.append(p); });
    U.stato.className = 'c2-stato' + (I.R.ok ? ' ok' : '');
    U.dxf.disabled = !I.R.ok; U.tre.disabled = !I.R.ok;
    U.conta.textContent = S.ents.length + (S.ents.length === 1 ? ' elemento' : ' elementi') + (nSel() ? ' · ' + nSel() + ' scelti' : '');
    disegnaSvg();
  }
  function monta(host) {
    S.host = host; carica();
    var wrap = document.createElement('div'); wrap.className = 'c2'; wrap.setAttribute('data-testid', 'cad2d');
    var barra = document.createElement('div'); barra.className = 'c2-barra'; barra.setAttribute('role', 'toolbar'); barra.setAttribute('aria-label', 'Strumenti del disegno 2D');
    U.strum = STRUMENTI.map(function (s) {
      var b = document.createElement('button'); b.type = 'button'; b.className = 'c2-st'; b.dataset.st = s[0]; b.setAttribute('data-testid', 'c2-' + s[0]); b.title = s[1] + ' (' + s[2] + ')'; b.setAttribute('aria-label', s[1] + ', scorciatoia ' + s[2]);
      b.append(icona(s[3])); var t = document.createElement('span'); t.textContent = s[1]; b.append(t);
      b.addEventListener('click', function () { scegli(s[0]); U.cmd.focus(); }); barra.append(b); return b;
    });
    var sep = document.createElement('span'); sep.className = 'c2-sep'; barra.append(sep);
    barra.append(bottone('c2-cancella', 'Cancella', cancella), bottone('c2-annulla', 'Annulla', function () { annulla(); disegna(); }), bottone('c2-ripeti', 'Ripeti', function () { ripeti(); disegna(); }));
    var aiuti = document.createElement('div'); aiuti.className = 'c2-aiuti';
    U.orto = bottone('c2-orto', 'Orto (F8)', function () { S.orto = !S.orto; disegna(); }, 'piccolo'); U.agg = bottone('c2-agganci', 'Aggancio (F3)', function () { S.agganci = !S.agganci; disegna(); }, 'piccolo');
    U.gri = bottone('c2-griglia', 'Griglia ' + S.griglia + ' mm', function () { S.vedGriglia = !S.vedGriglia; disegna(); }, 'piccolo');
    var passo = document.createElement('select'); passo.className = 'dis-sel c2-passo'; passo.setAttribute('data-testid', 'c2-passo'); passo.setAttribute('aria-label', 'Passo della griglia');
    [1, 5, 10, 50].forEach(function (v) { var o = document.createElement('option'); o.value = v; o.textContent = v + ' mm'; if (v === S.griglia) o.selected = true; passo.append(o); });
    passo.addEventListener('change', function () { S.griglia = numero(passo.value) || 10; U.gri.textContent = 'Griglia ' + S.griglia + ' mm'; disegna(); });
    aiuti.append(U.orto, U.agg, U.gri, passo, bottone('c2-zoom-tutto', 'Vedi tutto', function () { zoomTutto(); disegna(); }, 'piccolo'),
      bottone('c2-svuota', 'Nuovo disegno', function () { if (S.ents.length && !confirmSoft()) return; prima(); S.ents = []; S.sel = {}; S.pti = []; S.buchi = []; salva(); zoomTutto(); S.msg = 'Foglio pulito: puoi annullare se ti serve.'; disegna(); }, 'piccolo'));
    U.conta = document.createElement('span'); U.conta.className = 'c2-conta'; U.conta.setAttribute('data-testid', 'c2-conta'); aiuti.append(U.conta);
    var svg = el('svg', { class: 'c2-svg', 'data-testid': 'c2-svg', role: 'application', 'aria-label': 'Foglio da disegno 2D', tabindex: '0' }); S.svg = svg;
    var riga = document.createElement('div'); riga.className = 'c2-riga';
    var lab = document.createElement('label'); lab.className = 'c2-cmd-l'; lab.textContent = 'Comando'; lab.setAttribute('for', 'c2-cmd');
    U.cmd = document.createElement('input'); U.cmd.id = 'c2-cmd'; U.cmd.className = 'pv-in c2-cmd'; U.cmd.setAttribute('data-testid', 'c2-cmd'); U.cmd.autocomplete = 'off'; U.cmd.placeholder = 'L, PL, REC, C, A · 100 · @100,50 · @100<45 · 300x200 · Ø50 · U per annullare';
    U.cmd.addEventListener('keydown', function (ev) {
      if (ev.key === 'Enter') {
        ev.preventDefault(); var v = U.cmd.value;
        if (radice.FILETTO && radice.FILETTO.info(v)) { comando(v); return; }   /* M10: il testo resta, così si vedono i due pulsanti */
        U.cmd.value = ''; U.cmd.dispatchEvent(new Event('input')); comando(v);
      }
      else if (ev.key === 'Escape') { ev.preventDefault(); U.cmd.value = ''; S.pti = []; S.strum = 'sel'; S.msg = suggerimento(); S.err = ''; disegna(); }
    });
    riga.append(lab, U.cmd);
    /* opzione filetto (09/12/2026): con il cerchio, M10 o M10x1 nel comando → «Da filettare» o «Passante»; il tocco scrive Ø… e si conferma con Invio */
    if (radice.FILETTO) setTimeout(function () { if (U.cmd.isConnected) radice.FILETTO.attacca(U.cmd, riga, function (v) { U.cmd.value = 'Ø' + v; U.cmd.dispatchEvent(new Event('input')); U.cmd.focus(); }); }, 0);
    U.msg = document.createElement('p'); U.msg.className = 'c2-msg'; U.msg.setAttribute('data-testid', 'c2-msg'); U.msg.setAttribute('role', 'status');
    /* lato: nome, spessore, materiale, stato, file */
    var lato = document.createElement('div'); lato.className = 'c2-lato dk-card';
    var h2 = document.createElement('h2'); h2.className = 'c3-h2'; h2.textContent = 'Il pezzo'; lato.append(h2);
    var campo = function (tid, et, val, fn, tipo) { var l = document.createElement('label'); l.className = 'c2-campo'; var s = document.createElement('span'); s.textContent = et; var i = document.createElement('input'); i.className = 'pv-in'; i.setAttribute('data-testid', tid); i.value = val || ''; if (tipo) i.inputMode = tipo; i.addEventListener('input', function () { fn(i.value); salva(); disegna(); }); l.append(s, i); return l; };
    lato.append(campo('c2-nome', 'Nome del pezzo', S.nome, function (v) { S.nome = v; }), campo('c2-sp', 'Spessore (mm)', S.sp, function (v) { S.sp = v; }, 'decimal'));
    var lm = document.createElement('label'); lm.className = 'c2-campo'; var sm = document.createElement('span'); sm.textContent = 'Materiale'; var selm = document.createElement('select'); selm.className = 'dis-sel'; selm.setAttribute('data-testid', 'c2-materiale');
    MATERIALI.forEach(function (x) { var o = document.createElement('option'); o.value = x; o.textContent = x; if (x === S.mat) o.selected = true; selm.append(o); });
    selm.addEventListener('change', function () { S.mat = selm.value; salva(); disegna(); }); lm.append(sm, selm); lato.append(lm);
    U.stato = document.createElement('div'); U.stato.className = 'c2-stato'; U.stato.setAttribute('data-testid', 'c2-stato'); U.stato.setAttribute('role', 'status'); lato.append(U.stato);
    U.dxf = bottone('c2-dxf', 'Scarica DXF per il laser', scaricaDxf, 'primary dis-grande'); U.tre = bottone('c2-apri-3d', 'Passa al 3D e al controllo completo', apriCompleto, 'dis-grande');
    lato.append(U.dxf, U.tre);
    var nota = document.createElement('p'); nota.className = 'c2-nota'; nota.textContent = 'Il 3D, il DXF quotato, lo STEP e il preventivo si fanno nel controllo completo, con lo stesso motore del pannello.'; lato.append(nota);
    var area = document.createElement('div'); area.className = 'c2-area dk-card'; area.append(barra, aiuti, svg, riga, U.msg);
    var gr = document.createElement('div'); gr.className = 'c2-griglia-pag'; gr.append(area, lato);
    wrap.append(gr); host.replaceChildren(wrap);
    eventi(svg);
    requestAnimationFrame(function () { var r = svg.getBoundingClientRect(); S.W = r.width || 800; S.H = r.height || 520; if (S.vista.k === 1) zoomTutto(); disegna(); });
    disegna();
  }
  function confirmSoft() { return S.storia !== null; }   /* si può sempre annullare: niente finestre che bloccano */
  function eventi(svg) {
    var pos = function (ev) { var r = svg.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    svg.addEventListener('pointermove', function (ev) {
      var q = pos(ev); S.mx = q[0]; S.my = q[1];
      if (S.pan) { var dx = (q[0] - S.pan[0]) / S.vista.k, dy = (q[1] - S.pan[1]) / S.vista.k; S.vista.x -= dx; S.vista.y += dy; S.pan = q; disegnaSvg(); return; }
      if (S.box) { S.box[2] = q[0]; S.box[3] = q[1]; disegnaSvg(); return; }
      S.mouse = S.strum === 'sel' ? aMondo(q[0], q[1]) : puntoVero(aMondo(q[0], q[1]));
      disegnaSvg();
    });
    svg.addEventListener('pointerdown', function (ev) {
      var q = pos(ev); svg.focus({ preventScroll: true });
      if (ev.button === 1 || (ev.button === 0 && ev.shiftKey && S.strum === 'sel' && false)) { S.pan = q; ev.preventDefault(); return; }
      if (ev.button !== 0) return;
      if (S.strum === 'sel') {
        var w = aMondo(q[0], q[1]), tol = 7 / S.vista.k, best = null;
        S.ents.forEach(function (e) { var d = distEnt(w, e); if (d <= tol && (!best || d < best.d)) best = { d: d, e: e }; });
        if (best) { if (!ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !S.sel[best.e.id]) S.sel = {}; if (S.sel[best.e.id] && (ev.ctrlKey || ev.shiftKey)) delete S.sel[best.e.id]; else S.sel[best.e.id] = true; S.msg = suggerimento(); disegna(); }
        else { if (!ev.ctrlKey && !ev.shiftKey) S.sel = {}; S.box = [q[0], q[1], q[0], q[1]]; }
        return;
      }
      punto(puntoVero(aMondo(q[0], q[1])));
    });
    var su = function () {
      if (S.pan) S.pan = null;
      if (S.box) {
        var b = S.box; S.box = null;
        if (Math.abs(b[2] - b[0]) > 4 || Math.abs(b[3] - b[1]) > 4) {
          var p0 = aMondo(Math.min(b[0], b[2]), Math.max(b[1], b[3])), p1 = aMondo(Math.max(b[0], b[2]), Math.min(b[1], b[3]));
          S.ents.forEach(function (e) { var x = boxEnt(e); if (x[0] >= p0[0] - 1e-9 && x[1] >= p0[1] - 1e-9 && x[2] <= p1[0] + 1e-9 && x[3] <= p1[1] + 1e-9) S.sel[e.id] = true; });
        }
        disegna();
      }
    };
    svg.addEventListener('pointerup', su); svg.addEventListener('pointerleave', function () { su(); S.mouse = null; S.snapP = null; disegnaSvg(); });
    svg.addEventListener('wheel', function (ev) {
      ev.preventDefault(); var q = pos(ev), w0 = aMondo(q[0], q[1]), f = ev.deltaY < 0 ? 1.2 : 1 / 1.2;
      S.vista.k = Math.max(0.01, Math.min(200, S.vista.k * f)); var w1 = aMondo(q[0], q[1]); S.vista.x += w0[0] - w1[0]; S.vista.y += w0[1] - w1[1]; disegnaSvg();
    }, { passive: false });
    svg.addEventListener('dblclick', function () { if (S.strum === 'poli' || S.strum === 'linea') fine(); });
    svg.addEventListener('contextmenu', function (ev) { ev.preventDefault(); fine(); });
  }
  /* tasti: solo quando il disegno 2D è sullo schermo e non si scrive in un altro campo */
  document.addEventListener('keydown', function (ev) {
    if (!S.host || !S.host.isConnected) return;
    var t = ev.target, inCmd = t === U.cmd, scrive = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) && !inCmd;
    if (scrive) return;
    var k = ev.key;
    if ((ev.ctrlKey || ev.metaKey) && (k === 'z' || k === 'Z')) { ev.preventDefault(); if (ev.shiftKey) ripeti(); else annulla(); disegna(); return; }
    if ((ev.ctrlKey || ev.metaKey) && (k === 'y' || k === 'Y')) { ev.preventDefault(); ripeti(); disegna(); return; }
    if (k === 'F8') { ev.preventDefault(); S.orto = !S.orto; disegna(); return; }
    if (k === 'F3') { ev.preventDefault(); S.agganci = !S.agganci; disegna(); return; }
    if (inCmd && k === 'Delete' && !U.cmd.value && nSel()) { ev.preventDefault(); cancella(); return; }
    if (inCmd) return;
    if (k === 'Delete' || k === 'Backspace') { if (nSel()) { ev.preventDefault(); cancella(); } return; }
    if (k === 'Escape') { S.pti = []; S.strum = 'sel'; S.sel = {}; S.err = ''; S.msg = suggerimento(); disegna(); return; }
    if (k === 'Enter') { ev.preventDefault(); comando(''); return; }
    /* una lettera o un numero: va nella riga dei comandi, come in AutoCAD */
    if (k.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey && U.cmd) { U.cmd.focus(); }
  });

  radice.CAD2D = {
    init: function (deps) { D = deps; },
    monta: monta,
    /* per le prove automatiche: stessi comandi della riga, e un clic in coordinate del pezzo */
    cmd: function (t) { comando(t); return radice.CAD2D.stato(); },
    clic: function (x, y) { punto(puntoVero([x, y])); return radice.CAD2D.stato(); },
    mouse: function (x, y) { S.mouse = [x, y]; },
    seleziona: function (ids) { S.sel = {}; (ids || []).forEach(function (i) { S.sel[i] = true; }); disegna(); },
    stato: function () { var R = controlla(); return { n: S.ents.length, ents: JSON.parse(JSON.stringify(S.ents)), strum: S.strum, pti: S.pti.length, ok: R.ok, righe: R.righe, buchi: R.buchi.length, msg: S.msg, err: S.err, orto: S.orto, sel: Object.keys(S.sel) }; },
    svuota: function () { S.ents = []; S.sel = {}; S.pti = []; S.storia = []; S.futuro = []; S.buchi = []; salva(); disegna(); },
    _snap: function (x, y) { var r = puntoVero([x, y]); return { p: r, snap: S.snapP, strum: S.strum, agg: S.agganci, k: S.vista.k }; },
    _interni: { puntoDaTesto: puntoDaTesto, arcoDa3: arcoDa3, cerchio3: cerchio3, incrocio: incrocio }
  };
})(typeof window !== 'undefined' ? window : globalThis);
