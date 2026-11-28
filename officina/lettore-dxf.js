/* Officina: motore dei disegni (lettura DXF, controllo per il laser, DXF «Pronti per laser», quote, STEP).
   Lo stesso file serve due volte:
   1) la pagina lo carica con <script src="lettore-dxf.js"> e usa DIS;
   2) la pagina lo avvia come lettore in sottofondo (new Worker('lettore-dxf.js')): legge e controlla i DXF grandi
      senza bloccare il pannello. Tutto resta nel browser: nessun disegno lascia il computer.
   Non genera mai programmi NC. */
/* ============ Disegni: motore (lettura DXF, controlli, file per laser, quote, STEP) ============
   Tutto avviene qui nel browser: nessun file lascia il computer. */
var DIS = (function () {
'use strict';
var EPS = 1e-9;
var TOL_UNIONE = 0.01;   /* sotto 0,01 mm due estremi sono lo stesso punto */
var TOL_BUCO = 0.1;      /* fino a 0,1 mm il buco si chiude da solo */
var TOL_CURVE = 0.01;    /* spline ed ellissi: errore massimo 0,01 mm */
var PI = Math.PI;

function rad(g) { return g * PI / 180; }
function gradi(r) { return r * 180 / PI; }
function norm360(a) { a = a % 360; if (a < 0) a += 360; return a; }
function dist(p, q) { return Math.hypot(p[0] - q[0], p[1] - q[1]); }
function puntoArco(c, r, ang) { return [c[0] + r * Math.cos(rad(ang)), c[1] + r * Math.sin(rad(ang))]; }
function arcoAmpiezza(a) { var s = norm360(a.a1 - a.a0); return s < 1e-9 ? 360 : s; }
function arcoInizio(a) { return puntoArco(a.c, a.r, a.a0); }
function arcoFine(a) { return puntoArco(a.c, a.r, a.a1); }
function angDentroArco(a, ang) { var s = arcoAmpiezza(a); return norm360(ang - a.a0) <= s + 1e-9; }

/* ---------------- Lettura del file ---------------- */
function decodifica(buf) {
  var u8 = new Uint8Array(buf);
  var testa = '';
  for (var i = 0; i < Math.min(u8.length, 22); i++) testa += String.fromCharCode(u8[i]);
  if (/^AutoCAD Binary DXF/.test(testa)) return { errore: 'binario' };
  if (/^AC10\d\d/.test(testa)) return { errore: 'dwg' };
  var latin = new TextDecoder('windows-1252').decode(u8);
  var m = /\$ACADVER\s*\r?\n\s*1\s*\r?\n\s*AC(\d{4})/.exec(latin.slice(0, 20000));
  var ver = m ? Number(m[1]) : 0;
  if (ver >= 1021) return { testo: new TextDecoder('utf-8').decode(u8), ver: ver };
  return { testo: latin, ver: ver };
}

function coppie(testo) {
  var righe = testo.split(/\r\n|\r|\n/);
  var out = [];
  for (var i = 0; i + 1 < righe.length; i += 2) {
    var c = parseInt(righe[i].trim(), 10);
    if (isNaN(c)) { i--; continue; }
    out.push([c, righe[i + 1].replace(/\s+$/, '').replace(/^\s+/, '')]);
  }
  return out;
}

/* Divide le coppie in entità: [{tipo, g: [[codice, valore]...]}] */
function entitaDa(cp, da, a) {
  var out = [], cur = null;
  for (var i = da; i < a; i++) {
    if (cp[i][0] === 0) { cur = { tipo: cp[i][1].toUpperCase(), g: [] }; out.push(cur); }
    else if (cur) cur.g.push(cp[i]);
  }
  return out;
}
function val(e, c, def) { for (var i = 0; i < e.g.length; i++) if (e.g[i][0] === c) return e.g[i][1]; return def; }
function num(e, c, def) { var v = val(e, c, null); if (v == null) return def; var n = parseFloat(v); return isFinite(n) ? n : def; }
function tutti(e, c) { var o = []; for (var i = 0; i < e.g.length; i++) if (e.g[i][0] === c) o.push(e.g[i][1]); return o; }

function leggiDxf(testo) {
  var cp = coppie(testo);
  var sez = {};
  for (var i = 0; i < cp.length; i++) {
    if (cp[i][0] === 0 && cp[i][1] === 'SECTION' && cp[i + 1] && cp[i + 1][0] === 2) {
      var nome = cp[i + 1][1].toUpperCase(), j = i + 2;
      while (j < cp.length && !(cp[j][0] === 0 && cp[j][1] === 'ENDSEC')) j++;
      sez[nome] = [i + 2, j];
      i = j;
    }
  }
  if (!sez.ENTITIES) throw new Error('nonDxf');
  var header = {};
  if (sez.HEADER) {
    var hv = null;
    for (var k = sez.HEADER[0]; k < sez.HEADER[1]; k++) {
      if (cp[k][0] === 9) { hv = cp[k][1]; header[hv] = header[hv] || {}; }
      else if (hv) header[hv][cp[k][0]] = cp[k][1];
    }
  }
  var layer = {};
  if (sez.TABLES) {
    var tab = entitaDa(cp, sez.TABLES[0], sez.TABLES[1]);
    tab.forEach(function (e) {
      if (e.tipo !== 'LAYER') return;
      var n = val(e, 2, '');
      var col = num(e, 62, 7), fl = num(e, 70, 0);
      layer[n.toUpperCase()] = { nome: n, spento: col < 0 || (fl & 1) === 1, congelato: (fl & 1) === 1, tipoLinea: String(val(e, 6, 'CONTINUOUS')).toUpperCase() };
    });
  }
  var blocchi = {};
  if (sez.BLOCKS) {
    var be = entitaDa(cp, sez.BLOCKS[0], sez.BLOCKS[1]), cb = null;
    be.forEach(function (e) {
      if (e.tipo === 'BLOCK') { cb = { nome: val(e, 2, ''), base: [num(e, 10, 0), num(e, 20, 0)], ent: [], xref: (num(e, 70, 0) & 4) === 4 }; blocchi[cb.nome.toUpperCase()] = cb; }
      else if (e.tipo === 'ENDBLK') cb = null;
      else if (cb) cb.ent.push(e);
    });
  }
  return { header: header, layer: layer, blocchi: blocchi, ent: entitaDa(cp, sez.ENTITIES[0], sez.ENTITIES[1]) };
}

/* ---------------- Geometria di base ---------------- */
function mat(a, b, c, d, e, f) { return [a, b, c, d, e, f]; } /* x' = a x + b y + e ; y' = c x + d y + f */
var ID = mat(1, 0, 0, 1, 0, 0);
function molt(m, n) { /* m dopo n */
  return [m[0] * n[0] + m[1] * n[2], m[0] * n[1] + m[1] * n[3], m[2] * n[0] + m[3] * n[2], m[2] * n[1] + m[3] * n[3], m[0] * n[4] + m[1] * n[5] + m[4], m[2] * n[4] + m[3] * n[5] + m[5]];
}
function app(m, p) { return [m[0] * p[0] + m[1] * p[1] + m[4], m[2] * p[0] + m[3] * p[1] + m[5]]; }
function eId(m) { return Math.abs(m[0] - 1) < EPS && Math.abs(m[1]) < EPS && Math.abs(m[2]) < EPS && Math.abs(m[3] - 1) < EPS && Math.abs(m[4]) < EPS && Math.abs(m[5]) < EPS; }

/* Curva campionata con errore massimo tol (suddivisione adattiva) */
function campiona(f, t0, t1, tol, prof) {
  var pts = [f(t0)];
  (function rec(a, pa, b, pb, d) {
    var m = (a + b) / 2, pm = f(m);
    var q1 = f(a + (b - a) / 4), q3 = f(a + 3 * (b - a) / 4);
    var err = Math.max(distSeg(pm, pa, pb), distSeg(q1, pa, pb), distSeg(q3, pa, pb));
    if (d < 16 && (err > tol || d < (prof || 3))) { rec(a, pa, m, pm, d + 1); rec(m, pm, b, pb, d + 1); }
    else pts.push(pb);
  })(t0, pts[0], t1, f(t1), 0);
  return pts;
}
function distSeg(p, a, b) {
  var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy;
  if (l < EPS) return dist(p, a);
  var t = Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l));
  return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

/* Spline NURBS (de Boor) */
function puntoSpline(gr, nodi, ctrl, pesi, u) {
  var n = ctrl.length - 1, k = n;
  if (u >= nodi[n + 1]) k = n; else for (k = gr; k <= n; k++) if (u < nodi[k + 1]) break;
  var d = [];
  for (var j = 0; j <= gr; j++) { var w = pesi[k - gr + j]; var c = ctrl[k - gr + j]; d.push([c[0] * w, c[1] * w, w]); }
  for (var r = 1; r <= gr; r++) {
    for (var jj = gr; jj >= r; jj--) {
      var i = k - gr + jj, den = nodi[i + gr - r + 1] - nodi[i];
      var a = den > EPS ? (u - nodi[i]) / den : 0;
      d[jj] = [(1 - a) * d[jj - 1][0] + a * d[jj][0], (1 - a) * d[jj - 1][1] + a * d[jj][1], (1 - a) * d[jj - 1][2] + a * d[jj][2]];
    }
  }
  return [d[gr][0] / d[gr][2], d[gr][1] / d[gr][2]];
}

/* ---------------- Dalle entità del file alle linee, archi e cerchi ---------------- */
var RE_PIEGA = /PIEG|BEND/i;
var RE_NON_TAGLIO = /^DEFPOINTS$|QUOT|^DIM|DIMENS|TEST[OI]|TEXT|CARTIG|TITL|TITOL|SQUADR|CORNIC|FRAME|^ASS[EI]|AXIS|CENTER|CENTR[OI]|HATCH|TRATTEG|NASCOST|HIDDEN|^NOT[AE]$/i;
var RE_LINEA_TRATTO = /CENTER|CENTRO|DASH|HIDDEN|NASCOST|TRATT|PHANTOM|DOT|ASSE|DIVIDE|BORDER/i;
var RE_BLOCCO_CARTIGLIO = /CARTIG|TITLE|TITOL|SQUADR|FRAME|CORNIC/i;
var NON_TAGLIO = {
  DIMENSION: 'quote', ARC_DIMENSION: 'quote', LEADER: 'quote', MULTILEADER: 'quote', MLEADER: 'quote', TOLERANCE: 'quote',
  TEXT: 'testi', MTEXT: 'testi', ATTDEF: 'testi', ATTRIB: 'testi',
  HATCH: 'tratteggi', SOLID: 'tratteggi', WIPEOUT: 'tratteggi', TRACE: 'tratteggi'
};
/* elementi che non so trasformare in linee e che possono essere proprio il pezzo: errore, con il nome */
var NON_LETTI = { REGION: 1, '3DSOLID': 1, BODY: 1, SURFACE: 1, PLANESURFACE: 1, EXTRUDEDSURFACE: 1, REVOLVEDSURFACE: 1, SWEPTSURFACE: 1, LOFTEDSURFACE: 1, NURBSURFACE: 1, MESH: 1, MLINE: 1, HELIX: 1, '3DFACE': 1, POLYFACE: 1 };
var LIMITE_PRIM = 200000;  /* oltre, il disegno è troppo pesante per il pannello */

function pulisciMtext(s) {
  return String(s || '').replace(/\\P/g, ' ').replace(/\\[A-Za-z][^;\\{}]*;/g, '').replace(/[{}]/g, '').replace(/\\[A-Za-z]/g, '').replace(/%%[cC]/g, 'Ø').replace(/%%[dD]/g, '°').replace(/\s+/g, ' ').trim();
}
function conta(o, k) { o[k] = (o[k] || 0) + 1; }
function riquadroPrim(lista) {
  var b = [Infinity, Infinity, -Infinity, -Infinity];
  function pt(p) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; }
  lista.forEach(function (p) { if (p.t === 'L') { pt(p.a); pt(p.b); } else { pt([p.c[0] - p.r, p.c[1] - p.r]); pt([p.c[0] + p.r, p.c[1] + p.r]); } });
  return b;
}

