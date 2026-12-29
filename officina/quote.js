/* ============================================================================
   QUOTE: un solo motore per quotare qualsiasi pezzo piano.
   ----------------------------------------------------------------------------
   Uso:   var r = QUOTE.disegna({ contorno: bordi, fori: [bordi, ...], larghezza: 520, altezza: 340, accesa: 'off' });
          contenitore.append(r.svg);           // r.quote = elenco dei valori scritti, r.avvisi = cosa non e' stato quotato
   Dal pannello:  QUOTE.disegna(QUOTE.daAnalisi(A), ...)   con A = DIS.analizza(dxf)

   contorno e fori sono liste di bordi, nello stesso formato di lettore-dxf.js:
     { t:'L', a:[x,y], b:[x,y] }                          linea
     { t:'A', c:[x,y], r, p0:[x,y], p1:[x,y], ccw }       arco
     { t:'C', c:[x,y], r }                                cerchio
   Non riceve il nome della forma e non ha regole per forma: guarda solo la geometria. Per questo vale anche per DXF caricati e sviluppi.

   Versione 2: le quote sono divise in quattro tipi, ognuno con colore, spessore, grandezza e fila propri
     ing  ingombro (lunghezza, altezza, diametro esterno): il piu' forte, sempre la fila piu' esterna
     pos  posizione dei fori (bordo, interasse, passo): fila propria, staccata dall'ingombro
     fori fori, filetti, asole (diametro, quantita', cerchio dei fori): sempre con richiamo
     det  raggi, smussi, angoli: il piu' discreto
   Vive:   var q = QUOTE.monta(contenitore, opzioni);  q.accendi('off');  q.solo('pos');  q.aggiorna({contorno, fori});
           passando su una quota si accende (targhetta piena) e le altre si attenuano; se cambia la misura linee e numeri scorrono in 180 ms.
   opzioni.catena: 'completa' (30 | 240 | 30, la somma torna con l'ingombro) oppure 'corta' (il bordo uguale si scrive una volta).

   Regole (ISO 129, tradotte per l'officina):
   1. testo di misura fissa (19 ingombro, 16 posizione e fori, 15 raggi) e sempre alla stessa distanza dal pezzo, qualunque sia la scala;
   2. quote fuori dal pezzo: prima le corte (bordo-foro, passo), poi il totale piu' in fuori;
   3. passi uguali in una quota sola: «9 × 25 = 225»; fori uguali in un richiamo solo: «4 × Ø12»;
   4. fori uguali e passi uguali si scrivono insieme; con la catena corta anche i due bordi uguali;
   5. un pezzo molto lungo si disegna interrotto (due linee ondulate): si vedono le due punte, le misure restano vere;
   6. ogni testo si mette solo dove non tocca altri testi, altre linee o fori; se non c'e' posto passa alla fila dopo;
   7. i richiami dei fori vanno a destra o sopra: vince la posizione che lascia il pezzo piu' grande.
   I valori vengono dalla geometria del DXF, mai dai campi: se il DXF fosse sbagliato la quota lo farebbe vedere.

   AGGIUNTE per il pannello (tappa 4, 29/12/2026), tutte facoltative: senza, il disegno e' identico a quello approvato
     altre    [{k:0|1, a, b, testo}]   quote lineari in piu' (k 0 = sotto, 1 = a sinistra): corda del cono, lato corto del tubo, pieghe delle staffe
     richiami [{p:[x,y], testo, plur}] richiami in piu': lunghezza dei lati negli sviluppi
     centro   [{p:[x,y], s}]           scritta dentro il pezzo, solo se c'e' posto: settore del cono, lati della staffa
     senza    {ang, raggi}             non scrivere angoli o raggi (curve fatte di tanti archi)
     filetti  [{c:[x,y], d, t}]        fori per una vite: «4 × Ø8,5 · M10». La misura resta quella del DXF, si aggiunge solo la scritta
     dopo     function(svg, esito)     per disegnarci sopra (pieghe, fori di prova); svg.q ha fx, fy (da mm a pixel) e inv (da pixel a mm)
     legendaFerma                      la legenda non e' un comando: passandoci sopra accende il suo tipo
   ============================================================================ */
