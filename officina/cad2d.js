/* =====================================================================
   Officina · Disegno 2D (blocco 1, 04/12/2026) — un piccolo AutoCAD dentro «CAD 2D e 3D».
   Strumenti: seleziona, linea, polilinea, rettangolo, cerchio, arco (3 punti), sposta, copia, offset, raccordo, smusso, cancella.
   Il rettangolo è un oggetto unico (raggio degli angoli e fori si cambiano dal pannello «Modifica», offset compreso).
   Aiuti: aggancio a estremi, punti medi, centri, quadranti e incroci; orto (F8); griglia; misure scritte come in AutoCAD
   (100 · @100,50 · @100<45 · 300x200 · Ø50); annulla/ripeti; zoom con la rotella; trascina con il tasto centrale.
   Piani (29/12/2026): più disegni sullo stesso foglio; ogni entità porta p (il piano). Si lavora sul piano attivo, gli altri si vedono
   attenuati e valgono per gli agganci. Al salvataggio esce un DXF per ogni piano non vuoto.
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
    ['copia', 'Copia', 'CO', 'M8 8h12v12H8zM4 16V4h12'],
    ['offset', 'Offset', 'O', 'M3 17c4-7 9-10 18-10M3 21c5-8 11-11 18-11'],
    ['raccordo', 'Raccordo', 'F', 'M5 4v9a7 7 0 0 0 7 7h8'],
    ['smusso', 'Smusso', 'CH', 'M5 4v7l9 9h6']
  ];
  var S = {
    ents: [], piani: [{ id: 'p1', nome: '' }], piano: 'p1', memo: {}, salvando: false, sel: {}, strum: 'sel', pti: [], mouse: null, snapP: null, orto: false, agganci: true, griglia: 10, vedGriglia: true,
    vista: { x: 0, y: 0, k: 1 }, W: 800, H: 520, storia: [], futuro: [], msg: '', err: '', box: null, pan: null, nome: '', sp: '', mat: 'Ferro', ultimoStrum: 'linea', host: null, svg: null, buchi: [], pick: null, opz: { offset: 10, raggio: 10, smusso: 5 }
  };
  var id = 1;
  function nid() { return 'e' + (id++); }

  /* ---------------- piani ---------------- */
  var pidc = 2;   /* gli id dei piani non si riusano mai */
  function npid() { return 'p' + (pidc++); }
  function posPiano(pid) { for (var i = 0; i < S.piani.length; i++) if (S.piani[i].id === pid) return i; return -1; }
  function nomePiano(pid) { var i = posPiano(pid), n = i < 0 ? '' : String(S.piani[i].nome || '').trim(); return n || 'Piano ' + (i + 1); }
  function delPiano(pid) { return S.ents.filter(function (e) { return e.p === pid; }); }
  function attivi() { return delPiano(S.piano); }
  function pieni() { return S.piani.filter(function (p) { return S.ents.some(function (e) { return e.p === p.id; }); }); }
  function cambiaPiano(pid) {
    if (pid === S.piano || posPiano(pid) < 0) return;
    S.piano = pid; S.pti = []; S.pick = null; S.sel = {}; S.box = null; S.snapP = null; S.err = '';
    if (S.strum === 'sposta' || S.strum === 'copia') S.strum = 'sel';   /* senza pezzi scelti non si sposta niente */
    S.msg = 'Ora disegni in «' + nomePiano(pid) + '». ' + suggerimento(); salva(); disegna();
  }
  function aggiungiPiano() {
    prima(); var p = { id: npid(), nome: '' }; S.piani.push(p); cambiaPiano(p.id);
  }
  function togliPiano() {
    if (S.piani.length < 2) return;
    var pid = S.piano, nome = nomePiano(pid), n = delPiano(pid).length, i = posPiano(pid);
    prima(); S.ents = S.ents.filter(function (e) { return e.p !== pid; }); S.piani.splice(i, 1); S.piano = S.piani[Math.max(0, i - 1)].id;
    S.sel = {}; S.pti = []; S.pick = null; S.err = ''; salva();
    S.msg = 'Tolto «' + nome + '» con ' + n + (n === 1 ? ' elemento' : ' elementi') + '. Se ti serve, premi «Annulla».'; disegna();
  }
  /* i pezzi scelti (gruppi interi) passano a un altro piano, nella stessa posizione */
  function portaIn(pid) {
    espandiSel(); var sel = selezionati(); if (!sel.length || posPiano(pid) < 0 || pid === S.piano) return;
    prima(); sel.forEach(function (e) { e.p = pid; }); S.sel = {}; S.pick = null; S.pti = []; S.err = ''; salva();
    S.msg = 'Portati ' + sel.length + ' pezzi in «' + nomePiano(pid) + '», nella stessa posizione. Tu resti in «' + nomePiano(S.piano) + '».'; disegna();
  }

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
  function foto(p) { return JSON.stringify({ e: S.ents, l: S.piani, p: p || S.piano }); }
  function prima() { S.storia.push(foto()); if (S.storia.length > 200) S.storia.shift(); S.futuro = []; }
  /* passa da una pila all'altra, tornando sul piano dove era stata fatta la cosa */
  function scambia(da, a, parola) {
    var f = JSON.parse(da.pop()), era = S.piano;
    var nuovo = S.piani.filter(function (p) { return !f.l.some(function (q) { return q.id === p.id; }); })[0];   /* piano aggiunto: «Ripeti» ci torna */
    a.push(foto(a === S.futuro && nuovo ? nuovo.id : posPiano(f.p) >= 0 ? f.p : S.piano));
    S.ents = f.e; S.piani = f.l; S.piano = posPiano(f.p) >= 0 ? f.p : S.piani[0].id; S.sel = {};
    if (S.piano !== era) { S.pti = []; S.pick = null; }
    S.msg = parola + (S.piani.length > 1 ? ' (sei in «' + nomePiano(S.piano) + '»).' : '.'); salva();
  }
  function annulla() { if (!S.storia.length) { S.msg = 'Niente da annullare.'; return; } scambia(S.storia, S.futuro, 'Annullato'); }
  function ripeti() { if (!S.futuro.length) { S.msg = 'Niente da ripetere.'; return; } scambia(S.futuro, S.storia, 'Ripetuto'); }
  function salva() { try { localStorage.setItem(K_BOZZA, JSON.stringify({ ents: S.ents, nome: S.nome, sp: S.sp, mat: S.mat, piani: S.piani, piano: S.piano, np: pidc })); } catch (e) {} }
  /* bozze vecchie o rovinate: si ripara senza perdere linee. Un piano che manca si ricrea (così due disegni non finiscono uno sopra l'altro) */
  function riparaPiani(lista, attivo, np) {
    var visti = {}, out = [], buono = function (x) { return typeof x === 'string' && /^p\d+$/.test(x); };
    var metti = function (i, nome) { if (!visti[i]) { visti[i] = true; out.push({ id: i, nome: String(nome || '') }); } };
    (Array.isArray(lista) ? lista : []).forEach(function (p) { if (p && buono(p.id)) metti(p.id, p.nome); });
    S.ents.forEach(function (e) { if (buono(e.p)) metti(e.p, ''); });
    if (!out.length) metti('p1', '');
    S.ents.forEach(function (e) { if (!visti[e.p]) e.p = out[0].id; });
    S.piani = out; S.piano = visti[attivo] ? attivo : out[0].id;
    out.forEach(function (p) { var n = parseInt(p.id.slice(1), 10); if (n >= pidc) pidc = n + 1; });
    if (np > pidc) pidc = np;
  }
  function carica() {
    try { var b = JSON.parse(localStorage.getItem(K_BOZZA) || 'null'); if (b && Array.isArray(b.ents)) { S.ents = b.ents.filter(function (e) { return e && (e.t === 'L' || e.t === 'C' || e.t === 'A'); }); S.nome = b.nome || ''; S.sp = b.sp || ''; S.mat = b.mat || 'Ferro'; riparaPiani(b.piani, b.piano, +b.np || 0); } } catch (e) {}
    S.ents.forEach(function (e) { if (!e.id) e.id = nid(); var n = parseInt(String(e.id).slice(1), 10); if (n >= id) id = n + 1; if (e.g) { var ng = parseInt(String(e.g).slice(1), 10); if (ng >= gidc) gidc = ng + 1; } });
  }
  function aggiungi(e) { e.id = nid(); e.p = S.piano; S.ents.push(e); }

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
  var ALIAS = { l: 'linea', linea: 'linea', pl: 'poli', polilinea: 'poli', rec: 'rett', rett: 'rett', rettangolo: 'rett', c: 'cerchio', cerchio: 'cerchio', a: 'arco', arco: 'arco', m: 'sposta', sposta: 'sposta', co: 'copia', cp: 'copia', copia: 'copia', sel: 'sel', o: 'offset', offset: 'offset', f: 'raccordo', ra: 'raccordo', raccordo: 'raccordo', fillet: 'raccordo', ch: 'smusso', sm: 'smusso', smusso: 'smusso', chamfer: 'smusso' };
  function scegli(st) {
    S.strum = st; S.pti = []; S.pick = null; S.err = ''; if (st !== 'sel') S.ultimoStrum = st;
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
      case 'offset': return S.pick ? 'Clicca dal lato dove vuoi la copia (dentro o fuori). Esc per uscire.' : (S.opz.offset > 0 ? 'Distanza ' + F(S.opz.offset) + ' mm (scrivi un altro numero per cambiarla). Clicca la linea, il cerchio, l\'arco o il rettangolo da copiare.' : 'Scrivi la distanza (es. 10), poi clicca l\'oggetto.');
      case 'raccordo': return S.pick ? 'Seconda linea: clicca vicino alla parte che vuoi tenere.' : 'Raggio ' + F(S.opz.raggio) + ' mm (scrivi un altro numero per cambiarlo). Prima linea: clicca vicino alla parte che vuoi tenere.';
      case 'smusso': return S.pick ? 'Seconda linea: clicca vicino alla parte che vuoi tenere.' : 'Smusso ' + F(S.opz.smusso) + ' mm (scrivi un altro numero per cambiarlo). Prima linea: clicca vicino alla parte che vuoi tenere.';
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
        prima(); var a = ult, c = p, rw = tr(Math.abs(c[0] - a[0])), rh = tr(Math.abs(c[1] - a[1]));
        var gnuovo = creaGruppo(pulisciRp(rpNuovo(rw, rh)), tr(Math.min(a[0], c[0])), tr(Math.min(a[1], c[1])));
        S.sel = {}; membri(gnuovo).forEach(function (e) { S.sel[e.id] = true; });
        S.pti = []; salva(); S.msg = 'Rettangolo ' + F(rw) + ' × ' + F(rh) + ' fatto: raggio degli angoli, fori e offset si cambiano nel pannello «Modifica».';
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
        else { var nuovi = {}, gmap = {}; sel.forEach(function (e) { var c = sposta(e, dd); if (c.g) { if (!gmap[c.g]) gmap[c.g] = ngid(); c.g = gmap[c.g]; } aggiungi(c); nuovi[c.id] = true; }); S.sel = nuovi; }
        S.msg = (st === 'sposta' ? 'Spostati ' : 'Copiati ') + sel.length + ' pezzi di X ' + F(dd[0]) + ', Y ' + F(dd[1]) + '.';
        S.pti = []; salva(); disegna(); return;
      }
    }
    S.msg = suggerimento(); disegna();
  }
  function fine() {
    S.pick = null;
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
    if (tl === 'esc') { S.pti = []; S.pick = null; S.strum = 'sel'; S.msg = suggerimento(); disegna(); return; }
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
    if (strumentoClic()) {
      var vn = numero(t);
      if (/^[\d.,]+$/.test(t) && vn > 0) { S.opz[chiaveOpz()] = vn; S.err = ''; S.msg = suggerimento(); disegna(); return; }
      S.err = 'Con questo strumento scrivi un numero (la distanza o il raggio), poi clicca sul disegno.'; disegna(); return;
    }
    if (S.strum === 'sel') { S.err = 'Scegli prima uno strumento (es. L per la linea).'; disegna(); return; }
    var p = puntoDaTesto(t, ult);
    if (!p) { S.err = 'Non ho capito «' + t + '». Esempi: 0,0 · 100 · @100,50 · @100<45 · 300x200.'; disegna(); return; }
    punto(p);
  }

  /* ---------------- rettangolo come oggetto unico, fori, offset, raccordo (10/12/2026) ----------------
     Il disegno resta fatto di linee, cerchi e archi: il DXF per il laser non cambia. Un rettangolo è un GRUPPO: ogni suo pezzo porta g (il gruppo),
     k ('c' contorno, 'f' foro) e rp (le misure: larghezza, altezza, raggio degli angoli, fori). Un clic sceglie tutto il gruppo;
     il pannello «Modifica» lo ricostruisce dalle misure, partendo dall'angolo in basso a sinistra del contorno (così funziona anche dopo uno spostamento). */
  var gidc = 1;
  function ngid() { return 'g' + (gidc++); }
  function tr(x) { return Math.round(x * 1e6) / 1e6; }
  function per(v) { return v == null || v === '' || !isFinite(v) ? null : +v; }
  function uni(v) { var l = Math.hypot(v[0], v[1]) || 1; return [v[0] / l, v[1] / l]; }
  function membri(g) { return S.ents.filter(function (e) { return e.g === g; }); }
  function entPerId(i) { return S.ents.filter(function (e) { return e.id === i; })[0] || null; }
  function idsDi(e) { return e.g ? membri(e.g).map(function (m) { return m.id; }) : [e.id]; }
  function espandiSel() {
    var n = {}; Object.keys(S.sel).forEach(function (i) { var e = entPerId(i); if (e) idsDi(e).forEach(function (j) { n[j] = true; }); }); S.sel = n;
  }
  /* il gruppo, se tutto quello che è scelto è un solo rettangolo */
  function gruppoSel() {
    var sel = selezionati(); if (!sel.length || !sel[0].g) return null;
    for (var i = 1; i < sel.length; i++) if (sel[i].g !== sel[0].g) return null;
    return sel[0].g;
  }
  var DISPOSIZIONI = [['n', 'Nessun foro'], ['ang', '4 agli angoli'], ['angcen', '4 angoli + centro'], ['cen', 'Solo al centro'], ['file', 'Più fori in fila (2, 6, 8, 10…)'], ['liberi', 'Dove voglio io']];
  var FORME_FORO = [['t', 'Tondo'], ['q', 'Quadrato'], ['r', 'Rettangolare']];
  function rpNuovo(w, h) {
    return { w: w, h: h, r: 0, disp: 'n', forma: 't', z: {}, zc: {}, uguali: false, rif: 'c', ox: null, oy: null, n: 4, ori: w >= h ? 'f' : 'c', liberi: [] };
  }
  function pulisciZ(z) { z = z || {}; return { d: per(z.d), l: per(z.l), hw: per(z.hw), hh: per(z.hh) }; }
  function pulisciRp(rp) {
    rp.w = per(rp.w); rp.h = per(rp.h); if (!(rp.w > 0) || !(rp.h > 0)) return null;
    rp.r = Math.max(0, Math.min(per(rp.r) || 0, rp.w / 2, rp.h / 2));
    rp.n = Math.max(0, Math.min(60, Math.round(per(rp.n) || 0)));
    if (['n', 'ang', 'angcen', 'cen', 'file', 'liberi'].indexOf(rp.disp) < 0) rp.disp = 'n';
    if (['t', 'q', 'r'].indexOf(rp.forma) < 0) rp.forma = 't';
    rp.ori = rp.ori === 'c' ? 'c' : 'f'; rp.rif = rp.rif === 'b' ? 'b' : 'c'; rp.uguali = !!rp.uguali;
    rp.ox = per(rp.ox); rp.oy = per(rp.oy); if (rp.ox != null && rp.ox < 0) rp.ox = null; if (rp.oy != null && rp.oy < 0) rp.oy = null;
    rp.z = pulisciZ(rp.z); rp.zc = pulisciZ(rp.zc);
    rp.liberi = (rp.liberi || []).map(function (r) { var z = pulisciZ(r); z.x = per(r.x); z.y = per(r.y); return z; });
    return rp;
  }
  function contorno(x, y, w, h, r) {
    r = Math.max(0, Math.min(r || 0, w / 2, h / 2));
    var L = function (a, b, c, d) { return { t: 'L', a: [a, b], b: [c, d], k: 'c' }; }, A = function (cx, cy, a0, a1) { return { t: 'A', c: [cx, cy], r: r, a0: a0, a1: a1, k: 'c' }; }, o = [];
    if (r > 1e-9) {
      if (w - 2 * r > 1e-9) o.push(L(x + r, y, x + w - r, y), L(x + w - r, y + h, x + r, y + h));
      if (h - 2 * r > 1e-9) o.push(L(x + w, y + r, x + w, y + h - r), L(x, y + h - r, x, y + r));
      o.push(A(x + r, y + r, 180, 270), A(x + w - r, y + r, 270, 0), A(x + w - r, y + h - r, 0, 90), A(x + r, y + h - r, 90, 180));
    } else o.push(L(x, y, x + w, y), L(x + w, y, x + w, y + h), L(x + w, y + h, x, y + h), L(x, y + h, x, y));
    return o;
  }
  function foroEnt(forma, cx, cy, sx, sy) {
    if (forma === 't') return [{ t: 'C', c: [cx, cy], r: sx / 2, k: 'f' }];
    var x0 = cx - sx / 2, x1 = cx + sx / 2, y0 = cy - sy / 2, y1 = cy + sy / 2, L = function (a, b, c, d) { return { t: 'L', a: [a, b], b: [c, d], k: 'f' }; };
    return [L(x0, y0, x1, y0), L(x1, y0, x1, y1), L(x1, y1, x0, y1), L(x0, y1, x0, y0)];
  }
  function puntiForo(forma, cx, cy, sx, sy) {
    if (forma === 't') { var o = []; for (var i = 0; i < 24; i++) o.push([cx + sx / 2 * Math.cos(i * Math.PI / 12), cy + sx / 2 * Math.sin(i * Math.PI / 12)]); return o; }
    return [[cx - sx / 2, cy - sy / 2], [cx + sx / 2, cy - sy / 2], [cx + sx / 2, cy + sy / 2], [cx - sx / 2, cy + sy / 2]];
  }
  /* il punto è dentro il rettangolo con gli angoli arrotondati? */
  function dentroRett(px, py, w, h, r) {
    if (px < -1e-9 || py < -1e-9 || px > w + 1e-9 || py > h + 1e-9) return false;
    if (!(r > 0)) return true;
    var cx = px < r ? r : px > w - r ? w - r : null, cy = py < r ? r : py > h - r ? h - r : null;
    if (cx == null || cy == null) return true;
    return Math.hypot(px - cx, py - cy) <= r + 1e-9;
  }
  /* misura del foro: tondo = Ø, quadrato = lato, rettangolare = larghezza × altezza */
  function misForo(forma, z) {
    z = z || {};
    if (forma === 't') return z.d > 0 ? { sx: z.d, sy: z.d } : null;
    if (forma === 'q') return z.l > 0 ? { sx: z.l, sy: z.l } : null;
    return z.hw > 0 && z.hh > 0 ? { sx: z.hw, sy: z.hh } : null;
  }
  /* dove vanno i fori, in mm dall'angolo in basso a sinistra. Stesse scelte della piastra con fori del Disegno rapido, in più «in fila» (2, 6, 8, 10…).
     manca = cosa non è ancora scritto (nessun foro finché manca); err = errore vero (nessun foro); avviso = si disegna ma attenzione */
  function posFori(rp) {
    var out = { pos: [], err: '', manca: '', avviso: '', serve: { x: false, y: false }, info: [] }, disp = rp.disp, w = rp.w, h = rp.h, f = rp.forma;
    if (!disp || disp === 'n') return out;
    var zm = misForo(f, rp.z), zc = misForo(f, rp.zc), sp = numero(S.sp) || 0;
    var P = function (x, y, z) { out.pos.push({ x: x, y: y, sx: z.sx, sy: z.sy }); };
    if (disp === 'liberi') {
      (rp.liberi || []).forEach(function (r, i) {
        var z = misForo(f, r);
        if (!z || r.x == null || r.y == null) { if (!out.manca) out.manca = 'Foro ' + (i + 1) + ': scrivi la misura, X e Y.'; return; }
        P(r.x, r.y, z);
      });
      if (!(rp.liberi || []).length) out.manca = 'Aggiungi un foro con «+ Aggiungi un foro».';
    } else if (disp === 'cen') {
      if (!zc) out.manca = 'Scrivi la misura del foro al centro.'; else P(w / 2, h / 2, zc);
    } else {
      var n = Math.round(rp.n || 0), pari = disp === 'file' ? n - (n % 2) : 4, centro = disp === 'angcen' || (disp === 'file' && n % 2 === 1);
      if (pari < 2) out.manca = 'Scrivi quanti fori vuoi (2, 4, 6, 8, 10…).';
      else if (!zm) out.manca = 'Scrivi la misura dei fori.';
      else {
        var ori = disp === 'file' && rp.ori === 'c' ? 'c' : 'f', righe = pari >= 4 ? 2 : 1, perRiga = pari / righe;
        out.serve.x = ori === 'f' || righe === 2; out.serve.y = ori === 'c' || righe === 2;
        var ox = rp.ox, oy = rp.uguali ? rp.ox : rp.oy;
        var cx = ox == null ? null : (rp.rif === 'b' ? ox + zm.sx / 2 : ox), cy = oy == null ? null : (rp.rif === 'b' ? oy + zm.sy / 2 : oy);
        if ((out.serve.x && cx == null) || (out.serve.y && cy == null)) out.manca = 'Scrivi la distanza dal bordo (' + (rp.uguali ? 'X e Y uguali' : 'X e Y') + '), oppure usa il consigliato.';
        else if (ori === 'f' && w - 2 * cx <= 1e-9 && out.serve.x) out.err = 'L\'offset X è troppo grande: i fori si incrociano.';
        else if (ori === 'c' && h - 2 * cy <= 1e-9 && out.serve.y) out.err = 'L\'offset Y è troppo grande: i fori si incrociano.';
        else if (righe === 2 && ori === 'f' && h - 2 * cy <= 1e-9) out.err = 'L\'offset Y è troppo grande: le due file si incrociano.';
        else if (righe === 2 && ori === 'c' && w - 2 * cx <= 1e-9) out.err = 'L\'offset X è troppo grande: le due file si incrociano.';
        else {
          var xs = [], ys = [], i;
          if (ori === 'f') { for (i = 0; i < perRiga; i++) xs.push(cx + i * (w - 2 * cx) / (perRiga - 1)); ys = righe === 2 ? [cy, h - cy] : [h / 2]; }
          else { for (i = 0; i < perRiga; i++) ys.push(cy + i * (h - 2 * cy) / (perRiga - 1)); xs = righe === 2 ? [cx, w - cx] : [w / 2]; }
          ys.forEach(function (y) { xs.forEach(function (x) { P(x, y, zm); }); });
          if (ori === 'f') out.info.push('Interasse orizzontale ' + F((w - 2 * cx) / (perRiga - 1)) + ' mm' + (righe === 2 ? ', verticale ' + F(h - 2 * cy) + ' mm' : '') + '.');
          else out.info.push('Interasse verticale ' + F((h - 2 * cy) / (perRiga - 1)) + ' mm' + (righe === 2 ? ', orizzontale ' + F(w - 2 * cx) + ' mm' : '') + '.');
          if (centro) { if (!zc) out.manca = 'Scrivi la misura del foro al centro.'; else P(w / 2, h / 2, zc); }
        }
      }
    }
    if (out.manca || out.err) { out.pos = []; return out; }
    var r0 = rp.r || 0;
    if (out.pos.some(function (p) { return puntiForo(f, p.x, p.y, p.sx, p.sy).some(function (q) { return !dentroRett(q[0], q[1], w, h, r0); }); })) {
      out.err = 'Un foro esce dal pezzo: controlla la distanza dal bordo, la misura del foro e il raggio degli angoli.'; out.pos = []; return out;
    }
    for (var a = 0; a < out.pos.length; a++) for (var b = a + 1; b < out.pos.length; b++) {
      var A = out.pos[a], B = out.pos[b], dx = Math.abs(A.x - B.x), dy = Math.abs(A.y - B.y);
      var tocca = f === 't' ? Math.hypot(dx, dy) < (A.sx + B.sx) / 2 + 1e-9 : (dx < (A.sx + B.sx) / 2 + 1e-9 && dy < (A.sy + B.sy) / 2 + 1e-9);
      if (tocca) { out.err = 'Due fori si toccano o si sovrappongono: cambia misura, offset o numero.'; out.pos = []; return out; }
    }
    var minB = Infinity; out.pos.forEach(function (p) { minB = Math.min(minB, p.x - p.sx / 2, w - p.x - p.sx / 2, p.y - p.sy / 2, h - p.y - p.sy / 2); });
    if (sp > 0 && minB < sp - 1e-9) out.avviso = 'Un foro è a ' + F(minB) + ' mm dal bordo, meno dello spessore (' + F(sp) + ' mm): la lamiera si può rompere.';
    return out;
  }
  /* offset consigliato (stessa regola del Disegno rapido): 1,5 volte il foro, arrotondato per eccesso ai 5 mm, mai meno di mezzo foro + lo spessore */
  function consigliatoRett(rp) {
    var zm = misForo(rp.forma, rp.z); if (!zm) return null;
    var sp = numero(S.sp) || 0, rec = function (s) { return Math.ceil(Math.max(1.5 * s, s / 2 + sp) / 5) * 5; };
    var cx = rec(zm.sx), cy = rec(zm.sy);
    if (rp.uguali) { cx = cy = Math.max(cx, cy); }
    if (cx + zm.sx / 2 >= rp.w / 2 || cy + zm.sy / 2 >= rp.h / 2) return { troppo: true };
    return { x: rp.rif === 'b' ? cx - zm.sx / 2 : cx, y: rp.rif === 'b' ? cy - zm.sy / 2 : cy };
  }
  function creaGruppo(rp, x, y, g) {
    g = g || ngid();
    var lista = contorno(x, y, rp.w, rp.h, rp.r), f = posFori(rp);
    if (!f.err && !f.manca) f.pos.forEach(function (p) { foroEnt(rp.forma, x + p.x, y + p.y, p.sx, p.sy).forEach(function (e) { lista.push(e); }); });
    lista.forEach(function (e) { e.g = g; e.rp = JSON.parse(JSON.stringify(rp)); aggiungi(e); });
    return g;
  }
  function origineGruppo(g) {
    var m = membri(g), cont = m.filter(function (e) { return e.k === 'c'; }), b = boxTutto(cont.length ? cont : m);
    return [tr(b[0]), tr(b[1])];
  }
  function riscriviGruppo(g, rp) {
    if (!membri(g).length) return;
    var o = origineGruppo(g);
    S.ents = S.ents.filter(function (e) { return e.g !== g; });
    creaGruppo(rp, o[0], o[1], g);
    S.sel = {}; membri(g).forEach(function (e) { S.sel[e.id] = true; });
  }
  function modRett(g, fn) {
    var m = membri(g); if (!m.length || !m[0].rp) return;
    var rp = JSON.parse(JSON.stringify(m[0].rp)); fn(rp); rp = pulisciRp(rp); if (!rp) return;
    if (U.modPrima) { prima(); U.modPrima = false; }
    riscriviGruppo(g, rp); salva(); S.err = ''; disegna();
  }
  function scomponi(g) {
    prima(); S.ents.forEach(function (e) { if (e.g === g) { delete e.g; delete e.k; delete e.rp; } }); salva(); S.msg = 'Rettangolo scomposto: ora ogni linea e ogni foro si sceglie da solo.'; disegna();
  }
  function modEnt(id, fn) {
    var e = entPerId(id); if (!e) return;
    if (U.modPrima) { prima(); U.modPrima = false; }
    fn(e); salva(); S.err = ''; disegna();
  }

  /* ---------------- offset e raccordo ---------------- */
  function inter2(a, b, c, d) {
    var r = [b[0] - a[0], b[1] - a[1]], s = [d[0] - c[0], d[1] - c[1]], den = r[0] * s[1] - r[1] * s[0]; if (Math.abs(den) < 1e-12) return null;
    var t = ((c[0] - a[0]) * s[1] - (c[1] - a[1]) * s[0]) / den; return [a[0] + t * r[0], a[1] + t * r[1]];
  }
  function dentroPoli(p, pts) {
    var dentro = false;
    for (var i = 0, j = pts.length - 1; i < pts.length; j = i++) {
      if (((pts[i][1] > p[1]) !== (pts[j][1] > p[1])) && (p[0] < (pts[j][0] - pts[i][0]) * (p[1] - pts[i][1]) / (pts[j][1] - pts[i][1]) + pts[i][0])) dentro = !dentro;
    }
    return dentro;
  }
  function area2(pts) { var s = 0; for (var i = 0; i < pts.length; i++) { var a = pts[i], b = pts[(i + 1) % pts.length]; s += a[0] * b[1] - b[0] * a[1]; } return s; }
  /* le linee collegate a questa (estremo con estremo), fuori dai rettangoli */
  function catena(e) {
    var L = attivi().filter(function (x) { return x.t === 'L' && !x.g; }), ok = function (p, q) { return dist(p, q) < 1e-6; };
    var usati = {}; usati[e.id] = true; var pts = [e.a.slice(), e.b.slice()], chiusa = false, x;
    var cerca = function (p) { return L.filter(function (y) { return !usati[y.id] && (ok(y.a, p) || ok(y.b, p)); }); };
    while (true) {
      var coda = pts[pts.length - 1], tr1 = cerca(coda); if (tr1.length !== 1) break;
      x = tr1[0]; usati[x.id] = true; pts.push(ok(x.a, coda) ? x.b.slice() : x.a.slice());
      if (ok(pts[pts.length - 1], pts[0])) { chiusa = true; break; }
    }
    if (!chiusa) while (true) {
      var testa = pts[0], tr2 = cerca(testa); if (tr2.length !== 1) break;
      x = tr2[0]; usati[x.id] = true; pts.unshift(ok(x.a, testa) ? x.b.slice() : x.a.slice());
      if (ok(pts[0], pts[pts.length - 1])) { chiusa = true; break; }
    }
    if (chiusa) pts.pop();
    var conArchi = attivi().some(function (a) { return a.t === 'A' && !a.g && [puntoArco(a, a.a0), puntoArco(a, a.a1)].some(function (q) { return pts.some(function (p) { return ok(p, q); }); }); });
    if (conArchi) return { err: 'Questo contorno ha degli archi: l\'offset funziona su linee (anche collegate), cerchi, archi singoli e rettangoli.' };
    return { pts: pts, chiusa: chiusa };
  }
  function offsetCatena(ch, d, w) {
    var pts = ch.pts, n = pts.length, nseg = ch.chiusa ? n : n - 1, nor = [], i;
    for (i = 0; i < nseg; i++) {
      var a = pts[i], b = pts[(i + 1) % n], l = dist(a, b); if (l < 1e-9) return { err: 'Una linea ha lunghezza zero.' };
      nor.push([-(b[1] - a[1]) / l, (b[0] - a[0]) / l]);
    }
    var sg;
    if (ch.chiusa) sg = ((area2(pts) > 0) === dentroPoli(w, pts)) ? 1 : -1;
    else { var k = 0, bd = Infinity; for (i = 0; i < nseg; i++) { var dd = distSeg(w, pts[i], pts[i + 1]); if (dd < bd) { bd = dd; k = i; } } sg = ((w[0] - pts[k][0]) * nor[k][0] + (w[1] - pts[k][1]) * nor[k][1]) >= 0 ? 1 : -1; }
    var off = nor.map(function (nv, i2) { var a2 = pts[i2], b2 = pts[(i2 + 1) % n]; return [[a2[0] + sg * d * nv[0], a2[1] + sg * d * nv[1]], [b2[0] + sg * d * nv[0], b2[1] + sg * d * nv[1]]]; });
    var v = [];
    for (i = 0; i < n; i++) {
      if (!ch.chiusa && i === 0) { v.push(off[0][0]); continue; }
      if (!ch.chiusa && i === n - 1) { v.push(off[nseg - 1][1]); continue; }
      var p0 = off[(i - 1 + nseg) % nseg], p1 = off[i % nseg], x = inter2(p0[0], p0[1], p1[0], p1[1]);
      v.push(x || p1[0]);
    }
    var nuovi = [];
    for (i = 0; i < nseg; i++) {
      var s0 = v[i], s1 = v[(i + 1) % n], o0 = pts[i], o1 = pts[(i + 1) % n];
      if (((s1[0] - s0[0]) * (o1[0] - o0[0]) + (s1[1] - s0[1]) * (o1[1] - o0[1])) <= 1e-9) return { err: 'La distanza è troppo grande per questo contorno: una linea sparisce. Prova con meno.' };
      nuovi.push({ t: 'L', a: s0.slice(), b: s1.slice() });
    }
    return { nuovi: nuovi };
  }
  /* la copia a distanza d dell'oggetto e (la linea, il cerchio, l'arco o il rettangolo); w = un punto da quel lato */
  function offsetCalcola(e, d, w) {
    if (!(d > 0)) return { err: 'La distanza deve essere più di zero.' };
    if (e.g) {
      var m = membri(e.g), rp = m[0] && m[0].rp; if (!rp) return { err: 'Questo rettangolo non si può copiare con offset: scomponilo prima.' };
      var o = origineGruppo(e.g), dentro = w[0] > o[0] && w[0] < o[0] + rp.w && w[1] > o[1] && w[1] < o[1] + rp.h;
      var nw = dentro ? rp.w - 2 * d : rp.w + 2 * d, nh = dentro ? rp.h - 2 * d : rp.h + 2 * d;
      if (nw <= 1e-9 || nh <= 1e-9) return { err: 'L\'offset verso l\'interno è troppo grande: non c\'è abbastanza posto.' };
      var nrp = pulisciRp(Object.assign(rpNuovo(nw, nh), { r: dentro ? Math.max(0, rp.r - d) : rp.r + d })), nx = dentro ? o[0] + d : o[0] - d, ny = dentro ? o[1] + d : o[1] - d;
      return { rect: { rp: nrp, x: nx, y: ny }, nuovi: contorno(nx, ny, nrp.w, nrp.h, nrp.r) };
    }
    if (e.t === 'C' || e.t === 'A') {
      var fuori = dist(w, e.c) > e.r, nr = fuori ? e.r + d : e.r - d;
      if (nr <= 1e-9) return { err: 'L\'offset verso l\'interno è troppo grande: il raggio sparirebbe.' };
      var cp = JSON.parse(JSON.stringify(e)); delete cp.id; delete cp.k; cp.r = nr; return { nuovi: [cp] };
    }
    var ch = catena(e); if (ch.err) return ch;
    return offsetCatena(ch, d, w);
  }
  function applicaOffset(r, d) {
    prima();
    if (r.rect) { var g = creaGruppo(r.rect.rp, r.rect.x, r.rect.y); S.sel = {}; membri(g).forEach(function (e) { S.sel[e.id] = true; }); }
    else { S.sel = {}; r.nuovi.forEach(function (n) { aggiungi(n); S.sel[n.id] = true; }); }
    salva(); S.msg = 'Offset di ' + F(d) + ' mm fatto.';
  }
  /* un punto dentro o fuori dall'oggetto, per i pulsanti «fuori» e «dentro» del pannello */
  function latoPunto(e, dentro) {
    if (e.g) { var o = origineGruppo(e.g), rp = e.rp; return dentro ? [o[0] + rp.w / 2, o[1] + rp.h / 2] : [o[0] - 1, o[1] - 1]; }
    return dentro ? e.c.slice() : [e.c[0] + e.r + 1, e.c[1]];
  }
  /* raccordo (arco tra due linee) e smusso (linea tra due linee): clic su ogni linea dalla parte da tenere */
  function raccordoCalcola(e1, w1, e2, w2, R, smusso) {
    if (e1.t !== 'L' || e2.t !== 'L') return { err: 'Per ora si raccordano solo due linee dritte.' };
    if (e1.id === e2.id) return { err: 'Scegli due linee diverse.' };
    if (e1.g || e2.g) return { err: 'I rettangoli si arrotondano dal pannello «Modifica»: raggio degli angoli, tutti e 4 con un tocco.' };
    if (!(R > 0)) return { err: 'Scrivi un numero più grande di zero.' };
    var X = inter2(e1.a, e1.b, e2.a, e2.b); if (!X) return { err: 'Le due linee sono parallele: non si possono unire.' };
    var u1 = uni([e1.b[0] - e1.a[0], e1.b[1] - e1.a[1]]), u2 = uni([e2.b[0] - e2.a[0], e2.b[1] - e2.a[1]]);
    var d1 = ((w1[0] - X[0]) * u1[0] + (w1[1] - X[1]) * u1[1]) >= 0 ? u1 : [-u1[0], -u1[1]], d2 = ((w2[0] - X[0]) * u2[0] + (w2[1] - X[1]) * u2[1]) >= 0 ? u2 : [-u2[0], -u2[1]];
    var cs = d1[0] * d2[0] + d1[1] * d2[1]; if (cs > 1 - 1e-9 || cs < -1 + 1e-9) return { err: 'Le due linee sono in fila: non c\'è un angolo da raccordare.' };
    var phi = Math.acos(cs), t = smusso ? R : R / Math.tan(phi / 2);
    var lungo = function (e, dd) { var pa = (e.a[0] - X[0]) * dd[0] + (e.a[1] - X[1]) * dd[1], pb = (e.b[0] - X[0]) * dd[0] + (e.b[1] - X[1]) * dd[1]; return pa > pb ? { f: e.a, len: pa } : { f: e.b, len: pb }; };
    var k1 = lungo(e1, d1), k2 = lungo(e2, d2);
    if (t >= k1.len - 1e-9 || t >= k2.len - 1e-9) return { err: (smusso ? 'Lo smusso' : 'Il raggio') + ' è troppo grande: una delle due linee è troppo corta da quel lato. Prova con meno.' };
    var T1 = [X[0] + d1[0] * t, X[1] + d1[1] * t], T2 = [X[0] + d2[0] * t, X[1] + d2[1] * t], extra;
    if (smusso) extra = { t: 'L', a: T1.slice(), b: T2.slice() };
    else {
      var bis = uni([d1[0] + d2[0], d1[1] + d2[1]]), dc = R / Math.sin(phi / 2), C = [X[0] + bis[0] * dc, X[1] + bis[1] * dc];
      var g1 = gra(Math.atan2(T1[1] - C[1], T1[0] - C[0])), g2 = gra(Math.atan2(T2[1] - C[1], T2[0] - C[0]));
      var cr = (T1[0] - C[0]) * (T2[1] - C[1]) - (T1[1] - C[1]) * (T2[0] - C[0]);
      extra = { t: 'A', c: C, r: R, a0: cr > 0 ? g1 : g2, a1: cr > 0 ? g2 : g1 };
    }
    return { l1: { a: k1.f.slice(), b: T1 }, l2: { a: k2.f.slice(), b: T2 }, extra: extra };
  }

  /* ---------------- controllo del pezzo e DXF ---------------- */
  /* controllo e DXF di UN piano: ognuno parte dal suo 0,0 */
  function dxfTesto(pid) {
    var lista = delPiano(pid || S.piano), b = boxTutto(lista); if (!b) return null;
    var o = [b[0], b[1]], w = new D.DIS.ScrittoreDxf(), m = function (p) { return [p[0] - o[0], p[1] - o[1]]; };
    lista.forEach(function (e) {
      if (e.t === 'L') w.linea(m(e.a), m(e.b), 'TAGLIO');
      else if (e.t === 'C') w.cerchio(m(e.c), e.r, 'TAGLIO');
      else w.arco(m(e.c), e.r, e.a0, e.a1, 'TAGLIO');
    });
    return w.chiudi([0, 0, b[2] - b[0], b[3] - b[1]], [['TAGLIO', 7]], { mm: true });
  }
  /* il risultato si tiene da parte per piano: se il piano non cambia non si rianalizza */
  function controlla(pid) {
    pid = pid || S.piano;
    var out = { ok: false, testo: '', A: null, righe: [], buchi: [] }, lista = delPiano(pid);
    if (!lista.length) { out.righe.push('Disegna il pezzo: il contorno esterno e, se servono, i fori.'); return out; }
    var t = dxfTesto(pid), b = boxTutto(lista), chiave = b[0] + ',' + b[1] + '|' + t, m = S.memo[pid];
    if (m && m.chiave === chiave) return m.R;
    S.memo[pid] = { chiave: chiave, R: analizzaPiano(out, t, b) };
    return out;
  }
  function analizzaPiano(out, t, b) {
    var A;
    try { A = D.DIS.analizza(t, { fattore: 1, pieghe: [] }); } catch (e) { out.righe.push('Non riesco a leggere il disegno: ' + (e && e.message || '')); return out; }
    out.testo = t; out.A = A;
    /* contorni che si toccano, si incrociano o disegnati due volte: si dice cosa e dove (cerchi rossi), il DXF non esce */
    var T = D.DIS.contatti(A, function (p) { return 'nel punto X ' + F(p[0] + b[0]) + ', Y ' + F(p[1] + b[1]); });
    if (T.n) { out.buchi = T.punti.map(function (p) { return [p[0] + b[0], p[1] + b[1]]; }); out.righe.push('Il DXF non esce (guarda i cerchi rossi). ' + T.righe.join(' ')); return out; }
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
  function pulisci(s) { return String(s || '').replace(/[^\p{L}\p{N} ._-]+/gu, ' ').replace(/\s+/g, ' ').trim(); }
  function nomeFile() { return pulisci(String(S.nome || '').trim() || 'Disegno 2D').slice(0, 120).trim() || 'Disegno 2D'; }   /* Windows non accetta nomi oltre 255 caratteri */
  /* un nome per ogni piano non vuoto, senza doppioni (maiuscole e minuscole per Windows sono uguali) */
  function nomiPiani() {
    var usati = {}, out = {};
    pieni().forEach(function (p) {
      var num = posPiano(p.id) + 1, suf = pulisci(p.nome) || String(num), n = nomeFile() + '_' + suf + '_LASER.dxf';
      while (usati[n.toLowerCase()]) { suf += '_' + num; n = nomeFile() + '_' + suf + '_LASER.dxf'; }
      usati[n.toLowerCase()] = true; out[p.id] = { nome: n, base: nomeFile() + '_' + suf };
    });
    return out;
  }
  function scaricaDxf() {
    if (S.salvando) return false;
    var L = pieni();
    if (L.length > 1) return salvaPiu(L);
    var R = controlla(L.length ? L[0].id : S.piano); S.buchi = R.buchi;
    if (!R.ok) { S.err = R.righe[R.righe.length - 1] || 'Il disegno non è pronto.'; disegna(); return false; }
    var nome = nomeFile() + '_LASER.dxf';
    var fatto = D.scarica ? D.scarica(nome, R.testo, 'application/dxf', D.DIS.attesoDaAnalisi(R.A)) : false;
    S.msg = fatto !== false ? 'DXF controllato, pronto per il laser: ' + nome + '. Se si apre la finestra, scegli la cartella del cliente e premi Salva.' : 'Non l\'ho scaricato: il controllo non torna.';
    if (fatto !== false && D.showSaved) D.showSaved('DXF controllato: ' + nome);
    disegna(); return fatto !== false;
  }
  /* più piani: o sono tutti a posto o non si salva niente */
  function salvaPiu(L) {
    var nomi = nomiPiani(), files = [];
    for (var i = 0; i < L.length; i++) {
      var R = controlla(L[i].id);
      if (!R.ok) { S.err = 'Non ho salvato niente. «' + nomePiano(L[i].id) + '»: ' + (R.righe[R.righe.length - 1] || 'non è pronto.'); disegna(); return false; }
      files.push({ nome: nomi[L[i].id].nome, testo: R.testo, atteso: D.DIS.attesoDaAnalisi(R.A) });
    }
    if (!D.scaricaPiu) { S.err = 'Non riesco a salvare più file da qui.'; disegna(); return false; }
    S.salvando = true; S.err = ''; S.msg = 'Sto salvando ' + files.length + ' DXF…';
    var chiudi = function (r) {
      S.salvando = false; esitoPiu(r); disegna();
    };
    var p = D.scaricaPiu(files);   /* subito, nel clic: la finestra delle cartelle lo richiede */
    disegna();
    p.then(chiudi, function () { chiudi({ salvati: [], mancano: files.map(function (f) { return f.nome; }), annullato: false }); });
    return true;
  }
  function esitoPiu(r) {
    var si = r.salvati || [], no = r.mancano || [], elenco = 'Salvati: ' + (si.join(', ') || 'nessuno') + '. Mancano: ' + no.join(', ') + '.';
    S.err = ''; S.msg = '';
    if (r.annullato) S.msg = si.length ? 'Salvataggio annullato. ' + elenco : 'Salvataggio annullato: non ho salvato niente.';
    else if (no.length) S.err = 'Mi sono fermato. ' + elenco;
    else if (r.dove === 'download') S.msg = 'Ho mandato ai Download ' + si.length + ' file: ' + si.join(', ') + '. Controlla che ci siano tutti: se il browser chiede di permettere più download, consenti.';
    else { S.msg = 'Salvati ' + si.length + ' DXF controllati: ' + si.join(', ') + '.'; if (D.showSaved) D.showSaved('Salvati ' + si.length + ' DXF'); }
  }
  function apriCompleto() {
    var R = controlla(S.piano); S.buchi = R.buchi;
    if (!R.ok) { S.err = R.righe[R.righe.length - 1] || 'Il disegno non è pronto.'; disegna(); return; }
    if (!D.apriFile) return;
    var base = pieni().length > 1 ? nomiPiani()[S.piano].base : nomeFile();
    var f; try { f = new File([R.testo], base + '.dxf', { type: 'application/dxf' }); } catch (e) { f = new Blob([R.testo], { type: 'application/dxf' }); f.name = base + '.dxf'; }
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
    if (S.strum === 'offset' && S.pick && S.mouse) { var oe = entPerId(S.pick.id); if (!oe) return null; var orr = offsetCalcola(oe, S.opz.offset, S.mouse); return orr.err ? null : orr.nuovi; }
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
    /* prima gli altri piani, attenuati, poi quello attivo sopra */
    S.ents.forEach(function (e) { if (e.p !== S.piano) svg.append(el('path', { d: pathEnt(e), class: 'c2-ent altro', 'data-id': e.id })); });
    attivi().forEach(function (e) { svg.append(el('path', { d: pathEnt(e), class: 'c2-ent' + (S.sel[e.id] ? ' sel' : ''), 'data-id': e.id })); });
    /* le misure dei pezzi scelti */
    var giaG = {};
    selezionati().slice(0, 60).forEach(function (e) {
      if (e.g) {
        if (giaG[e.g] || !e.rp) return; giaG[e.g] = true;
        var og = origineGruppo(e.g), pg = aSchermo([og[0] + e.rp.w / 2, og[1] + e.rp.h]);
        svg.append(el('text', { x: pg[0] - 30, y: pg[1] - 8, class: 'c2-misura' }, F(e.rp.w) + ' × ' + F(e.rp.h) + (e.rp.r ? '  R' + F(e.rp.r) : '')));
        return;
      }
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
  function rigaPeso(R) {
    var sp = numero(S.sp);
    if (!(R.A && R.A.pezzi && R.A.pezzi.length && !R.buchi.length && sp > 0 && D.peso)) return null;
    var kg = D.peso(D.DIS.areaNetta(R.A), sp, S.mat); return kg == null ? null : 'Peso ' + String(Math.round(kg * 1000) / 1000).replace('.', ',') + ' kg (' + S.mat + ', ' + F(sp) + ' mm, teorico, fori tolti).';
  }
  /* con un piano solo come sempre; con più piani una riga per piano */
  function infoTesto() {
    var righe = [], buchi = [], ok = true, n = 0;
    S.piani.forEach(function (p) {
      if (S.piani.length > 1 && !delPiano(p.id).length) { righe.push(nomePiano(p.id) + ': vuoto, non fa nessun file.'); return; }
      var R = controlla(p.id), rr = R.righe.slice(), peso = rigaPeso(R);
      if (peso) rr.push(peso);
      buchi = buchi.concat(R.buchi); ok = ok && R.ok; n++;
      if (S.piani.length > 1) righe.push(nomePiano(p.id) + ': ' + rr.join(' ')); else righe = rr;
    });
    return { ok: ok && n > 0, righe: righe, buchi: buchi };
  }
  /* la barra dei piani: si aggiorna senza ricreare il campo del nome (così non perde il fuoco) */
  function disegnaPiani() {
    var chiave = S.piani.map(function (p) { return p.id; }).join();
    if (chiave !== U.pianiChiave) {
      U.pianiChiave = chiave;
      U.pianiTasti.replaceChildren.apply(U.pianiTasti, S.piani.map(function (p, i) {
        var b = cm('button', 'c2-chip'); b.type = 'button'; b.setAttribute('data-testid', 'c2-piano-' + (i + 1));
        b.addEventListener('click', function () { cambiaPiano(p.id); U.cmd.focus(); }); return b;
      }));
    }
    S.piani.forEach(function (p, i) {
      var b = U.pianiTasti.children[i], n = delPiano(p.id).length;
      b.textContent = nomePiano(p.id) + ' (' + n + ')'; b.setAttribute('aria-label', nomePiano(p.id) + ', ' + n + (n === 1 ? ' elemento' : ' elementi'));
      b.setAttribute('aria-pressed', p.id === S.piano ? 'true' : 'false');
    });
    var piu = S.piani.length > 1, i = posPiano(S.piano);
    U.pianiTasti.hidden = !piu; U.pianoNomeL.hidden = !piu; U.pianoTogli.hidden = !piu;
    U.pianoNome.placeholder = 'Piano ' + (i + 1);
    if (document.activeElement !== U.pianoNome) U.pianoNome.value = S.piani[i].nome;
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
    var I = infoTesto(); S.buchi = I.buchi; U.stato.replaceChildren(); I.righe.forEach(function (t) { var p = document.createElement('p'); p.textContent = t; U.stato.append(p); });
    U.stato.className = 'c2-stato' + (I.ok ? ' ok' : '');
    var L = pieni(), nomi = L.length > 1 ? nomiPiani() : null;
    U.dxf.textContent = nomi ? 'Salva ' + L.length + ' DXF per il laser' : 'Scarica DXF per il laser';
    U.dxf.disabled = S.salvando || !I.ok; U.tre.disabled = !controlla(S.piano).ok;
    U.tre.textContent = 'Passa al 3D e al controllo completo' + (S.piani.length > 1 ? ' (' + nomePiano(S.piano) + ')' : '');
    U.files.hidden = !nomi; U.files.replaceChildren();
    if (nomi) { U.files.append(cm('p', 'c2-et', 'File che usciranno')); L.forEach(function (p) { U.files.append(cm('p', null, nomi[p.id].nome)); }); }
    var nA = attivi().length;
    U.conta.textContent = nA + (nA === 1 ? ' elemento' : ' elementi') + (nSel() ? ' · ' + nSel() + ' scelti' : '');
    disegnaPiani();
    var conOpz = strumentoClic(); U.opz.hidden = !conOpz;
    if (conOpz) { U.opzEt.textContent = ETICHETTE_OPZ[chiaveOpz()]; if (document.activeElement !== U.opzIn) U.opzIn.value = F(S.opz[chiaveOpz()]); }
    var ch = chiaveMod(); if (ch !== U.modChiave) { U.modChiave = ch; costruisciModifica(); } else aggiornaModifica();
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
      bottone('c2-svuota', 'Nuovo disegno', function () { if (S.ents.length && !confirmSoft()) return; prima(); S.ents = []; S.piani = [{ id: npid(), nome: '' }]; S.piano = S.piani[0].id; S.sel = {}; S.pick = null; S.pti = []; S.buchi = []; salva(); zoomTutto(); S.msg = 'Foglio pulito: puoi annullare se ti serve.'; disegna(); }, 'piccolo'));
    U.conta = document.createElement('span'); U.conta.className = 'c2-conta'; U.conta.setAttribute('data-testid', 'c2-conta'); aiuti.append(U.conta);
    var piani = cm('div', 'c2-piani'); piani.setAttribute('role', 'group'); piani.setAttribute('aria-label', 'Piani del disegno');
    U.pianiTasti = cm('div', 'c2-chips'); U.pianiChiave = '';
    var piuP = cm('button', 'c2-chip', '+ Aggiungi piano'); piuP.type = 'button'; piuP.setAttribute('data-testid', 'c2-piano-aggiungi'); piuP.addEventListener('click', function () { aggiungiPiano(); U.cmd.focus(); });
    U.pianoNomeL = cm('label', 'c2-piano-n'); U.pianoNome = cm('input', 'pv-in'); U.pianoNome.setAttribute('data-testid', 'c2-piano-nome'); U.pianoNome.autocomplete = 'off'; U.pianoNome.maxLength = 30;
    U.pianoNome.setAttribute('aria-label', 'Nome del piano'); U.pianoNomeL.append(cm('span', null, 'Nome'), U.pianoNome);
    var daSalvare = false;   /* un solo passo di annulla ogni volta che si entra nel campo */
    U.pianoNome.addEventListener('focus', function () { daSalvare = true; });
    U.pianoNome.addEventListener('input', function () { if (daSalvare) { prima(); daSalvare = false; } S.piani[posPiano(S.piano)].nome = U.pianoNome.value; salva(); disegna(); });
    U.pianoNome.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); U.cmd.focus(); } });
    U.pianoTogli = cm('button', 'c2-chip', 'Togli piano'); U.pianoTogli.type = 'button'; U.pianoTogli.setAttribute('data-testid', 'c2-piano-togli'); U.pianoTogli.addEventListener('click', function () { togliPiano(); U.cmd.focus(); });
    piani.append(U.pianiTasti, piuP, U.pianoNomeL, U.pianoTogli);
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
      else if (ev.key === 'Escape') { ev.preventDefault(); U.cmd.value = ''; S.pti = []; S.pick = null; S.strum = 'sel'; S.msg = suggerimento(); S.err = ''; disegna(); }
    });
    riga.append(lab, U.cmd);
    U.opz = document.createElement('div'); U.opz.className = 'c2-opz'; U.opz.hidden = true; U.opz.setAttribute('data-testid', 'c2-opz-riga');
    U.opzEt = document.createElement('span'); U.opzIn = document.createElement('input'); U.opzIn.className = 'pv-in'; U.opzIn.setAttribute('data-testid', 'c2-opz'); U.opzIn.inputMode = 'decimal'; U.opzIn.autocomplete = 'off';
    U.opzIn.addEventListener('input', function () { var v = numero(U.opzIn.value); if (v > 0) { S.opz[chiaveOpz()] = v; S.err = ''; S.msg = suggerimento(); U.msg.textContent = S.msg; U.msg.className = 'c2-msg'; disegnaSvg(); } });
    U.opz.append(U.opzEt, U.opzIn); riga.append(U.opz);   /* sulla riga del comando: quando compare il foglio non si sposta */
    /* opzione filetto (09/12/2026): con il cerchio, M10 o M10x1 nel comando → «Da filettare» o «Passante»; il tocco scrive Ø… e si conferma con Invio */
    if (radice.FILETTO) setTimeout(function () { if (U.cmd.isConnected) radice.FILETTO.attacca(U.cmd, riga, function (v) { U.cmd.value = 'Ø' + v; U.cmd.dispatchEvent(new Event('input')); U.cmd.focus(); }); }, 0);
    U.msg = document.createElement('p'); U.msg.className = 'c2-msg'; U.msg.setAttribute('data-testid', 'c2-msg'); U.msg.setAttribute('role', 'status');
    /* lato: nome, spessore, materiale, stato, file */
    var lato = document.createElement('div'); lato.className = 'c2-lato dk-card';
    U.mod = document.createElement('div'); U.mod.className = 'c2-mod'; U.mod.hidden = true; U.mod.setAttribute('data-testid', 'c2-modifica'); U.modChiave = ''; U.modAgg = [];
    U.mod.addEventListener('focusin', function () { U.modPrima = true; }); lato.append(U.mod);
    var h2 = document.createElement('h2'); h2.className = 'c3-h2'; h2.textContent = 'Il pezzo'; lato.append(h2);
    var campo = function (tid, et, val, fn, tipo) { var l = document.createElement('label'); l.className = 'c2-campo'; var s = document.createElement('span'); s.textContent = et; var i = document.createElement('input'); i.className = 'pv-in'; i.setAttribute('data-testid', tid); i.value = val || ''; if (tipo) i.inputMode = tipo; i.addEventListener('input', function () { fn(i.value); salva(); disegna(); }); l.append(s, i); return l; };
    lato.append(campo('c2-nome', 'Nome del pezzo', S.nome, function (v) { S.nome = v; }), campo('c2-sp', 'Spessore (mm)', S.sp, function (v) { S.sp = v; }, 'decimal'));
    var lm = document.createElement('label'); lm.className = 'c2-campo'; var sm = document.createElement('span'); sm.textContent = 'Materiale'; var selm = document.createElement('select'); selm.className = 'dis-sel'; selm.setAttribute('data-testid', 'c2-materiale');
    MATERIALI.forEach(function (x) { var o = document.createElement('option'); o.value = x; o.textContent = x; if (x === S.mat) o.selected = true; selm.append(o); });
    selm.addEventListener('change', function () { S.mat = selm.value; salva(); disegna(); }); lm.append(sm, selm); lato.append(lm);
    U.stato = document.createElement('div'); U.stato.className = 'c2-stato'; U.stato.setAttribute('data-testid', 'c2-stato'); U.stato.setAttribute('role', 'status'); lato.append(U.stato);
    U.dxf = bottone('c2-dxf', 'Scarica DXF per il laser', scaricaDxf, 'primary dis-grande'); U.tre = bottone('c2-apri-3d', 'Passa al 3D e al controllo completo', apriCompleto, 'dis-grande');
    U.files = cm('div', 'c2-file'); U.files.setAttribute('data-testid', 'c2-file-lista'); U.files.hidden = true;
    lato.append(U.dxf, U.files, U.tre);
    var nota = document.createElement('p'); nota.className = 'c2-nota'; nota.textContent = 'Il 3D, il DXF quotato, lo STEP e il preventivo si fanno nel controllo completo, con lo stesso motore del pannello.'; lato.append(nota);
    var area = document.createElement('div'); area.className = 'c2-area dk-card'; var su = cm('div', 'c2-su'); su.append(barra, aiuti); area.append(su, piani, svg, riga, U.msg);
    var gr = document.createElement('div'); gr.className = 'c2-griglia-pag'; gr.append(area, lato);
    wrap.append(gr); host.replaceChildren(wrap);
    eventi(svg);
    /* se il foglio cambia misura (finestra ridimensionata) la griglia lo riempie di nuovo */
    if (S.osserva) S.osserva.disconnect();
    if (radice.ResizeObserver) { S.osserva = new ResizeObserver(function () { if (svg.isConnected) disegnaSvg(); }); S.osserva.observe(svg); }
    requestAnimationFrame(function () { var r = svg.getBoundingClientRect(); S.W = r.width || 800; S.H = r.height || 520; if (S.vista.k === 1) zoomTutto(); disegna(); });
    disegna();
  }
  function strumentoClic() { return S.strum === 'offset' || S.strum === 'raccordo' || S.strum === 'smusso'; }
  /* ---------------- pannello «Modifica» (10/12/2026): si apre da solo quando scegli qualcosa ---------------- */
  function cm(tag, cls, txt) { var e = document.createElement(tag); if (cls) e.className = cls; if (txt != null) e.textContent = txt; return e; }
  function sv(v) { return v == null ? '' : F(v); }
  function serveRett(rp) {
    if (rp.disp === 'ang' || rp.disp === 'angcen') return { x: true, y: true };
    if (rp.disp !== 'file') return { x: false, y: false };
    var n = Math.round(rp.n || 0), pari = n - (n % 2); if (pari < 2) return { x: false, y: false };
    var righe = pari >= 4 ? 2 : 1, ori = rp.ori === 'c' ? 'c' : 'f';
    return { x: ori === 'f' || righe === 2, y: ori === 'c' || righe === 2 };
  }
  function haCentroRett(rp) { var n = Math.round(rp.n || 0); return rp.disp === 'angcen' || rp.disp === 'cen' || (rp.disp === 'file' && n % 2 === 1); }
  function cambiaDisp(p, x) {
    if (x === 'liberi' && p.disp !== 'liberi') {
      var f = posFori(p);
      if (f.pos.length) p.liberi = f.pos.map(function (q) { return { x: tr(q.x), y: tr(q.y), d: q.sx, l: q.sx, hw: q.sx, hh: q.sy }; });
    }
    p.disp = x; if (x === 'file' && !(p.n >= 2)) p.n = 4;
  }
  function campoM(tid, et, get, set, aiuto) {
    var l = cm('label', 'c2-campo'), s = cm('span', null, et), i = cm('input', 'pv-in');
    i.setAttribute('data-testid', tid); i.inputMode = 'decimal'; i.autocomplete = 'off'; i.value = get();
    i.addEventListener('input', function () { set(numero(i.value)); });
    l.append(s, i); if (aiuto) l.append(cm('small', 'c2-aiuto', aiuto));
    U.modAgg.push(function () { if (document.activeElement !== i) i.value = get(); });
    l.etichetta = s; return l;
  }
  function chipM(tid, testo, attivo, fn) {
    var b = cm('button', 'c2-chip', testo); b.type = 'button'; b.setAttribute('data-testid', tid);
    b.addEventListener('click', function () { U.modPrima = true; fn(); });
    var agg = function () { b.setAttribute('aria-pressed', attivo() ? 'true' : 'false'); }; U.modAgg.push(agg); agg(); return b;
  }
  function mostraSe(el, fn) { var agg = function () { el.hidden = !fn(); }; U.modAgg.push(agg); agg(); return el; }
  function rigaM(kids, cls) { var d = cm('div', cls || 'c2-chips'); kids.forEach(function (k) { d.append(k); }); return d; }
  function bottoneM(tid, testo, fn) { var b = cm('button', 'c2-chip', testo); b.type = 'button'; b.setAttribute('data-testid', tid); b.addEventListener('click', function () { U.modPrima = true; fn(); }); return b; }
  /* copia a distanza: per i cerchi e i rettangoli un tocco, «fuori» o «dentro» */
  function offsetBlocco(host, getE) {
    var b = cm('div', 'c2-blocco');
    b.append(cm('p', 'c2-et', 'Copia a distanza (offset)'));
    b.append(campoM('c2-m-off', 'Distanza (mm)', function () { return sv(S.opz.offset); }, function (v) { if (v > 0) S.opz.offset = v; }));
    var fai = function (dentro) {
      var e = getE(); if (!e) return;
      var r = offsetCalcola(e, S.opz.offset, latoPunto(e, dentro));
      if (r.err) { S.err = r.err; disegna(); return; }
      applicaOffset(r, S.opz.offset); S.err = ''; disegna();
    };
    b.append(rigaM([bottoneM('c2-m-off-fuori', 'Offset fuori', function () { fai(false); }), bottoneM('c2-m-off-dentro', 'Offset dentro', function () { fai(true); })]));
    host.append(b);
  }
  function pannelloRett(host, g) {
    var RP = function () { var m = membri(g); return m.length ? m[0].rp : null; };
    var mod = function (fn) { modRett(g, fn); };
    var disp = function () { var r = RP(); return r ? r.disp : 'n'; }, forma = function () { var r = RP(); return r ? r.forma : 't'; };
    var Z = function (k, c) { return function () { var r = RP(); return r ? sv((c ? r.zc : r.z)[k]) : ''; }; };
    var setZ = function (k, c) { return function (v) { mod(function (p) { (c ? p.zc : p.z)[k] = v > 0 ? v : null; }); }; };
    var chiaro = function (t) { return cm('p', 'c2-et', t); };
    host.append(cm('h3', 'c2-mod-t', 'Rettangolo'));
    host.append(rigaM([
      campoM('c2-m-w', 'Larghezza (mm)', function () { var r = RP(); return r ? sv(r.w) : ''; }, function (v) { if (v > 0) mod(function (p) { p.w = v; }); }),
      campoM('c2-m-h', 'Altezza (mm)', function () { var r = RP(); return r ? sv(r.h) : ''; }, function (v) { if (v > 0) mod(function (p) { p.h = v; }); })
    ], 'c2-coppia'));
    host.append(campoM('c2-m-r', 'Raggio degli angoli (mm): vale per tutti e 4', function () { var r = RP(); return r ? sv(r.r || 0) : ''; }, function (v) { mod(function (p) { p.r = v > 0 ? v : 0; }); }));
    host.append(rigaM([['Spigoli vivi', 0], ['R5', 5], ['R10', 10], ['R15', 15], ['R20', 20]].map(function (q) {
      return chipM('c2-m-rc-' + q[1], q[0], function () { var r = RP(); return !!r && Math.abs((r.r || 0) - q[1]) < 1e-9; }, function () { mod(function (p) { p.r = q[1]; }); });
    })));
    /* fori */
    host.append(cm('h3', 'c2-mod-t', 'Fori'));
    host.append(rigaM(DISPOSIZIONI.map(function (q) { return chipM('c2-m-d-' + q[0], q[1], function () { return disp() === q[0]; }, function () { mod(function (p) { cambiaDisp(p, q[0]); }); }); })));
    var bF = cm('div', 'c2-blocco'); bF.append(chiaro('Che forma hanno'), rigaM(FORME_FORO.map(function (q) { return chipM('c2-m-f-' + q[0], q[1], function () { return forma() === q[0]; }, function () { mod(function (p) { p.forma = q[0]; }); }); })));
    host.append(mostraSe(bF, function () { return disp() !== 'n'; }));
    var campiZ = function (c, quale) {
      var pre = c ? 'c2-m-zc-' : 'c2-m-z-', nome = c ? 'del foro al centro' : 'dei fori';
      return [
        mostraSe(campoM(pre + 'd', 'Ø ' + nome + ' (mm)', Z('d', c), setZ('d', c)), function () { return forma() === 't'; }),
        mostraSe(campoM(pre + 'l', 'Lato ' + nome + ' (mm)', Z('l', c), setZ('l', c)), function () { return forma() === 'q'; }),
        mostraSe(campoM(pre + 'hw', 'Larghezza ' + nome + ' (mm)', Z('hw', c), setZ('hw', c)), function () { return forma() === 'r'; }),
        mostraSe(campoM(pre + 'hh', 'Altezza ' + nome + ' (mm)', Z('hh', c), setZ('hh', c)), function () { return forma() === 'r'; })
      ];
    };
    var bZ = cm('div', 'c2-blocco'); campiZ(false).forEach(function (k) { bZ.append(k); });
    host.append(mostraSe(bZ, function () { return ['ang', 'angcen', 'file'].indexOf(disp()) >= 0; }));
    var bC = cm('div', 'c2-blocco'); campiZ(true).forEach(function (k) { bC.append(k); });
    host.append(mostraSe(bC, function () { var r = RP(); return !!r && haCentroRett(r); }));
    /* in fila: quanti */
    var bN = cm('div', 'c2-blocco'); bN.append(chiaro('Quanti fori'));
    bN.append(rigaM([2, 4, 6, 8, 10].map(function (n) { return chipM('c2-m-n-' + n, String(n), function () { var r = RP(); return !!r && r.n === n; }, function () { mod(function (p) { p.n = n; }); }); })));
    bN.append(campoM('c2-m-n', 'Oppure scrivi il numero', function () { var r = RP(); return r ? String(r.n) : ''; }, function (v) { if (v != null && v >= 0) mod(function (p) { p.n = Math.round(v); }); }, 'Pari: metà e metà. Dispari: uno in più al centro.'));
    bN.append(rigaM([
      chipM('c2-m-ori-f', 'File orizzontali (sopra e sotto)', function () { var r = RP(); return !!r && r.ori !== 'c'; }, function () { mod(function (p) { p.ori = 'f'; }); }),
      chipM('c2-m-ori-c', 'File verticali (a sinistra e a destra)', function () { var r = RP(); return !!r && r.ori === 'c'; }, function () { mod(function (p) { p.ori = 'c'; }); })
    ]));
    host.append(mostraSe(bN, function () { return disp() === 'file'; }));
    /* offset: dal bordo del pezzo, uguale o diverso per X e Y */
    var bO = cm('div', 'c2-blocco'); bO.append(chiaro('Offset: distanza dal bordo del pezzo'));
    bO.append(rigaM([
      chipM('c2-m-rif-c', 'Fino al centro del foro', function () { var r = RP(); return !!r && r.rif !== 'b'; }, function () { mod(function (p) { p.rif = 'c'; }); }),
      chipM('c2-m-rif-b', 'Fino al bordo del foro', function () { var r = RP(); return !!r && r.rif === 'b'; }, function () { mod(function (p) { p.rif = 'b'; }); })
    ]));
    bO.append(rigaM([
      chipM('c2-m-uguali', 'X e Y uguali', function () { var r = RP(); return !!r && !!r.uguali; }, function () { mod(function (p) { p.uguali = true; if (p.ox == null) p.ox = p.oy; }); }),
      chipM('c2-m-diversi', 'X e Y diversi', function () { var r = RP(); return !!r && !r.uguali; }, function () { mod(function (p) { p.uguali = false; if (p.oy == null) p.oy = p.ox; }); })
    ]));
    var fx = campoM('c2-m-ox', 'Offset X (mm)', function () { var r = RP(); return r ? sv(r.ox) : ''; }, function (v) { mod(function (p) { p.ox = v != null && v >= 0 ? v : null; }); });
    var fy = campoM('c2-m-oy', 'Offset Y (mm)', function () { var r = RP(); return r ? sv(r.oy) : ''; }, function (v) { mod(function (p) { p.oy = v != null && v >= 0 ? v : null; }); });
    U.modAgg.push(function () { var r = RP(); if (r) fx.etichetta.textContent = r.uguali ? 'Offset (X e Y uguali, mm)' : 'Offset X (mm)'; });
    bO.append(mostraSe(fx, function () { var r = RP(), s = r ? serveRett(r) : { x: false, y: false }; return !!r && (s.x || (r.uguali && s.y)); }), mostraSe(fy, function () { var r = RP(), s = r ? serveRett(r) : { x: false, y: false }; return !!r && !r.uguali && s.y; }));
    host.append(mostraSe(bO, function () { return ['ang', 'angcen', 'file'].indexOf(disp()) >= 0; }));
    /* dove voglio io */
    var bL = cm('div', 'c2-blocco'), boxL = cm('div', 'c2-liberi'), righeAgg = [], costruite = -1;
    bL.append(chiaro('Un foro alla volta: X e Y dal bordo sinistro e dal bordo in basso, fino al centro del foro'), boxL);
    var ricostruisci = function () {
      var r = RP(); if (!r) return; boxL.replaceChildren(); righeAgg = []; costruite = r.liberi.length;
      r.liberi.forEach(function (_, i) {
        var rr = function () { var q = RP(); return q ? q.liberi[i] : null; };
        var set = function (k) { return function (v) { mod(function (p) { if (p.liberi[i]) p.liberi[i][k] = k === 'x' || k === 'y' ? v : (v > 0 ? v : null); }); }; };
        var get = function (k) { return function () { var q = rr(); return q ? sv(q[k]) : ''; }; };
        var riga = cm('div', 'c2-liberi-r'); riga.append(cm('span', 'c2-n', String(i + 1)));
        var mk = function (tid, et, k, fnForma) { var c = campoM(tid, et, get(k), set(k)); righeAgg.push(U.modAgg.pop()); riga.append(c); if (fnForma) righeAgg.push(function () { c.hidden = !fnForma(); }); };
        mk('c2-m-l' + i + '-x', 'X', 'x'); mk('c2-m-l' + i + '-y', 'Y', 'y');
        mk('c2-m-l' + i + '-d', 'Ø', 'd', function () { return forma() === 't'; });
        mk('c2-m-l' + i + '-l', 'Lato', 'l', function () { return forma() === 'q'; });
        mk('c2-m-l' + i + '-hw', 'Largh.', 'hw', function () { return forma() === 'r'; });
        mk('c2-m-l' + i + '-hh', 'Alt.', 'hh', function () { return forma() === 'r'; });
        riga.append(bottoneM('c2-m-l' + i + '-togli', 'Togli', function () { mod(function (p) { p.liberi.splice(i, 1); }); }));
        boxL.append(riga);
      });
    };
    U.modAgg.push(function () { var r = RP(); if (!r) return; if (r.liberi.length !== costruite) ricostruisci(); righeAgg.forEach(function (f) { f(); }); });
    bL.append(bottoneM('c2-m-libero-aggiungi', '+ Aggiungi un foro', function () { mod(function (p) { var u = p.liberi[p.liberi.length - 1] || {}; p.liberi.push({ x: null, y: null, d: u.d || null, l: u.l || null, hw: u.hw || null, hh: u.hh || null }); }); }));
    host.append(mostraSe(bL, function () { return disp() === 'liberi'; }));
    /* avvisi, errori, consigliato */
    var info = cm('div', 'c2-mod-info'); info.setAttribute('data-testid', 'c2-m-info'); info.setAttribute('aria-live', 'polite');
    U.modAgg.push(function () {
      var r = RP(); if (!r) return; var f = posFori(r), c = null;
      info.replaceChildren();
      var add = function (cls, t) { info.append(cm('p', cls, t)); };
      if (f.err) add('c2-i-err', f.err); else if (f.manca) add('c2-i-man', f.manca);
      f.info.forEach(function (t) { add('', t); });
      if (f.avviso) add('c2-i-avv', f.avviso);
      var sr = serveRett(r);
      if (['ang', 'angcen', 'file'].indexOf(r.disp) >= 0 && ((sr.x && r.ox == null) || (sr.y && (r.uguali ? r.ox : r.oy) == null))) c = consigliatoRett(r);
      if (c && c.troppo) add('c2-i-err', 'Il pezzo è troppo piccolo per questi fori: riduci la misura dei fori.');
      else if (c) {
        var d = cm('div', 'c2-cons'); d.append(cm('span', null, 'Consigliato: ' + F(c.x) + ' mm' + (!r.uguali && c.y !== c.x ? ' (Y ' + F(c.y) + ' mm)' : '') + ' dal bordo. Conferma la misura col cliente.'));
        var bt = cm('button', 'c2-chip', 'Usa ' + F(c.x) + (!r.uguali && c.y !== c.x ? ' / ' + F(c.y) : '') + ' mm'); bt.type = 'button'; bt.setAttribute('data-testid', 'c2-m-usa-consigliato');
        bt.addEventListener('click', function () { U.modPrima = true; mod(function (p) { p.ox = c.x; p.oy = p.uguali ? c.x : c.y; }); });
        d.append(bt); info.append(d);
      }
    });
    host.append(info);
    offsetBlocco(host, function () { return membri(g)[0] || null; });
    host.append(rigaM([bottoneM('c2-m-scomponi', 'Scomponi in linee e fori separati', function () { scomponi(g); })]));
  }
  function pannelloEnt(host, id) {
    var e0 = entPerId(id); if (!e0) return;
    var mod = function (fn) { modEnt(id, fn); };
    var N = function (f) { return function () { var e = entPerId(id); return e ? f(e) : ''; }; };
    var lung = function (e) { return dist(e.a, e.b); }, ang = function (e) { return gra(Math.atan2(e.b[1] - e.a[1], e.b[0] - e.a[0])); };
    if (e0.t === 'C') {
      host.append(cm('h3', 'c2-mod-t', 'Cerchio'));
      host.append(
        campoM('c2-m-raggio', 'Raggio (mm)', N(function (e) { return sv(e.r); }), function (v) { if (v > 0) mod(function (e) { e.r = v; }); }),
        campoM('c2-m-diametro', 'Diametro (mm)', N(function (e) { return sv(2 * e.r); }), function (v) { if (v > 0) mod(function (e) { e.r = v / 2; }); }),
        campoM('c2-m-cx', 'Centro X (mm)', N(function (e) { return sv(e.c[0]); }), function (v) { if (v != null) mod(function (e) { e.c = [v, e.c[1]]; }); }),
        campoM('c2-m-cy', 'Centro Y (mm)', N(function (e) { return sv(e.c[1]); }), function (v) { if (v != null) mod(function (e) { e.c = [e.c[0], v]; }); }));
      offsetBlocco(host, function () { return entPerId(id); });
    } else if (e0.t === 'L') {
      host.append(cm('h3', 'c2-mod-t', 'Linea'));
      host.append(
        campoM('c2-m-lung', 'Lunghezza (mm)', N(function (e) { return sv(lung(e)); }), function (v) { if (v > 0) mod(function (e) { var u = lung(e) > 1e-9 ? uni([e.b[0] - e.a[0], e.b[1] - e.a[1]]) : [1, 0]; e.b = [e.a[0] + u[0] * v, e.a[1] + u[1] * v]; }); }, 'Si sposta l\'estremo B, l\'estremo A resta fermo.'),
        campoM('c2-m-angolo', 'Angolo (gradi)', N(function (e) { return sv(ang(e)); }), function (v) { if (v != null) mod(function (e) { var L = lung(e); e.b = [e.a[0] + L * Math.cos(rad(v)), e.a[1] + L * Math.sin(rad(v))]; }); }, '0° = verso destra, 90° = verso l\'alto.'));
      host.append(rigaM([bottoneM('c2-m-offset-linea', 'Offset: scegli il lato', function () { scegli('offset'); })]));
    } else {
      host.append(cm('h3', 'c2-mod-t', 'Arco'));
      host.append(
        campoM('c2-m-raggio', 'Raggio (mm)', N(function (e) { return sv(e.r); }), function (v) { if (v > 0) mod(function (e) { e.r = v; }); }),
        campoM('c2-m-a0', 'Angolo di inizio (gradi)', N(function (e) { return sv(e.a0); }), function (v) { if (v != null) mod(function (e) { e.a0 = gra(rad(v)); }); }),
        campoM('c2-m-a1', 'Angolo di fine (gradi)', N(function (e) { return sv(e.a1); }), function (v) { if (v != null) mod(function (e) { e.a1 = gra(rad(v)); }); }),
        campoM('c2-m-cx', 'Centro X (mm)', N(function (e) { return sv(e.c[0]); }), function (v) { if (v != null) mod(function (e) { e.c = [v, e.c[1]]; }); }),
        campoM('c2-m-cy', 'Centro Y (mm)', N(function (e) { return sv(e.c[1]); }), function (v) { if (v != null) mod(function (e) { e.c = [e.c[0], v]; }); }));
      host.append(rigaM([bottoneM('c2-m-offset-arco', 'Offset: scegli il lato', function () { scegli('offset'); })]));
    }
  }
  function chiaveMod() {
    var sel = selezionati(); if (!sel.length) return '';
    var pp = '|' + S.piano + JSON.stringify(S.piani), g = gruppoSel(); if (g) return 'g:' + g + pp;
    if (sel.length === 1) return 'e:' + sel[0].id + sel[0].t + pp;
    return 'n:' + sel.length + pp;
  }
  function aggiornaModifica() { (U.modAgg || []).forEach(function (f) { f(); }); }
  function costruisciModifica() {
    var host = U.mod; if (!host) return;
    host.replaceChildren(); U.modAgg = []; U.modPrima = true;
    var sel = selezionati(); if (!sel.length) { host.hidden = true; return; }
    host.hidden = false;
    var g = gruppoSel();
    if (g && membri(g)[0] && membri(g)[0].rp) pannelloRett(host, g);
    else if (sel.length === 1) pannelloEnt(host, sel[0].id);
    else { host.append(cm('h3', 'c2-mod-t', sel.length + ' elementi scelti'), cm('p', 'c2-aiuto', 'Sposta, copia e cancella valgono per tutti. Per cambiare una misura scegli un solo elemento.')); }
    if (S.piani.length > 1) {
      var b = cm('div', 'c2-blocco'), altri = [];
      S.piani.forEach(function (p, i) { if (p.id !== S.piano) altri.push(bottoneM('c2-porta-' + (i + 1), nomePiano(p.id), function () { portaIn(p.id); })); });
      b.append(cm('p', 'c2-et', 'Porta in un altro piano'), rigaM(altri)); host.append(b);
    }
    aggiornaModifica();
  }

  /* ---------------- strumenti offset, raccordo, smusso: si sceglie con il clic ---------------- */
  var ETICHETTE_OPZ = { offset: 'Distanza dell\'offset (mm)', raggio: 'Raggio del raccordo (mm)', smusso: 'Distanza dello smusso (mm)' };
  function chiaveOpz() { return S.strum === 'offset' ? 'offset' : S.strum === 'raccordo' ? 'raggio' : 'smusso'; }
  function trova(w) {
    var tol = 9 / S.vista.k, best = null;
    attivi().forEach(function (e) { var d = distEnt(w, e); if (d <= tol && (!best || d < best.d)) best = { d: d, e: e }; });
    return best ? best.e : null;
  }
  function clicStrumento(w) {
    var st = S.strum, e = trova(w); S.err = '';
    if (st === 'offset') {
      var d = S.opz.offset;
      if (!S.pick) {
        if (!(d > 0)) { S.err = 'Scrivi prima la distanza: nel campo qui sopra o come numero nel comando.'; disegna(); return; }
        if (!e) { S.err = 'Clicca su una linea, un cerchio, un arco o un rettangolo.'; disegna(); return; }
        S.pick = { id: e.id }; S.sel = {}; idsDi(e).forEach(function (i) { S.sel[i] = true; }); S.msg = suggerimento(); disegna(); return;
      }
      var o = entPerId(S.pick.id); if (!o) { S.pick = null; S.msg = suggerimento(); disegna(); return; }
      var r = offsetCalcola(o, d, w); if (r.err) { S.err = r.err; disegna(); return; }
      applicaOffset(r, d); S.pick = null; disegna(); return;
    }
    if (st === 'raccordo' || st === 'smusso') {
      if (!e || e.t !== 'L') { S.err = 'Clicca su una linea dritta, vicino alla parte che vuoi tenere.'; disegna(); return; }
      if (!S.pick) { S.pick = { id: e.id, w: w.slice() }; S.sel = {}; S.sel[e.id] = true; S.msg = suggerimento(); disegna(); return; }
      var e1 = entPerId(S.pick.id), w1 = S.pick.w; S.pick = null;
      if (!e1) { S.msg = suggerimento(); disegna(); return; }
      var q = raccordoCalcola(e1, w1, e, w, S.opz[st === 'smusso' ? 'smusso' : 'raggio'], st === 'smusso');
      if (q.err) { S.err = q.err; S.sel = {}; disegna(); return; }
      prima(); e1.a = q.l1.a; e1.b = q.l1.b; e.a = q.l2.a; e.b = q.l2.b; aggiungi(q.extra); S.sel = {}; salva();
      S.msg = (st === 'smusso' ? 'Smusso' : 'Raccordo') + ' fatto.'; disegna();
    }
  }

  function confirmSoft() { return S.storia !== null; }   /* si può sempre annullare: niente finestre che bloccano */
  function eventi(svg) {
    var pos = function (ev) { var r = svg.getBoundingClientRect(); return [ev.clientX - r.left, ev.clientY - r.top]; };
    svg.addEventListener('pointermove', function (ev) {
      var q = pos(ev); S.mx = q[0]; S.my = q[1];
      if (S.pan) { var dx = (q[0] - S.pan[0]) / S.vista.k, dy = (q[1] - S.pan[1]) / S.vista.k; S.vista.x -= dx; S.vista.y += dy; S.pan = q; disegnaSvg(); return; }
      if (S.box) { S.box[2] = q[0]; S.box[3] = q[1]; disegnaSvg(); return; }
      S.mouse = S.strum === 'sel' || strumentoClic() ? aMondo(q[0], q[1]) : puntoVero(aMondo(q[0], q[1]));
      if (strumentoClic()) S.snapP = null;
      disegnaSvg();
    });
    svg.addEventListener('pointerdown', function (ev) {
      var q = pos(ev); svg.focus({ preventScroll: true });
      if (ev.button === 1 || (ev.button === 0 && ev.shiftKey && S.strum === 'sel' && false)) { S.pan = q; ev.preventDefault(); return; }
      if (ev.button !== 0) return;
      if (S.strum === 'sel') {
        var w = aMondo(q[0], q[1]), tol = 7 / S.vista.k, best = null;
        attivi().forEach(function (e) { var d = distEnt(w, e); if (d <= tol && (!best || d < best.d)) best = { d: d, e: e }; });
        if (best) { var idsB = idsDi(best.e); if (!ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !S.sel[best.e.id]) S.sel = {}; if (S.sel[best.e.id] && (ev.ctrlKey || ev.shiftKey)) idsB.forEach(function (i2) { delete S.sel[i2]; }); else idsB.forEach(function (i2) { S.sel[i2] = true; }); S.msg = suggerimento(); disegna(); }
        else {
          if (!ev.ctrlKey && !ev.shiftKey) S.sel = {}; S.box = [q[0], q[1], q[0], q[1]];
          var fuori = S.ents.filter(function (e) { return e.p !== S.piano && distEnt(w, e) <= tol; })[0];
          if (fuori) { S.err = ''; S.msg = 'Questa linea è in «' + nomePiano(fuori.p) + '»: passa a quel piano per sceglierla.'; disegna(); }
        }
        return;
      }
      if (strumentoClic()) { clicStrumento(aMondo(q[0], q[1])); return; }
      punto(puntoVero(aMondo(q[0], q[1])));
    });
    var su = function () {
      if (S.pan) S.pan = null;
      if (S.box) {
        var b = S.box; S.box = null;
        if (Math.abs(b[2] - b[0]) > 4 || Math.abs(b[3] - b[1]) > 4) {
          var p0 = aMondo(Math.min(b[0], b[2]), Math.max(b[1], b[3])), p1 = aMondo(Math.max(b[0], b[2]), Math.min(b[1], b[3]));
          attivi().forEach(function (e) { var x = boxEnt(e); if (x[0] >= p0[0] - 1e-9 && x[1] >= p0[1] - 1e-9 && x[2] <= p1[0] + 1e-9 && x[3] <= p1[1] + 1e-9) S.sel[e.id] = true; });
          espandiSel();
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
    if (document.querySelector('.overlay')) return;   /* con una finestra aperta i tasti sono della finestra, non del disegno */
    var t = ev.target, inCmd = t === U.cmd, scrive = t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable) && !inCmd;
    if (scrive) return;
    var k = ev.key;
    if ((k === 'PageUp' || k === 'PageDown') && S.piani.length > 1) { ev.preventDefault(); var vicino = S.piani[posPiano(S.piano) + (k === 'PageUp' ? -1 : 1)]; if (vicino) cambiaPiano(vicino.id); return; }
    if ((ev.ctrlKey || ev.metaKey) && (k === 'z' || k === 'Z')) { ev.preventDefault(); if (ev.shiftKey) ripeti(); else annulla(); disegna(); return; }
    if ((ev.ctrlKey || ev.metaKey) && (k === 'y' || k === 'Y')) { ev.preventDefault(); ripeti(); disegna(); return; }
    if (k === 'F8') { ev.preventDefault(); S.orto = !S.orto; disegna(); return; }
    if (k === 'F3') { ev.preventDefault(); S.agganci = !S.agganci; disegna(); return; }
    if (inCmd && k === 'Delete' && !U.cmd.value && nSel()) { ev.preventDefault(); cancella(); return; }
    if (inCmd) return;
    if (k === 'Delete' || k === 'Backspace') { if (nSel()) { ev.preventDefault(); cancella(); } return; }
    if (k === 'Escape') { S.pti = []; S.pick = null; S.strum = 'sel'; S.sel = {}; S.err = ''; S.msg = suggerimento(); disegna(); return; }
    if (k === 'Enter') { ev.preventDefault(); comando(''); return; }
    /* una lettera o un numero: va nella riga dei comandi, come in AutoCAD */
    if (k.length === 1 && !ev.ctrlKey && !ev.metaKey && !ev.altKey && U.cmd) { U.cmd.focus(); }
  });

  radice.CAD2D = {
    init: function (deps) { D = deps; },
    monta: monta,
    /* per le prove automatiche: stessi comandi della riga, e un clic in coordinate del pezzo */
    cmd: function (t) { comando(t); return radice.CAD2D.stato(); },
    clic: function (x, y) { if (strumentoClic()) clicStrumento([x, y]); else punto(puntoVero([x, y])); return radice.CAD2D.stato(); },
    mouse: function (x, y) { S.mouse = [x, y]; },
    seleziona: function (ids) { S.sel = {}; (ids || []).forEach(function (i) { S.sel[i] = true; }); disegna(); },
    piano: function (n) { if (S.piani[n - 1]) cambiaPiano(S.piani[n - 1].id); return radice.CAD2D.stato(); },
    aggiungiPiano: function () { aggiungiPiano(); return radice.CAD2D.stato(); },
    stato: function () { var I = infoTesto(), uno = S.piani.length === 1; return { n: S.ents.length, ents: JSON.parse(JSON.stringify(S.ents)), piani: S.piani.map(function (p) { return { id: p.id, nome: p.nome, n: delPiano(p.id).length, ok: controlla(p.id).ok }; }), piano: S.piano, strum: S.strum, pti: S.pti.length, ok: I.ok, righe: uno ? controlla(S.piano).righe.slice() : I.righe, buchi: I.buchi.length, msg: S.msg, err: S.err, orto: S.orto, sel: Object.keys(S.sel) }; },
    svuota: function () { S.piani = [{ id: 'p1', nome: '' }]; S.piano = 'p1'; pidc = 2; S.memo = {}; S.ents = []; S.sel = {}; S.pti = []; S.pick = null; S.storia = []; S.futuro = []; S.buchi = []; salva(); disegna(); },
    _snap: function (x, y) { var r = puntoVero([x, y]); return { p: r, snap: S.snapP, strum: S.strum, agg: S.agganci, k: S.vista.k }; },
    _interni: { puntoDaTesto: puntoDaTesto, arcoDa3: arcoDa3, cerchio3: cerchio3, incrocio: incrocio, posFori: posFori, consigliatoRett: consigliatoRett, offsetCalcola: offsetCalcola, raccordoCalcola: raccordoCalcola, creaGruppo: creaGruppo, rpNuovo: rpNuovo, pulisciRp: pulisciRp, membri: membri, S: S }
  };
})(typeof window !== 'undefined' ? window : globalThis);