function estrai(doc) {
  var prim = [];         /* {t:'L'|'A'|'C', ...,  layer, fonte, piega, ist} */
  var conti = { quote: 0, testi: 0, tratteggi: 0, cartigli: 0, altro: 0, spline: 0, ellissi: 0, approssimate: 0, esplosi: 0, esclusiLayer: 0, esclusiTratto: 0, spenti: 0, ocsStrani: 0, polifacce: 0,
    carta: 0, larghe: 0, blocchiTesto: 0, blocchiMancanti: 0, troppi: false, nonLette: {}, altriTipi: {}, layerSpenti: {} };
  var layerEsclusi = {};
  var testi = [];
  var istanze = [];      /* blocchi con testi: decido dopo se sono il pezzo o il cartiglio */
  function layerDi(e, eredita) { var l = val(e, 8, '0'); if (eredita && l === '0') return eredita; return l; }
  function tipoLineaDi(e, lay) {
    var lt = String(val(e, 6, 'BYLAYER')).toUpperCase();
    if (lt === 'BYLAYER' || lt === 'BYBLOCK') { var L = doc.layer[String(lay).toUpperCase()]; lt = L ? L.tipoLinea : 'CONTINUOUS'; }
    return lt;
  }
  function ocs(e) { var z = num(e, 230, 1), x = num(e, 210, 0), y = num(e, 220, 0); if (Math.abs(x) > 1e-6 || Math.abs(y) > 1e-6) return 0; return z < 0 ? -1 : 1; }
  function pieno() { if (prim.length > LIMITE_PRIM) { conti.troppi = true; return true; } return false; }
  function spline(e) {
    var gr = num(e, 71, 3), fl = num(e, 70, 0);
    var nodi = tutti(e, 40).map(Number), pesi = tutti(e, 41).map(Number);
    var xs = tutti(e, 10).map(Number), ys = tutti(e, 20).map(Number);
    var ctrl = xs.map(function (x, i) { return [x, ys[i] || 0]; });
    if (ctrl.length < 2) {
      var fx = tutti(e, 11).map(Number), fy = tutti(e, 21).map(Number);
      return fx.map(function (x, i) { return [x, fy[i] || 0]; });
    }
    if (pesi.length !== ctrl.length) pesi = ctrl.map(function () { return 1; });
    if (nodi.length !== ctrl.length + gr + 1) {
      nodi = []; var n = ctrl.length;
      for (var i = 0; i < n + gr + 1; i++) nodi.push(i <= gr ? 0 : i >= n ? n - gr : i - gr);
    }
    var u0 = nodi[gr], u1 = nodi[ctrl.length];
    var pts = campiona(function (u) { return puntoSpline(gr, nodi, ctrl, pesi, u); }, u0, u1, TOL_CURVE, 4);
    if (fl & 1) { if (dist(pts[0], pts[pts.length - 1]) > EPS) pts.push(pts[0]); }
    return pts;
  }
  /* ELLIPSE: centro e asse maggiore sono già nel sistema del disegno (WCS); l'estrusione dice solo da che parte gira
     l'asse minore (N × asse maggiore). Con estrusione -Z non si specchia il centro. */
  function ellisse(e) {
    var c = [num(e, 10, 0), num(e, 20, 0)], M = [num(e, 11, 1), num(e, 21, 0)], rr = num(e, 40, 1), z = num(e, 230, 1) < 0 ? -1 : 1;
    var p0 = num(e, 41, 0), p1 = num(e, 42, 2 * PI);
    while (p1 <= p0 + 1e-12) p1 += 2 * PI;
    var mn = [-z * M[1] * rr, z * M[0] * rr];
    return campiona(function (t) { return [c[0] + M[0] * Math.cos(t) + mn[0] * Math.sin(t), c[1] + M[1] * Math.cos(t) + mn[1] * Math.sin(t)]; }, p0, p1, TOL_CURVE, 4);
  }
  function aggiungiPunti(pts, m, base) {
    for (var i = 0; i + 1 < pts.length; i++) {
      var a = app(m, pts[i]), b = app(m, pts[i + 1]);
      if (dist(a, b) > 1e-7) prim.push(Object.assign({ t: 'L', a: a, b: b }, base));
    }
  }
  function aggiungiArco(c, r, a0, a1, m, base, cerchio) {
    var s = [Math.hypot(m[0], m[2]), Math.hypot(m[1], m[3])], det = m[0] * m[3] - m[1] * m[2];
    var unif = Math.abs(s[0] - s[1]) < 1e-9 * Math.max(1, s[0]) && Math.abs(m[0] * m[1] + m[2] * m[3]) < 1e-9 * Math.max(1, s[0] * s[0]);
    if (!unif) {
      /* blocco scalato in modo diverso su X e Y: il cerchio diventa un'ellisse, la faccio a tratti */
      conti.approssimate++;
      var amp = cerchio ? 360 : norm360(a1 - a0) || 360;
      var pts = campiona(function (g) { return puntoArco(c, r, a0 + g); }, 0, amp, TOL_CURVE / Math.max(s[0], s[1], 1e-9), 4);
      aggiungiPunti(pts, m, base); return;
    }
    var cc = app(m, c), rr = r * s[0];
    if (cerchio) { prim.push(Object.assign({ t: 'C', c: cc, r: rr }, base)); return; }
    var ps = app(m, puntoArco(c, r, a0)), pe = app(m, puntoArco(c, r, a1));
    var g0 = gradi(Math.atan2(ps[1] - cc[1], ps[0] - cc[0])), g1 = gradi(Math.atan2(pe[1] - cc[1], pe[0] - cc[0]));
    if (det < 0) { var tmp = g0; g0 = g1; g1 = tmp; }
    prim.push(Object.assign({ t: 'A', c: cc, r: rr, a0: norm360(g0), a1: norm360(g1) }, base));
  }
  /* tratto di polilinea con bulge = tan(angolo / 4): > 0 antiorario, < 0 orario */
  function bulgeVerso(p1, p2, b, m, base) {
    if (Math.abs(b) < 1e-12) { aggiungiPunti([p1, p2], m, base); return; }
    var dx = p2[0] - p1[0], dy = p2[1] - p1[1];
    if (Math.hypot(dx, dy) < 1e-12) return;
    var s = (1 - b * b) / (4 * b);
    var c = [(p1[0] + p2[0]) / 2 - s * dy, (p1[1] + p2[1]) / 2 + s * dx];
    var r = Math.hypot(p1[0] - c[0], p1[1] - c[1]);
    var g1 = gradi(Math.atan2(p1[1] - c[1], p1[0] - c[0])), g2 = gradi(Math.atan2(p2[1] - c[1], p2[0] - c[0]));
    if (b > 0) aggiungiArco(c, r, g1, g2, m, base, false); else aggiungiArco(c, r, g2, g1, m, base, false);
  }
  function polilinea(verts, chiusa, m, base) {
    for (var i = 0; i < verts.length; i++) {
      var j = i + 1;
      if (j >= verts.length) { if (!chiusa) break; j = 0; }
      bulgeVerso(verts[i].p, verts[j].p, verts[i].b, m, base);
    }
  }
  function testoDi(x) { return x.tipo === 'MTEXT' ? pulisciMtext(tutti(x, 3).join('') + val(x, 1, '')) : pulisciMtext(val(x, 1, '')); }
  function haTesti(bl, prof) {
    if (!bl || prof > 6) return false;
    return bl.ent.some(function (e) {
      if (e.tipo === 'TEXT' || e.tipo === 'MTEXT' || e.tipo === 'ATTDEF') return true;
      if (e.tipo === 'INSERT') return haTesti(doc.blocchi[String(val(e, 2, '')).toUpperCase()], prof + 1);
      return false;
    });
  }
  function testiBlocco(bl, prof) {
    if (!bl || prof > 6) return;
    bl.ent.forEach(function (x) { if (x.tipo === 'TEXT' || x.tipo === 'ATTDEF' || x.tipo === 'MTEXT') testi.push(testoDi(x)); if (x.tipo === 'INSERT') testiBlocco(doc.blocchi[String(val(x, 2, '')).toUpperCase()], prof + 1); });
  }
  function giro(lista, m, eredita, prof, ist, carta) {
    for (var i = 0; i < lista.length; i++) {
      if (pieno()) return;
      var e = lista[i], tipo = e.tipo;
      if (tipo === 'SEQEND' || tipo === 'VERTEX') continue;
      var lay = layerDi(e, eredita), L = doc.layer[String(lay).toUpperCase()];
      /* spazio carta (67 = 1): la tavola da stampare, non il pezzo. I testi li leggo lo stesso. */
      if (!prof && num(e, 67, 0) === 1) {
        if (tipo === 'TEXT' || tipo === 'MTEXT' || tipo === 'ATTRIB' || tipo === 'ATTDEF') testi.push(testoDi(e));
        else conti.carta++;
        if (tipo === 'POLYLINE') i = saltaVertici(lista, i) - 1;
        continue;
      }
      if (NON_TAGLIO[tipo]) {
        conti[NON_TAGLIO[tipo]]++;
        if (tipo === 'TEXT' || tipo === 'ATTRIB' || tipo === 'ATTDEF' || tipo === 'MTEXT') { testi.push(testoDi(e)); if (ist) ist.nTesti++; }
        continue;
      }
      if (tipo === 'INSERT') {
        var nomeB = String(val(e, 2, '')), bl = doc.blocchi[nomeB.toUpperCase()];
        var conAttr = num(e, 66, 0) === 1, nAttr = 0;
        if (conAttr) { var k = i + 1; while (k < lista.length && lista[k].tipo !== 'SEQEND') { if (lista[k].tipo === 'ATTRIB') { testi.push(pulisciMtext(val(lista[k], 1, ''))); nAttr++; } k++; } i = k; }
        /* blocchi anonimi delle quote (*D) e dei tratteggi (*X): non sono taglio */
        if (/^\*D/i.test(nomeB)) { conti.quote++; continue; }
        if (/^\*X/i.test(nomeB)) { conti.tratteggi++; continue; }
        if (!bl || bl.xref || prof > 8) { conti.blocchiMancanti++; continue; }
        /* blocco su un layer congelato: non si vede niente di quello che contiene */
        if (L && L.congelato) { conti.spenti++; conta(conti.layerSpenti, L.nome); continue; }
        var oi = ocs(e);
        if (oi === 0) { conti.ocsStrani++; continue; }
        if (RE_BLOCCO_CARTIGLIO.test(bl.nome) || RE_NON_TAGLIO.test(lay)) {
          conti.cartigli++;
          testiBlocco(bl, 0);
          continue;
        }
        var conTesto = !ist && (conAttr || haTesti(bl, 0));
        var sx = num(e, 41, 1), sy = num(e, 42, 1), rot = rad(num(e, 50, 0));
        var nc = Math.max(1, num(e, 70, 1)), nr = Math.max(1, num(e, 71, 1)), dc = num(e, 44, 0), dr = num(e, 45, 0);
        var cs = Math.cos(rot), sn = Math.sin(rot), pos = [num(e, 10, 0), num(e, 20, 0)];
        var primoGiro = true;
        for (var ci = 0; ci < nc && !conti.troppi; ci++) for (var ri = 0; ri < nr; ri++) {
          if (pieno()) break;
          var mi = molt(mat(cs, -sn, sn, cs, pos[0], pos[1]), molt(mat(1, 0, 0, 1, ci * dc, ri * dr), molt(mat(sx, 0, 0, sy, 0, 0), mat(1, 0, 0, 1, -bl.base[0], -bl.base[1]))));
          if (oi === -1) mi = molt(mat(-1, 0, 0, 1, 0, 0), mi);
          var ist2 = ist;
          if (conTesto) { ist2 = { id: istanze.length + 1, nome: bl.nome, nTesti: (primoGiro ? nAttr : 0), solo: true }; istanze.push(ist2); }
          var t0 = testi.length;
          giro(bl.ent, molt(m, mi), lay, prof + 1, ist2, carta);
          if (!primoGiro) testi.length = t0;  /* in una matrice i testi sono sempre gli stessi: li tengo una volta */
          primoGiro = false;
        }
        conti.esplosi++;
        continue;
      }
      var geo = { LINE: 1, ARC: 1, CIRCLE: 1, LWPOLYLINE: 1, POLYLINE: 1, SPLINE: 1, ELLIPSE: 1 };
      if (!geo[tipo]) {
        if (NON_LETTI[tipo]) conta(conti.nonLette, tipo); else { conti.altro++; conta(conti.altriTipi, tipo); }
        continue;
      }
      var piega = RE_PIEGA.test(lay);
      var base = { layer: lay, fonte: tipo, piega: piega };
      if (ist) base.ist = ist.id;
      if (!piega) {
        if (L && L.spento) { conti.spenti++; conta(conti.layerSpenti, L.nome); layerEsclusi[lay] = (layerEsclusi[lay] || 0) + 1; if (tipo === 'POLYLINE') i = saltaVertici(lista, i) - 1; continue; }
        if (RE_NON_TAGLIO.test(lay)) { conti.esclusiLayer++; layerEsclusi[lay] = (layerEsclusi[lay] || 0) + 1; if (tipo === 'POLYLINE') i = saltaVertici(lista, i) - 1; continue; }
        if (RE_LINEA_TRATTO.test(tipoLineaDi(e, lay))) { conti.esclusiTratto++; if (tipo === 'POLYLINE') i = saltaVertici(lista, i) - 1; continue; }
      }
      var o = ocs(e), mo = m;
      if (o === 0 && tipo !== 'LINE' && tipo !== 'SPLINE') { conti.ocsStrani++; if (tipo === 'POLYLINE') i = saltaVertici(lista, i) - 1; continue; }
      if (o === -1 && tipo !== 'LINE' && tipo !== 'SPLINE' && tipo !== 'ELLIPSE') mo = molt(m, mat(-1, 0, 0, 1, 0, 0));
      if (tipo === 'LINE') aggiungiPunti([[num(e, 10, 0), num(e, 20, 0)], [num(e, 11, 0), num(e, 21, 0)]], m, base);
      else if (tipo === 'CIRCLE') aggiungiArco([num(e, 10, 0), num(e, 20, 0)], num(e, 40, 0), 0, 360, mo, base, true);
      else if (tipo === 'ARC') aggiungiArco([num(e, 10, 0), num(e, 20, 0)], num(e, 40, 0), num(e, 50, 0), num(e, 51, 0), mo, base, false);
      else if (tipo === 'LWPOLYLINE') {
        var vv = [], cur = null, larga = num(e, 43, 0) > 1e-9;
        e.g.forEach(function (g) {
          if (g[0] === 10) { cur = { p: [parseFloat(g[1]), 0], b: 0 }; vv.push(cur); }
          else if (g[0] === 20 && cur) cur.p[1] = parseFloat(g[1]);
          else if (g[0] === 42 && cur) cur.b = parseFloat(g[1]) || 0;
          else if ((g[0] === 40 || g[0] === 41) && parseFloat(g[1]) > 1e-9) larga = true;
        });
        if (larga) conti.larghe++;
        polilinea(vv, (num(e, 70, 0) & 1) === 1, mo, base);
      } else if (tipo === 'POLYLINE') {
        var fl = num(e, 70, 0), vs = [], k2 = i + 1, larga2 = num(e, 40, 0) > 1e-9 || num(e, 41, 0) > 1e-9;
        while (k2 < lista.length && lista[k2].tipo === 'VERTEX') {
          var vf = num(lista[k2], 70, 0);
          if (!(vf & 16)) vs.push({ p: [num(lista[k2], 10, 0), num(lista[k2], 20, 0)], b: num(lista[k2], 42, 0) });
          if (num(lista[k2], 40, 0) > 1e-9 || num(lista[k2], 41, 0) > 1e-9) larga2 = true;
          k2++;
        }
        i = k2 - 1;
        if (fl & (16 | 64)) { conti.polifacce++; conta(conti.nonLette, 'POLYFACE'); continue; }
        if (larga2) conti.larghe++;
        polilinea(vs, (fl & 1) === 1, (fl & 8) ? m : mo, base);
      } else if (tipo === 'SPLINE') {
        conti.spline++;
        aggiungiPunti(spline(e), m, Object.assign({}, base, { fonte: 'SPLINE' }));
      } else if (tipo === 'ELLIPSE') {
        conti.ellissi++;
        aggiungiPunti(ellisse(e), m, Object.assign({}, base, { fonte: 'ELLIPSE' }));
      }
    }
  }
  function saltaVertici(lista, i) { var k = i + 1; while (k < lista.length && (lista[k].tipo === 'VERTEX' || lista[k].tipo === 'SEQEND')) k++; return k; }
  giro(doc.ent, ID, null, 0, null, false);
  /* blocchi con testi: è il cartiglio se racchiude tutto il resto (la cornice del foglio)
     oppure se è una tabella di sole linee con almeno 3 testi accanto ad altro disegno; altrimenti è il pezzo:
     tengo le linee di taglio e tolgo solo i testi */
  if (istanze.length) {
    var perIst = {}, G = riquadroPrim(prim), via = {};
    prim.forEach(function (p) { if (p.ist) (perIst[p.ist] = perIst[p.ist] || []).push(p); });
    istanze.forEach(function (s) {
      var mie = perIst[s.id] || [];
      if (!mie.length) return;
      var cartiglio = false;
      if (prim.length > mie.length) {
        var bm = riquadroPrim(mie), tl = 1e-6 * Math.max(1, bm[2] - bm[0], bm[3] - bm[1]);
        if (bm[0] <= G[0] + tl && bm[1] <= G[1] + tl && bm[2] >= G[2] - tl && bm[3] >= G[3] - tl) {
          var ba = riquadroPrim(prim.filter(function (p) { return p.ist !== s.id; }));
          if ((bm[2] - bm[0]) * (bm[3] - bm[1]) > (ba[2] - ba[0]) * (ba[3] - ba[1]) * 1.2) cartiglio = true;
        }
        if (!cartiglio && s.nTesti >= 3 && mie.every(function (p) { return p.t === 'L'; })) cartiglio = true;
      }
      if (cartiglio) { via[s.id] = true; conti.cartigli++; } else conti.blocchiTesto++;
    });
    if (Object.keys(via).length) prim = prim.filter(function (p) { return !via[p.ist]; });
  }
  prim.forEach(function (p) { delete p.ist; });
  return { prim: prim, conti: conti, testi: testi.filter(Boolean), layerEsclusi: layerEsclusi };
}

/* ---------------- Doppioni e sovrapposizioni ---------------- */
function togliDoppioni(prim) {
  var segnali = [], tolti = 0;
  var linee = [], curve = [], altri = [];
  prim.forEach(function (p) {
    if (p.t === 'L') { if (dist(p.a, p.b) < 1e-6) { tolti++; return; } linee.push(p); }
    else curve.push(p);
  });
  /* linee: gruppi per direzione e distanza dall'origine */
  var gruppi = {};
  linee.forEach(function (p, idx) {
    var dx = p.b[0] - p.a[0], dy = p.b[1] - p.a[1], l = Math.hypot(dx, dy);
    var ux = dx / l, uy = dy / l;
    if (ux < -1e-12 || (Math.abs(ux) <= 1e-12 && uy < 0)) { ux = -ux; uy = -uy; }
    var off = -uy * p.a[0] + ux * p.a[1];
    var ang = Math.atan2(uy, ux);
    p._u = [ux, uy]; p._off = off; p._ang = ang; p._i = idx;
    var key = Math.round(ang * 2000) + ':' + Math.round(off * 200);
    (gruppi[key] = gruppi[key] || []).push(p);
  });
  var visti = new Set(), nuove = [];
  linee.forEach(function (p) {
    if (visti.has(p)) return;
    var ka = Math.round(p._ang * 2000), ko = Math.round(p._off * 200), cand = [];
    for (var da = -1; da <= 1; da++) for (var dof = -1; dof <= 1; dof++) {
      var g = gruppi[(ka + da) + ':' + (ko + dof)];
      if (g) g.forEach(function (q) { if (!visti.has(q) && q.piega === p.piega && Math.abs(q._off - p._off) < 0.002 && Math.abs(Math.sin(q._ang - p._ang)) < 2e-4) cand.push(q); });
    }
    /* intervalli lungo la direzione */
    var u = p._u;
    var iv = cand.map(function (q) {
      var s0 = q.a[0] * u[0] + q.a[1] * u[1], s1 = q.b[0] * u[0] + q.b[1] * u[1];
      return { s0: Math.min(s0, s1), s1: Math.max(s0, s1), q: q };
    }).sort(function (x, y) { return x.s0 - y.s0; });
    var gruppiUniti = [];
    iv.forEach(function (x) {
      var ultimo = gruppiUniti[gruppiUniti.length - 1];
      if (ultimo && x.s0 < ultimo.s1 - 1e-3) { ultimo.s1 = Math.max(ultimo.s1, x.s1); ultimo.membri.push(x.q); }
      else gruppiUniti.push({ s0: x.s0, s1: x.s1, membri: [x.q] });
    });
    gruppiUniti.forEach(function (gu) {
      gu.membri.forEach(function (q) { visti.add(q); });
      if (gu.membri.length === 1) { nuove.push(gu.membri[0]); return; }
      tolti += gu.membri.length - 1;
      var off = p._off, nrm = [-u[1], u[0]];
      var a = [u[0] * gu.s0 + nrm[0] * off, u[1] * gu.s0 + nrm[1] * off], b = [u[0] * gu.s1 + nrm[0] * off, u[1] * gu.s1 + nrm[1] * off];
      /* tengo gli estremi veri se coincidono */
      gu.membri.forEach(function (q) { [q.a, q.b].forEach(function (pt) { if (dist(pt, a) < 2e-3) a = pt; if (dist(pt, b) < 2e-3) b = pt; }); });
      var m0 = gu.membri[0];
      nuove.push({ t: 'L', a: a, b: b, layer: m0.layer, fonte: m0.fonte, piega: m0.piega });
      segnali.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]);
    });
  });
  /* archi e cerchi: stesso centro e raggio */
  var gc = {};
  curve.forEach(function (p) {
    var key = Math.round(p.c[0] * 500) + ':' + Math.round(p.c[1] * 500) + ':' + Math.round(p.r * 500) + ':' + (p.piega ? 1 : 0);
    (gc[key] = gc[key] || []).push(p);
  });
  Object.keys(gc).forEach(function (k) {
    var g = gc[k];
    if (g.length === 1) { altri.push(g[0]); return; }
    var cerchi = g.filter(function (p) { return p.t === 'C'; });
    if (cerchi.length) { altri.push(cerchi[0]); tolti += g.length - 1; segnali.push([cerchi[0].c[0] + cerchi[0].r, cerchi[0].c[1]]); return; }
    /* unione degli intervalli angolari */
    var base = g[0].a0;
    var iv = g.map(function (p) { var s = norm360(p.a0 - base); return { s0: s, s1: s + arcoAmpiezza(p), p: p }; }).sort(function (x, y) { return x.s0 - y.s0; });
    var uniti = [];
    iv.forEach(function (x) {
      var u = uniti[uniti.length - 1];
      if (u && x.s0 < u.s1 - 1e-4) { u.s1 = Math.max(u.s1, x.s1); u.n++; } else uniti.push({ s0: x.s0, s1: x.s1, n: 1, p: x.p });
    });
    /* chiude il giro */
    if (uniti.length > 1) { var pr = uniti[0], ul = uniti[uniti.length - 1]; if (ul.s1 - 360 > pr.s0 + 1e-4) { pr.s0 = ul.s0 - 360; pr.n += ul.n; uniti.pop(); } }
    uniti.forEach(function (u) {
      tolti += u.n - 1;
      if (u.n === 1) { altri.push(u.p); return; }
      var p0 = g[0];
      segnali.push(puntoArco(p0.c, p0.r, base + (u.s0 + u.s1) / 2));
      if (u.s1 - u.s0 >= 360 - 1e-6) altri.push({ t: 'C', c: p0.c, r: p0.r, layer: p0.layer, fonte: p0.fonte, piega: p0.piega });
      else altri.push({ t: 'A', c: p0.c, r: p0.r, a0: norm360(base + u.s0), a1: norm360(base + u.s1), layer: p0.layer, fonte: p0.fonte, piega: p0.piega });
    });
  });
  var out = nuove.concat(altri);
  out.forEach(function (p) { delete p._u; delete p._off; delete p._ang; delete p._i; });
  return { prim: out, tolti: tolti, segnali: segnali };
}

/* ---------------- Contorni ---------------- */
function estremi(p) { return p.t === 'L' ? [p.a, p.b] : p.t === 'A' ? [arcoInizio(p), arcoFine(p)] : null; }

function contorni(prim) {
  var chiusi = [], aperti = [], ponti = [];
  var pezzi = [];
  prim.forEach(function (p) { if (p.t === 'C') chiusi.push({ lati: [{ p: p, inv: false }], cerchio: true }); else pezzi.push(p); });
  /* nodi: estremi vicini entro TOL_BUCO */
  var ends = [];
  pezzi.forEach(function (p, i) { var e = estremi(p); ends.push({ pt: e[0], pi: i, lato: 0 }); ends.push({ pt: e[1], pi: i, lato: 1 }); });
  var padre = ends.map(function (_, i) { return i; });
  function trova(i) { while (padre[i] !== i) { padre[i] = padre[padre[i]]; i = padre[i]; } return i; }
  var cella = {}, C = TOL_BUCO;
  ends.forEach(function (e, i) { var k = Math.floor(e.pt[0] / C) + ':' + Math.floor(e.pt[1] / C); (cella[k] = cella[k] || []).push(i); });
  ends.forEach(function (e, i) {
    var cx = Math.floor(e.pt[0] / C), cy = Math.floor(e.pt[1] / C);
    for (var dx = -1; dx <= 1; dx++) for (var dy = -1; dy <= 1; dy++) {
      (cella[(cx + dx) + ':' + (cy + dy)] || []).forEach(function (j) { if (j > i && dist(ends[j].pt, e.pt) <= TOL_BUCO) { var a = trova(i), b = trova(j); if (a !== b) padre[a] = b; } });
    }
  });
  var nodi = {};
  ends.forEach(function (e, i) { var r = trova(i); (nodi[r] = nodi[r] || []).push(i); });
  var nodoDi = ends.map(function (_, i) { return trova(i); });
  var usato = new Array(pezzi.length).fill(false);
  function altroEstremo(ei) { return ei % 2 === 0 ? ei + 1 : ei - 1; }
  /* cammino da un estremo libero o da un nodo qualsiasi */
  function cammina(startEnd) {
    var lati = [], ei = startEnd;
    for (;;) {
      var pi = ends[ei].pi;
      if (usato[pi]) break;
      usato[pi] = true;
      lati.push({ p: pezzi[pi], inv: ends[ei].lato === 1, da: ei, a: altroEstremo(ei) });
      var fine = altroEstremo(ei), nodo = nodoDi[fine];
      var prossimi = nodi[nodo].filter(function (j) { return j !== fine && !usato[ends[j].pi]; });
      if (nodi[nodo].length !== 2 || !prossimi.length) break;
      ei = prossimi[0];
    }
    return lati;
  }
  /* prima i cammini che partono da nodi di grado diverso da 2 */
  Object.keys(nodi).forEach(function (k) {
    if (nodi[k].length === 2) return;
    nodi[k].forEach(function (ei) { if (!usato[ends[ei].pi]) { var l = cammina(ei); if (l.length) aperti.push(l); } });
  });
  for (var i = 0; i < pezzi.length; i++) {
    if (usato[i]) continue;
    var l = cammina(i * 2);
    var primo = l[0], ultimo = l[l.length - 1];
    if (nodoDi[ultimo.a] === nodoDi[primo.da]) chiusi.push({ lati: l, cerchio: false });
    else aperti.push(l);
  }
  /* buchi piccoli chiusi da soli: misuro i salti dentro i contorni chiusi */
  chiusi.forEach(function (c) {
    if (c.cerchio) return;
    for (var k = 0; k < c.lati.length; k++) {
      var a = c.lati[k], b = c.lati[(k + 1) % c.lati.length];
      var pa = ends[a.a].pt, pb = ends[b.da].pt, d = dist(pa, pb);
      if (d > TOL_UNIONE) ponti.push({ a: pa, b: pb, d: d });
    }
  });
  aperti = aperti.map(function (l) {
    var ini = ends[l[0].da].pt, fin = ends[l[l.length - 1].a].pt;
    return { lati: l, ini: ini, fin: fin };
  });
  return { chiusi: chiusi, aperti: aperti, ponti: ponti, ends: ends };
}