(function (root) {
  'use strict';
  var NS = 'http://www.w3.org/2000/svg', PI2 = Math.PI * 2, TOL = 0.011;
  var T = { testo: 16, peso: 700, fila1: 30, fila: 27, stacco: 4, freccia: 8, bordo: 7, staccoTot: 12 };
  /* riquadro basso (meno di 235 punti): file di quote piu' vicine, stessi numeri grandi. Il pezzo resta il piu' grande possibile */
  var LARGO = { fila1: 30, fila: 27, bordo: 7, staccoTot: 12 }, STRETTO = { fila1: 24, fila: 22, bordo: 3, staccoTot: 5 };
  /* a quale tipo appartiene ogni misura */
  var TIPO = { L: 'ing', H: 'ing', De: 'ing', off: 'pos', passo: 'pos', pos: 'pos', d: 'fori', Dc: 'fori', 'passo-trama': 'fori', raggio: 'det', smusso: 'det', ang: 'det', lato: 'alt', centro: 'alt' };
  var NOMI = { ing: 'Ingombro', pos: 'Posizione fori', fori: 'Fori', det: 'Raggi', alt: 'Altre misure' }, PX = { ing: 19, pos: 16, fori: 16, det: 15, alt: 15 };
  function px(campo) { return PX[TIPO[campo] || 'pos']; }
  function R2(v) { return Math.round(v * 100) / 100; }
  function num(v) { return String(R2(v)).replace('.', ','); }
  function uguale(a, b) { return Math.abs(a - b) < TOL; }
  function unici(vs) { var o = []; vs.slice().sort(function (a, b) { return a - b; }).forEach(function (v) { if (!o.length || !uguale(o[o.length - 1], v)) o.push(v); }); return o; }

  /* larghezza vera del testo (canvas); fuori dal browser una stima prudente */
  var mis = null, cache = {};
  function largh(s, z) {
    z = z || T.testo; var ch = z + s; if (cache[ch]) return cache[ch];
    if (mis === null) { try { mis = document.createElement('canvas').getContext('2d'); } catch (e) { mis = false; } }
    if (!mis) return s.length * z * 0.62;
    var f = '"Inter",system-ui,sans-serif'; mis.font = T.peso + ' ' + z + 'px ' + f;
    return (cache[ch] = Math.ceil(mis.measureText(s).width) + 1);
  }

  /* ---------------- lettura della geometria ---------------- */
  function ampiezza(e) { var a0 = Math.atan2(e.p0[1] - e.c[1], e.p0[0] - e.c[0]), a1 = Math.atan2(e.p1[1] - e.c[1], e.p1[0] - e.c[0]), d = e.ccw ? a1 - a0 : a0 - a1; while (d <= 1e-9) d += PI2; return { a0: a0, d: d }; }
  function punti(bs, passo) {
    var o = [];
    bs.forEach(function (e) {
      if (e.t === 'L') { o.push(e.a, e.b); return; }
      var a0 = 0, d = PI2, v = 1; if (e.t === 'A') { var q = ampiezza(e); a0 = q.a0; d = q.d; v = e.ccw ? 1 : -1; }
      var n = Math.max(4, Math.ceil(d / ((passo || 4) * Math.PI / 180)));
      for (var i = 0; i <= n; i++) o.push([e.c[0] + e.r * Math.cos(a0 + v * d * i / n), e.c[1] + e.r * Math.sin(a0 + v * d * i / n)]);
      /* i quattro estremi veri dell'arco: cosi' l'ingombro e' esatto */
      for (var k = 0; k < 4; k++) { var g = k * Math.PI / 2, s = v > 0 ? g - a0 : a0 - g; s = ((s % PI2) + PI2) % PI2; if (e.t === 'C' || s <= d) o.push([e.c[0] + e.r * [1, 0, -1, 0][k], e.c[1] + e.r * [0, 1, 0, -1][k]]); }
    });
    return o;
  }
  function riquadro(ps) { var b = [Infinity, Infinity, -Infinity, -Infinity]; ps.forEach(function (p) { b[0] = Math.min(b[0], p[0]); b[1] = Math.min(b[1], p[1]); b[2] = Math.max(b[2], p[0]); b[3] = Math.max(b[3], p[1]); }); return b; }
  function leggiForo(bs) {
    if (bs.length === 1 && bs[0].t === 'C') return { tipo: 'tondo', c: bs[0].c, d: 2 * bs[0].r, w: 2 * bs[0].r, h: 2 * bs[0].r, et: 'Ø' + num(2 * bs[0].r), v: [2 * bs[0].r], bs: bs };
    var b = riquadro(punti(bs)), w = b[2] - b[0], h = b[3] - b[1], c = [(b[0] + b[2]) / 2, (b[1] + b[3]) / 2];
    var ar = bs.filter(function (e) { return e.t === 'A'; }), li = bs.filter(function (e) { return e.t === 'L'; });
    if (ar.length === 2 && li.length === 2 && uguale(ar[0].r, ar[1].r)) {
      var D = 2 * ar[0].r, S = Math.hypot(ar[0].c[0] - ar[1].c[0], ar[0].c[1] - ar[1].c[1]) + D;
      return { tipo: 'asola', c: c, w: w, h: h, larg: D, seg: [ar[0].c, ar[1].c], et: 'asola ' + num(S) + ' × ' + num(D), plur: 'asole ' + num(S) + ' × ' + num(D), v: [S, D], bs: bs };
    }
    if (ar.length === 2 && !li.length) return { tipo: 'tondo', c: ar[0].c, d: 2 * ar[0].r, w: 2 * ar[0].r, h: 2 * ar[0].r, et: 'Ø' + num(2 * ar[0].r), v: [2 * ar[0].r], bs: bs };
    return { tipo: 'altro', c: c, w: w, h: h, et: 'foro ' + num(w) + ' × ' + num(h), plur: 'fori ' + num(w) + ' × ' + num(h), v: [w, h], bs: bs };
  }
  function daAnalisi(A) { var p = A.pezzi[0]; return { contorno: p.esterno.bs, fori: p.fori.map(function (f) { return f.bs; }) }; }

  function leggi(o) {
    var b = riquadro(punti(o.contorno)), sp = function (p) { return [p[0] - b[0], p[1] - b[1]]; };
    var porta = function (e) { return e.t === 'L' ? { t: 'L', a: sp(e.a), b: sp(e.b) } : e.t === 'C' ? { t: 'C', c: sp(e.c), r: e.r } : { t: 'A', c: sp(e.c), r: e.r, p0: sp(e.p0), p1: sp(e.p1), ccw: e.ccw }; };
    var G = { L: b[2] - b[0], H: b[3] - b[1], est: o.contorno.map(porta), fori: (o.fori || []).map(function (bs) { return leggiForo(bs.map(porta)); }), rich: [], ang: [], avvisi: [] };
    G.altre = (o.altre || []).map(function (q) { return { k: q.k, a: q.a - b[q.k], b: q.b - b[q.k], testo: q.testo, valori: [Math.abs(q.b - q.a)], campo: 'lato' }; });
    (o.filetti || []).forEach(function (q) { var c = sp(q.c); G.fori.forEach(function (f) { if (f.tipo === 'tondo' && !f.fil && uguale(f.c[0], c[0]) && uguale(f.c[1], c[1]) && uguale(f.d, q.d)) { f.fil = q.t; f.et += ' · ' + q.t; } }); });
    G.centro = (o.centro || []).map(function (q) { return { p: sp(q.p), s: q.s }; });
    var senza = o.senza || {};
    G.pol = punti(G.est); G.tondo = G.est.length === 1 && G.est[0].t === 'C'; if (G.tondo) G.cen = G.est[0].c;
    var mn = Math.min(G.L, G.H), n = G.est.length, gr = {};
    function richiamo(k, campo, et, plur, v, ancora) { if (!gr[k]) { gr[k] = { campo: campo, et: et, plur: plur || et, v: v, anc: [], righe: null }; G.rich.push(gr[k]); } gr[k].anc.push(ancora); return gr[k]; }
    /* fori in cerchio attorno al centro di un pezzo tondo: niente X e Y, basta «8 × Ø14 su Ø160» */
    var liberi = [];
    if (G.tondo) {
      var giri = {};
      G.fori.forEach(function (f) { var d = Math.hypot(f.c[0] - G.cen[0], f.c[1] - G.cen[1]); if (d < TOL) { f.centrato = true; return; } var k = f.et + '|' + num(2 * d); (giri[k] = giri[k] || { D: 2 * d, l: [] }).l.push(f); });
      /* tanti giri dello stesso foro = trama (disco forato): un richiamo solo, con il passo da centro a centro */
      var perEt = {}; Object.keys(giri).forEach(function (k) { var e = k.split('|')[0]; (perEt[e] = perEt[e] || []).push(k); });
      Object.keys(perEt).forEach(function (e) {
        if (perEt[e].length < 3) return; var l = G.fori.filter(function (f) { return f.et === e; }), c = l.slice().sort(function (p, q) { return Math.hypot(p.c[0] - G.cen[0], p.c[1] - G.cen[1]) - Math.hypot(q.c[0] - G.cen[0], q.c[1] - G.cen[1]); })[0], m = Infinity;
        l.forEach(function (f) { if (f !== c) m = Math.min(m, Math.hypot(f.c[0] - c.c[0], f.c[1] - c.c[1])); });
        var t = { trama: true, passo: m, riga: 'passo ' + num(m) }; l.forEach(function (f) { f.giro = t; }); perEt[e].forEach(function (k) { delete giri[k]; });
      });
      Object.keys(giri).forEach(function (k) {
        var g = giri[k]; if (g.l.length < 3) { liberi = liberi.concat(g.l); return; }
        var an = g.l.map(function (f) { return Math.atan2(f.c[1] - G.cen[1], f.c[0] - G.cen[0]) * 180 / Math.PI; }).sort(function (p, q) { return p - q; }), pa = an.map(function (a, i) { return i ? a - an[i - 1] : a + 360 - an[an.length - 1]; });
        var tutti = pa.every(function (p) { return Math.abs(p - pa[0]) < 0.02; });
        G.cerchi = (G.cerchi || []).concat([{ D: g.D }]);
        g.l.forEach(function (f) { f.giro = g; });
        g.riga = 'su Ø' + num(g.D) + (tutti ? '' : ', ogni ' + num(Math.min.apply(null, pa)) + '°');
      });
    } else liberi = G.fori.slice();
    G.liberi = liberi; G.prima = o.prima || null; G.veloce = !!o.veloce; G.corta = o.catena === 'corta';
    G.fori.forEach(function (f) { var r = richiamo('f|' + f.et + '|' + (f.giro ? f.giro.riga : ''), 'd', f.et, f.plur, f.v, { foro: f }); if (f.giro) { r.righe = f.giro.riga; r.v2 = [f.giro.trama ? f.giro.passo : f.giro.D]; r.c2 = f.giro.trama ? 'passo-trama' : 'Dc'; } });
    /* raggi, smussi e lati obliqui del contorno */
    if (!G.tondo) {
      var dritto = function (e) { return e.t === 'L' && (uguale(e.a[0], e.b[0]) || uguale(e.a[1], e.b[1])); }, obl = [];
      G.est.forEach(function (e, i) {
        var pr = G.est[(i + n - 1) % n], su = G.est[(i + 1) % n];
        if (e.t === 'A') { if (senza.raggi) return; var q = ampiezza(e), am = q.a0 + (e.ccw ? 1 : -1) * q.d / 2; richiamo('r|' + num(e.r), 'raggio', 'R' + num(e.r), null, [e.r], { p: [e.c[0] + e.r * Math.cos(am), e.c[1] + e.r * Math.sin(am)] }); }
        else if (e.t === 'L' && !dritto(e)) {
          var dx = Math.abs(e.b[0] - e.a[0]), dy = Math.abs(e.b[1] - e.a[1]);
          if (dritto(pr) && dritto(su) && Math.hypot(dx, dy) < mn * 0.35) { var g = Math.atan2(dy, dx) * 180 / Math.PI; richiamo('s|' + num(dx) + num(g), 'smusso', num(dx) + ' × ' + num(g) + '°', 'smussi ' + num(dx) + ' × ' + num(g) + '°', [dx, g], { p: [(e.a[0] + e.b[0]) / 2, (e.a[1] + e.b[1]) / 2] }); }
          else obl.push(e);
        }
      });
      if (senza.ang) obl = [];
      if (obl.length && obl.length <= 2) obl.forEach(function (e) {
        /* angolo con l'orizzontale, letto nel vertice piu' in basso */
        var bas = e.a[1] < e.b[1] ? e.a : e.b, alt = bas === e.a ? e.b : e.a, s = alt[0] < bas[0] ? -1 : 1, g = Math.atan2(alt[1] - bas[1], Math.abs(alt[0] - bas[0]));
        if (G.est.some(function (q) { return q !== e && dritto(q) && uguale(q.a[1], q.b[1]) && (uguale(q.a[0], bas[0]) && uguale(q.a[1], bas[1]) || uguale(q.b[0], bas[0]) && uguale(q.b[1], bas[1])); })) G.ang.push({ v: bas, s: s, g: g });
      }); else if (obl.length) G.avvisi.push('lati obliqui: ' + obl.length + ', angoli non scritti');
    }
    (o.richiami || []).forEach(function (q) { richiamo('x|' + q.testo, 'lato', q.testo, q.plur, q.v || [], { p: sp(q.p) }); });
    G.rich.forEach(function (r) { r.n = r.anc.length; r.testo = r.n > 1 ? r.n + ' × ' + r.plur : r.et.charAt(0).toUpperCase() + r.et.slice(1); });
    return G;
  }

  /* catena su un asse: [{a, b, testo, valori, campo}], in mm */
  function catena(G, k, corta) {
    var tot = k ? G.H : G.L, o = [], cs = unici(G.liberi.map(function (f) { return f.c[k]; }));
    var altre = (G.altre || []).filter(function (q) { return q.k === k; });
    if (!cs.length) return altre;
    if (G.tondo) { cs.forEach(function (c) { if (!uguale(c, G.cen[k])) o.push({ a: Math.min(c, G.cen[k]), b: Math.max(c, G.cen[k]), testo: num(Math.abs(c - G.cen[k])), valori: [Math.abs(c - G.cen[k])], campo: 'pos' }); }); return o; }
    var m0 = cs[0], m1 = tot - cs[cs.length - 1];
    o.push({ a: 0, b: m0, testo: num(m0), valori: [m0], campo: 'off' });
    for (var i = 1; i < cs.length;) {
      var p = cs[i] - cs[i - 1], j = i; while (j + 1 < cs.length && uguale(cs[j + 1] - cs[j], p)) j++;
      if (j === i + 1) j = i;   /* due passi uguali si leggono meglio scritti uno per uno: 120 | 120 */
      var q = j - i + 1; o.push({ a: cs[i - 1], b: cs[j], testo: q > 1 ? q + ' × ' + num(p) + ' = ' + num(q * p) : num(p), valori: q > 1 ? [q, p, q * p] : [p], campo: 'passo' }); i = j + 1;
    }
    /* la distanza dall'altro bordo si scrive solo se e' diversa e se li' c'e' davvero un lato dritto (nel fazzoletto no: sarebbe una misura verso il vuoto) */
    var lato = G.est.some(function (e) { return e.t === 'L' && uguale(e.a[k], tot) && uguale(e.b[k], tot) && Math.abs(e.a[1 - k] - e.b[1 - k]) > (k ? G.L : G.H) * 0.25; });
    if ((!corta || !uguale(m0, m1)) && lato) o.push({ a: cs[cs.length - 1], b: tot, testo: num(m1), valori: [m1], campo: 'off' });
    if (o.length > (corta ? 7 : 8)) { o = cs.map(function (c) { return { a: 0, b: c, testo: num(c), valori: [c], campo: 'pos' }; }); o.progressive = true; return o; }
    return o.concat(altre);
  }

  /* ---------------- pezzo lungo: vista interrotta ---------------- */
  function interrompi(G, W, Hd) {
    var k = G.L >= G.H ? 0 : 1, lun = k ? G.H : G.L, cor = k ? G.L : G.H, spazio = (k ? Hd : W) - 24;
    if (G.tondo || cor * (spazio / lun) >= 26) return null;                       /* si legge gia' cosi' */
    if (G.est.some(function (e) { return e.t === 'L' && !uguale(e.a[k], e.b[k]) && !uguale(e.a[1 - k], e.b[1 - k]) && Math.abs(e.a[k] - e.b[k]) > lun * 0.2; })) return null;   /* un lato obliquo lungo non si taglia */
    var cs = unici(G.fori.map(function (f) { return f.c[k]; })), mez = function (c) { return Math.max.apply(null, G.fori.filter(function (f) { return uguale(f.c[k], c); }).map(function (f) { return (k ? f.h : f.w) / 2; })); };
    var fine = null;
    [2, 1].some(function (q) {
      if (cs.length < q + 1) return false;
      var a = cs[q - 1] + mez(cs[q - 1]) + cor * 0.35, b = cs[cs.length - 1] - mez(cs[cs.length - 1]) - cor * 0.35, s;
      /* la quota che passa sopra il taglio («9 × 320 = 2880») deve avere il suo spazio: se serve si mostra un po' piu' di lamiera */
      var it = catena(G, k, G.corta).filter(function (c) { return c.a <= a && c.b >= b; })[0];
      if (it) { var chiede = largh(it.testo) + 26 - 22, base = a - it.a + it.b - b, vis = a + lun - b, e = (chiede * vis - base * spazio) / (spazio - chiede) / 2; if (e > 0) { a += e; b -= e; } }
      s = spazio / (a + lun - b);
      if (b - a < lun * 0.2 || cor * s < 21) return false;
      if (cs.some(function (c) { return Math.abs(c - a) < mez(c) || Math.abs(c - b) < mez(c); })) return false;
      fine = [a, b]; return true;
    });
    if (!fine) { var s = 46 / cor, v = spazio / s / 2; if (v * 2 > lun * 0.8) return null; fine = [v, lun - v]; if (cs.some(function (c) { return Math.abs(c - fine[0]) < mez(c) || Math.abs(c - fine[1]) < mez(c); })) return null; }
    return { k: k, a: fine[0], b: fine[1] };
  }

  /* ---------------- ingombri: niente deve toccarsi ---------------- */
  function tocca(p, q, m) { m = m || 0; return p[0] < q[2] + m && p[2] > q[0] - m && p[1] < q[3] + m && p[3] > q[1] - m; }
  function segBox(s, b) { /* segmento contro riquadro (Liang-Barsky), senza creare niente: gira migliaia di volte a ogni tasto */
    var x0 = s[0], y0 = s[1], x1 = s[2], y1 = s[3], t0 = 0, t1 = 1, d, r;
    if ((x0 < b[0] && x1 < b[0]) || (x0 > b[2] && x1 > b[2]) || (y0 < b[1] && y1 < b[1]) || (y0 > b[3] && y1 > b[3])) return false;
    d = x1 - x0; if (d > -1e-9 && d < 1e-9) { if (x0 < b[0] || x0 > b[2]) return false; } else { r = (b[0] - x0) / d; var q = (b[2] - x0) / d; if (r > q) { var z = r; r = q; q = z; } if (r > t0) t0 = r; if (q < t1) t1 = q; if (t0 > t1) return false; }
    d = y1 - y0; if (d > -1e-9 && d < 1e-9) { if (y0 < b[1] || y0 > b[3]) return false; } else { r = (b[1] - y0) / d; var k = (b[3] - y0) / d; if (r > k) { var w = r; r = k; k = w; } if (r > t0) t0 = r; if (k < t1) t1 = k; if (t0 > t1) return false; }
    return true;
  }
  function lato3(ax, ay, bx, by, cx, cy) { return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax); }
  function segSeg(a, b) { return lato3(a[0], a[1], a[2], a[3], b[0], b[1]) * lato3(a[0], a[1], a[2], a[3], b[2], b[3]) < 0 && lato3(b[0], b[1], b[2], b[3], a[0], a[1]) * lato3(b[0], b[1], b[2], b[3], a[2], a[3]) < 0; }
  function distSeg(p, a, b) { var dx = b[0] - a[0], dy = b[1] - a[1], l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l)) : 0; return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy); }

  /* ---------------- disposizione, tutta in pixel. (0,0) = angolo in alto a sinistra del pezzo ---------------- */
  function disponi(G, s, lato, tg) {
    var GAP = 22, K = { asse: {}, seg: [], frecce: [], punti: [], testi: [], assi: [], saltati: [], id: 0 };
    function mappa(k) { return function (v) { if (!tg || tg.k !== k) return v * s; return v <= tg.a ? v * s : v >= tg.b ? (tg.a + v - tg.b) * s + GAP : tg.a * s + GAP * (v - tg.a) / (tg.b - tg.a); }; }
    var fx = mappa(0), my = mappa(1), w = fx(G.L), h = my(G.H), fy = function (y) { return h - my(y); };
    function vis(p) { return !tg || p[tg.k] <= tg.a || p[tg.k] >= tg.b; }
    K.w = w; K.h = h; K.fx = fx; K.fy = fy; K.GAP = GAP;
    G.fori.forEach(function (f) { f.px = null; });   /* un foro nascosto dal taglio non deve ricordare la posizione della prova di prima */
    var fori = G.fori.filter(function (f) { return vis(f.c); }).map(function (f) { var q = { f: f, c: [fx(f.c[0]), fy(f.c[1])], w: Math.max(3, f.w * s), h: Math.max(3, f.h * s) }; q.b = [q.c[0] - q.w / 2, q.c[1] - q.h / 2, q.c[0] + q.w / 2, q.c[1] + q.h / 2]; if (f.seg) q.seg = f.seg.map(function (p) { return [fx(p[0]), fy(p[1])]; }); f.px = q; return q; });
    function sdf(q, p) { if (q.f.tipo === 'tondo') return Math.hypot(p[0] - q.c[0], p[1] - q.c[1]) - q.w / 2; if (q.seg) return distSeg(p, q.seg[0], q.seg[1]) - q.f.larg * s / 2; return Math.max(Math.abs(p[0] - q.c[0]) - q.w / 2, Math.abs(p[1] - q.c[1]) - q.h / 2); }
    function linea(a, b, c, d, campo, tipo) { var q = { s: [a, b, c, d], campo: campo, tipo: tipo || '', id: K.id }; K.seg.push(q); return q; }
    function freccia(x, y, dx, dy, campo) { K.frecce.push({ x: x, y: y, dx: dx, dy: dy, campo: campo, id: K.id }); }
    function testo(t, box, x, y, anc, rot, campo, valori) { K.testi.push({ t: t, b: box, x: x, y: y, anc: anc, rot: rot, campo: campo, valori: valori, id: K.id }); }
    function foriToccati(b) { for (var i = 0; i < fori.length; i++) { var q = fori[i].b; if (b[0] < q[2] + 7 && b[2] > q[0] - 7 && b[1] < q[3] + 7 && b[3] > q[1] - 7) return true; } return false; }
    function libero(b, segs) { var bb = [b[0] - 2, b[1] - 2, b[2] + 2, b[3] + 2]; return !K.testi.some(function (t) { return tocca(b, t.b, 7); }) && !K.seg.some(function (q) { return segBox(q.s, bb); }) && !foriToccati(b) && !(segs || []).some(function (g) { return K.testi.some(function (t) { return segBox(g, [t.b[0] - 2, t.b[1] - 2, t.b[2] + 2, t.b[3] + 2]); }); }); }

    /* quote lineari. k=0 sotto il pezzo, k=1 a sinistra. Si lavora in (u,v): u lungo la quota, v = distanza dal pezzo */
    function lineari(k) {
      var M = k ? fy : fx, C = catena(G, k, G.corta), tot = k ? G.H : G.L, F0 = k ? T.fila1 - 10 : T.fila1, ultima = -1, conTot = false;
      function uv(u, v) { return k ? [-v, u] : [u, h + v]; }
      function boxuv(u0, u1, v0, v1) { var p = uv(u0, v0), q = uv(u1, v1); return [Math.min(p[0], q[0]), Math.min(p[1], q[1]), Math.max(p[0], q[0]), Math.max(p[1], q[1])]; }
      /* da dove parte la linea di richiamo: il foro (o il contorno) piu' vicino alla quota su quella coordinata */
      function partenza(c) {
        var d = Infinity; G.liberi.forEach(function (f) { if (uguale(f.c[k], c) && f.px) d = Math.min(d, k ? f.px.b[0] : h - f.px.b[3]); });
        if (G.tondo && uguale(c, G.cen[k])) d = Math.min(d, (k ? w : h) / 2);
        if (c < TOL || Math.abs(c - tot) < TOL) { var e = Infinity; G.pol.forEach(function (p) { if (Math.abs(p[k] - c) < 0.02) e = Math.min(e, k ? fx(p[0]) : h - fy(p[1])); }); if (e < Infinity) d = Math.min(d, e); }
        return d === Infinity ? 0 : d;
      }
      function metti(q, fila) {
        var u0 = Math.min(M(q.a), M(q.b)), u1 = Math.max(M(q.a), M(q.b)), z = px(q.campo), lt = largh(q.testo, z), v = F0 + fila * T.fila + (TIPO[q.campo] === 'ing' ? (fila ? T.staccoTot : 4) : 0), fr = T.freccia + (z > 16 ? 2 : 0);
        var pos = [];
        if (u1 - u0 >= lt + 2 * fr + 6) pos.push({ c: (u0 + u1) / 2, den: true });
        else if (u1 - u0 >= lt + 2) pos.push({ c: (u0 + u1) / 2, punti: true });
        if (TIPO[q.campo] === 'ing' && u1 - u0 >= 2 * lt + 40) [0.3, 0.7].forEach(function (t) { pos.push({ c: u0 + (u1 - u0) * t, den: true }); });
        /* non ci sta: il testo va di fianco, dalla parte piu' esterna */
        var pri = (u0 + u1) / 2 < (k ? h : w) / 2 ? [-1, 1] : [1, -1];
        pri.forEach(function (d) { pos.push({ c: d < 0 ? u0 - fr - 8 - lt / 2 : u1 + fr + 8 + lt / 2, lato: d }); });
        return pos.some(function (p) {
          var b = k ? boxuv(p.c - lt / 2, p.c + lt / 2, v + 4 - z * 0.08, v + 4 + z * 0.78) : boxuv(p.c - lt / 2, p.c + lt / 2, v - 4 - z * 0.78, v - 4 + z * 0.08);
          var st = p.lato < 0 ? p.c - lt / 2 : u0, en = p.lato > 0 ? p.c + lt / 2 : u1;
          var A = uv(st, v), B = uv(en, v), nuovi = [[A[0], A[1], B[0], B[1]]];
          [q.a, q.b].forEach(function (c) { var g = partenza(c), a = uv(M(c), -(g - T.stacco)), z = uv(M(c), v + 4); nuovi.push([a[0], a[1], z[0], z[1]]); });
          if (!libero(b, nuovi)) return false; 
          /* la linea di misura non si appoggia sopra un'altra della stessa fila */
          if (K.seg.some(function (g) { return g.k === k && g.fila === fila && g.u0 < en - 1 && g.u1 > st + 1; })) return false;
          K.id++; K.asse[K.id] = [k ? 'y' : 'x', q.campo === 'off' ? (q.a < TOL ? '1' : '2') : '']; nuovi.forEach(function (g, i) { var L0 = linea(g[0], g[1], g[2], g[3], q.campo, i ? 'rich' : 'mis'); if (!i) { L0.k = k; L0.fila = fila; L0.u0 = st; L0.u1 = en; } });
          [[u0, -1], [u1, 1]].forEach(function (y) { var P = uv(y[0], v), d = p.den ? y[1] : -y[1]; if (p.punti || (p.lato && p.lato !== y[1])) K.punti.push({ x: P[0], y: P[1], campo: q.campo, id: K.id }); else freccia(P[0], P[1], k ? 0 : d, k ? d : 0, q.campo); });
          var tp = uv(p.c, k ? v + 4 : v - 4); testo(q.testo, b, tp[0], tp[1], 'middle', !!k, q.campo, q.valori); ultima = Math.max(ultima, fila); return true;
        });
      }
      function progressive() {
        /* tante posizioni irregolari: quote progressive dallo spigolo, un numero per posizione, allargati quanto basta */
        /* il totale e' l'ultimo numero della serie, scritto da ingombro: cosi' non puo' mancare */
        var PT = PR.concat([{ a: 0, b: tot, testo: num(tot), valori: [tot], campo: k ? 'H' : 'L' }]), us = PT.map(function (q) { return M(q.b); }), pas = T.testo + 6, ord = PT.map(function (_, i) { return i; }).sort(function (a, b) { return us[a] - us[b]; }), pu = [];
        ord.forEach(function (i, z) { pu[i] = z ? Math.max(us[i], pu[ord[z - 1]] + pas) : us[i]; });
        var ecc = pu[ord[ord.length - 1]] - us[ord[ord.length - 1]]; if (ecc > 0) ord.forEach(function (i) { pu[i] -= ecc / 2; });
        for (var z = 1; z < ord.length; z++) pu[ord[z]] = Math.max(pu[ord[z]], pu[ord[z - 1]] + pas);
        if (pas * PT.length > (k ? h : w) + 80) { G.avvisi.push('troppe posizioni diverse ' + (k ? 'in altezza' : 'in larghezza') + ' (' + PR.length + '): serve la tabella dei fori'); }
        else { var mx = Math.max.apply(null, PT.map(function (q) { return largh(q.testo, px(q.campo)); })); var S0 = 24; for (; S0 < 120; S0 += 12) if (!PT.some(function (q, i) { var z = px(q.campo), tb = boxuv(pu[i] - z * 0.42, pu[i] + z * 0.42, S0, S0 + largh(q.testo, z)); return K.testi.some(function (t) { return tocca(tb, t.b, 7); }); })) break;   /* piu' in fuori finche' non tocca le quote dell'altro lato */
          PT.forEach(function (q, i) {
          K.id++; K.asse[K.id] = [k ? 'y' : 'x', '']; var g = partenza(q.b), a = uv(us[i], -(g - T.stacco)), b = uv(us[i], 8), c = uv(pu[i], S0 - 4), z = px(q.campo), lt = largh(q.testo, z); linea(a[0], a[1], b[0], b[1], q.campo, 'rich'); linea(b[0], b[1], c[0], c[1], q.campo, 'rich');
          var tb = boxuv(pu[i] - z * 0.42, pu[i] + z * 0.42, S0, S0 + lt), p = uv(pu[i], S0 + lt / 2); if (K.testi.some(function (t) { return tocca(tb, t.b, 3); })) K.saltati.push('urto'); testo(q.testo, tb, p[0] + (k ? 0 : z * 0.36), p[1] + (k ? z * 0.36 : 0), 'middle', !k, q.campo, q.valori); }); F0 = S0 + mx + 24; conTot = true; }
      }
      function totale() {
        /* totale, sempre nella fila piu' esterna. Un pezzo tondo ha un solo totale: Ø */
        if ((G.tondo && k) || conTot) return true;
        var Q = { a: 0, b: tot, testo: (G.tondo ? 'Ø' : '') + num(tot), valori: [tot], campo: G.tondo ? 'De' : k ? 'H' : 'L' };
        for (var f = ultima + 1, u = f + 9; f < u; f++) if (metti(Q, f)) return true;
        K.saltati.push(Q.testo); K.saltati.push('ingombro'); K.saltati.push('ingombro'); return false;   /* pesa il triplo: si preferisce un'altra disposizione */
      }
      /* si prova: prima le corte vicino al pezzo; se qualcosa non ci sta, prima le lunghe; se ancora no, quote progressive dallo spigolo (una linea sola, un numero per foro) */
      var PR = unici(G.liberi.map(function (f) { return f.c[k]; })).map(function (c) { return { a: 0, b: c, testo: num(c), valori: [c], campo: 'pos' }; });
      var foto = function () { return { s: K.seg.length, f: K.frecce.length, p: K.punti.length, t: K.testi.length, x: K.saltati.length, a: G.avvisi.length }; }, F1 = F0, qui = foto(), prove = [1, -1];
      if (C.progressive) prove = []; if (PR.length > 1 && !G.tondo && (!G.soloCatena || !prove.length)) prove.push(0);
      if (!prove.length) prove = [1];
      function torna() { K.seg.length = qui.s; K.frecce.length = qui.f; K.punti.length = qui.p; K.testi.length = qui.t; K.saltati.length = qui.x; G.avvisi.length = qui.a; ultima = -1; F0 = F1; conTot = false; }
      function prova(v) {
        torna();
        if (!v) progressive(); else C.slice().sort(function (p, q) { return v * ((p.b - p.a) - (q.b - q.a)); }).forEach(function (q) { for (var f = 0; f < 5; f++) if (metti(q, f)) return; K.saltati.push(q.testo); });
        totale(); return (K.saltati.length - qui.x) + (G.avvisi.length - qui.a) * PR.length;
      }
      var mig = Infinity, qv = prove[0], fatta = prove.some(function (v) { var n = prova(v); if (n < mig) { mig = n; qv = v; } return n === 0; });
      if (!fatta) prova(qv);
    }
    lineari(0); lineari(1);

    /* angoli: arco nel vertice, testo sulla bisettrice, il piu' vicino possibile */
    var polPx = null;
    function dentro(p) { var ins = false, P = polPx || (polPx = G.pol.map(function (q) { return [fx(q[0]), fy(q[1])]; })); for (var i = 0, j = P.length - 1; i < P.length; j = i++) { var a = P[i], b = P[j]; if ((a[1] > p[1]) !== (b[1] > p[1]) && p[0] < (b[0] - a[0]) * (p[1] - a[1]) / (b[1] - a[1]) + a[0]) ins = !ins; } return ins; }
    var fuori = [];
    G.ang.forEach(function (q) {
      var g = q.g * 180 / Math.PI, t = num(Math.round(g * 10) / 10) + '°', lt = largh(t, PX.det), v = [fx(q.v[0]), fy(q.v[1])], hb = PX.det * 0.43; K.id++;
      for (var r = 40; r < Math.min(w, h * 2); r += 4) {
        var c = [v[0] + q.s * r * Math.cos(q.g / 2), v[1] - r * Math.sin(q.g / 2)], b = [c[0] - lt / 2, c[1] - hb, c[0] + lt / 2, c[1] + hb];
        if ([[b[0] - 5, b[1] - 4], [b[2] + 5, b[1] - 4], [b[0] - 5, b[3] + 4], [b[2] + 5, b[3] + 4]].every(dentro) && libero(b)) {
          var ra = Math.max(18, r - lt / 2 - 10), p0 = [v[0] + q.s * ra, v[1]], p1 = [v[0] + q.s * ra * Math.cos(q.g), v[1] - ra * Math.sin(q.g)];
          K.arco = (K.arco || []).concat([{ d: 'M' + p0.join(' ') + 'A' + ra + ' ' + ra + ' 0 0 ' + (q.s > 0 ? 0 : 1) + ' ' + p1.join(' '), campo: 'ang', id: K.id }]);
          testo(t, b, c[0], c[1] + hb - 1, 'middle', false, 'ang', [Math.round(g * 10) / 10]); return;
        }
      }
      /* punta troppo stretta per scriverci dentro: arco piccolo e richiamo fuori */
      var ra2 = Math.min(26, Math.min(w, h) * 0.5), pm = [v[0] + q.s * ra2 * Math.cos(q.g / 2), v[1] - ra2 * Math.sin(q.g / 2)];
      K.arco = (K.arco || []).concat([{ d: 'M' + (v[0] + q.s * ra2) + ' ' + v[1] + 'A' + ra2 + ' ' + ra2 + ' 0 0 ' + (q.s > 0 ? 0 : 1) + ' ' + (v[0] + q.s * ra2 * Math.cos(q.g)) + ' ' + (v[1] - ra2 * Math.sin(q.g)), campo: 'ang', id: K.id }]);
      fuori.push({ id: K.id, campo: 'ang', testo: t, n: 1, v: [Math.round(g * 10) / 10], anc: [{ px: pm }] });
    });

    (G.centro || []).forEach(function (q) {
      var lt = largh(q.s, PX.alt), c = [fx(q.p[0]), fy(q.p[1])], b = [c[0] - lt / 2, c[1] - 7, c[0] + lt / 2, c[1] + 7]; if (!vis(q.p)) return;
      if ([[b[0] - 6, b[1] - 4], [b[2] + 6, b[1] - 4], [b[0] - 6, b[3] + 4], [b[2] + 6, b[3] + 4]].every(dentro) && libero(b)) { K.id++; testo(q.s, b, c[0], c[1] + 5.5, 'middle', false, 'centro', []); }
    });
    /* richiami: fori uguali, raggi, smussi. Si prova ogni foro del gruppo e ogni posto, vince il piu' corto che non tocca niente */
    G.rich.concat(fuori).sort(function (p, q) { return p.anc.length - q.anc.length; }).forEach(function (r) {
      var z0 = px(r.campo), lt = Math.max(largh(r.testo, z0), r.righe ? largh(r.righe, z0) : 0), alt = r.righe ? 37 : 17, best = null, anc = r.anc.filter(function (a) { return a.px || (a.foro ? a.foro.px : vis(a.p)); });
      if (!anc.length) anc = r.anc.slice(0, 1).filter(function (a) { return !a.foro; });
      if (anc.length > 48) anc = anc.slice().sort(function (p, q) { var a = p.foro ? p.foro.c : p.p, b = q.foro ? q.foro.c : q.p; return b[0] + b[1] - a[0] - a[1]; }).slice(0, 48);
      var posti = [];
      if (lato === 'destra') for (var y = -22; y <= h + 22; y += 4) posti.push({ e: [w + 16, y], d: 1 });
      else for (var f = 0; f < 3; f++) for (var x = -30; x <= w + 40; x += 5) { posti.push({ e: [x, -20 - f * 24], d: 1 }); posti.push({ e: [x, -20 - f * 24], d: -1 }); }
      if (r.anc.length === 1 && r.anc[0].p) for (var bx = -8; bx >= -24; bx -= 4) for (var by = h + 10; by <= h + 22; by += 4) posti.push({ e: [bx, by], d: -1, ang: true });   /* uno smusso solo: anche nell'angolo in basso a sinistra, fuori dal pezzo */
      /* mentre si scrive il richiamo resta dov'era rispetto al suo foro, se li' e' ancora libero; se no si cerca da capo */
      var pre = G.prima && G.prima.r[r.campo + r.n], pr = G.veloce && pre, dove = function (a) { var c = a.foro ? a.foro.c : a.p; return c ? [c[0] / G.L, c[1] / G.H] : [0, 0]; },
        /* lo stesso foro di prima si riconosce da dove sta nel pezzo, non dal numero d'ordine: il lettore puo' dare i fori in un altro ordine */
        ap = pre ? r.anc.reduce(function (m, a) { var u = dove(a), k = Math.hypot(u[0] - pre.u[0], u[1] - pre.u[1]); return !m || k < m.k - 1e-6 ? { a: a, k: k } : m; }, null).a : null, a1 = pr && pr.o && ap, c1 = a1 && anc.indexOf(a1) >= 0 && (a1.px || (a1.foro ? a1.foro.px.c : [fx(a1.p[0]), fy(a1.p[1])]));
      if (c1) { cerco(posti.filter(function (p) { return p.d === pr.d && Math.abs(p.e[0] - c1[0] - pr.o[0]) < 9 && Math.abs(p.e[1] - c1[1] - pr.o[1]) < 9; }), [a1]); if (best && best.c + best.f - best.len > pr.x + 30) best = null; }
      if (!best) cerco(posti, anc);
      function cerco(posti, anc) { posti.forEach(function (p) {
        var x0 = p.e[0] + p.d * 12, b = p.d > 0 ? [x0, p.e[1] - 8, x0 + lt, p.e[1] - 8 + alt] : [x0 - lt, p.e[1] - 8, x0, p.e[1] - 8 + alt];
        if (!p.ang && lato !== 'destra' && (b[0] < -40 || b[2] > w + 60 || b[3] > -4)) return;
        if (!libero(b) || K.testi.some(function (t) { return t.rich && tocca(b, t.b, 9); }) || K.seg.some(function (o) { return o.tipo === 'guida' && Math.hypot(o.s[2] - p.e[0], o.s[3] - p.e[1]) < 16; })) return;
        anc.forEach(function (a) {
          var fedele = pre && pre.d === p.d && ap === a ? 45 : 0;
          var c, S, q = a.foro && a.foro.px, cc = a.px || (q ? q.c : [fx(a.p[0]), fy(a.p[1])]);
          if (best && Math.hypot(p.e[0] - cc[0], p.e[1] - cc[1]) - (q ? Math.max(q.w, q.h) / 2 : 0) - fedele >= best.c) return;   /* gia' piu' lungo del migliore */
          if (q) { var i0 = 0, i1 = 1; for (var z = 0; z < 24; z++) { var m = (i0 + i1) / 2; if (sdf(q, [q.c[0] + (p.e[0] - q.c[0]) * m, q.c[1] + (p.e[1] - q.c[1]) * m]) < 0) i0 = m; else i1 = m; } c = [q.c[0] + (p.e[0] - q.c[0]) * i1, q.c[1] + (p.e[1] - q.c[1]) * i1]; }
          else c = a.px || [fx(a.p[0]), fy(a.p[1])];
          S = [c[0], c[1], p.e[0], p.e[1]]; var S2 = [p.e[0], p.e[1], x0 - p.d * 3, p.e[1]], len = Math.hypot(S[2] - S[0], S[3] - S[1]);
          if (len < 12) return;
          if ([S, S2].some(function (g) { return K.testi.some(function (t) { return segBox(g, [t.b[0] - 3, t.b[1] - 3, t.b[2] + 3, t.b[3] + 3]); }) || K.seg.some(function (o) { return o.tipo !== 'rich' && segSeg(g, o.s); }); })) return;
          var incroci = K.seg.filter(function (o) { return o.tipo === 'rich' && segSeg(S, o.s); }).length * 50;
          /* quanti altri fori attraversa: ci si ferma appena non puo' piu' vincere, o a 12 (oltre conta uguale) */
          var male = 0, base = len - (incroci ? 0 : fedele) + incroci, sx0 = Math.min(S[0], S[2]) - 2, sx1 = Math.max(S[0], S[2]) + 2, sy0 = Math.min(S[1], S[3]) - 2, sy1 = Math.max(S[1], S[3]) + 2, ob = [0, 0, 0, 0];
          if (best && base >= best.c) return;
          for (var io = 0; io < fori.length && male < 12; io++) { var o = fori[io], B0 = o.b; if (B0[0] > sx1 || B0[2] < sx0 || B0[1] > sy1 || B0[3] < sy0 || o === q) continue; ob[0] = B0[0] - 2; ob[1] = B0[1] - 2; ob[2] = B0[2] + 2; ob[3] = B0[3] + 2; if (segBox(S, ob)) { male++; if (best && base + male * 220 >= best.c) return; } }
          /* meglio corto, inclinato e verso l'alto; per i raggi meglio da fuori */
          var inc = Math.abs(S[3] - S[1]) / len, costo = base + male * 220 +   /* sopra altri fori solo se non c'e' altra strada (lamiera forata) */
             (inc < 0.2 ? 14 : 0) + (inc > 0.97 ? 14 : 0) + (S[3] > S[1] ? 6 : 0) + (!q && dentro([c[0] + (S[2] - c[0]) * 0.1, c[1] + (S[3] - c[1]) * 0.1]) ? 400 : 0) + Math.max(0, b[2] - w) * (lato === 'destra' ? 0 : 0.6) + Math.max(0, -b[0]) * 0.6 + (p.ang ? 20 : lato !== 'destra' ? -p.e[1] * 0.8 : 0);
          if (!best || costo < best.c) best = { u: dove(a), o: [p.e[0] - cc[0], p.e[1] - cc[1]], f: incroci ? 0 : fedele, c: costo, S: S, S2: S2, b: b, x0: x0, d: p.d, y: p.e[1], len: len };
        });
      }); }
      if (!best) { K.saltati.push(r.testo); return; } if (r.id) { var tieni = K.id; K.id = r.id; } else K.id++;
      linea(best.S[0], best.S[1], best.S[2], best.S[3], r.campo, 'guida'); linea(best.S2[0], best.S2[1], best.S2[2], best.S2[3], r.campo, 'guida');
      (K.scelte = K.scelte || {})[r.campo + r.n] = { u: best.u, d: best.d, o: best.o, x: best.c + best.f - best.len };
      K.punte = (K.punte || []).concat([[best.S[0], best.S[1], r.campo, r.testo]]); freccia(best.S[0], best.S[1], (best.S[0] - best.S[2]) / best.len, (best.S[1] - best.S[3]) / best.len, r.campo);
      var an = best.d > 0 ? 'start' : 'end'; testo(r.testo, [best.b[0], best.b[1], best.b[2], best.b[1] + 17], best.x0, best.y + 5.6, an, false, r.campo, (r.n > 1 ? [r.n] : []).concat(r.v)); K.testi[K.testi.length - 1].rich = true;
      if (r.righe) testo(r.righe, [best.b[0], best.b[1] + 20, best.b[2], best.b[3]], best.x0, best.y + 25.9, an, false, r.c2, r.v2), K.testi[K.testi.length - 1].rich = true;
      if (r.id) K.id = tieni;
    });
    /* ingombro finale */
    var B = [0, 0, w, h]; function cresci(b) { B[0] = Math.min(B[0], b[0]); B[1] = Math.min(B[1], b[1]); B[2] = Math.max(B[2], b[2]); B[3] = Math.max(B[3], b[3]); }
    K.testi.forEach(function (t) { cresci(t.b); }); K.seg.forEach(function (q) { cresci([Math.min(q.s[0], q.s[2]), Math.min(q.s[1], q.s[3]), Math.max(q.s[0], q.s[2]), Math.max(q.s[1], q.s[3])]); });
    K.B = B; return K;
  }

  /* la scala piu' grande che fa stare tutto nel riquadro: si prova, si guarda quanto spazio prendono le quote, si corregge */
  /* prima si cerca la catena completa (30 | 240 | 30), che e' quella scelta; le quote progressive dallo spigolo solo se la catena non ci sta o rimpicciolirebbe troppo il pezzo */
  function cerca(G, W, Hd, lato, m0) {
    if (G.tondo || !G.liberi.length) return cercaCon(G, W, Hd, lato, m0);
    var av = G.avvisi.slice(), sm = Math.min((W - 76) / G.L, (Hd - 62) / G.H); G.soloCatena = true; var K = cercaCon(G, W, Hd, lato, m0); G.soloCatena = false;
    if (!K.saltati.length && G.avvisi.length === av.length && (K.tg || K.s >= sm * 0.5)) return K;
    G.avvisi = av; return cercaCon(G, W, Hd, lato, m0);
  }
  function cercaCon(G, W, Hd, lato, m0) {
    var m = m0 ? m0.slice() : [60, 16, 30, 66], K = null, s = 1, tg = null, buono = null;
    for (var i = 0; i < 9; i++) {
      tg = interrompi(G, W - m[0] - m[2], Hd - m[1] - m[3]);
      var lx = G.L - (tg && tg.k === 0 ? tg.b - tg.a : 0), ly = G.H - (tg && tg.k === 1 ? tg.b - tg.a : 0);
      s = Math.max(1e-4, Math.min((W - m[0] - m[2] - (tg && tg.k === 0 ? 22 : 0)) / lx, (Hd - m[1] - m[3] - (tg && tg.k === 1 ? 22 : 0)) / ly));
      if (tg) s = Math.min(s, 92 / (tg.k ? G.L : G.H));
      G.avvisi = G.avvisi.filter(function (a) { return !/^troppe/.test(a); });
      K = disponi(G, s, lato, tg); K.s = s; K.tg = tg;
      var n = [-K.B[0] + T.bordo, -K.B[1] + T.bordo, K.B[2] - K.w + T.bordo, K.B[3] - K.h + T.bordo];
      var entra = n[0] + K.w + n[2] <= W + 0.5 && n[1] + K.h + n[3] <= Hd + 0.5;
      if (entra && (!buono || K.saltati.length < buono.saltati.length || K.saltati.length === buono.saltati.length && s > buono.s)) buono = K;
      K.m = m; if (n.every(function (v, j) { return Math.abs(v - m[j]) < 0.6; }) || (m0 && entra && !K.saltati.length && n.every(function (v, j) { return Math.abs(v - m[j]) < 8; }))) break;   /* mentre si scrive si parte dai margini di prima: quasi sempre basta un giro */
      m = i < 5 ? n : n.map(function (v, j) { return Math.max(v, m[j]); });
    }
    /* riquadro basso: rimpicciolendo il pezzo i numeri finiscono di fianco, chiedono altro posto e il pezzo si riduce a un puntino.
       Allora si parte dal piu' grande possibile e si scende: vince il primo in cui stanno tutte le quote; se non stanno mai, meglio un pezzo che si vede, con l'avviso */
    if (!K.tg) {
      var sm = Math.min((W - 76) / G.L, (Hd - 62) / G.H), meglio = null, av = G.avvisi;
      if (sm > 0 && (!buono || buono.s < sm * 0.62)) for (var u = sm; u > (buono ? Math.max(buono.s * 1.06, sm * 0.12) : sm * 0.12); u *= 0.93) {
        G.avvisi = av.filter(function (a) { return !/^troppe/.test(a); }); var K1 = disponi(G, u, lato, null); K1.s = u; K1.tg = null; K1.m = [-K1.B[0] + T.bordo, -K1.B[1] + T.bordo, K1.B[2] - K1.w + T.bordo, K1.B[3] - K1.h + T.bordo];
        if (K1.B[2] - K1.B[0] + 2 * T.bordo > W + 0.5 || K1.B[3] - K1.B[1] + 2 * T.bordo > Hd + 0.5) continue;
        if (!K1.saltati.length) { meglio = K1; av = G.avvisi; break; } if (!meglio || K1.saltati.length < meglio.saltati.length) { meglio = K1; }
      }
      if (meglio && (!buono || meglio.saltati.length <= buono.saltati.length || buono.s < sm * 0.3)) buono = meglio; else G.avvisi = av;
    }
    return buono || K;
  }

  function disegna(o, opz) {
    opz = Object.assign({}, o, opz || {}); var W = opz.larghezza || 520, Hd = opz.altezza || 340, G; Object.assign(T, Hd < 235 ? STRETTO : LARGO);
    /* negli sviluppi senza fori (coni, tubi) i raggi si spostano troppo: li' si riparte da capo */
    var prec = opz.veloce && opz.prima, gia = prec && prec.lato; if (opz.prima && !(opz.fori || []).length) opz.prima = null;
    G = leggi(opz);
    if (!(G.L > 0) || !(G.H > 0)) return null;
    /* mentre si scrive si tiene il lato di prima, se ci sta tutto; appena ci si ferma si riprovano tutti e due */
    var K = gia && G.rich.length ? cerca(G, W, Hd, gia, prec && prec.m) : null; if (K && K.saltati.length) { K = null; G = leggi(opz); } else if (K && gia === 'sopra') K.lato = 'sopra';
    if (!K) {     K = cerca(G, W, Hd, 'destra', !G.rich.length && prec && prec.m); if (G.rich.length) { var K2 = cerca(leggi(opz), W, Hd, 'sopra'), G1 = K.saltati.length - K2.saltati.length; if (G1 > 0 || (G1 === 0 && K2.s > K.s * (!opz.prima ? 1.04 : opz.prima.lato === 'sopra' ? 0.9 : 1.18))) { K = K2; K.lato = 'sopra'; } } }
    /* le coordinate dei fori in pixel vanno rifatte per la soluzione scelta */
    var ox = (W - (K.B[2] - K.B[0])) / 2 - K.B[0], oy = (Hd - (K.B[3] - K.B[1])) / 2 - K.B[1], f1 = function (v) { return v.toFixed(2); };
    function el(t, at, k) { var e = document.createElementNS(NS, t); Object.keys(at).forEach(function (q) { if (at[q] != null) e.setAttribute(q, at[q]); }); (k || []).forEach(function (q) { e.append(q); }); return e; }
    var svg = el('svg', { class: 'quote' + (opz.classe ? ' ' + opz.classe : ''), viewBox: '0 0 ' + W + ' ' + Hd, width: '100%', role: 'img', 'aria-label': 'Disegno quotato, ingombro ' + num(G.L) + ' per ' + num(G.H) + ' millimetri', 'data-scala': K.s.toFixed(4), 'data-interrotto': K.tg ? 'si' : null }), g = el('g', { transform: 'translate(' + f1(ox) + ' ' + f1(oy) + ')' }); svg.append(g); var corpo = el('g', { class: 'q-corpo' }); g.append(corpo);
    /* pezzo: contorno pieno, fori vuoti (regola pari-dispari) */
    function percorso(dx, dy) {
      var X = function (p) { return (p[0] * K.s + dx).toFixed(2) + ' ' + (dy - p[1] * K.s).toFixed(2); }, d = '';
      [G.est].concat(G.fori.map(function (f) { return f.bs; })).forEach(function (bs) {
        bs.forEach(function (e, i) {
          if (e.t === 'C') { var r = Math.max(e.r * K.s, 1.6), c = [e.c[0] * K.s + dx, dy - e.c[1] * K.s]; d += 'M' + f1(c[0] + r) + ' ' + f1(c[1]) + 'A' + f1(r) + ' ' + f1(r) + ' 0 1 0 ' + f1(c[0] - r) + ' ' + f1(c[1]) + 'A' + f1(r) + ' ' + f1(r) + ' 0 1 0 ' + f1(c[0] + r) + ' ' + f1(c[1]) + 'Z'; return; }
          if (!i) d += 'M' + X(e.t === 'L' ? e.a : e.p0);
          if (e.t === 'L') d += 'L' + X(e.b); else d += 'A' + f1(e.r * K.s) + ' ' + f1(e.r * K.s) + ' 0 ' + (ampiezza(e).d > Math.PI ? 1 : 0) + ' ' + (e.ccw ? 0 : 1) + ' ' + X(e.p1);
          if (i === bs.length - 1) d += 'Z';
        });
      });
      return d;
    }
    if (!K.tg) corpo.append(el('path', { class: 'q-pezzo', 'fill-rule': 'evenodd', d: percorso(0, K.h) }));
    else {
      /* vista interrotta: due finestre sullo stesso pezzo, chiuse da due linee ondulate */
      disegna.n = (disegna.n || 0) + 1; var k = K.tg.k, a = K.tg.a * K.s, id = 'q-taglio-' + disegna.n, onda = function (z) { var q = k ? K.w : K.h, d = '', n = Math.max(2, Math.round(q / 26)), p = q / n; for (var i = 0; i < n; i++) { var u = i * p, v = 3.2 * (i % 2 ? -1 : 1), P = function (u, v) { return k ? f1(u) + ' ' + f1(z + v) : f1(z + v) + ' ' + f1(u); }; d += (i ? '' : 'M' + P(0, 0)) + 'C' + P(u + p * 0.35, v) + ' ' + P(u + p * 0.65, v) + ' ' + P(u + p, 0); } return d; };
      var Z = k ? [[-9, K.h - a, K.w + 18, a + 9], [-9, -9, K.w + 18, K.h - a - K.GAP + 9]] : [[-9, -9, a + 9, K.h + 18], [a + K.GAP, -9, K.w - a - K.GAP + 9, K.h + 18]];
      var spo = (K.tg.a - K.tg.b) * K.s + K.GAP, D = k ? [[0, K.h], [0, K.h - spo]] : [[0, K.h], [spo, K.h]];
      Z.forEach(function (z, i) { g.append(el('clipPath', { id: id + i }, [el('rect', { x: f1(z[0]), y: f1(z[1]), width: f1(z[2]), height: f1(z[3]) })]), el('g', { 'clip-path': 'url(#' + id + i + ')' }, [el('path', { class: 'q-pezzo', 'fill-rule': 'evenodd', d: percorso(D[i][0], D[i][1]) })])); });
      [k ? K.h - a : a, k ? K.h - a - K.GAP : a + K.GAP].forEach(function (z) { g.append(el('path', { class: 'q-onda', d: onda(z) })); });
    }
    /* assi dei fori, cerchio dei fori */
    var assi = '';
    (G.cerchi || []).forEach(function (c) { corpo.append(el('circle', { class: 'q-asse', cx: f1(K.fx(G.cen[0])), cy: f1(K.fy(G.cen[1])), r: f1(c.D / 2 * K.s) })); });
    G.fori.forEach(function (f) { if (K.tg && f.c[K.tg.k] > K.tg.a && f.c[K.tg.k] < K.tg.b) return; if (G.fori.length > 60) return; var x = K.fx(f.c[0]), y = K.fy(f.c[1]), a = f.w * K.s / 2 + 4, b = f.h * K.s / 2 + 4; assi += 'M' + f1(x - a) + ' ' + f1(y) + 'H' + f1(x + a) + 'M' + f1(x) + ' ' + f1(y - b) + 'V' + f1(y + b); });
    if (assi) corpo.append(el('path', { class: 'q-asse', d: assi }));
    /* ogni quota e' un gruppo: prima tutte le linee, sopra tutti i numeri (la targhetta accesa copre le linee, mai un altro numero) */
    var GL = el('g', { class: 'q-linee' }), GT = el('g', { class: 'q-numeri' }), gl = {}, gt = {}, quanti = {}, chiavi = {};
    function gruppo(q, dove, dentro) {
      if (dove[q.id]) return dove[q.id];
      if (!chiavi[q.id]) { quanti[q.campo] = (quanti[q.campo] || 0) + 1; chiavi[q.id] = q.campo + '-' + quanti[q.campo]; }
      var e = el('g', { class: 'q-g t-' + (TIPO[q.campo] || 'pos'), 'data-q': q.id, 'data-chiave': chiavi[q.id], 'data-campo': q.campo, 'data-tipo': TIPO[q.campo] || 'pos', 'data-asse': (K.asse[q.id] || [])[0] || null, 'data-lato': (K.asse[q.id] || [])[1] || null }); dentro.append(e); return (dove[q.id] = e);
    }
    K.testi.forEach(function (t) { gruppo(t, gt, GT); });
    K.seg.forEach(function (q) { var e = el('path', { class: 'q-l ' + q.tipo, d: 'M' + q.s.slice(0, 2).map(f1).join(' ') + 'L' + q.s.slice(2).map(f1).join(' ') }); e.q = q.s; gruppo(q, gl, GL).append(e); });
    (K.arco || []).forEach(function (q) { gruppo(q, gl, GL).append(el('path', { class: 'q-l mis', d: q.d })); });
    K.frecce.forEach(function (q) { var F = T.freccia + (TIPO[q.campo] === 'ing' ? 2 : 0), l = F * 0.34, n = [-q.dy, q.dx], a = [q.x - q.dx * F, q.y - q.dy * F], e = el('path', { class: 'q-f', d: 'M' + f1(q.x) + ' ' + f1(q.y) + 'L' + f1(a[0] + n[0] * l) + ' ' + f1(a[1] + n[1] * l) + 'L' + f1(a[0] - n[0] * l) + ' ' + f1(a[1] - n[1] * l) + 'Z' }); e.q = [q.x, q.y]; gruppo(q, gl, GL).append(e); });
    K.punti.forEach(function (q) { var e = el('circle', { class: 'q-f', cx: f1(q.x), cy: f1(q.y), r: 2.6 }); e.q = [q.x, q.y]; gruppo(q, gl, GL).append(e); });
    /* ogni testo sa a quale campo appartiene: toccarlo porta al campo */
    K.testi.forEach(function (t, it) {
      /* un richiamo su due righe ha una targhetta sola */
      var due = K.testi[it + 1], pre = K.testi[it - 1], b = t.rich && due && due.id === t.id ? [Math.min(t.b[0], due.b[0]), t.b[1], Math.max(t.b[2], due.b[2]), due.b[3]] : t.b, seconda = t.rich && pre && pre.id === t.id, p = 3, e = el('g', { class: 'q-n' }), x = el('text', { class: 'q-t', x: f1(t.x), y: f1(t.y), 'text-anchor': t.anc, 'font-size': px(t.campo), transform: t.rot ? 'rotate(-90 ' + f1(t.x) + ' ' + f1(t.y) + ')' : null, 'data-campo': t.campo, 'data-valori': (t.valori || []).map(R2).join('|') });
      x.textContent = t.t; e.q = [t.x, t.y]; e.v = t.valori || []; e.scritto = t.t;
      if (seconda) e.append(x); else e.append(el('rect', { class: 'q-targa', x: f1(b[0] - p - (t.rot ? 0 : 1.5)), y: f1(b[1] - p - (t.rot ? 1.5 : 0)), width: f1(b[2] - b[0] + 2 * p + (t.rot ? 0 : 3)), height: f1(b[3] - b[1] + 2 * p + (t.rot ? 3 : 0)), rx: 5 }), x); gt[t.id].append(e);
    });
    /* zona da toccare piu' larga della linea: 16 px */
    K.seg.forEach(function (q) { if (q.tipo !== 'rich') gl[q.id].append(el('path', { class: 'q-tocco', d: 'M' + q.s.slice(0, 2).map(f1).join(' ') + 'L' + q.s.slice(2).map(f1).join(' ') })); });
    g.append(GL, GT); svg.q = { ox: ox, oy: oy, w: K.w, h: K.h, s: K.s, fx: K.fx, fy: K.fy, inv: function (x, y) {
      function i(k, u) { var t = K.tg; if (!t || t.k !== k) return u / K.s; var a = t.a * K.s; return u <= a ? u / K.s : u >= a + K.GAP ? t.b + (u - a - K.GAP) / K.s : t.a; }
      return [i(0, x - ox), i(1, K.h - (y - oy))]; } };
    if (opz.accesa) segna(svg, delCampo(opz.accesa));
    var out = { scelte: { r: K.scelte || {}, lato: K.lato || 'destra', m: K.m }, svg: svg, tipi: ['ing', 'pos', 'fori', 'det', 'alt'].filter(function (t) { return K.testi.some(function (q) { return TIPO[q.campo] === t; }); }), quote: K.testi.map(function (t) { return { tipo: TIPO[t.campo], campo: t.campo, testo: t.t, valori: t.valori }; }), saltate: K.saltati.filter(function (q) { return q !== 'ingombro' && q !== 'urto'; }), avvisi: G.avvisi, punte: (K.punte || []).filter(function (q) { return q[2] === 'd' && !G.fori.some(function (f) { if (K.tg && f.c[K.tg.k] > K.tg.a && f.c[K.tg.k] < K.tg.b) return false; var dx = Math.abs(q[0] - K.fx(f.c[0])), dy = Math.abs(q[1] - K.fy(f.c[1])); return dx <= Math.max(3, f.w * K.s) / 2 + 1.5 && dy <= Math.max(3, f.h * K.s) / 2 + 1.5; }); }).map(function (q) { return q[3]; }), scala: K.s, interrotto: !!K.tg };
    return out;
  }

  /* ---------------- quote vive ---------------- */
  /* «off» = tutte; «off:x» = solo in orizzontale; «off:x:2» = solo quella verso il bordo lontano. Su un pezzo tondo le posizioni sono «pos» */
  function delCampo(s) { var p = s.split(':'); return function (e) { var c = e.getAttribute('data-campo'); return (c === p[0] || (p[0] === 'off' && c === 'pos')) && (!p[1] || e.getAttribute('data-asse') === p[1]) && (!p[2] || e.getAttribute('data-lato') === p[2]); }; }
  function segna(svg, quale) { var n = 0; svg.querySelectorAll('.q-g').forEach(function (e) { var s = !!(quale && quale(e)); e.classList.toggle('attiva', s); if (s) n++; }); svg.classList.toggle('ha-attiva', n > 0); return n; }
  function riduci() { try { return matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) { return false; } }
  function leggera() { return document.documentElement.getAttribute('data-leggera') === 'on'; }

  /* dal disegno vecchio al nuovo: si sposta solo con transform e i numeri mostrano SUBITO il valore vero. Se arriva un altro tasto a meta'
     movimento si riparte da dove le cose si vedono in quel momento, senza salti. In Grafica leggera dura meno e si muovono solo pezzo e ingombro */
  function curva(x) { if (x >= 1) return 1; var a = 0, b = 1, t = x; for (var i = 0; i < 14; i++) { t = (a + b) / 2; if (3 * (1 - t) * (1 - t) * t * 0.2 + 3 * (1 - t) * t * t * 0.2 + t * t * t < x) a = t; else b = t; } return 3 * (1 - t) * (1 - t) * t * 0.7 + 3 * (1 - t) * t * t + t * t * t; }
  function scorri(da, a, ms) {
    var vecchi = {}, D = [da.q.ox - a.q.ox, da.q.oy - a.q.oy], vivi = [], solo = leggera(), k = da.moto ? 1 - curva((performance.now() - da.moto.t) / da.moto.ms) : 0; if (!a.animate) return function () {};
    da.querySelectorAll('.q-g').forEach(function (e) { var c = e.getAttribute('data-chiave'); (vecchi[c] = vecchi[c] || []).push(e); });
    var op = { duration: ms, easing: 'cubic-bezier(.2,.7,.2,1)' }; a.moto = { t: performance.now(), ms: ms };
    /* M = [sx, sy, tx, ty]; com'e' adesso sullo schermo un elemento che si sta ancora muovendo */
    function ora(e) { var m = e.m; return m && k > 0.01 ? [1 + (m[0] - 1) * k, 1 + (m[1] - 1) * k, m[2] * k, m[3] * k] : [1, 1, 0, 0]; }
    function muovi(e, m, q) { if (q.every(function (z, j) { return Math.abs(z * m[j % 2] + m[2 + j % 2] - z) < 5; })) return;   /* pochi pixel: niente movimento, si vede gia' giusto e il computer lento respira */
      e.m = m; vivi.push(e.animate([{ transform: 'matrix(' + m[0] + ',0,0,' + m[1] + ',' + m[2] + ',' + m[3] + ')' }, { transform: 'matrix(1,0,0,1,0,0)' }], op)); }
    a.querySelectorAll('.q-g').forEach(function (e) {
      var v = (vecchi[e.getAttribute('data-chiave')] || []).filter(function (o) { return o.parentNode.getAttribute('class') === e.parentNode.getAttribute('class'); })[0];
      if (!v) { vivi.push(e.animate([{ opacity: 0 }, {}], op)); return; }
      if (solo && e.getAttribute('data-tipo') !== 'ing') return;
      var V = Array.prototype.filter.call(v.children, function (c) { return c.q; }), N = Array.prototype.filter.call(e.children, function (c) { return c.q; });
      N.forEach(function (n, i) {
        var o = V[i]; if (!o || o.q.length !== n.q.length) return; var M = ora(o), q = n.q, p = o.q.map(function (z, j) { return z * M[j % 2] + M[2 + j % 2] + D[j % 2]; });
        if (q.length === 2) { muovi(n, [1, 1, p[0] - q[0], p[1] - q[1]], q); return; }
        var sx = Math.abs(q[2] - q[0]) < 0.5 ? 1 : (p[2] - p[0]) / (q[2] - q[0]), sy = Math.abs(q[3] - q[1]) < 0.5 ? 1 : (p[3] - p[1]) / (q[3] - q[1]);
        muovi(n, [sx, sy, p[0] - sx * q[0], p[1] - sy * q[1]], q);
      });
    });
    var pz = a.querySelector('.q-corpo'), pv = da.querySelector('.q-corpo'); if (pz && pv) { var M = ora(pv); muovi(pz, [da.q.w * M[0] / a.q.w, da.q.h * M[1] / a.q.h, M[2] + D[0], M[3] + D[1]], [0, 0, a.q.w, a.q.h]); }
    return function () { vivi.forEach(function (x) { x.cancel(); }); };
  }

  /* monta disegno e legenda in un contenitore e li tiene vivi */
  function monta(host, opz) {
    var S = { opz: Object.assign({}, opz), campo: opz.accesa || '', tipo: '' }, zona = document.createElement('div'), leg = document.createElement('div'), ferma = null;
    zona.className = 'q-zona'; leg.className = 'q-legenda'; leg.setAttribute('role', 'group'); leg.setAttribute('aria-label', 'Tipi di quote'); host.replaceChildren(zona, leg);
    function stato(id) {
      var svg = S.r.svg;
      if (id) segna(svg, function (e) { return e.getAttribute('data-q') === id; });
      else segna(svg, S.campo ? delCampo(S.campo) : null);
      svg.classList.toggle('ha-solo', !!S.tipo && !id && !S.campo); svg.querySelectorAll('.q-g').forEach(function (e) { e.classList.toggle('solo', e.getAttribute('data-tipo') === S.tipo); });
      leg.querySelectorAll('[data-tipo]').forEach(function (b) { if (b.tagName === 'BUTTON') b.setAttribute('aria-pressed', b.getAttribute('data-tipo') === S.tipo ? 'true' : 'false'); });
    }
    function disegno(anima) {
      var prima = S.r, r = disegna(S.opz, { accesa: '', prima: prima ? prima.scelte : null }); if (!r) return;
      if (S.opz.dopo) S.opz.dopo(r.svg, r);
      S.r = r; zona.replaceChildren(r.svg);
      if (!prima || prima.tipi.join() !== r.tipi.join()) leg.replaceChildren.apply(leg, r.tipi.map(function (t) {
        var fermo = !!S.opz.legendaFerma, b = document.createElement(fermo ? 'span' : 'button'), i = document.createElement('i'); if (!fermo) b.type = 'button'; b.setAttribute('data-tipo', t); b.className = 't-' + t; b.append(i, NOMI[t]); b.title = 'Mostra in evidenza: ' + NOMI[t];
        if (fermo) { b.addEventListener('pointerenter', function () { S.tipo = t; stato(); }); b.addEventListener('pointerleave', function () { S.tipo = ''; stato(); }); return b; }
        b.addEventListener('click', function () { S.tipo = S.tipo === t ? '' : t; S.campo = ''; stato(); }); return b;
      }));
      stato(); if (anima && prima && !riduci() && !S.opz.fermo) ferma = scorri(prima.svg, r.svg, leggera() ? 100 : 180); else ferma = null;
    }
    function sopra(ev) { var e = ev.target.closest && ev.target.closest('.q-g'); return e && e.getAttribute('data-q'); }
    zona.addEventListener('pointerover', function (ev) { if (ev.pointerType === 'touch') return; var id = sopra(ev); if (id !== S.id) { S.id = id; stato(id); } });
    zona.addEventListener('pointerleave', function () { S.id = null; stato(); });
    zona.addEventListener('click', function (ev) { var e = ev.target.closest && ev.target.closest('.q-g'); if (!e) return; stato(e.getAttribute('data-q')); if (S.opz.alTocco) S.opz.alTocco(e.getAttribute('data-campo'), e.getAttribute('data-asse'), e.getAttribute('data-lato')); });
    disegno(false);
    return { zona: zona, legenda: leg, get esito() { return S.r; }, aggiorna: function (o) { Object.assign(S.opz, o); disegno(true); }, accendi: function (c) { S.campo = c || ''; S.tipo = ''; stato(); }, solo: function (t) { S.tipo = t || ''; S.campo = ''; stato(); } };
  }

  /* colori dalle variabili: chiaro, scuro e stampa senza toccare il codice */
  var CHIARO = '--q-ing:#14181D;--q-pos:#0B57A8;--q-fori:#0A7350;--q-det:#7A3F8C;--q-targa-t:#FFFFFF;--q-pieno:#EEF1F4;--q-bordo:#14181D;--q-asse:#8A939B';
  var SCURO = '--q-ing:#F2F3F5;--q-pos:#7DB8F5;--q-fori:#5FD0A3;--q-det:#D3A3E3;--q-targa-t:#14181D;--q-pieno:#2A3138;--q-bordo:#DDE2E7;--q-asse:#76818B';
  var STILE = '.quote,.q-legenda{' + CHIARO + '}[data-tema="dark"] .quote,[data-tema="dark"] .q-legenda,.q-scuro .quote,.q-scuro .q-legenda{' + SCURO + '}'
    + '.quote{display:block;font-family:"Inter",system-ui,sans-serif;font-variant-numeric:tabular-nums}'
    + '.t-ing{--c:var(--q-ing)}.t-pos{--c:var(--q-pos)}.t-fori{--c:var(--q-fori)}.t-det{--c:var(--q-det)}.t-alt{--c:var(--q-pos)}'
    + '.quote .q-piega{stroke:var(--q-asse);stroke-width:1.3;stroke-dasharray:9 5;fill:none}.quote .q-piega-t{fill:var(--q-bordo);font-size:12px;font-weight:600;paint-order:stroke;stroke:var(--q-pieno);stroke-width:4px}.quote .q-prova{fill:none;stroke:var(--q-asse);stroke-width:1.4;stroke-dasharray:5 4}.quote .q-mosso{fill:none;stroke:var(--q-pos);stroke-width:2.4}.quote .q-mosso-t{fill:var(--q-pos);font-size:16px;font-weight:700;paint-order:stroke;stroke:var(--q-pieno);stroke-width:5px}.q-mano .quote .q-corpo{cursor:grab}'
    + '.quote .q-pezzo{fill:var(--q-pieno);stroke:var(--q-bordo);stroke-width:2;stroke-linejoin:round;vector-effect:non-scaling-stroke}.quote .q-asse{fill:none;stroke:var(--q-asse);stroke-width:.8;stroke-dasharray:7 2.5 1.5 2.5}.quote .q-onda{fill:none;stroke:var(--q-bordo);stroke-width:1.2}'
    + '.quote .q-l{fill:none;stroke:var(--c);stroke-width:1.2;vector-effect:non-scaling-stroke}.quote .q-l.rich{stroke-width:.8;stroke-opacity:.6}.quote .t-ing .q-l.mis{stroke-width:1.9}.quote .t-det .q-l{stroke-width:.9}'
    + '.quote .q-f{fill:var(--c)}.quote .q-t{fill:var(--c);font-weight:600}.quote .t-ing .q-t{font-weight:700}.quote .t-det .q-t{font-weight:500}'
    + '.quote .q-tocco{fill:none;stroke:transparent;stroke-width:16;pointer-events:stroke}.quote .q-g{cursor:pointer;transition:opacity .14s ease-out}'
    + '.quote .q-targa{fill:var(--c);opacity:0;transform:scale(.92);transform-box:fill-box;transform-origin:center;transition:opacity .14s ease-out,transform .14s ease-out}'
    + '.quote.ha-attiva .q-g,.quote.ha-solo .q-g{opacity:.38}.quote .q-g.attiva,.quote.ha-solo .q-g.solo{opacity:1!important}'
    + '.quote .attiva .q-targa{opacity:1;transform:none}.quote .attiva .q-t{fill:var(--q-targa-t);font-weight:700}.quote .attiva .q-l{stroke-width:2.4}.quote .attiva .q-l.rich{stroke-width:1.3;stroke-opacity:1}'
    + '.q-legenda{display:flex;flex-wrap:wrap;justify-content:center;gap:0 4px}.q-legenda [data-tipo]{display:inline-flex;align-items:center;gap:8px;min-height:44px;padding:0 12px;border:0;border-radius:8px;background:none;color:var(--c);font:500 15px "Inter",system-ui,sans-serif;cursor:pointer;transition:opacity .14s ease-out}.q-legenda i{width:18px;height:3px;border-radius:2px;background:var(--c)}.q-legenda .t-ing{font-weight:700}.q-legenda .t-ing i{height:4px}.q-legenda .t-det i{height:2px}'
    + '.q-legenda button[aria-pressed="true"]{background:var(--c);color:var(--q-targa-t)}.q-legenda button[aria-pressed="true"] i{background:var(--q-targa-t)}'
    + '@media (prefers-reduced-motion:reduce){.quote *,.q-legenda *{transition:none!important}}';
  root.QUOTE = { disegna: disegna, monta: monta, daAnalisi: daAnalisi, STILE: STILE, MISURE: T, TIPO: TIPO, NOMI: NOMI };
})(typeof window !== 'undefined' ? window : this);