/* Punti di un contorno chiuso (per aree, appartenenza e disegno) */
function puntiLato(l, passo) {
  var p = l.p;
  if (p.t === 'L') return l.inv ? [p.b, p.a] : [p.a, p.b];
  if (p.t === 'C') { var o = []; var n = Math.max(24, Math.ceil(360 / (passo || 5))); for (var i = 0; i <= n; i++) o.push(puntoArco(p.c, p.r, i * 360 / n)); return o; }
  var amp = arcoAmpiezza(p), m = Math.max(2, Math.ceil(amp / (passo || 5)));
  var pts = [];
  for (var j = 0; j <= m; j++) pts.push(puntoArco(p.c, p.r, p.a0 + amp * j / m));
  return l.inv ? pts.reverse() : pts;
}
function poligono(c, passo) {
  var out = [];
  c.lati.forEach(function (l) { var pts = puntiLato(l, passo); if (out.length) pts = pts.slice(1); out = out.concat(pts); });
  return out;
}
function area(pol) { var a = 0; for (var i = 0, j = pol.length - 1; i < pol.length; j = i++) a += (pol[j][0] + pol[i][0]) * (pol[j][1] - pol[i][1]); return -a / 2; }
function dentro(pt, pol) {
  var x = pt[0], y = pt[1], ins = false;
  for (var i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    var xi = pol[i][0], yi = pol[i][1], xj = pol[j][0], yj = pol[j][1];
    if (((yi > y) !== (yj > y)) && (x < (xj - xi) * (y - yi) / (yj - yi + 1e-300) + xi)) ins = !ins;
  }
  return ins;
}
function riquadro(pts) {
  var b = [Infinity, Infinity, -Infinity, -Infinity];
  pts.forEach(function (p) { if (p[0] < b[0]) b[0] = p[0]; if (p[1] < b[1]) b[1] = p[1]; if (p[0] > b[2]) b[2] = p[0]; if (p[1] > b[3]) b[3] = p[1]; });
  return b;
}

/* Lati come "bordi orientati" puliti: {t:'L',a,b} oppure {t:'A',c,r,p0,p1,ccw} oppure {t:'C',c,r} */
function bordi(c) {
  if (c.cerchio) return [{ t: 'C', c: c.lati[0].p.c, r: c.lati[0].p.r }];
  var out = [];
  c.lati.forEach(function (l) {
    var p = l.p;
    if (p.t === 'L') out.push({ t: 'L', a: l.inv ? p.b : p.a, b: l.inv ? p.a : p.b });
    else out.push({ t: 'A', c: p.c, r: p.r, p0: l.inv ? arcoFine(p) : arcoInizio(p), p1: l.inv ? arcoInizio(p) : arcoFine(p), ccw: !l.inv });
  });
  /* rendo esatti gli attacchi: l'arco comanda, la linea si adegua; i salti fino a 0,1 mm diventano un tratto */
  var fin = [];
  for (var i = 0; i < out.length; i++) {
    var e = out[i], n = out[(i + 1) % out.length];
    var pe = e.t === 'L' ? e.b : e.p1, pn = n.t === 'L' ? n.a : n.p0;
    var d = dist(pe, pn);
    if (d <= TOL_UNIONE) {
      if (n.t === 'L') n.a = pe; else if (e.t === 'L') e.b = pn; else n.p0 = pe;
    }
  }
  for (var k = 0; k < out.length; k++) {
    var e2 = out[k], n2 = out[(k + 1) % out.length];
    fin.push(e2);
    var pe2 = e2.t === 'L' ? e2.b : e2.p1, pn2 = n2.t === 'L' ? n2.a : n2.p0;
    if (dist(pe2, pn2) > 1e-9) fin.push({ t: 'L', a: pe2, b: pn2, ponte: true });
  }
  return fin.filter(function (e) { return e.t !== 'L' || dist(e.a, e.b) > 1e-9; });
}
function inizioBordo(e) { return e.t === 'L' ? e.a : e.t === 'A' ? e.p0 : [e.c[0] + e.r, e.c[1]]; }
function inverti(bs) {
  return bs.slice().reverse().map(function (e) {
    if (e.t === 'L') return { t: 'L', a: e.b, b: e.a };
    if (e.t === 'A') return { t: 'A', c: e.c, r: e.r, p0: e.p1, p1: e.p0, ccw: !e.ccw };
    return { t: 'C', c: e.c, r: e.r, cw: !e.cw };
  });
}
function puntiBordi(bs, passo) {
  var out = [];
  bs.forEach(function (e) {
    var pts;
    if (e.t === 'L') pts = [e.a, e.b];
    else if (e.t === 'C') { pts = []; var n = 72; for (var i = 0; i <= n; i++) pts.push(puntoArco(e.c, e.r, (e.cw ? -1 : 1) * i * 360 / n)); }
    else {
      var g0 = gradi(Math.atan2(e.p0[1] - e.c[1], e.p0[0] - e.c[0])), g1 = gradi(Math.atan2(e.p1[1] - e.c[1], e.p1[0] - e.c[0]));
      var amp = e.ccw ? norm360(g1 - g0) : -norm360(g0 - g1);
      if (Math.abs(amp) < 1e-9) amp = e.ccw ? 360 : -360;
      var m = Math.max(2, Math.ceil(Math.abs(amp) / (passo || 4)));
      pts = []; for (var j = 0; j <= m; j++) pts.push(puntoArco(e.c, e.r, g0 + amp * j / m));
      pts[0] = e.p0; pts[pts.length - 1] = e.p1;
    }
    if (out.length) pts = pts.slice(1);
    out = out.concat(pts);
  });
  return out;
}

/* Che tipo di foro è */
function tipoForo(bs) {
  if (bs.length === 1 && bs[0].t === 'C') return { tipo: 'tondo', d: 2 * bs[0].r, c: bs[0].c };
  var archi = bs.filter(function (e) { return e.t === 'A'; }), linee = bs.filter(function (e) { return e.t === 'L'; });
  if (bs.length === 4 && archi.length === 2 && linee.length === 2 && Math.abs(archi[0].r - archi[1].r) < 1e-3) {
    var l0 = dist(linee[0].a, linee[0].b), l1 = dist(linee[1].a, linee[1].b);
    if (Math.abs(l0 - l1) < 1e-3) {
      var c = [(archi[0].c[0] + archi[1].c[0]) / 2, (archi[0].c[1] + archi[1].c[1]) / 2];
      var ang = gradi(Math.atan2(archi[1].c[1] - archi[0].c[1], archi[1].c[0] - archi[0].c[0]));
      return { tipo: 'asola', larghezza: 2 * archi[0].r, lunghezza: l0 + 2 * archi[0].r, c: c, ang: ang };
    }
  }
  if (bs.length === 2 && archi.length === 2 && Math.abs(archi[0].r - archi[1].r) < 1e-3 && dist(archi[0].c, archi[1].c) < 1e-3) return { tipo: 'tondo', d: 2 * archi[0].r, c: archi[0].c };
  var pts = puntiBordi(bs), b = riquadro(pts);
  return { tipo: 'sagomato', l: b[2] - b[0], h: b[3] - b[1], c: [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2] };
}

/* ---------------- Analisi completa ---------------- */
/* Lettura del file (la parte pesante: si fa una volta sola, anche nel lettore in sottofondo) */
function leggi(testo) {
  var doc = leggiDxf(testo);
  function hn(k, c) { var x = doc.header[k]; if (!x || x[c] == null) return null; var n = Number(x[c]); return isFinite(n) ? n : null; }
  var ex = estrai(doc);
  return { insunits: hn('$INSUNITS', 70), misura: hn('$MEASUREMENT', 70), dimlfac: hn('$DIMLFAC', 40), ex: ex };
}
function copiaPrim(p) { var q = Object.assign({}, p); if (p.a) q.a = p.a.slice(); if (p.b) q.b = p.b.slice(); if (p.c) q.c = p.c.slice(); return q; }
function aggiungiTutti(dest, src) { for (var i = 0; i < src.length; i++) dest.push(src[i]); return dest; }

function analizza(testo, opz) { return analizzaLettura(leggi(testo), opz); }
/* La geometria: contorni, fori, doppioni. Si rifà quando cambia la scala o le pieghe scelte a mano. */
function analizzaLettura(Lt, opz) {
  opz = opz || {};
  var ins = Lt.insunits;
  var ex = { prim: Lt.ex.prim.map(copiaPrim), conti: Lt.ex.conti, testi: Lt.ex.testi, layerEsclusi: Lt.ex.layerEsclusi };
  var fattore = opz.fattore || 1;
  if (fattore !== 1) ex.prim.forEach(function (p) {
    if (p.a) p.a = [p.a[0] * fattore, p.a[1] * fattore];
    if (p.b) p.b = [p.b[0] * fattore, p.b[1] * fattore];
    if (p.c) { p.c = [p.c[0] * fattore, p.c[1] * fattore]; p.r *= fattore; }
  });
  /* linee scelte a mano come pieghe */
  var scelte = opz.pieghe || [];
  if (scelte.length) ex.prim.forEach(function (p) {
    if (p.t === 'L' && !p.piega && scelte.some(function (s) { return dist(s.a, p.a) < 1e-4 && dist(s.b, p.b) < 1e-4 || dist(s.a, p.b) < 1e-4 && dist(s.b, p.a) < 1e-4; })) { p.piega = true; p.aMano = true; }
  });
  var dd = togliDoppioni(ex.prim);
  var taglio = dd.prim.filter(function (p) { return !p.piega; });
  var pieghe = dd.prim.filter(function (p) { return p.piega && p.t === 'L'; });
  var piegheStrane = dd.prim.filter(function (p) { return p.piega && p.t !== 'L'; }).length;
  var ct = contorni(taglio);
  /* contorni chiusi: poligoni e annidamento */
  var lista = ct.chiusi.map(function (c) {
    var bs = bordi(c);
    var pol = puntiBordi(bs, 3);
    var a = area(pol);
    if (a < 0) { bs = inverti(bs); pol = pol.slice().reverse(); a = -a; }
    return { bs: bs, pol: pol, area: a, box: riquadro(pol), padre: -1, prof: 0 };
  }).filter(function (c) { return c.area > 1e-8; });
  /* un contorno aperto quasi chiuso fa comunque da bordo: i fori dentro restano fori */
  ct.aperti.forEach(function (a) {
    var pol = [];
    a.lati.forEach(function (l) { var pts = puntiLato(l, 3); if (pol.length) pts = pts.slice(1); aggiungiTutti(pol, pts); });
    if (pol.length < 3) return;
    var per = 0; for (var i = 1; i < pol.length; i++) per += dist(pol[i - 1], pol[i]);
    if (dist(a.ini, a.fin) > per * 0.1) return;
    var ar = area(pol);
    if (Math.abs(ar) < 1e-6) return;
    var bs = a.lati.map(function (l) {
      var p = l.p;
      if (p.t === 'L') return { t: 'L', a: l.inv ? p.b : p.a, b: l.inv ? p.a : p.b };
      return { t: 'A', c: p.c, r: p.r, p0: l.inv ? arcoFine(p) : arcoInizio(p), p1: l.inv ? arcoInizio(p) : arcoFine(p), ccw: !l.inv };
    });
    bs.push({ t: 'L', a: a.fin, b: a.ini, ponte: true });
    if (ar < 0) { bs = inverti(bs); pol = pol.slice().reverse(); ar = -ar; }
    lista.push({ bs: bs, pol: pol, area: ar, box: riquadro(pol), padre: -1, prof: 0, aperto: true });
  });
  lista.sort(function (x, y) { return y.area - x.area; });
  /* chi sta dentro chi: griglia sui riquadri, così anche con migliaia di fori non si blocca */
  var GB = lista.length ? riquadro(lista.map(function (c) { return [c.box[0], c.box[1]]; }).concat(lista.map(function (c) { return [c.box[2], c.box[3]]; }))) : [0, 0, 1, 1];
  var NG = Math.max(1, Math.min(128, Math.ceil(Math.sqrt(lista.length)))), gw = (GB[2] - GB[0]) / NG || 1, gh = (GB[3] - GB[1]) / NG || 1, griglia = {};
  function cellaX(x) { return Math.max(0, Math.min(NG - 1, Math.floor((x - GB[0]) / gw))); }
  function cellaY(y) { return Math.max(0, Math.min(NG - 1, Math.floor((y - GB[1]) / gh))); }
  lista.forEach(function (c, i) {
    var pt = c.pol[0], mezzo = c.pol[Math.floor(c.pol.length / 2)];
    var cand = griglia[cellaX(pt[0]) + ':' + cellaY(pt[1])] || [];
    for (var q = cand.length - 1; q >= 0; q--) {
      var j = cand[q], p = lista[j];
      if (pt[0] < p.box[0] || pt[0] > p.box[2] || pt[1] < p.box[1] || pt[1] > p.box[3]) continue;
      if (c.padre !== -1 && lista[c.padre].area <= p.area) continue;
      if (dentro(pt, p.pol) && dentro(mezzo, p.pol)) c.padre = j;
    }
    for (var x = cellaX(c.box[0]); x <= cellaX(c.box[2]); x++) for (var y = cellaY(c.box[1]); y <= cellaY(c.box[3]); y++) (griglia[x + ':' + y] = griglia[x + ':' + y] || []).push(i);
  });
  lista.forEach(function (c) { var k = c.padre, n = 0; while (k !== -1 && n < 50) { n++; k = lista[k].padre; } c.prof = n; });
  var pezzi = [];
  lista.forEach(function (c, i) { if (c.prof % 2 === 0) { c.pezzo = pezzi.length; pezzi.push({ esterno: c, fori: [] }); } });
  lista.forEach(function (c) {
    if (c.prof % 2 === 1) {
      /* CW per i fori */
      c.bs = inverti(c.bs); c.pol = c.pol.slice().reverse();
      var p = lista[c.padre]; pezzi[p.pezzo].fori.push(c);
      c.info = tipoForo(c.bs);
    }
  });
  /* pezzi dentro i fori di altri pezzi: di solito è la cornice del foglio disegnata intorno */
  var annidati = lista.filter(function (c) { return c.prof >= 2; }).length;
  var cornice = null;
  if (annidati) { var radice = lista.filter(function (c) { return c.prof >= 2; })[0]; while (radice.padre !== -1) radice = lista[radice.padre]; cornice = radice.box; }
  /* ingombro */
  var tuttiPunti = [];
  lista.forEach(function (c) { if (c.prof === 0) aggiungiTutti(tuttiPunti, c.pol); });
  ct.aperti.forEach(function (a) { a.lati.forEach(function (l) { aggiungiTutti(tuttiPunti, puntiLato(l, 10)); }); });
  if (!tuttiPunti.length) taglio.forEach(function (p) { if (p.t === 'L') tuttiPunti.push(p.a, p.b); else if (p.c) tuttiPunti.push([p.c[0] - p.r, p.c[1] - p.r], [p.c[0] + p.r, p.c[1] + p.r]); });
  var box = tuttiPunti.length ? riquadro(tuttiPunti) : [0, 0, 0, 0];
  /* contorni aperti: buchi tra estremi liberi */
  var liberi = [];
  ct.aperti.forEach(function (a, i) { liberi.push({ pt: a.ini, i: i }, { pt: a.fin, i: i }); });
  var buchi = [], presi = new Set();
  if (liberi.length <= 4000) liberi.forEach(function (x, i) {
    if (presi.has(i)) return;
    var best = -1, bd = Infinity;
    liberi.forEach(function (y, j) { if (j === i || presi.has(j)) return; var d = dist(x.pt, y.pt); if (d < bd) { bd = d; best = j; } });
    presi.add(i);
    if (best >= 0 && bd < Math.max(50, (box[2] - box[0] + box[3] - box[1]) / 4)) { presi.add(best); buchi.push({ a: x.pt, b: liberi[best].pt, d: bd }); }
    else buchi.push({ a: x.pt, b: null, d: null });
  });
  else liberi.forEach(function (x) { buchi.push({ a: x.pt, b: null, d: null }); });
  /* linee sciolte che possono essere pieghe */
  var sciolte = ct.aperti.filter(function (a) { return a.lati.length === 1 && a.lati[0].p.t === 'L'; }).map(function (a) { return a.lati[0].p; });
  return {
    insunits: ins, misura: Lt.misura, dimlfac: Lt.dimlfac, fattore: fattore, conti: ex.conti, testi: ex.testi, layerEsclusi: ex.layerEsclusi,
    doppioni: dd.tolti, segnaliDoppioni: dd.segnali,
    taglio: taglio, pieghe: pieghe, piegheStrane: piegheStrane,
    pezzi: pezzi, aperti: ct.aperti, buchi: buchi, ponti: ct.ponti, sciolte: sciolte, annidati: annidati, cornice: cornice,
    box: box, L: box[2] - box[0], H: box[3] - box[1]
  };
}

/* Quale conversione proporre: dalle unità scritte nel file o, se mancano, dalla misura del pezzo */
var NOMI_UNITA = { 0: 'senza unità', 1: 'pollici', 2: 'piedi', 4: 'millimetri', 5: 'centimetri', 6: 'metri' };
function fattoreSuggerito(A) {
  var u = A.insunits;
  if (u === 1) return { f: 25.4, da: 'pollici' };
  if (u === 2) return { f: 304.8, da: 'piedi' };
  if (u === 5) return { f: 10, da: 'centimetri' };
  if (u === 6) return { f: 1000, da: 'metri' };
  var mx = Math.max(A.L, A.H);
  if ((u == null || u === 0) && A.misura === 0) return { f: 25.4, da: 'pollici' };
  if (mx > 0 && mx < 3) return { f: 25.4, da: 'pollici' };
  return null;
}

/* Elenco dei controlli: [{stato:'ok'|'att'|'err', id, titolo, riga}] */
function fmt(n, dec) {
  if (n == null || !isFinite(n)) return '';
  var d = dec == null ? 2 : dec;
  var s = (Math.round(n * Math.pow(10, d)) / Math.pow(10, d)).toFixed(d).replace(/\.?0+$/, '');
  if (s === '-0') s = '0';
  return s.replace('.', ',');
}
function elencoTipi(o) { return Object.keys(o).sort(function (x, y) { return o[y] - o[x]; }).map(function (k) { return k + (o[k] > 1 ? ' ×' + o[k] : ''); }).join(', '); }
function controlli(A, opz) {
  var out = [], sp = opz.spessore || 0, soglia = opz.soglia != null ? opz.soglia : sp;
  function v(stato, id, titolo, riga) { out.push({ stato: stato, id: id, titolo: titolo, riga: riga }); }
  var c = A.conti;
  if (c.troppi) v('err', 'troppi', 'Disegno troppo pesante', 'Ci sono più di ' + LIMITE_PRIM.toLocaleString('it-IT') + ' linee: ne ho lette solo una parte e il file per il laser sarebbe incompleto. Salva in DXF solo il pezzo da tagliare.');
  /* contorni aperti */
  var buchiVeri = A.buchi;
  if (!A.aperti.length) v('ok', 'aperti', 'Contorni chiusi', 'Tutti i contorni sono chiusi: il laser li taglia senza sorprese.');
  else {
    var misure = buchiVeri.filter(function (b) { return b.d != null; }).map(function (b) { return fmt(b.d, 2) + ' mm'; });
    v('err', 'aperti', A.aperti.length === 1 ? '1 contorno aperto' : A.aperti.length + ' contorni aperti',
      (misure.length ? 'Buco di ' + misure.slice(0, 4).join(', ') + (misure.length > 4 ? '…' : '') + '. ' : '') + 'Sono segnati in rosso sul disegno: chiudili in AutoCAD.');
  }
  if (A.ponti.length) v('att', 'ponti', A.ponti.length === 1 ? '1 piccolo buco chiuso da solo' : A.ponti.length + ' piccoli buchi chiusi da soli', 'Erano buchi fino a 0,1 mm: nel file pulito li ho chiusi io.');
  /* elementi che non so leggere: possono essere proprio il pezzo */
  var nl = Object.keys(c.nonLette || {});
  if (nl.length) v('err', 'nonlette', 'Elementi che non so leggere', elencoTipi(c.nonLette) + '. Non vanno nel file per il laser: se fanno parte del pezzo, in AutoCAD selezionali, usa ESPLODI e salva di nuovo il DXF.');
  if (c.ocsStrani) v('err', 'inclinati', c.ocsStrani === 1 ? '1 elemento inclinato nello spazio' : c.ocsStrani + ' elementi inclinati nello spazio', 'Non stanno sul piano del foglio e non li taglio. In AutoCAD portali in pianta (comando APPIATTISCI) e salva di nuovo.');
  if (c.blocchiMancanti) v('err', 'mancanti', c.blocchiMancanti === 1 ? '1 blocco vuoto o esterno' : c.blocchiMancanti + ' blocchi vuoti o esterni', 'Il contenuto non è dentro il file (riferimento esterno o blocco mancante): quelle linee non ci sono. In AutoCAD usa ESPLODI o «Associa» e salva di nuovo.');
  if (A.dimlfac != null && Math.abs(A.dimlfac - 1) > 1e-9) v('err', 'scala', 'Il disegno è in scala', 'Le quote del file sono moltiplicate per ' + fmt(A.dimlfac, 4) + ': le linee non sono a grandezza vera. Controlla le misure prima di tagliare (in AutoCAD: SCALA).');
  if (A.cornice) v('err', 'cornice', 'C\'è un contorno intorno ad altri pezzi', 'Il contorno di ' + fmt(A.cornice[2] - A.cornice[0], 1) + ' × ' + fmt(A.cornice[3] - A.cornice[1], 1) + ' mm racchiude altri pezzi con i loro fori: forse è la cornice del foglio. Se non va tagliata, cancellala in AutoCAD.');
  /* doppioni */
  if (A.doppioni) v('att', 'doppi', A.doppioni === 1 ? '1 linea doppia o sovrapposta' : A.doppioni + ' linee doppie o sovrapposte', 'Il laser passerebbe due volte. Nel file pulito sono già tolte (anche se erano su layer diversi).');
  else v('ok', 'doppi', 'Nessuna linea doppia', 'Nessuna linea o arco ripetuto.');
  /* elementi che non vanno al taglio */
  var pezziNon = [];
  if (c.quote) pezziNon.push(c.quote + ' ' + (c.quote === 1 ? 'quota' : 'quote'));
  if (c.testi) pezziNon.push(c.testi + ' ' + (c.testi === 1 ? 'testo' : 'testi'));
  if (c.cartigli) pezziNon.push(c.cartigli + ' ' + (c.cartigli === 1 ? 'blocco di cartiglio' : 'blocchi di cartiglio'));
  if (c.tratteggi) pezziNon.push(c.tratteggi + ' ' + (c.tratteggi === 1 ? 'tratteggio' : 'tratteggi'));
  var esclLin = c.esclusiLayer + c.esclusiTratto;
  if (esclLin) pezziNon.push(esclLin + ' ' + (esclLin === 1 ? 'linea di assi o quote' : 'linee di assi o quote'));
  if (c.altro) pezziNon.push(c.altro + (c.altro === 1 ? ' altro elemento' : ' altri elementi') + (c.altriTipi && Object.keys(c.altriTipi).length ? ' (' + elencoTipi(c.altriTipi) + ')' : ''));
  if (pezziNon.length) v('att', 'nontaglio', 'Elementi che non vanno al taglio', pezziNon.join(', ') + '. Nel file pulito non ci sono.');
  else v('ok', 'nontaglio', 'Solo linee di taglio', 'Niente quote, testi, cartigli o tratteggi.');
  if (c.spenti) v('att', 'spenti', c.spenti === 1 ? '1 elemento su layer spenti o congelati' : c.spenti + ' elementi su layer spenti o congelati', 'Layer ' + Object.keys(c.layerSpenti || {}).join(', ') + ': non li taglio. Se servono, accendi il layer in AutoCAD e salva di nuovo.');
  if (c.carta) v('att', 'carta', c.carta === 1 ? '1 elemento nello spazio carta' : c.carta + ' elementi nello spazio carta', 'È la tavola da stampare (cornice, viste): non la taglio. Taglio solo quello che è nel modello.');
  if (c.esplosi) v('att', 'blocchi', c.esplosi === 1 ? '1 blocco aperto' : c.esplosi + ' blocchi aperti', 'Il disegno era dentro un blocco: le linee le ho prese lo stesso.');
  if (c.blocchiTesto) v('att', 'blocchiTesto', c.blocchiTesto === 1 ? '1 blocco con dentro un testo' : c.blocchiTesto + ' blocchi con dentro dei testi', 'Ho tenuto le linee di taglio e tolto solo i testi. Guarda il disegno: se è un cartiglio, cancellalo in AutoCAD.');
  if (c.larghe) v('att', 'larghe', c.larghe === 1 ? '1 polilinea con larghezza' : c.larghe + ' polilinee con larghezza', 'Il laser taglia solo la linea in mezzo, non la larghezza disegnata.');
  /* fori piccoli */
  var piccoli = [];
  A.pezzi.forEach(function (p) {
    p.fori.forEach(function (f) {
      var i = f.info, m = i.tipo === 'tondo' ? i.d : i.tipo === 'asola' ? i.larghezza : Math.min(i.l, i.h);
      if (soglia > 0 && m < soglia - 1e-9) piccoli.push({ f: f, m: m, i: i });
    });
  });
  if (!sp) v('att', 'fori', 'Fori: manca lo spessore', 'Scrivi lo spessore al passo 3 e controllo se i fori sono troppo piccoli.');
  else if (piccoli.length) {
    var t = piccoli.slice(0, 3).map(function (x) { return x.i.tipo === 'tondo' ? 'Ø ' + fmt(x.m) : x.i.tipo === 'asola' ? 'asola larga ' + fmt(x.m) : 'foro di ' + fmt(x.m); }).join(', ');
    v('att', 'fori', piccoli.length === 1 ? '1 foro troppo piccolo' : piccoli.length + ' fori troppo piccoli', t + (piccoli.length > 3 ? '…' : '') + ' mm: sotto ' + fmt(soglia) + ' mm il laser rischia di non farlo bene.');
  } else v('ok', 'fori', 'Fori non troppo piccoli', 'Tutti i fori e le asole sono almeno ' + fmt(soglia) + ' mm.');
  /* unità e misure */
  var nomiU = NOMI_UNITA;
  var u = A.insunits;
  var conv = opz.convertito || (A.fattore && A.fattore !== 1);
  if (conv) v('att', 'unita', (A.fattore || 25.4) === 25.4 ? 'Misure convertite da pollici' : 'Misure convertite in mm', 'Ho moltiplicato tutto per ' + fmt(A.fattore || 25.4, 1) + ': ora sono millimetri.');
  else if (u === 4) v('ok', 'unita', 'Unità: millimetri', 'Il file dice millimetri.');
  else if (u === 1 || u === 2) v('err', 'unita', 'Il file dice ' + nomiU[u], 'Se le misure sono già in mm va bene così. Se sono davvero ' + nomiU[u] + ', premi «Converti in mm».');
  else if (u === 5 || u === 6) v('att', 'unita', 'Il file dice ' + nomiU[u], 'Le misure le leggo come millimetri. Se sono davvero ' + nomiU[u] + ', premi «Converti in mm».');
  else if ((u == null || u === 0) && A.misura === 0) v('att', 'unita', 'Il file è impostato in pollici', 'Le unità non sono scritte e il file usa le misure americane. Se sono pollici, premi «Converti in mm».');
  else if (u == null || u === 0) v('att', 'unita', 'Unità non scritte nel file', 'Le misure le leggo come millimetri: controlla l\'ingombro qui sotto.');
  else v('att', 'unita', 'Il file dice ' + (nomiU[u] || 'unità strane'), 'Le misure le leggo come millimetri: controlla l\'ingombro qui sotto.');
  var mx = Math.max(A.L, A.H);
  if (!(mx > 0)) v('err', 'ingombro', 'Nessuna linea da tagliare', 'Nel file non ho trovato contorni da tagliare.');
  else if (mx < 3 || mx > 4000) v('att', 'ingombro', 'Ingombro ' + fmt(A.L, 1) + ' × ' + fmt(A.H, 1) + ' mm', (mx < 3 ? 'Pezzo minuscolo' : 'Pezzo enorme') + ': controlla la scala: mm o pollici? Forse il disegno non è a grandezza vera.');
  else v('ok', 'ingombro', 'Ingombro ' + fmt(A.L, 1) + ' × ' + fmt(A.H, 1) + ' mm', 'Larghezza per altezza del pezzo.');
  /* spline, ellissi e cerchi deformati */
  var nCurve = c.spline + c.ellissi + (c.approssimate || 0);
  if (nCurve) v('att', 'curve', nCurve + ' ' + (nCurve === 1 ? 'curva fatta a tratti' : 'curve fatte a tratti') + ' (spline, ellissi o cerchi deformati)', 'Molti laser non le leggono: nel file pulito le trasformo in tratti precisi a 0,01 mm. Controlla che il pezzo sia giusto.');
  else v('ok', 'curve', 'Nessuna spline o ellisse', 'Solo linee, archi e cerchi: li legge ogni laser.');
  /* conteggio */
  var nf = A.pezzi.reduce(function (s, p) { return s + p.fori.length; }, 0);
  v(A.pezzi.length ? 'ok' : 'err', 'conta', A.pezzi.length + ' ' + (A.pezzi.length === 1 ? 'contorno esterno' : 'contorni esterni') + ' e ' + nf + ' ' + (nf === 1 ? 'foro' : 'fori'),
    A.pezzi.length > 1 ? 'Nel disegno ci sono ' + A.pezzi.length + ' pezzi separati.' : A.pezzi.length ? 'Un pezzo solo.' : 'Nessun contorno chiuso.');
  if (A.pieghe.length) v('ok', 'pieghe', A.pieghe.length === 1 ? '1 linea di piega' : A.pieghe.length + ' linee di piega', 'Nel file pulito restano sul layer PIEGA, non si tagliano.');
  return { voci: out, piccoli: piccoli };
}

/* ---------------- Scrittura DXF (R12 ASCII, il più compatibile) ---------------- */
function n6(x) { var s = (Math.round(x * 1e6) / 1e6).toFixed(6).replace(/\.?0+$/, ''); if (s === '-0' || s === '') s = '0'; return s.indexOf('.') === -1 ? s + '.0' : s; }
function dxfTesto(s) {
  return String(s).replace(/Ø/g, '%%c').replace(/°/g, '%%d').replace(/×/g, 'x').replace(/±/g, '%%p').replace(/[–—]/g, '-').replace(/[àá]/g, 'a').replace(/[èé]/g, 'e').replace(/[ìí]/g, 'i').replace(/[òó]/g, 'o').replace(/[ùú]/g, 'u').replace(/[^\x20-\x7E]/g, '');
}
function ScrittoreDxf() { this.r = []; }
ScrittoreDxf.prototype.g = function (c, v) { this.r.push(String(c).padStart(3, ' '), String(v)); };
ScrittoreDxf.prototype.linea = function (a, b, lay) { this.g(0, 'LINE'); this.g(8, lay); this.g(10, n6(a[0])); this.g(20, n6(a[1])); this.g(30, '0.0'); this.g(11, n6(b[0])); this.g(21, n6(b[1])); this.g(31, '0.0'); };
ScrittoreDxf.prototype.cerchio = function (c, r, lay) { this.g(0, 'CIRCLE'); this.g(8, lay); this.g(10, n6(c[0])); this.g(20, n6(c[1])); this.g(30, '0.0'); this.g(40, n6(r)); };
ScrittoreDxf.prototype.arco = function (c, r, a0, a1, lay) { this.g(0, 'ARC'); this.g(8, lay); this.g(10, n6(c[0])); this.g(20, n6(c[1])); this.g(30, '0.0'); this.g(40, n6(r)); this.g(50, n6(norm360(a0))); this.g(51, n6(norm360(a1))); };
ScrittoreDxf.prototype.testo = function (p, h, s, rot, centro) {
  this.g(0, 'TEXT'); this.g(8, 'QUOTE'); this.g(10, n6(p[0])); this.g(20, n6(p[1])); this.g(30, '0.0'); this.g(40, n6(h)); this.g(1, dxfTesto(s));
  if (rot) this.g(50, n6(rot));
  if (centro) { this.g(72, 1); this.g(11, n6(p[0])); this.g(21, n6(p[1])); this.g(31, '0.0'); }
};
ScrittoreDxf.prototype.freccia = function (punta, dir, l, lay) {
  var n = [-dir[1], dir[0]], w = l * 0.18;
  var b = [punta[0] - dir[0] * l, punta[1] - dir[1] * l];
  this.g(0, 'SOLID'); this.g(8, lay);
  this.g(10, n6(punta[0])); this.g(20, n6(punta[1])); this.g(30, '0.0');
  this.g(11, n6(b[0] + n[0] * w)); this.g(21, n6(b[1] + n[1] * w)); this.g(31, '0.0');
  this.g(12, n6(b[0] - n[0] * w)); this.g(22, n6(b[1] - n[1] * w)); this.g(32, '0.0');
  this.g(13, n6(b[0] - n[0] * w)); this.g(23, n6(b[1] - n[1] * w)); this.g(33, '0.0');
};
ScrittoreDxf.prototype.bordo = function (e, lay) {
  if (e.t === 'L') this.linea(e.a, e.b, lay);
  else if (e.t === 'C') this.cerchio(e.c, e.r, lay);
  else {
    var g0 = gradi(Math.atan2(e.p0[1] - e.c[1], e.p0[0] - e.c[0])), g1 = gradi(Math.atan2(e.p1[1] - e.c[1], e.p1[0] - e.c[0]));
    if (e.ccw) this.arco(e.c, e.r, g0, g1, lay); else this.arco(e.c, e.r, g1, g0, lay);
  }
};
ScrittoreDxf.prototype.chiudi = function (box, layers, opz) {
  var t = new ScrittoreDxf();
  t.g(0, 'SECTION'); t.g(2, 'HEADER');
  t.g(9, '$ACADVER'); t.g(1, 'AC1009');
  t.g(9, '$INSBASE'); t.g(10, '0.0'); t.g(20, '0.0'); t.g(30, '0.0');
  t.g(9, '$EXTMIN'); t.g(10, n6(box[0])); t.g(20, n6(box[1])); t.g(30, '0.0');
  t.g(9, '$EXTMAX'); t.g(10, n6(box[2])); t.g(20, n6(box[3])); t.g(30, '0.0');
  if (opz && opz.mm) { t.g(9, '$INSUNITS'); t.g(70, 4); }
  t.g(9, '$LUNITS'); t.g(70, 2);
  t.g(9, '$LUPREC'); t.g(70, 4);
  t.g(0, 'ENDSEC');
  t.g(0, 'SECTION'); t.g(2, 'TABLES');
  t.g(0, 'TABLE'); t.g(2, 'LTYPE'); t.g(70, 1);
  t.g(0, 'LTYPE'); t.g(2, 'CONTINUOUS'); t.g(70, 0); t.g(3, 'Solid line'); t.g(72, 65); t.g(73, 0); t.g(40, '0.0');
  t.g(0, 'ENDTAB');
  t.g(0, 'TABLE'); t.g(2, 'LAYER'); t.g(70, layers.length + 1);
  t.g(0, 'LAYER'); t.g(2, '0'); t.g(70, 0); t.g(62, 7); t.g(6, 'CONTINUOUS');
  layers.forEach(function (l) { t.g(0, 'LAYER'); t.g(2, l[0]); t.g(70, 0); t.g(62, l[1]); t.g(6, 'CONTINUOUS'); });
  t.g(0, 'ENDTAB');
  t.g(0, 'ENDSEC');
  t.g(0, 'SECTION'); t.g(2, 'ENTITIES');
  var out = t.r.concat(this.r);
  out.push('  0', 'ENDSEC', '  0', 'EOF');
  return out.join('\r\n') + '\r\n';
};

/* Bordi di taglio puliti: fori prima, poi contorni esterni, poi gli aperti */
function bordiTaglio(A) {
  var out = [];
  A.pezzi.forEach(function (p) { p.fori.forEach(function (f) { if (!f.aperto) out.push(f.bs); }); });
  A.pezzi.forEach(function (p) { if (!p.esterno.aperto) out.push(p.esterno.bs); });
  A.aperti.forEach(function (a) {
    out.push(a.lati.map(function (l) {
      var p = l.p;
      if (p.t === 'L') return { t: 'L', a: p.a, b: p.b };
      return { t: 'A', c: p.c, r: p.r, p0: arcoInizio(p), p1: arcoFine(p), ccw: true };
    }));
  });
  return out;
}
function dxfLaser(A) {
  var w = new ScrittoreDxf();
  bordiTaglio(A).forEach(function (bs) { bs.forEach(function (e) { w.bordo(e, 'TAGLIO'); }); });
  A.pieghe.forEach(function (p) { w.linea(p.a, p.b, 'PIEGA'); });
  var lay = [['TAGLIO', 7]];
  if (A.pieghe.length) lay.push(['PIEGA', 3]);
  return w.chiudi(A.box, lay);
}

/* ---------------- Quote (le stesse nell'anteprima e nel DXF quotato) ---------------- */
function quote(A, opz) {
  opz = opz || {};
  var b = A.box, L = A.L, H = A.H, mx = Math.max(L, H, 1);
  var ht = Math.min(30, Math.max(3, Math.round(mx / 28 * 2) / 2));
  var fr = ht * 1.1, off = ht * 3.2;
  var Q = { linee: [], frecce: [], testi: [], ht: ht, origine: [b[0], b[1]] };
  function quotaLineare(p1, p2, dirOff, dist0, testo) {
    /* p1,p2: punti misurati; dirOff: verso di spostamento (unitario) */
    var a = [p1[0] + dirOff[0] * dist0, p1[1] + dirOff[1] * dist0], c = [p2[0] + dirOff[0] * dist0, p2[1] + dirOff[1] * dist0];
    var gap = ht * 0.5, ext = ht * 0.6;
    Q.linee.push([[p1[0] + dirOff[0] * gap, p1[1] + dirOff[1] * gap], [a[0] + dirOff[0] * ext, a[1] + dirOff[1] * ext]]);
    Q.linee.push([[p2[0] + dirOff[0] * gap, p2[1] + dirOff[1] * gap], [c[0] + dirOff[0] * ext, c[1] + dirOff[1] * ext]]);
    Q.linee.push([a, c]);
    var d = [c[0] - a[0], c[1] - a[1]], l = Math.hypot(d[0], d[1]) || 1; d = [d[0] / l, d[1] / l];
    Q.frecce.push({ punta: a, dir: [-d[0], -d[1]], l: fr }, { punta: c, dir: d, l: fr });
    var rot = Math.abs(d[0]) < 0.5 ? 90 : 0;
    var m = [(a[0] + c[0]) / 2 + dirOff[0] * ht * 0.9, (a[1] + c[1]) / 2 + dirOff[1] * ht * 0.9];
    Q.testi.push({ p: m, h: ht, s: testo, rot: rot, centro: true });
  }
  if (L > 0) quotaLineare([b[0], b[1]], [b[2], b[1]], [0, -1], off, fmt(L, 2));
  if (H > 0) quotaLineare([b[0], b[1]], [b[0], b[3]], [-1, 0], off, fmt(H, 2));
  /* origine */
  var o = [b[0], b[1]], cm = ht * 0.8;
  Q.linee.push([[o[0] - cm, o[1]], [o[0] + cm, o[1]]], [[o[0], o[1] - cm], [o[0], o[1] + cm]]);
  /* fori */
  var nf = 0;
  A.pezzi.forEach(function (p) {
    p.fori.forEach(function (f) {
      var i = f.info, c = i.c; nf++;
      var x = fmt(c[0] - b[0], 2), y = fmt(c[1] - b[1], 2);
      var rr = i.tipo === 'tondo' ? i.d / 2 : i.tipo === 'asola' ? i.larghezza / 2 : Math.max(i.l, i.h) / 2;
      var k = Math.max(ht * 0.6, rr * 0.35);
      Q.linee.push([[c[0] - k, c[1]], [c[0] + k, c[1]]], [[c[0], c[1] - k], [c[0], c[1] + k]]);
      var testo = i.tipo === 'tondo' ? 'Ø' + fmt(i.d, 2) : i.tipo === 'asola' ? 'Asola ' + fmt(i.larghezza, 2) + '×' + fmt(i.lunghezza, 2) : 'Foro ' + fmt(i.l, 2) + '×' + fmt(i.h, 2);
      var dir = [Math.SQRT1_2, Math.SQRT1_2];
      var p0 = [c[0] + dir[0] * rr, c[1] + dir[1] * rr], p1 = [c[0] + dir[0] * (rr + ht * 1.6), c[1] + dir[1] * (rr + ht * 1.6)];
      var p2 = [p1[0] + ht * 0.6, p1[1]];
      Q.linee.push([p0, p1], [p1, p2]);
      Q.frecce.push({ punta: p0, dir: [-dir[0], -dir[1]], l: fr * 0.8 });
      Q.testi.push({ p: [p2[0] + ht * 0.3, p2[1] + ht * 0.15], h: ht * 0.85, s: testo, rot: 0, centro: false, foro: true });
      var sec = 'X ' + x + '  Y ' + y;
      if (opz.extra && opz.extra.etichetteFori) opz.extra.etichetteFori.some(function (e) { if (Math.abs(e.c[0] - c[0]) < 1e-3 && Math.abs(e.c[1] - c[1]) < 1e-3) { sec = e.s; return true; } return false; });
      Q.testi.push({ p: [p2[0] + ht * 0.3, p2[1] - ht * 1.1], h: ht * 0.7, s: sec, rot: 0, centro: false, foro: true });
    });
  });
  /* pieghe */
  (opz.pieghe || []).forEach(function (pg, i) {
    var m = [(pg.a[0] + pg.b[0]) / 2, (pg.a[1] + pg.b[1]) / 2];
    if (opz.extra && opz.extra.lati) m = [m[0], b[3] - ht * 1.6];  /* pezzo veloce: in alto, lontano dalle quote dei fori */
    Q.testi.push({ p: [m[0] + ht * 0.4, m[1] + ht * 0.4], h: ht * 0.8, s: 'Piega ' + (i + 1) + ': ' + fmt(pg.angolo, 1) + '° ' + (pg.verso === 'giu' ? 'giù' : 'su') + ' R' + fmt(pg.raggio, 2), rot: 0, centro: false });
  });
  /* lati della staffa (pezzo veloce): misure esterne scritte sopra il pezzo */
  if (opz.extra && opz.extra.lati) opz.extra.lati.forEach(function (l) { Q.testi.push({ p: [b[0] + (l.x0 + l.x1) / 2, b[3] + ht * 1.4], h: ht, s: l.s, rot: 0, centro: true, lato: true }); });
  /* note in basso */
  var note = [];
  if (opz.spessore) note.push('Sp. ' + fmt(opz.spessore, 2) + ' mm');
  if (opz.materiale) note.push(opz.materiale);
  note.push('Quote in mm');
  note.push('X e Y dall\'angolo in basso a sinistra');
  Q.testi.push({ p: [b[0], b[1] - off - ht * 3.2], h: ht, s: note.join(' - '), rot: 0, centro: false, nota: true });
  var nx = opz.extra && opz.extra.note ? opz.extra.note : [];
  nx.forEach(function (s, i) { Q.testi.push({ p: [b[0], b[1] - off - ht * 3.2 - ht * 1.7 * (i + 1)], h: ht, s: s, rot: 0, centro: false, nota: true }); });
  Q.box = [b[0] - off - ht * 3, b[1] - off - ht * 5 - ht * 1.7 * nx.length, b[2] + ht * 16, b[3] + ht * 4];
  Q.nFori = nf;
  return Q;
}
function dxfQuotato(A, opz) {
  var w = new ScrittoreDxf();
  bordiTaglio(A).forEach(function (bs) { bs.forEach(function (e) { w.bordo(e, 'TAGLIO'); }); });
  A.pieghe.forEach(function (p) { w.linea(p.a, p.b, 'PIEGA'); });
  var Q = quote(A, opz);
  Q.linee.forEach(function (l) { w.linea(l[0], l[1], 'QUOTE'); });
  Q.frecce.forEach(function (f) { w.freccia(f.punta, f.dir, f.l, 'QUOTE'); });
  Q.testi.forEach(function (t) { w.testo(t.p, t.h, t.s, t.rot, t.centro); });
  var lay = [['TAGLIO', 7]];
  if (A.pieghe.length) lay.push(['PIEGA', 3]);
  lay.push(['QUOTE', 1]);
  return w.chiudi(Q.box, lay);
}

/* ---------------- Solido: pezzo piano e pieghe ---------------- */
/* Prisma: { O, X, Y, Z (vettori 3D), h (altezza lungo Z), anelli: [bordi 2D] } (esterno antiorario, fori orari) */
function v3(a, b, c) { return [a, b, c]; }
function somma(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
function per(a, k) { return [a[0] * k, a[1] * k, a[2] * k]; }
function vett(a, b) { return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]; }
function scal(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
/* trasformazioni rigide 3D: {R: 3x3 righe, t} */
var T_ID = { R: [[1, 0, 0], [0, 1, 0], [0, 0, 1]], t: [0, 0, 0] };
function tApp(T, p) { return [scal(T.R[0], p) + T.t[0], scal(T.R[1], p) + T.t[1], scal(T.R[2], p) + T.t[2]]; }
function tRuota(T, v) { return [scal(T.R[0], v), scal(T.R[1], v), scal(T.R[2], v)]; }
function tComp(A, B) { /* A dopo B */
  var R = [0, 1, 2].map(function (i) { return [0, 1, 2].map(function (j) { return A.R[i][0] * B.R[0][j] + A.R[i][1] * B.R[1][j] + A.R[i][2] * B.R[2][j]; }); });
  return { R: R, t: tApp(A, B.t) };
}
function tRot(asse, ang, punto) {
  var x = asse[0], y = asse[1], z = asse[2], c = Math.cos(ang), s = Math.sin(ang), C = 1 - c;
  var R = [[c + x * x * C, x * y * C - z * s, x * z * C + y * s], [y * x * C + z * s, c + y * y * C, y * z * C - x * s], [z * x * C - y * s, z * y * C + x * s, c + z * z * C]];
  var T = { R: R, t: [0, 0, 0] };
  var rp = tApp(T, punto);
  T.t = [punto[0] - rp[0], punto[1] - rp[1], punto[2] - rp[2]];
  return T;
}
function tTrasla(v) { return { R: T_ID.R, t: v }; }
function prismaDi(T, anelli, h) {
  return { O: tApp(T, [0, 0, 0]), X: tRuota(T, [1, 0, 0]), Y: tRuota(T, [0, 1, 0]), Z: tRuota(T, [0, 0, 1]), h: h, anelli: anelli };
}

/* intervalli di una linea infinita dentro un poligono: parametri v lungo d dal punto P */
function intervalliLinea(P, d, pol) {
  var n = [-d[1], d[0]], vs = [];
  for (var i = 0, j = pol.length - 1; i < pol.length; j = i++) {
    var a = pol[j], b = pol[i];
    var ua = (a[0] - P[0]) * n[0] + (a[1] - P[1]) * n[1], ub = (b[0] - P[0]) * n[0] + (b[1] - P[1]) * n[1];
    if ((ua > 0) !== (ub > 0)) {
      var t = ua / (ua - ub);
      var q = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
      vs.push((q[0] - P[0]) * d[0] + (q[1] - P[1]) * d[1]);
    }
  }
  vs.sort(function (x, y) { return x - y; });
  var out = [];
  for (var k = 0; k + 1 < vs.length; k += 2) out.push([vs[k], vs[k + 1]]);
  return out;
}
function uDi(p, P, n) { return (p[0] - P[0]) * n[0] + (p[1] - P[1]) * n[1]; }
function rangeU(e, P, n) {
  if (e.t === 'L') { var a = uDi(e.a, P, n), b = uDi(e.b, P, n); return [Math.min(a, b), Math.max(a, b)]; }
  var pts = puntiBordi([e], 2), us = pts.map(function (p) { return uDi(p, P, n); });
  if (e.t === 'A' || e.t === 'C') {
    var uc = uDi(e.c, P, n);
    var an = gradi(Math.atan2(n[1], n[0]));
    var full = e.t === 'C';
    var arco = full ? null : { c: e.c, r: e.r, a0: gradi(Math.atan2((e.ccw ? e.p0 : e.p1)[1] - e.c[1], (e.ccw ? e.p0 : e.p1)[0] - e.c[0])), a1: gradi(Math.atan2((e.ccw ? e.p1 : e.p0)[1] - e.c[1], (e.ccw ? e.p1 : e.p0)[0] - e.c[0])) };
    if (full || angDentroArco(arco, an)) us.push(uc + e.r);
    if (full || angDentroArco(arco, an + 180)) us.push(uc - e.r);
  }
  return [Math.min.apply(null, us), Math.max.apply(null, us)];
}

/* taglia un anello (solo linee attraversano la retta) tenendo s*(u - c) <= 0 */
function tagliaAnello(bs, P, n, c, s) {
  function f(p) { return s * (uDi(p, P, n) - c); }
  var pezzi = [], incroci = [];
  /* spezzo i lati che attraversano */
  var lati = [];
  bs.forEach(function (e) {
    if (e.t === 'L') {
      var fa = f(e.a), fb = f(e.b);
      if ((fa < -1e-9 && fb > 1e-9) || (fa > 1e-9 && fb < -1e-9)) {
        var t = fa / (fa - fb), q = [e.a[0] + (e.b[0] - e.a[0]) * t, e.a[1] + (e.b[1] - e.a[1]) * t];
        lati.push({ t: 'L', a: e.a, b: q }, { t: 'L', a: q, b: e.b });
      } else lati.push(e);
    } else lati.push(e);
  });
  function dentroL(e) { var pts = e.t === 'L' ? [e.a, e.b] : puntiBordi([e], 5); var m = 0; pts.forEach(function (p) { m = Math.max(m, f(p)); }); return m <= 1e-7; }
  var flag = lati.map(dentroL);
  if (flag.every(Boolean)) return [bs];
  if (!flag.some(Boolean)) return [];
  /* catene dentro */
  var k0 = flag.indexOf(false);
  var catene = [], cur = null;
  for (var i = 1; i <= lati.length; i++) {
    var k = (k0 + i) % lati.length;
    if (flag[k]) { if (!cur) { cur = []; catene.push(cur); } cur.push(lati[k]); }
    else cur = null;
  }
  var d = [n[1], -n[0]];
  function vDi(p) { return (p[0] - P[0]) * d[0] + (p[1] - P[1]) * d[1]; }
  catene.forEach(function (ch, idx) {
    var a = inizioBordo(ch[0]), e = ch[ch.length - 1], b = e.t === 'L' ? e.b : e.p1;
    incroci.push({ v: vDi(a), ch: idx, tipo: 'in', p: a }, { v: vDi(b), ch: idx, tipo: 'out', p: b });
  });
  incroci.sort(function (x, y) { return x.v - y.v; });
  var partner = {};
  for (var j = 0; j + 1 < incroci.length; j += 2) { partner[j] = j + 1; partner[j + 1] = j; }
  var usate = new Set();
  catene.forEach(function (_, ci) {
    if (usate.has(ci)) return;
    var anello = [], c2 = ci, giri = 0;
    while (!usate.has(c2) && giri < 1000) {
      giri++;
      usate.add(c2);
      anello = anello.concat(catene[c2]);
      var iOut = incroci.findIndex(function (x) { return x.ch === c2 && x.tipo === 'out'; });
      var iIn = partner[iOut];
      if (iIn == null) break;
      anello.push({ t: 'L', a: incroci[iOut].p, b: incroci[iIn].p, taglio: true });
      c2 = incroci[iIn].ch;
    }
    pezzi.push(anello.filter(function (e) { return e.t !== 'L' || dist(e.a, e.b) > 1e-9; }));
  });
  return pezzi;
}

/* Costruisce il solido. pieghe: [{a,b,angolo,verso,raggio}] ; ritorna {prismi, avvisi, piegato} */
function solido(A, opz) {
  var t = opz.spessore, K = opz.k != null ? opz.k : 0.44, avvisi = [];
  var piani = A.pezzi.map(function (p) { return prismaDi(T_ID, [p.esterno.bs].concat(p.fori.map(function (f) { return f.bs; })), t); });
  var pieghe = (opz.pieghe || []).filter(function (p) { return p.angolo && Math.abs(p.angolo) > 0.01; });
  if (!pieghe.length) return { prismi: piani, corpi: piani.map(function (p) { return [p]; }), avvisi: avvisi, piegato: false };
  function piano(msg) { avvisi.push(msg); return { prismi: piani, corpi: piani.map(function (p) { return [p]; }), avvisi: avvisi, piegato: false }; }
  if (A.pezzi.length !== 1) return piano('Le pieghe in 3D le faccio solo con un pezzo per disegno: ti mostro il pezzo piano.');
  if (pieghe.length > 8) return piano('Troppe pieghe per il 3D: ti mostro il pezzo piano.');
  var pz = A.pezzi[0], est = pz.esterno;
  var info = pieghe.map(function (pg, i) {
    var d = [pg.b[0] - pg.a[0], pg.b[1] - pg.a[1]], l = Math.hypot(d[0], d[1]); d = [d[0] / l, d[1] / l];
    var n = [-d[1], d[0]], th = rad(Math.min(179, Math.max(0.5, Math.abs(pg.angolo))));
    var r = pg.raggio > 0 ? pg.raggio : t;
    var BA = th * (r + K * t);
    return { i: i, P: pg.a, d: d, n: n, th: th, r: r, BA: BA, su: pg.verso !== 'giu', l: l, iv: intervalliLinea(pg.a, d, est.pol) };
  });
  for (var q = 0; q < info.length; q++) {
    var B = info[q], nome = 'La piega ' + (q + 1);
    if (!B.iv.length) return piano(nome + ' è fuori dal pezzo: ti mostro il pezzo piano.');
    /* la linea deve attraversare tutto il pezzo */
    var s0 = 0, s1 = B.l;
    for (var k = 0; k < B.iv.length; k++) if (B.iv[k][0] < s0 - 0.5 || B.iv[k][1] > s1 + 0.5) return piano(nome + ' non attraversa tutto il pezzo: per ora il 3D lo faccio piano.');
    var hb = B.BA / 2;
    for (var e = 0; e < est.bs.length; e++) {
      var ed = est.bs[e], ru = rangeU(ed, B.P, B.n);
      if (ru[1] <= -hb + 1e-6 || ru[0] >= hb - 1e-6) continue;
      if (ed.t !== 'L') return piano('Vicino alla ' + nome.toLowerCase().replace('la ', '') + ' c\'è una curva: per ora il 3D lo faccio piano.');
      var dir = [ed.b[0] - ed.a[0], ed.b[1] - ed.a[1]], ld = Math.hypot(dir[0], dir[1]);
      if (Math.abs((dir[0] * B.d[0] + dir[1] * B.d[1]) / ld) > 1e-3 || ru[0] > -hb + 1e-6 || ru[1] < hb - 1e-6) return piano('Vicino alla piega ' + (q + 1) + ' il bordo non è dritto e a squadra: per ora il 3D lo faccio piano.');
    }
    for (var fi = 0; fi < pz.fori.length; fi++) {
      var mn = Infinity, mxx = -Infinity;
      pz.fori[fi].bs.forEach(function (ed2) { var r2 = rangeU(ed2, B.P, B.n); mn = Math.min(mn, r2[0]); mxx = Math.max(mxx, r2[1]); });
      if (!(mxx <= -hb + 1e-6 || mn >= hb - 1e-6)) return piano('Un foro è troppo vicino alla piega ' + (q + 1) + ': per ora il 3D lo faccio piano.');
    }
    for (var q2 = 0; q2 < q; q2++) {
      var C = info[q2], cr = B.d[0] * C.d[1] - B.d[1] * C.d[0];
      if (Math.abs(cr) < 1e-6) { if (Math.abs(uDi(C.P, B.P, B.n)) < (B.BA + C.BA) / 2 + 1e-6) return piano('Le pieghe ' + (q2 + 1) + ' e ' + (q + 1) + ' sono troppo vicine: per ora il 3D lo faccio piano.'); }
      else {
        var tt = ((C.P[0] - B.P[0]) * C.d[1] - (C.P[1] - B.P[1]) * C.d[0]) / cr;
        var X = [B.P[0] + B.d[0] * tt, B.P[1] + B.d[1] * tt];
        if (dentro(X, est.pol)) return piano('Le pieghe ' + (q2 + 1) + ' e ' + (q + 1) + ' si incrociano: per ora il 3D lo faccio piano.');
      }
    }
  }
  /* divido il contorno esterno in falde */
  var falde = [est.bs];
  info.forEach(function (B) {
    var nuove = [];
    falde.forEach(function (bs) {
      tagliaAnello(bs, B.P, B.n, -B.BA / 2, 1).forEach(function (x) { nuove.push(x); });
      tagliaAnello(bs, B.P, B.n, B.BA / 2, -1).forEach(function (x) { nuove.push(x); });
    });
    falde = nuove;
  });
  falde = falde.map(function (bs) { var pol = puntiBordi(bs, 3); return { bs: bs, pol: pol, area: Math.abs(area(pol)), fori: [], T: null }; }).filter(function (f) { return f.area > 1e-6; });
  pz.fori.forEach(function (f) {
    var p = f.pol[0];
    var fa = falde.filter(function (x) { return dentro(p, x.pol); })[0];
    if (fa) fa.fori.push(f.bs);
  });
  function faldaIn(p) { for (var i = 0; i < falde.length; i++) if (dentro(p, falde[i].pol)) return i; return -1; }
  var strisce = [];
  info.forEach(function (B) {
    B.iv.forEach(function (iv) {
      var vm = (iv[0] + iv[1]) / 2, base = [B.P[0] + B.d[0] * vm, B.P[1] + B.d[1] * vm], dlt = Math.min(0.05, B.BA / 4 + 0.01);
      var fm = faldaIn([base[0] - B.n[0] * (B.BA / 2 + dlt), base[1] - B.n[1] * (B.BA / 2 + dlt)]);
      var fp = faldaIn([base[0] + B.n[0] * (B.BA / 2 + dlt), base[1] + B.n[1] * (B.BA / 2 + dlt)]);
      strisce.push({ B: B, iv: iv, fm: fm, fp: fp });
    });
  });
  if (strisce.some(function (s) { return s.fm < 0 || s.fp < 0; })) return piano('Non riesco a capire come si piega il pezzo: ti mostro il pezzo piano.');
  var radice = 0;
  falde.forEach(function (f, i) { if (f.area > falde[radice].area) radice = i; });
  falde[radice].T = T_ID;
  var prismi = [], fatte = new Set(), giri = 0, cambia = true;
  while (cambia && giri < 100) {
    cambia = false; giri++;
    strisce.forEach(function (s, si) {
      if (fatte.has(si)) return;
      var vicino = falde[s.fm].T ? s.fm : falde[s.fp].T ? s.fp : -1;
      if (vicino < 0) return;
      var lontano = vicino === s.fm ? s.fp : s.fm;
      var B = s.B, nh = vicino === s.fm ? B.n : [-B.n[0], -B.n[1]];
      var N3 = [nh[0], nh[1], 0], Z3 = [0, 0, 1];
      var vm0 = s.iv[0], vm1 = s.iv[1];
      var B0 = [B.P[0] - nh[0] * B.BA / 2, B.P[1] - nh[1] * B.BA / 2, 0];
      var w = B.su ? vett(N3, Z3) : vett(Z3, N3);
      var Ax = somma(B0, B.su ? [0, 0, t + B.r] : [0, 0, -B.r]);
      var F = tComp(tRot(w, B.th, Ax), tTrasla(per(N3, -B.BA)));
      var Tv = falde[vicino].T, Tl = tComp(Tv, F);
      if (falde[lontano].T) {
        /* già messa: deve combaciare */
        var dd = 0; for (var a = 0; a < 3; a++) for (var bb = 0; bb < 3; bb++) dd = Math.max(dd, Math.abs(Tl.R[a][bb] - falde[lontano].T.R[a][bb]));
        dd = Math.max(dd, dist([Tl.t[0], Tl.t[1]], [falde[lontano].T.t[0], falde[lontano].T.t[1]]), Math.abs(Tl.t[2] - falde[lontano].T.t[2]));
        if (dd > 1e-6) { s.conflitto = true; }
      } else falde[lontano].T = Tl;
      /* striscia piegata: settore di corona, estruso lungo l'asse */
      var D3 = [B.d[0], B.d[1], 0];
      var Zl = vett(N3, Z3); /* = d oppure -d */
      var verso = scal(Zl, D3) > 0;
      var vStart = verso ? vm0 : vm1;
      var orig = somma(somma(B0, per(D3, vStart)), B.su ? [0, 0, t + B.r] : [0, 0, -B.r]);
      var Tl3 = { R: [[N3[0], Z3[0], Zl[0]], [N3[1], Z3[1], Zl[1]], [N3[2], Z3[2], Zl[2]]], t: orig };
      var ri = B.r, ro = B.r + t, g0, g1;
      if (B.su) { g0 = -90; g1 = -90 + gradi(B.th); } else { g0 = 90 - gradi(B.th); g1 = 90; }
      var c0 = [0, 0];
      var anello = [
        { t: 'L', a: puntoArco(c0, ri, g0), b: puntoArco(c0, ro, g0) },
        { t: 'A', c: c0, r: ro, p0: puntoArco(c0, ro, g0), p1: puntoArco(c0, ro, g1), ccw: true },
        { t: 'L', a: puntoArco(c0, ro, g1), b: puntoArco(c0, ri, g1) },
        { t: 'A', c: c0, r: ri, p0: puntoArco(c0, ri, g1), p1: puntoArco(c0, ri, g0), ccw: false }
      ];
      prismi.push(prismaDi(tComp(Tv, Tl3), [anello], vm1 - vm0));
      fatte.add(si); cambia = true;
    });
  }
  if (strisce.some(function (s) { return s.conflitto; })) return piano('Le pieghe non tornano tra loro: ti mostro il pezzo piano.');
  if (falde.some(function (f) { return !f.T; })) return piano('Una parte del pezzo non è collegata: ti mostro il pezzo piano.');
  falde.forEach(function (f) { prismi.unshift(prismaDi(f.T, [f.bs].concat(f.fori), t)); });
  return { prismi: prismi, corpi: [prismi], avvisi: avvisi, piegato: true, falde: falde.length };
}

/* ---------------- STEP AP214 ---------------- */
function stepNum(x) {
  if (Math.abs(x) < 1e-12) return '0.';
  var s = (Math.round(x * 1e9) / 1e9).toString();
  if (/e/i.test(s)) s = x.toExponential(9).replace(/\.?0+e/, '.E').replace('e', 'E');
  else if (s.indexOf('.') === -1) s += '.';
  return s;
}
function step(corpi, nome, opz) {
  var ap242 = !!(opz && opz.schema === 'ap242');
  /* corpi: [[prisma, ...], ...]: ogni gruppo diventa UN solido (le facce di contatto tra prismi si tolgono) */
  var righe = [], id = 0;
  function add(s) { id++; righe.push('#' + id + '=' + s + ';'); return '#' + id; }
  function pt(p) { return add('CARTESIAN_POINT(\'\',(' + p.map(stepNum).join(',') + '))'); }
  function dir(v) { var l = Math.hypot(v[0], v[1], v[2]); return add('DIRECTION(\'\',(' + v.map(function (x) { return stepNum(x / l); }).join(',') + '))'); }
  function ax(o, z, x) { return add('AXIS2_PLACEMENT_3D(\'\',' + pt(o) + ',' + dir(z) + ',' + dir(x) + ')'); }
  var appCtx = add(ap242 ? 'APPLICATION_CONTEXT(\'managed model based 3d engineering\')' : 'APPLICATION_CONTEXT(\'core data for automotive mechanical design processes\')');
  add(ap242 ? 'APPLICATION_PROTOCOL_DEFINITION(\'international standard\',\'ap242_managed_model_based_3d_engineering\',2011,' + appCtx + ')' : 'APPLICATION_PROTOCOL_DEFINITION(\'international standard\',\'automotive_design\',2000,' + appCtx + ')');
  var pc = add('PRODUCT_CONTEXT(\'\',' + appCtx + ',\'mechanical\')');
  var nm = String(nome || 'pezzo').replace(/[^A-Za-z0-9_ .-]/g, '_');
  var prod = add('PRODUCT(\'' + nm + '\',\'' + nm + '\',\'\',(' + pc + '))');
  add('PRODUCT_RELATED_PRODUCT_CATEGORY(\'part\',$,(' + prod + '))');
  var pdf = add('PRODUCT_DEFINITION_FORMATION(\'\',\'\',' + prod + ')');
  var pdc = add('PRODUCT_DEFINITION_CONTEXT(\'part definition\',' + appCtx + ',\'design\')');
  var pd = add('PRODUCT_DEFINITION(\'design\',\'\',' + pdf + ',' + pdc + ')');
  var pds = add('PRODUCT_DEFINITION_SHAPE(\'\',\'\',' + pd + ')');
  var lu = add('( LENGTH_UNIT() NAMED_UNIT(*) SI_UNIT(.MILLI.,.METRE.) )');
  var au = add('( NAMED_UNIT(*) PLANE_ANGLE_UNIT() SI_UNIT($,.RADIAN.) )');
  var su = add('( NAMED_UNIT(*) SI_UNIT($,.STERADIAN.) SOLID_ANGLE_UNIT() )');
  var unc = add('UNCERTAINTY_MEASURE_WITH_UNIT(LENGTH_MEASURE(1.E-05),' + lu + ',\'distance_accuracy_value\',\'confusion accuracy\')');
  var ctx = add('( GEOMETRIC_REPRESENTATION_CONTEXT(3) GLOBAL_UNCERTAINTY_ASSIGNED_CONTEXT((' + unc + ')) GLOBAL_UNIT_ASSIGNED_CONTEXT((' + lu + ',' + au + ',' + su + ')) REPRESENTATION_CONTEXT(\'Context #1\',\'3D Context with UNIT and UNCERTAINTY\') )');
  var solidi = [ax([0, 0, 0], [0, 0, 1], [1, 0, 0])];
  function chiave(p) { return p.map(function (x) { var r = Math.round(x * 1e5) / 1e5; return r === 0 ? 0 : r; }).join(','); }
  corpi.forEach(function (gruppo, gi) {
    var vertici = {}, spigoli = {}, facce = [];
    function V(p) { var k = chiave(p); if (!vertici[k]) vertici[k] = { k: k, p: p, id: null }; return vertici[k]; }
    function vid(v) { if (!v.id) v.id = add('VERTEX_POINT(\'\',' + pt(v.p) + ')'); return v.id; }
    function lato(a, b, curva, ccw) { return { a: a, b: b, c: curva, ccw: ccw }; }
    function oriented(l) {
      var k;
      if (l.c.k === 'L') k = 'L|' + [l.a.k, l.b.k].sort().join('|');
      else k = 'C|' + chiave(l.c.o) + '|' + stepNum(l.c.r) + '|' + [l.a.k, l.b.k].sort().join('|');
      var s = spigoli[k];
      if (!s) {
        var cur;
        if (l.c.k === 'L') {
          var dv = [l.b.p[0] - l.a.p[0], l.b.p[1] - l.a.p[1], l.b.p[2] - l.a.p[2]];
          cur = add('LINE(\'\',' + pt(l.a.p) + ',' + add('VECTOR(\'\',' + dir(dv) + ',' + stepNum(Math.hypot(dv[0], dv[1], dv[2])) + ')') + ')');
        } else cur = add('CIRCLE(\'\',' + ax(l.c.o, l.c.z, l.c.x) + ',' + stepNum(l.c.r) + ')');
        s = spigoli[k] = { a: l.a, b: l.b, ccw: l.ccw, id: add('EDGE_CURVE(\'\',' + vid(l.a) + ',' + vid(l.b) + ',' + cur + ',' + (l.c.k === 'L' || l.ccw ? '.T.' : '.F.') + ')') };
      }
      var stesso;
      if (l.c.k === 'C' && l.a === l.b) stesso = l.ccw === s.ccw;
      else stesso = l.a === s.a;
      return 'ORIENTED_EDGE(\'\',*,*,' + s.id + ',' + (stesso ? '.T.' : '.F.') + ')';
    }
    gruppo.forEach(function (P) {
      function W(p2, z) { return somma(somma(somma(P.O, per(P.X, p2[0])), per(P.Y, p2[1])), per(P.Z, z)); }
      function Wv(v2) { return somma(per(P.X, v2[0]), per(P.Y, v2[1])); }
      var topL = [], botL = [];
      P.anelli.forEach(function (bs0, ai) {
        var bs = bs0, n, punti;
        if (bs.length === 1 && bs[0].t === 'C') {
          var e = bs[0], s2 = [e.c[0] + e.r, e.c[1]], orario = ai > 0;
          var vb = V(W(s2, 0)), vt = V(W(s2, P.h));
          var cB = { k: 'C', o: W(e.c, 0), z: P.Z, x: P.X, r: e.r }, cT = { k: 'C', o: W(e.c, P.h), z: P.Z, x: P.X, r: e.r };
          var sem = { k: 'L' };
          facce.push({ sup: function () { return add('CYLINDRICAL_SURFACE(\'\',' + ax(W(e.c, 0), P.Z, P.X) + ',' + stepNum(e.r) + ')'); }, senso: !orario, piana: false,
            anelli: [{ est: true, lati: [lato(vb, vb, cB, !orario), lato(vb, vt, sem), lato(vt, vt, cT, orario), lato(vt, vb, sem)] }] });
          topL.push({ est: ai === 0, lati: [lato(vt, vt, cT, !orario)] });
          botL.push({ est: ai === 0, lati: [lato(vb, vb, cB, orario)] });
          return;
        }
        n = bs.length;
        var vb2 = [], vt2 = [];
        for (var i = 0; i < n; i++) { var p = inizioBordo(bs[i]); vb2.push(V(W(p, 0))); vt2.push(V(W(p, P.h))); }
        var latiT = [], latiB = [];
        for (var j = 0; j < n; j++) {
          var e2 = bs[j], jn = (j + 1) % n, cb, ctp;
          if (e2.t === 'L') { cb = { k: 'L' }; ctp = { k: 'L' }; }
          else { cb = { k: 'C', o: W(e2.c, 0), z: P.Z, x: P.X, r: e2.r }; ctp = { k: 'C', o: W(e2.c, P.h), z: P.Z, x: P.X, r: e2.r }; }
          var ccw = e2.t === 'L' ? true : e2.ccw;
          latiT.push(lato(vt2[j], vt2[jn], ctp, ccw));
          latiB.push(lato(vb2[jn], vb2[j], cb, !ccw));
          (function (e3, j3, jn3, cb3, ct3, ccw3) {
            var sup, senso = true, piana = e3.t === 'L';
            if (piana) {
              var dd = [e3.b[0] - e3.a[0], e3.b[1] - e3.a[1]];
              sup = function () { return add('PLANE(\'\',' + ax(W(e3.a, 0), Wv([dd[1], -dd[0]]), Wv(dd)) + ')'); };
            } else { sup = function () { return add('CYLINDRICAL_SURFACE(\'\',' + ax(W(e3.c, 0), P.Z, P.X) + ',' + stepNum(e3.r) + ')'); }; senso = !!e3.ccw; }
            facce.push({ sup: sup, senso: senso, piana: piana, anelli: [{ est: true, lati: [
              lato(vb2[j3], vb2[jn3], cb3, ccw3), lato(vb2[jn3], vt2[jn3], { k: 'L' }), lato(vt2[jn3], vt2[j3], ct3, !ccw3), lato(vt2[j3], vb2[j3], { k: 'L' })] }] });
          })(e2, j, jn, cb, ctp, ccw);
        }
        topL.push({ est: ai === 0, lati: latiT });
        botL.push({ est: ai === 0, lati: latiB.reverse() });
      });
      facce.push({ sup: function () { return add('PLANE(\'\',' + ax(W([0, 0], P.h), P.Z, P.X) + ')'); }, senso: true, piana: true, anelli: topL });
      facce.push({ sup: function () { return add('PLANE(\'\',' + ax(W([0, 0], 0), per(P.Z, -1), P.X) + ')'); }, senso: true, piana: true, anelli: botL });
    });
    /* facce di contatto: due facce piane con gli stessi vertici si annullano */
    var conto = {};
    facce.forEach(function (f) {
      if (!f.piana || f.anelli.length !== 1) return;
      f.k = f.anelli[0].lati.map(function (l) { return l.a.k; }).sort().join(';');
      conto[f.k] = (conto[f.k] || 0) + 1;
    });
    var ids = [];
    facce.forEach(function (f) {
      if (f.k && conto[f.k] > 1) return;
      var bounds = f.anelli.map(function (a) {
        var lp = add('EDGE_LOOP(\'\',(' + a.lati.map(function (l) { return add(oriented(l)); }).join(',') + '))');
        return add((a.est ? 'FACE_OUTER_BOUND' : 'FACE_BOUND') + '(\'\',' + lp + ',.T.)');
      });
      ids.push(add('ADVANCED_FACE(\'\',(' + bounds.join(',') + '),' + f.sup() + ',' + (f.senso ? '.T.' : '.F.') + ')'));
    });
    var shell = add('CLOSED_SHELL(\'\',(' + ids.join(',') + '))');
    solidi.push(add('MANIFOLD_SOLID_BREP(\'' + (corpi.length > 1 ? nm + ' ' + (gi + 1) : nm) + '\',' + shell + ')'));
  });
  var absr = add('ADVANCED_BREP_SHAPE_REPRESENTATION(\'\',(' + solidi.join(',') + '),' + ctx + ')');
  add('SHAPE_DEFINITION_REPRESENTATION(' + pds + ',' + absr + ')');
  var ora = new Date().toISOString().slice(0, 19);
  var testa = ['ISO-10303-21;', 'HEADER;', 'FILE_DESCRIPTION((\'Officina - pezzo in lamiera\'),\'2;1\');',
    'FILE_NAME(\'' + nm + '.step\',\'' + ora + '\',(\'\'),(\'\'),\'Officina\',\'Officina\',\'\');',
    (ap242 ? 'FILE_SCHEMA((\'AP242_MANAGED_MODEL_BASED_3D_ENGINEERING_MIM_LF { 1 0 10303 442 1 1 4 }\'));' : 'FILE_SCHEMA((\'AUTOMOTIVE_DESIGN { 1 0 10303 214 1 1 1 1 }\'));'), 'ENDSEC;', 'DATA;'];
  return testa.concat(righe, ['ENDSEC;', 'END-ISO-10303-21;']).join('\n') + '\n';
}


/* ---------------- IGES 5.3 (superfici) ----------------
   Non è un solido: ogni faccia è una superficie (pareti = superfici rigate tra due curve, facce di sopra e di sotto = piano 190 ritagliato
   con 144/142 con i fori come contorni interni). CATIA, SolidWorks, Inventor e Fusion lo aprono come superfici da cucire.
   Per avere il pezzo come SOLIDO usa lo STEP. */
function iges(corpi, nome) {
  var De = [], nm = String(nome || 'pezzo').replace(/[^A-Za-z0-9_ -]/g, '_');
  var SUB = '00010000', SUB2D = '00010500', IND = '00000000';
  function N(x) { var r = Math.round(x * 1e7) / 1e7; if (r === 0) r = 0; var t = r.toFixed(7).replace(/0+$/, ''); return t.charAt(t.length - 1) === '.' ? t + '0' : t; }
  function agg(tipo, par, o) { o = o || {}; De.push({ tipo: tipo, par: par, form: o.form || 0, mat: o.mat || 0, stato: o.stato || IND }); return De.length * 2 - 1; }
  function punto(p, st) { return agg(116, [N(p[0]), N(p[1]), N(p[2]), 0], { stato: st || SUB }); }
  function dire(v) { return agg(123, [N(v[0]), N(v[1]), N(v[2])], { stato: SUB }); }
  function matrice(P) { return agg(124, [N(P.X[0]), N(P.Y[0]), N(P.Z[0]), N(P.O[0]), N(P.X[1]), N(P.Y[1]), N(P.Z[1]), N(P.O[1]), N(P.X[2]), N(P.Y[2]), N(P.Z[2]), N(P.O[2])], { stato: SUB }); }
  function linea(a, b, st) { return agg(110, [N(a[0]), N(a[1]), N(a[2]), N(b[0]), N(b[1]), N(b[2])], { stato: st || SUB }); }
  function arco(z, c, p, q, mat, st) { return agg(100, [N(z), N(c[0]), N(c[1]), N(p[0]), N(p[1]), N(q[0]), N(q[1])], { mat: mat || 0, stato: st || SUB }); }
  function composta(lista, st) { return agg(102, [lista.length].concat(lista), { stato: st || SUB }); }
  function chiave(p) { return p.map(function (x) { var r = Math.round(x * 1e5) / 1e5; return r === 0 ? 0 : r; }).join(','); }
  function rovescia(bs) { return bs.slice().reverse().map(function (e) { if (e.t === 'L') return { t: 'L', a: e.b, b: e.a }; if (e.t === 'A') return { t: 'A', c: e.c, r: e.r, p0: e.p1, p1: e.p0, ccw: true }; return e; }); }
  var maxc = 1;
  corpi.forEach(function (gruppo) {
    var conto = {};
    function Wp(P, p2, z) { return somma(somma(somma(P.O, per(P.X, p2[0])), per(P.Y, p2[1])), per(P.Z, z)); }
    function chiaveCap(P, z) {
      if (P.anelli.length !== 1) return null;
      var bs = P.anelli[0]; return bs.map(function (e) { return chiave(Wp(P, inizioBordo(e), z)); }).sort().join(';');
    }
    gruppo.forEach(function (P) { [0, P.h].forEach(function (z) { var k = chiaveCap(P, z); if (k) conto[k] = (conto[k] || 0) + 1; }); });
    gruppo.forEach(function (P) {
      var mat = matrice(P), dZ = dire(P.Z), dX = dire(P.X);
      var rings = P.anelli.map(function (bs0) {
        var circ = bs0.length === 1 && bs0[0].t === 'C';
        var bs = bs0;
        if (!circ) { var ar = bs.filter(function (e) { return e.t === 'A'; }); if (ar.length && ar.every(function (e) { return !e.ccw; })) bs = rovescia(bs); }
        var bot = [], top = [], d2 = [];
        bs.forEach(function (e) {
          if (e.t === 'L') {
            bot.push(linea(Wp(P, e.a, 0), Wp(P, e.b, 0))); top.push(linea(Wp(P, e.a, P.h), Wp(P, e.b, P.h)));
            d2.push(linea([e.a[0], e.a[1], 0], [e.b[0], e.b[1], 0], SUB2D));
          } else {
            var st, en;
            if (e.t === 'C') { st = [e.c[0] + e.r, e.c[1]]; en = st; }
            else if (e.ccw) { st = e.p0; en = e.p1; } else { st = e.p1; en = e.p0; }
            bot.push(arco(0, e.c, st, en, mat)); top.push(arco(P.h, e.c, st, en, mat)); d2.push(arco(0, e.c, st, en, 0, SUB2D));
          }
        });
        bs.forEach(function (e) { var q = e.t === 'L' ? e.a : e.t === 'A' ? e.p0 : e.c; [0, P.h].forEach(function (z) { var w = Wp(P, q, z); maxc = Math.max(maxc, Math.abs(w[0]), Math.abs(w[1]), Math.abs(w[2])); }); });
        return { bs: bs, bot: bot, top: top, d2: d2, cBot: composta(bot), cTop: composta(top), cD2: composta(d2, SUB2D) };
      });
      /* pareti */
      rings.forEach(function (r) { for (var i = 0; i < r.bot.length; i++) agg(118, [r.bot[i], r.top[i], 0, 0]); });
      /* sopra e sotto */
      [0, P.h].forEach(function (z) {
        var k = chiaveCap(P, z); if (k && conto[k] > 1) return;
        var pl = agg(190, [punto([P.O[0] + P.Z[0] * z, P.O[1] + P.Z[1] * z, P.O[2] + P.Z[2] * z]), dZ, dX], { form: 1, stato: SUB });
        var cur = rings.map(function (r) { return agg(142, [0, pl, r.cD2, z === 0 ? r.cBot : r.cTop, 2], { stato: SUB }); });
        agg(144, [pl, 1, cur.length - 1, cur[0]].concat(cur.slice(1)));
      });
    });
  });
  /* ---- scrittura ---- */
  function rj(n, w) { var t = String(n); while (t.length < w) t = ' ' + t; return t; }
  function lj(t, w) { t = String(t); while (t.length < w) t += ' '; return t.slice(0, w); }
  function riga(t, sez, n) { return lj(t, 72) + sez + rj(n, 7); }
  /* parametri: pagine da 64 colonne, spezzate tra una virgola e l'altra */
  var P = [], seq = 1;
  De.forEach(function (e, ie) {
    var toks = [String(e.tipo)].concat(e.par.map(String)), linee = [], cur = '';
    toks.forEach(function (t, i) { var pezzo = t + (i === toks.length - 1 ? ';' : ','); if (cur.length + pezzo.length > 64) { linee.push(cur); cur = ''; } cur += pezzo; });
    linee.push(cur);
    e.p0 = seq; e.nr = linee.length; seq += linee.length;
    linee.forEach(function (t, i) { P.push(lj(t, 64) + rj(ie * 2 + 1, 8) + 'P' + rj(e.p0 + i, 7)); });
  });
  var D = [];
  De.forEach(function (e, i) {
    var s1 = rj(e.tipo, 8) + rj(e.p0, 8) + rj(0, 8) + rj(0, 8) + rj(0, 8) + rj(0, 8) + rj(e.mat, 8) + rj(0, 8) + e.stato;
    var s2 = rj(e.tipo, 8) + rj(0, 8) + rj(0, 8) + rj(e.nr, 8) + rj(e.form, 8) + lj('', 8) + lj('', 8) + lj('', 8) + lj('', 8);
    D.push(s1 + 'D' + rj(i * 2 + 1, 7), s2 + 'D' + rj(i * 2 + 2, 7));
  });
  var d = new Date(), p2 = function (x) { return (x < 10 ? '0' : '') + x; };
  var data = d.getUTCFullYear() + p2(d.getUTCMonth() + 1) + p2(d.getUTCDate()) + '.' + p2(d.getUTCHours()) + p2(d.getUTCMinutes()) + p2(d.getUTCSeconds());
  function H(t) { return t.length + 'H' + t; }
  var G = ['1H,', '1H;', H(nm), H(nm + '.igs'), H('Officina'), H('Officina 1'), '32', '38', '6', '308', '15', H(nm), '1.0', '2', '2HMM', '1', '1.0', H(data), '0.00001', N(Math.ceil(maxc * 2)), H('Officina'), H('Officina'), '11', '0'];
  var gl = [], cur = '';
  G.forEach(function (t, i) { var pezzo = t + (i === G.length - 1 ? ';' : ','); if (cur.length + pezzo.length > 72) { gl.push(cur); cur = ''; } cur += pezzo; });
  gl.push(cur);
  var out = [riga('Officina - pezzo in lamiera (superfici)', 'S', 1)];
  gl.forEach(function (t, i) { out.push(riga(t, 'G', i + 1)); });
  out = out.concat(D, P);
  out.push(riga('S' + ('0000000' + 1).slice(-7) + 'G' + ('0000000' + gl.length).slice(-7) + 'D' + ('0000000' + D.length).slice(-7) + 'P' + ('0000000' + P.length).slice(-7), 'T', 1));
  return out.join('\n') + '\n';
}

/* volume (per controllo): area con fori per altezza */
function volumePrisma(P) {
  return P.anelli.reduce(function (s, bs) { return s + area(puntiBordi(bs, 0.5)); }, 0) * P.h;
}

/* Materiale, spessore e pezzi scritti nei testi del disegno, nel nome del file o nel nome della cartella */
function lettMat(s) {
  s = String(s || '').replace(/_/g, ' ');
  var m;
  if ((m = /(?<![A-Za-z0-9])AISI\s?(\d{3}L?)(?![A-Za-z0-9])/i.exec(s))) return 'AISI ' + m[1].toUpperCase();
  if (/(?<![A-Za-z0-9])(?:ferro\s+inox|inox)(?![A-Za-z0-9])/i.test(s)) return 'Inox';
  if ((m = /(?<![A-Za-z0-9])(S\s?(?:235|355)\w*|FE\s?\d{3}\w*|DC0\d)(?![A-Za-z0-9])/i.exec(s))) return m[1].toUpperCase().replace(/\s+/g, ' ');
  if (/(?<![A-Za-z0-9])(?:alluminio|alluminium|alu)(?![A-Za-z0-9])/i.test(s)) return 'Alluminio';
  if (/(?<![A-Za-z0-9])(?:zincat\w*|zinc\.)/i.test(s)) return 'Zincato';
  if (/(?<![A-Za-z0-9])corten(?![A-Za-z0-9])/i.test(s)) return 'Corten';
  if (/(?<![A-Za-z0-9])(?:ferro|fe)(?![A-Za-z0-9])/i.test(s)) return 'Ferro';
  return '';
}
/* SP8, SP 8, SP.3, sp 2,5, spessore 8, S8 (S235 e S355 sono materiali, non spessori) */
function lettSp(s) {
  s = String(s || '').replace(/_/g, ' ');
  var m = /(?<![A-Za-z0-9])(?:spessore|spess|sp|thk)\s?[.:=-]?\s?(\d+(?:[.,]\d+)?)(?![0-9])/i.exec(s) || /(?<![A-Za-z0-9])s(\d+(?:[.,]\d+)?)(?![0-9])/i.exec(s);
  if (!m) return null;
  var v = parseFloat(m[1].replace(',', '.'));
  return v >= 0.3 && v <= 50 ? v : null;
}
/* PZ 8, PZ8, PZ.8, N.8 PZ, 8 PZ */
function lettPz(s) {
  s = String(s || '').replace(/_/g, ' ');
  var m = /(?<![A-Za-z0-9])n\.?\s?(\d{1,4})\s?pz(?![A-Za-z0-9])/i.exec(s) || /(?<![A-Za-z0-9])pz\.?\s?[:=-]?\s?(\d{1,4})(?![0-9])/i.exec(s) || /(?<![A-Za-z0-9])(\d{1,4})\s?pz(?![A-Za-z0-9])/i.exec(s);
  if (!m) return null;
  var v = parseInt(m[1], 10);
  return v >= 1 && v <= 9999 ? v : null;
}
/* Una sola lettura per materiale, spessore e pezzi.
   fonte 'testo': i testi del disegno (lo spessore si legge solo se c'è scritto SP, SPESSORE, THK o S =);
   fonte 'nome': il nome del file o della cartella (vale anche «S8», «sp_5», «SP-5»). */
var RE_SP_TESTO = /\b(?:SP\.?|SPESS(?:ORE)?\.?|THK\.?|S\s?=)\s*[:=]?\s*(\d+(?:[.,]\d+)?)\s*(?:MM)?\b/i;
function leggiDati(s, fonte) {
  var sp;
  if (fonte === 'testo') { var q = RE_SP_TESTO.exec(String(s || '')); sp = null; if (q) { var v = parseFloat(q[1].replace(',', '.')); if (v > 0 && v <= 50) sp = v; } }
  else sp = lettSp(s);
  return { materiale: lettMat(s), spessore: sp, pezzi: lettPz(s) };
}
/* dai testi del disegno: per ogni dato vale il primo testo che lo dice */
function letturaTesti(testi) {
  var out = { materiale: '', spessore: null, pezzi: null };
  (testi || []).forEach(function (s) {
    var d = leggiDati(s, 'testo');
    if (!out.materiale && d.materiale) out.materiale = d.materiale;
    if (out.spessore == null && d.spessore != null) out.spessore = d.spessore;
    if (out.pezzi == null && d.pezzi != null) out.pezzi = d.pezzi;
  });
  return out;
}

/* ---------------- Pezzo veloce: dalle misure scritte al disegno ----------------
   Costruisce un DXF (R12, mm) con TAGLIO e PIEGA e lo passa a analizza() come un file caricato.
   Staffe: misure ESTERNE; sviluppo = (A - OS) + (B - OS) + BA con OS = (r + s) * tan(angolo / 2)
   e BA = angolo * (r + K * s): stessi r e K usati da solido() per il 3D. */
function pvDistPS(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], l2 = dx * dx + dy * dy, t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }
function pvIncrocio(a, b, c, d) { function o(p, q, r) { return (q[0] - p[0]) * (r[1] - p[1]) - (q[1] - p[1]) * (r[0] - p[0]); } return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0; }
function pvDistSS(a, b, c, d) { if (pvIncrocio(a, b, c, d)) return 0; return Math.min(pvDistPS(a, c, d), pvDistPS(b, c, d), pvDistPS(c, a, b), pvDistPS(d, a, b)); }

function pezzoVeloce(modello, v) {
  var E = [], W = [], w = new ScrittoreDxf(), pieghe = [], extra = { etichetteFori: [], lati: [], note: [] };
  var out = { errori: E, avvisi: W, dxf: null, extra: extra, pieghe: pieghe, k: 0.44, sp: null, riepilogo: '' };
  var F = function (x) { return fmt(x, 2); };
  function err(campo, msg) { E.push({ campo: campo, msg: msg }); }
  function get(id) { return String(id).split('.').reduce(function (a, k) { return a == null ? undefined : a[k]; }, v); }
  /* legge un numero. null = manca o non valido (l'errore è già scritto) */
  function dato(id, nome, o) {
    o = o || {};
    var x = get(id);
    if (x == null) { if (o.facolt) return null; err(id, o.manca || ('Manca ' + nome + '.')); return null; }
    if (typeof x !== 'number' || !isFinite(x)) { err(id, 'Scrivi solo un numero, per esempio 120 o 12,5.'); return null; }
    if (o.intero && Math.abs(x - Math.round(x)) > 1e-9) { err(id, 'Scrivi un numero intero, per esempio 6.'); return null; }
    if (o.pos && !(x > 0)) { err(id, 'Deve essere più grande di zero.'); return null; }
    if (o.zero && x < 0) { err(id, 'Non può essere negativo.'); return null; }
    if (o.max != null && x > o.max) { err(id, 'Troppo grande: al massimo ' + F(o.max) + '.'); return null; }
    return x;
  }
  var t = dato('sp', 'lo spessore', { pos: true, max: 100, manca: 'Scegli lo spessore.' });
  out.sp = t;
  var fori = [];   /* {nome, riga, seg:[p,q], r, tipo, c, d, lung, larg, etich} */
  function nonVuota(r, chiavi) { return chiavi.some(function (k) { return r[k] != null; }); }
  function righe(lista, chiavi, nomi, f) {
    var arr = get(lista) || [];
    arr.forEach(function (r, i) {
      if (!nonVuota(r, chiavi)) return;
      var val = {};
      chiavi.forEach(function (k) { val[k] = dato(lista + '.' + i + '.' + k, nomi[k], { pos: k === 'd' || k === 'lung' || k === 'larg', manca: 'Manca ' + nomi[k] + ' del foro ' + (i + 1) + '.' }); });
      if (chiavi.every(function (k) { return val[k] != null; })) f(val, i, r);
    });
  }

  /* ---- modelli ---- */
  var box = [0, 0, 1, 1], cerchi = [], archi = [], linee = [], fold = [];

  if (modello === 'piastra' || modello === 'asole' || modello === 'striscia' || modello === 'base' || modello === 'griglia') {
    var L = dato('L', 'la lunghezza L', { pos: true, max: 5000 }), H = dato('H', 'l\'altezza H', { pos: true, max: 5000 }), R = 0;
    if (modello !== 'asole') {
      var rr = dato('raggio', '', { facolt: true, zero: true });
      if (rr != null && rr > 0) { R = rr; if (L && H && R > Math.min(L, H) / 2 + 1e-9) { err('raggio', 'Il raggio è troppo grande: al massimo ' + F(Math.min(L, H) / 2) + ' mm.'); R = 0; } }
    }
    if (modello === 'striscia') {
      /* niente fori: solo il rettangolo */
    } else if (modello === 'base') {
      var db = dato('d', 'il diametro Ø dei 4 fori', { pos: true }), ox = dato('ox', 'la distanza X dal bordo', { pos: true }), oy = dato('oy', 'la distanza Y dal bordo', { pos: true });
      var dcen = dato('Dcen', '', { facolt: true, zero: true });
      if (db != null && ox != null && oy != null && L && H) {
        [[ox, oy], [L - ox, oy], [ox, H - oy], [L - ox, H - oy]].forEach(function (c, i) {
          fori.push({ nome: 'Foro ' + (i + 1) + ' d\'angolo', riga: i % 2 ? 'ox' : 'oy', tipo: 'tondo', seg: [c, c], r: db / 2, c: c, d: db, etich: 'X ' + F(c[0]) + '  Y ' + F(c[1]) + '  (bordo ' + F(ox) + ' / ' + F(oy) + ')', hint: 'controlla Ø e distanza dal bordo.' });
        });
        if (ox * 2 > L + 1e-9) err('ox', 'La distanza X è troppo grande: i fori di sinistra e di destra si incrociano.');
        if (oy * 2 > H + 1e-9) err('oy', 'La distanza Y è troppo grande: i fori di sopra e di sotto si incrociano.');
      }
      if (dcen != null && dcen > 0 && L && H) fori.push({ nome: 'Il foro centrale', riga: 'Dcen', tipo: 'tondo', seg: [[L / 2, H / 2], [L / 2, H / 2]], r: dcen / 2, c: [L / 2, H / 2], d: dcen, etich: 'Foro centrale', hint: 'controlla Ø.' });
    } else if (modello === 'griglia') {
      var dg = dato('d', 'il diametro Ø dei fori', { pos: true }), nr = dato('righe', 'il numero di righe', { pos: true, intero: true, max: 200 }), nc = dato('colonne', 'il numero di colonne', { pos: true, intero: true, max: 200 });
      var px = nc > 1 ? dato('px', 'il passo X', { pos: true }) : null, py = nr > 1 ? dato('py', 'il passo Y', { pos: true }) : null;
      var bx = dato('bx', 'la distanza dal bordo sinistro', { pos: true }), by = dato('by', 'la distanza dal bordo in basso', { pos: true });
      if (nr != null && nc != null && nr * nc > 400) err('righe', 'Troppi fori (' + (nr * nc) + '): al massimo 400.');
      if (!E.length && L && H) {
        for (var gr = 0; gr < nr; gr++) for (var gc = 0; gc < nc; gc++) {
          var cx = bx + gc * (px || 0), cy = by + gr * (py || 0), rg0 = dg / 2;
          var campoX = gc === 0 ? 'bx' : 'px', campoY = gr === 0 ? 'by' : 'py';
          if (cx - rg0 < -1e-9 || cx + rg0 > L + 1e-9) err(campoX, 'Il foro della riga ' + (gr + 1) + ', colonna ' + (gc + 1) + ' esce dal pezzo (a destra o a sinistra): controlla distanza dal bordo, passo X e numero di colonne.');
          if (cy - rg0 < -1e-9 || cy + rg0 > H + 1e-9) err(campoY, 'Il foro della riga ' + (gr + 1) + ', colonna ' + (gc + 1) + ' esce dal pezzo (sopra o sotto): controlla distanza dal bordo, passo Y e numero di righe.');
          fori.push({ nome: 'Foro riga ' + (gr + 1) + ' colonna ' + (gc + 1), riga: gc > 0 ? 'px' : gr > 0 ? 'py' : 'bx', tipo: 'tondo', seg: [[cx, cy], [cx, cy]], r: rg0, c: [cx, cy], d: dg, hint: 'controlla distanza dal bordo e passi.', etich: (nr * nc <= 16) ? 'X ' + F(cx) + '  Y ' + F(cy) : null });
        }
        extra.note.push(nr * nc + ' fori Ø' + F(dg) + ' in ' + nr + ' righe × ' + nc + ' colonne' + (px ? ' - passo X ' + F(px) : '') + (py ? ' - passo Y ' + F(py) : ''));
      }
    } else if (modello === 'piastra') {
      righe('fori', ['d', 'x', 'y'], { d: 'il diametro Ø', x: 'X', y: 'Y' }, function (r, i, riga) {
        fori.push({ nome: 'Foro ' + (i + 1), riga: 'fori.' + i, tipo: 'tondo', seg: [[r.x, r.y], [r.x, r.y]], r: r.d / 2, c: [r.x, r.y], d: r.d, etich: riga.ang && riga.ox != null && riga.oy != null ? 'X ' + F(r.x) + '  Y ' + F(r.y) + '  (bordo ' + F(riga.ox) + ' / ' + F(riga.oy) + ')' : null });
      });
    } else {
      var nA = 0;
      righe('asole', ['lung', 'larg', 'x', 'y'], { lung: 'la lunghezza', larg: 'la larghezza', x: 'X', y: 'Y' }, function (r, i, riga) {
        nA++;
        if (!(r.lung > r.larg + 1e-9)) { err('asole.' + i, 'Asola ' + (i + 1) + ': la lunghezza deve essere più grande della larghezza (altrimenti è un foro tondo).'); return; }
        var o = riga.ori === 'v' ? 'v' : 'o', hs = (r.lung - r.larg) / 2;
        var p = o === 'o' ? [r.x - hs, r.y] : [r.x, r.y - hs], q = o === 'o' ? [r.x + hs, r.y] : [r.x, r.y + hs];
        fori.push({ nome: 'Asola ' + (i + 1), riga: 'asole.' + i, tipo: 'asola', seg: [p, q], r: r.larg / 2, c: [r.x, r.y], lung: r.lung, larg: r.larg, ori: o, d: r.larg });
      });
      if (!nA) err('asole', 'Scrivi almeno un\'asola.');
    }
    if (E.length) return out;
    var dentroP = function (cx, cy, r) {
      if (cx - r < -1e-9 || cx + r > L + 1e-9 || cy - r < -1e-9 || cy + r > H + 1e-9) return false;
      if (R > 0) {
        var qx = cx < R ? R : cx > L - R ? L - R : null, qy = cy < R ? R : cy > H - R ? H - R : null;
        if (qx != null && qy != null && Math.hypot(cx - qx, cy - qy) + r > R + 1e-9) return false;
      }
      return true;
    };
    fori.forEach(function (f) {
      if (!dentroP(f.seg[0][0], f.seg[0][1], f.r) || !dentroP(f.seg[1][0], f.seg[1][1], f.r)) err(f.riga, f.nome + ' esce dal pezzo: ' + (f.hint || 'controlla le misure X e Y.'));
    });
    box = [0, 0, L, H];
    /* contorno */
    if (!(R > 0)) { linee.push([[0, 0], [L, 0]], [[L, 0], [L, H]], [[L, H], [0, H]], [[0, H], [0, 0]]); }
    else {
      linee.push([[R, 0], [L - R, 0]], [[L, R], [L, H - R]], [[L - R, H], [R, H]], [[0, H - R], [0, R]]);
      archi.push([[L - R, R], R, 270, 0], [[L - R, H - R], R, 0, 90], [[R, H - R], R, 90, 180], [[R, R], R, 180, 270]);
      extra.note.push('Angoli raggiati R' + F(R));
    }
    /* vicino al bordo: tra foro e bordo meno dello spessore */
    fori.forEach(function (f) {
      var mn = Math.min(f.seg[0][0], f.seg[1][0], L - f.seg[0][0], L - f.seg[1][0], f.seg[0][1], f.seg[1][1], H - f.seg[0][1], H - f.seg[1][1]) - f.r;
      f.web = mn;
    });
  } else if (modello === 'flangia' || modello === 'disco') {
    var disco = modello === 'disco';
    var De = dato('De', 'il diametro esterno', { pos: true, max: 5000 }), Di = disco ? dato('Di', '', { facolt: true, zero: true }) : dato('Di', 'il diametro del foro centrale (scrivi 0 se non c\'è)', { zero: true });
    if (Di == null) Di = 0;
    /* i giri di fori: il primo (campi N, Dc, Df, gradi) e, se serve, il secondo (N2, Dc2, Df2, gradi2). Massimo 2 giri. */
    var giri = [];
    if (!disco) {
      var N = dato('N', '', { facolt: true, zero: true, intero: true, max: 72 });
      if (N == null) N = 0;
      var g1 = { s: '', nome: '', N: N, Dc: null, Df: null, gr: dato('gradi', '', { facolt: true }), rot: String(get('rotModo') || '0') };
      if (N > 0) { g1.Dc = dato('Dc', 'il diametro della circonferenza dei fori', { pos: true }); g1.Df = dato('Df', 'il diametro dei fori', { pos: true }); giri.push(g1); }
      if (get('giro2') === 1) {
        var N2 = dato('N2', 'il numero dei fori del secondo giro', { pos: true, intero: true, max: 72 });
        var g2 = { s: '2', nome: 'Secondo giro: ', N: N2, Dc: null, Df: null, gr: dato('gradi2', '', { facolt: true }), rot: String(get('rotModo2') || '0') };
        g2.Dc = dato('Dc2', 'il diametro della circonferenza del secondo giro', { pos: true }); g2.Df = dato('Df2', 'il diametro dei fori del secondo giro', { pos: true });
        if (N2 != null) giri.push(g2);
      }
    }
    if (E.length) return out;
    if (Di >= De) { err('Di', 'Il foro centrale deve essere più piccolo del diametro esterno (' + F(De) + ').'); return out; }
    var cc = [De / 2, De / 2], minimi = { bordo: Infinity, centro: Infinity, tra: Infinity, giri: Infinity }, nTot = 0;
    if (Di > 0) fori.push({ nome: 'Il foro centrale', riga: 'Di', tipo: 'tondo', seg: [cc, cc], r: Di / 2, c: cc, d: Di, etich: 'Foro centrale' });
    giri.forEach(function (g) {
      g.ang0 = g.gr != null ? g.gr : g.rot === '90' ? 90 : g.rot === 'mezzo' ? 180 / g.N : 0;
      g.fori = [];
      for (var k = 0; k < g.N; k++) {
        var an = rad(g.ang0) + 2 * PI * k / g.N, p = [cc[0] + g.Dc / 2 * Math.cos(an), cc[1] + g.Dc / 2 * Math.sin(an)];
        var fo = { nome: g.nome + 'Foro ' + (k + 1), riga: 'Dc' + g.s, tipo: 'tondo', seg: [p, p], r: g.Df / 2, c: p, d: g.Df, bullone: true, ang: norm360(g.ang0 + 360 * k / g.N), giro: g.s };
        fori.push(fo); g.fori.push(fo);
      }
      /* controlli di questo giro, con la distanza che resta in mm */
      var rr2 = g.Dc / 2, rf = g.Df / 2, fuori = De / 2 - rr2 - rf, pre = g.s ? 'Secondo giro: ' : '', cD = 'Dc' + g.s, cF = 'Df' + g.s;
      if (fuori < -1e-9) err(cD, pre + 'I fori escono dal bordo: sporgono di ' + F(-fuori) + ' mm. Fai più piccolo il Ø della circonferenza o dei fori, oppure più grande il Ø esterno.');
      else if (fuori < 1e-6) err(cD, pre + 'I fori toccano il bordo del pezzo: non resta lamiera (0 mm). Allontanali dal bordo.');
      minimi.bordo = Math.min(minimi.bordo, fuori);
      if (Di > 0) {
        var dentroC = rr2 - rf - Di / 2;
        if (dentroC < -1e-9) err(cD, pre + 'I fori coprono il foro centrale di ' + F(-dentroC) + ' mm. Fai più grande la circonferenza dei fori o più piccoli i fori.');
        else if (dentroC < 1e-6) err(cD, pre + 'I fori toccano il foro centrale: non resta lamiera (0 mm). Allarga la circonferenza dei fori.');
        minimi.centro = Math.min(minimi.centro, dentroC);
      }
      if (g.N >= 2) {
        var tra = 2 * rr2 * Math.sin(PI / g.N) - 2 * rf;
        if (tra < -1e-9) err(cF, pre + 'I fori si sovrappongono di ' + F(-tra) + ' mm: sono troppi o troppo grandi per questa circonferenza. Metti meno fori o falli più piccoli.');
        else if (tra < 1e-6) err(cF, pre + 'I fori si toccano tra loro: non resta lamiera (0 mm). Metti meno fori o falli più piccoli.');
        else if (t != null && tra < t - 1e-9) W.push(pre + 'Tra un foro e il vicino restano solo ' + F(tra) + ' mm, meno dello spessore (' + F(t) + ' mm).');
        minimi.tra = Math.min(minimi.tra, tra);
      }
      nTot += g.N;
    });
    /* tra un giro e l'altro */
    if (giri.length === 2) {
      var dm = Infinity;
      giri[0].fori.forEach(function (a) { giri[1].fori.forEach(function (b2) { dm = Math.min(dm, dist(a.c, b2.c) - a.r - b2.r); }); });
      if (dm < -1e-9) err('Df2', 'Secondo giro: i fori toccano quelli del primo giro e si sovrappongono di ' + F(-dm) + ' mm. Cambia il Ø della circonferenza, il Ø dei fori o la rotazione (a metà passo i fori stanno tra quelli del primo giro).');
      else if (dm < 1e-6) err('Df2', 'Secondo giro: i fori toccano quelli del primo giro: non resta lamiera (0 mm). Cambia il Ø della circonferenza, il Ø dei fori o la rotazione.');
      else if (t != null && dm < t - 1e-9) W.push('Tra un foro del primo giro e uno del secondo restano solo ' + F(dm) + ' mm, meno dello spessore (' + F(t) + ' mm).');
      minimi.giri = dm;
    }
    if (!E.length && giri.length) {
      out.minimi = { bordo: minimi.bordo, centro: minimi.centro === Infinity ? null : minimi.centro, tra: minimi.tra === Infinity ? null : minimi.tra, giri: minimi.giri === Infinity ? null : minimi.giri };
      if (t != null && minimi.bordo < t - 1e-9) W.push('I fori sono vicini al bordo: restano ' + F(minimi.bordo) + ' mm, meno dello spessore (' + F(t) + ' mm).');
      if (t != null && Di > 0 && minimi.centro < t - 1e-9) W.push('I fori sono vicini al foro centrale: restano ' + F(minimi.centro) + ' mm, meno dello spessore (' + F(t) + ' mm).');
    }
    fori.forEach(function (f) {
      var dd = dist(f.c, cc);
      if (f.bullone) f.web = Math.min(De / 2 - dd - f.r, Di > 0 ? dd - f.r - Di / 2 : Infinity);
      else f.web = De / 2 - f.r;
    });
    if (E.length) return out;
    box = [0, 0, De, De];
    cerchi.push([cc, De / 2]);
    giri.forEach(function (g, i) { extra.note.push((giri.length > 1 ? (i + 1) + 'o giro: ' : '') + g.N + (g.N === 1 ? ' foro Ø' : ' fori Ø') + F(g.Df) + ' su Ø' + F(g.Dc) + (g.N > 1 ? ' (il primo a ' + F(g.ang0) + '°)' : ' a ' + F(g.ang0) + '°')); });
    if (Di > 0) extra.note.push('Foro centrale Ø' + F(Di));
    out.riepilogo = (disco ? 'Disco' : 'Flangia') + ' Ø' + F(De) + (Di > 0 ? ' con foro Ø' + F(Di) : '') + giri.map(function (g, i) { return (i ? ' e ' : ' e ') + g.N + (g.N === 1 ? ' foro Ø' : ' fori Ø') + F(g.Df); }).join('') + '.';
  } else if (modello === 'fazzoletto') {
    var Ac = dato('A', 'il cateto A', { pos: true, max: 5000 }), Bc = dato('B', 'il cateto B', { pos: true, max: 5000 });
    var Sm = dato('S', '', { facolt: true, zero: true });
    var dz = dato('d', '', { facolt: true, pos: true }), fx = dato('x', '', { facolt: true, zero: true }), fy = dato('y', '', { facolt: true, zero: true });
    if (dz == null && (fx != null || fy != null)) err('d', 'Manca il diametro Ø del foro.');
    if (dz != null && fx == null) err('x', 'Manca X del foro (dal cateto B, quello in verticale).');
    if (dz != null && fy == null) err('y', 'Manca Y del foro (dal cateto A, quello in orizzontale).');
    if (Ac && Bc && Sm != null && Sm > 0 && Sm >= Math.min(Ac, Bc) - 1e-9) err('S', 'Lo smusso è troppo grande: deve essere più piccolo di ' + F(Math.min(Ac, Bc)) + ' mm.');
    if (E.length) return out;
    var poli = Sm > 0 ? [[Sm, 0], [Ac, 0], [0, Bc], [0, Sm]] : [[0, 0], [Ac, 0], [0, Bc]];
    poli.forEach(function (p, i) { var q = poli[(i + 1) % poli.length]; linee.push([p, q]); });
    if (dz != null) {
      var cz = [fx, fy], rz = dz / 2, dm = Infinity;
      for (var iz = 0; iz < poli.length; iz++) dm = Math.min(dm, pvDistPS(cz, poli[iz], poli[(iz + 1) % poli.length]));
      var inz = false;
      for (var a1 = 0, b1 = poli.length - 1; a1 < poli.length; b1 = a1++) { if (((poli[a1][1] > cz[1]) !== (poli[b1][1] > cz[1])) && (cz[0] < (poli[b1][0] - poli[a1][0]) * (cz[1] - poli[a1][1]) / (poli[b1][1] - poli[a1][1]) + poli[a1][0])) inz = !inz; }
      if (!inz || dm < rz - 1e-9) err('x', 'Il foro esce dal fazzoletto o tocca un bordo (anche quello obliquo): controlla Ø, X e Y.');
      else fori.push({ nome: 'Il foro', riga: 'x', tipo: 'tondo', seg: [cz, cz], r: rz, c: cz, d: dz, web: dm - rz, etich: 'X ' + F(fx) + '  Y ' + F(fy) });
    }
    if (E.length) return out;
    box = [0, 0, Ac, Bc];
    extra.note.push('Fazzoletto cateti ' + F(Ac) + ' × ' + F(Bc) + (Sm > 0 ? ' - smusso ' + F(Sm) : '') + (dz != null ? ' - foro Ø' + F(dz) : ''));
    out.riepilogo = 'Fazzoletto triangolare ' + F(Ac) + ' × ' + F(Bc) + ' mm' + (Sm > 0 ? ' con smusso ' + F(Sm) : '') + (dz != null ? ' e un foro Ø' + F(dz) : '') + '.';
  } else if (modello === 'staffaL' || modello === 'staffaU') {
    var U = modello === 'staffaU';
    var A = dato('A', 'il lato A', { pos: true, max: 5000 }), B = dato('B', 'il lato B', { pos: true, max: 5000 }), C = U ? dato('C', 'il lato C', { pos: true, max: 5000 }) : null;
    var Wd = dato('W', 'la larghezza', { pos: true, max: 5000 });
    var ang = U ? 90 : dato('ang', 'l\'angolo', { pos: true });
    if (ang != null && ang >= 180) { err('ang', 'L\'angolo deve essere meno di 180°.'); ang = null; }
    var rg = dato('r', '', { facolt: true, zero: true }), Kf = dato('K', '', { facolt: true });
    if (Kf != null && (Kf < 0.2 || Kf > 0.5)) { err('K', 'Il fattore K sta tra 0,2 e 0,5 (di solito 0,44).'); Kf = null; }
    var lati = U ? ['A', 'B', 'C'] : ['A', 'B'];
    var righeLato = {};
    lati.forEach(function (s) {
      righeLato[s] = [];
      righe('f' + s, ['d', 'x', 'y'], { d: 'il diametro Ø', x: 'X', y: 'Y' }, function (r, i) { righeLato[s].push({ i: i, r: r }); });
    });
    if (E.length) return out;
    var r0 = rg != null ? rg : t, K = Kf != null ? Kf : 0.44;
    out.k = K;
    var th = rad(ang), os = (r0 + t) * Math.tan(th / 2), ba = th * (r0 + K * t);
    var lun = { A: A, B: B, C: C };
    var s1 = A - os, sB = U ? B - 2 * os : B - os, s3 = U ? C - os : null;
    if (s1 < 1) err('A', 'Il lato A è troppo corto per questa piega: deve essere almeno ' + F(os + 1) + ' mm (serve almeno 1 mm di lamiera dritta).');
    if (sB < 1) err('B', U ? 'Il lato B è troppo corto per le due pieghe: deve essere almeno ' + F(2 * os + 1) + ' mm.' : 'Il lato B è troppo corto per questa piega: deve essere almeno ' + F(os + 1) + ' mm (serve almeno 1 mm di lamiera dritta).');
    if (U && s3 < 1) err('C', 'Il lato C è troppo corto per questa piega: deve essere almeno ' + F(os + 1) + ' mm (serve almeno 1 mm di lamiera dritta).');
    if (E.length) return out;
    var D = U ? s1 + ba + sB + ba + s3 : s1 + ba + sB;
    var x1 = s1 + ba / 2, x2 = U ? s1 + ba + sB + ba / 2 : null;
    box = [0, 0, D, Wd];
    linee.push([[0, 0], [D, 0]], [[D, 0], [D, Wd]], [[D, Wd], [0, Wd]], [[0, Wd], [0, 0]]);
    fold.push([[x1, 0], [x1, Wd]]); pieghe.push({ angolo: ang, raggio: r0 });
    if (U) { fold.push([[x2, 0], [x2, Wd]]); pieghe.push({ angolo: 90, raggio: r0 }); }
    var bordiPiega = U ? [[s1, s1 + ba], [s1 + ba + sB, s1 + 2 * ba + sB]] : [[s1, s1 + ba]];
    /* fori: dal lato al piano */
    lati.forEach(function (s) {
      righeLato[s].forEach(function (o) {
        var X = o.r.x, Y = o.r.y, rd = o.r.d / 2, fx, nome = 'Foro ' + (o.i + 1) + ' del lato ' + s, riga = 'f' + s + '.' + o.i;
        if (s === 'A') fx = X;
        else if (s === 'B') fx = U ? s1 + ba - os + X : D - X;
        else fx = D - X;
        var f = { nome: nome, riga: riga, tipo: 'tondo', seg: [[fx, Y], [fx, Y]], r: rd, c: [fx, Y], d: o.r.d, lato: s, etich: 'Lato ' + s + '  X ' + F(X) + '  Y ' + F(Y) };
        if (X - rd < -1e-9 || X + rd > lun[s] + 1e-9 || Y - rd < -1e-9 || Y + rd > Wd + 1e-9) err(riga, nome + ' esce dal pezzo: il lato ' + s + ' è ' + F(lun[s]) + ' mm per ' + F(Wd) + ' mm.');
        var webL = Math.min(Y - rd, Wd - Y - rd), webE = (s === 'B' && U) ? Infinity : X - rd;
        f.web = Math.min(webL, webE);
        f.sulla = bordiPiega.some(function (b) { return fx + rd > b[0] - 1e-9 && fx - rd < b[1] + 1e-9; });
        fori.push(f);
      });
    });
    var sviluppo = F(D);
    extra.lati = U ? [{ x0: 0, x1: x1, s: 'Lato A ' + F(A) }, { x0: x1, x1: x2, s: 'Lato B ' + F(B) }, { x0: x2, x1: D, s: 'Lato C ' + F(C) }] : [{ x0: 0, x1: x1, s: 'Lato A ' + F(A) }, { x0: x1, x1: D, s: 'Lato B ' + F(B) }];
    extra.note.push('Misure esterne: A ' + F(A) + ' - B ' + F(B) + (U ? ' - C ' + F(C) : '') + ' - largh. ' + F(Wd));
    extra.note.push('Sviluppo ' + sviluppo + ' - R' + F(r0) + ' - K ' + F(K) + (U ? ' - 2 pieghe a 90°' : ' - piega ' + F(ang) + '°'));
    out.riepilogo = (U ? 'Staffa a U' : 'Staffa a L') + ': sviluppo ' + sviluppo + ' × ' + F(Wd) + ' mm.';
  } else { err('modello', 'Scegli prima il tipo di pezzo.'); return out; }

  /* ---- controlli sui fori (tutti i modelli) ---- */
  if (fori.length) {
    var stretti = ['flangia', 'disco', 'base', 'griglia', 'fazzoletto'].indexOf(modello) !== -1;
    for (var i = 0; i < fori.length; i++) for (var j = i + 1; j < fori.length; j++) {
      var a = fori[i], b2 = fori[j];
      if (E.length > 20) break;
      var dd2 = pvDistSS(a.seg[0], a.seg[1], b2.seg[0], b2.seg[1]);
      if (dd2 < a.r + b2.r - 1e-6) err(b2.riga, a.nome + ' e ' + b2.nome.charAt(0).toLowerCase() + b2.nome.slice(1) + ' si sovrappongono.');
      else if (stretti && dd2 < a.r + b2.r + 1e-6) err(b2.riga, a.nome + ' e ' + b2.nome.charAt(0).toLowerCase() + b2.nome.slice(1) + ' si toccano: lascia un po\' di lamiera tra i due fori.');
    }
  }
  if (E.length) return out;
  fori.forEach(function (f) {
    if (t != null && f.d < t - 1e-9) W.push(f.nome + ': ' + (f.tipo === 'asola' ? 'larghezza ' : 'Ø ') + F(f.d) + ' è più piccolo dello spessore (' + F(t) + ' mm): il laser rischia di non farlo bene.');
    if (t != null && f.web != null && isFinite(f.web) && f.web < t - 1e-9) W.push(f.nome + ' è troppo vicino al bordo: tra il foro e il bordo restano ' + F(Math.max(0, f.web)) + ' mm, meno dello spessore (' + F(t) + ' mm).');
    if (f.sulla) W.push(f.nome + ' cade sulla piega: la lamiera si deforma. Spostalo: il 3D resta piano.');
  });
  /* ---- DXF ---- */
  linee.forEach(function (l) { w.linea(l[0], l[1], 'TAGLIO'); });
  archi.forEach(function (a) { w.arco(a[0], a[1], a[2], a[3], 'TAGLIO'); });
  cerchi.forEach(function (c) { w.cerchio(c[0], c[1], 'TAGLIO'); });
  fori.forEach(function (f) {
    if (f.tipo === 'tondo') w.cerchio(f.c, f.r, 'TAGLIO');
    else {
      var p = f.seg[0], q = f.seg[1], r = f.r;
      if (f.ori === 'o') { w.linea([p[0], p[1] - r], [q[0], q[1] - r], 'TAGLIO'); w.linea([p[0], p[1] + r], [q[0], q[1] + r], 'TAGLIO'); w.arco(q, r, 270, 90, 'TAGLIO'); w.arco(p, r, 90, 270, 'TAGLIO'); }
      else { w.linea([p[0] - r, p[1]], [q[0] - r, q[1]], 'TAGLIO'); w.linea([p[0] + r, p[1]], [q[0] + r, q[1]], 'TAGLIO'); w.arco(q, r, 0, 180, 'TAGLIO'); w.arco(p, r, 180, 0, 'TAGLIO'); }
    }
    if (f.etich) extra.etichetteFori.push({ c: f.c, s: f.etich });
  });
  fold.forEach(function (l) { w.linea(l[0], l[1], 'PIEGA'); });
  var lay = [['TAGLIO', 7]];
  if (fold.length) lay.push(['PIEGA', 3]);
  out.dxf = w.chiudi(box, lay, { mm: true });
  if (!out.riepilogo) out.riepilogo = F(box[2] - box[0]) + ' × ' + F(box[3] - box[1]) + ' mm.';
  return out;
}

return {
  decodifica: decodifica, analizza: analizza, controlli: controlli, dxfLaser: dxfLaser, dxfQuotato: dxfQuotato,
  quote: quote, solido: solido, step: step, iges: iges, volumePrisma: volumePrisma, puntiBordi: puntiBordi, bordiTaglio: bordiTaglio,
  letturaTesti: letturaTesti, leggiDati: leggiDati, leggi: leggi, analizzaLettura: analizzaLettura, fattoreSuggerito: fattoreSuggerito, LIMITE_PRIM: LIMITE_PRIM, lettMat: lettMat, lettSp: lettSp, lettPz: lettPz, pezzoVeloce: pezzoVeloce, fmt: fmt, puntiLato: puntiLato, arcoAmpiezza: arcoAmpiezza, puntoArco: puntoArco
};
})();

/* ---------------- Lettore in sottofondo (Web Worker) ----------------
   La pagina manda il file (ArrayBuffer), qui si legge e si controlla; torna indietro solo il risultato.
   Il disegno non esce dal browser. */
if (typeof document === 'undefined' && typeof self !== 'undefined' && typeof importScripts === 'function') {
  self.onmessage = function (ev) {
    var d = ev.data || {}, id = d.id;
    try {
      var dec = DIS.decodifica(d.buf);
      if (dec.errore) { self.postMessage({ id: id, errore: dec.errore }); return; }
      var Lt = DIS.leggi(dec.testo);
      var A = DIS.analizzaLettura(Lt, { fattore: 1, pieghe: [] });
      self.postMessage({ id: id, ver: dec.ver, lettura: Lt, A: A });
    } catch (e) {
      self.postMessage({ id: id, errore: String(e && e.message || e) === 'nonDxf' ? 'nonDxf' : 'lettura' });
    }
  };
}
