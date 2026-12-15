/* Officina · «Scanner disegni» (prototipo, 14/12/2026).
   Dal foglio quotato (disegno fatto bene, con quote e cartiglio) al DXF e allo STEP, SENZA inventare niente.
   Come funziona oggi (gratis): la foto la legge Claude in chat e restituisce la «scheda dello scanner» (JSON, formato sotto).
   Domani la stessa scheda potrà riempirla un lettore automatico: il pannello non cambia.
   Il pannello:
     1. legge la scheda (anche più pezzi dello stesso foglio);
     2. ricostruisce la geometria dai NUMERI (non ricalca la foto);
     3. confronta ogni quota scritta sul foglio con la geometria: se non torna lo scrive e BLOCCA;
     4. mette per iscritto tutto quello che non è sul foglio o non è sicuro (quantità, materiale, dubbi di lettura): va spuntato a mano;
     5. mostra l'anteprima 2D con TUTTE le quote del foglio, scritte come sulla carta;
     6. solo dopo «Ho controllato l'anteprima»: DXF (motore del Pezzo veloce, già collaudato) e STEP.
   PARTE 1 pura (provata in node): leggi, prepara, svg. PARTE 2: interfaccia.

   FORMATO DELLA SCHEDA (versione 1). Origine in basso a sinistra, X verso destra, Y verso l'alto, millimetri.
   { "scanner": 1,
     "foglio": { "titolo": "", "commessa": "", "note": [] },
     "pezzi": [ {
       "nome": "Piastra 400x400",
       "codice": "",                       // codice / numero del disegno scritto sul foglio (va nel nome del file); vuoto se non c'è
       "quantita": 1,                      // null se sul foglio non c'è o non è chiara (allora "quantita_testo": "4 + 4")
       "materiale": "ferro",               // null se non c'è; "materiale_testo": come è scritto (es. "S235JR (Fe360B)")
       "spessore": 20,
       "L": 400, "H": 400,                  // L = lato in orizzontale, H = lato in verticale
       "angoli": { "tipo": "smusso", "misura": 20, "gradi": 45, "dove": ["bs","bd","ad","as"] },   // oppure {"tipo":"raggio","misura":5} o {"tipo":"vivo"}
       "fori": [
         { "tipo": "griglia", "d": 20, "x": 30, "y": 30, "nx": 2, "ny": 2, "px": 340, "py": 340 },
         { "tipo": "cerchio", "filetto": "M16", "cx": 200, "cy": 200, "r": 170, "n": 4, "ang": 0 },
         { "tipo": "foro", "d": 10, "x": 100, "y": 50 }
       ],
       "quote": [                          // TUTTE le quote del foglio, come sono scritte
         { "testo": "□400", "asse": "x", "da": 0, "a": 400, "fila": 2, "lato": "sotto" },
         { "testo": "340", "asse": "x", "da": 30, "a": 370, "fila": 1, "lato": "sopra", "simmetrica": true },
         { "testo": "(9,25)", "asse": "x", "da": 40.75, "a": 50, "fila": 1 },          // tra parentesi = quota di riferimento
         { "testo": "R170", "tipo": "raggio", "rif": "fori.1" },
         { "testo": "Ø20 (x4)", "tipo": "nota", "rif": "fori.0" },
         { "testo": "20 X 45°", "tipo": "nota", "rif": "angoli" },
         { "testo": "20", "tipo": "spessore" }
       ],
       "dubbi": [ "testo di ogni cosa letta male o non chiara" ]
     } ] } */
(function (root) {
  'use strict';

  /* preforo per filetto a passo grosso (stessa tabella del Pezzo veloce) */
  /* passo grosso e passi fini della tabella ISO 262 «misure selezionate» (verificata da Claude il 14/12/2026 su en.wikipedia.org/wiki/ISO_metric_screw_thread); un passo fuori tabella non blocca ma va controllato */
  var PASSO_GROSSO = { 3: 0.5, 4: 0.7, 5: 0.8, 6: 1, 8: 1.25, 10: 1.5, 12: 1.75, 14: 2, 16: 2, 18: 2.5, 20: 2.5, 22: 2.5, 24: 3, 27: 3, 30: 3.5 };
  var PASSI_FINI = { 3: [0.35], 4: [0.5], 5: [0.5], 6: [0.75], 8: [1, 0.75], 10: [1.25, 1], 12: [1.5, 1.25], 14: [1.5], 16: [1.5], 18: [2, 1.5], 20: [2, 1.5], 22: [2, 1.5], 24: [2], 27: [2], 30: [2] };
  var PREFORO = { 3: 2.5, 4: 3.3, 5: 4.2, 6: 5, 8: 6.8, 10: 8.5, 12: 10.2, 14: 12, 16: 14, 18: 15.5, 20: 17.5, 22: 19.5, 24: 21, 27: 24, 30: 26.5 };
  var TOL = 0.01;
  var ANGOLI_ORD = ['bs', 'bd', 'ad', 'as'];   /* basso-sinistra, basso-destra, alto-destra, alto-sinistra (ordine del motore) */
  var ANGOLI_NOME = { bs: 'in basso a sinistra', bd: 'in basso a destra', ad: 'in alto a destra', as: 'in alto a sinistra' };

  function num(x) { if (typeof x === 'number') return isFinite(x) ? x : null; if (typeof x === 'string' && x.trim()) { var n = Number(x.trim().replace(',', '.')); return isFinite(n) ? n : null; } return null; }
  function F(x) { if (x == null || !isFinite(x)) return '…'; var s = (Math.round(x * 100) / 100).toFixed(2).replace(/\.?0+$/, ''); return (s === '-0' ? '0' : s).replace('.', ','); }
  function uguali(a, b) { return a != null && b != null && Math.abs(a - b) <= TOL; }
  function esc(s) { return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'); }

  /* ============ lettura del testo incollato ============ */
  function leggi(testo) {
    var t = String(testo || '').trim();
    if (!t) return { ok: false, errore: 'Incolla qui la scheda che ti ho preparato in chat.' };
    var i = t.indexOf('{'), j = t.lastIndexOf('}');
    if (i < 0 || j <= i) return { ok: false, errore: 'Questa non è una scheda dello scanner: manca il blocco tra { e }. Copia tutta la scheda, dalla prima all\'ultima riga.' };
    var d;
    try { d = JSON.parse(t.slice(i, j + 1)); } catch (e) { return { ok: false, errore: 'La scheda è rotta o copiata a metà (' + String(e.message || e).slice(0, 80) + '). Copiala di nuovo tutta.' }; }
    if (!d || d.scanner !== 1) return { ok: false, errore: 'Questa scheda non è nel formato dello scanner (manca "scanner": 1).' };
    if (!Array.isArray(d.pezzi) || !d.pezzi.length) return { ok: false, errore: 'Nella scheda non c\'è nessun pezzo.' };
    if (d.pezzi.length > 20) return { ok: false, errore: 'Troppi pezzi in una scheda (massimo 20).' };
    return { ok: true, foglio: d.foglio || {}, pezzi: d.pezzi };
  }

  /* numeri dentro una quota scritta: «(4x) Ø6 PASSANTE», «M16 (x4)», «20 X 45°», «R170», «□400», «(9,25)» */
  function analizzaTesto(s) {
    var t = String(s || ''), o = { testo: t, rif: /^\s*\(.*\)\s*$/.test(t) };
    var m;
    if ((m = t.match(/(?:\((\d+)\s*[x×]\)|\(\s*[x×]\s*(\d+)\s*\)|\b(\d+)\s*[x×]\s*(?=[Øø⌀ΦφM]))/i))) o.n = Number(m[1] || m[2] || m[3]);
    if ((m = t.match(/[Øø⌀Φφ]\s*(\d+(?:[.,]\d+)?)/))) o.diam = num(m[1]);
    if ((m = t.match(/\bM\s*(\d+(?:[.,]\d+)?)/))) o.filetto = num(m[1]);
    if ((m = t.match(/\bR\s*(\d+(?:[.,]\d+)?)/))) o.raggio = num(m[1]);
    if ((m = t.match(/(\d+(?:[.,]\d+)?)\s*[x×]\s*(\d+(?:[.,]\d+)?)\s*°/i))) { o.smusso = num(m[1]); o.gradi = num(m[2]); }
    var tutti = (t.replace(/\((\d+)\s*[x×]\)|\(\s*[x×]\s*\d+\s*\)/gi, ' ').match(/\d+(?:[.,]\d+)?/g) || []).map(num);
    o.numeri = tutti;
    o.valore = tutti.length ? tutti[0] : null;
    return o;
  }

  /* ============ dalla scheda al pezzo: geometria, controlli, dati per il motore ============ */
  var MATERIALI = ['ferro', 'inox', 'alluminio', 'zincata', 'bugnata', 'mandorlato'];   /* quelli dell'officina (il Corten non c'è) */
  function materialeOfficina(m) { var t = String(m || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase(); if (t.indexOf('inox') >= 0) return 'inox'; if (t.indexOf('allumin') >= 0) return 'alluminio'; if (t.indexOf('bugnat') >= 0) return 'bugnata'; if (t.indexOf('mandorl') >= 0) return 'mandorlato'; if (t.indexOf('zinc') >= 0) return 'zincata'; if (t.indexOf('ferro') >= 0) return 'ferro'; return ''; }
  function prepara(p, i, foglio) {
    p = p || {}; foglio = foglio || {};
    var P = { indice: i, nome: String(p.nome || ('Pezzo ' + (i + 1))).replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60) || ('Pezzo ' + (i + 1)),
      qta: num(p.quantita), qtaTesto: p.quantita_testo ? String(p.quantita_testo) : '', mat: p.materiale ? String(p.materiale) : '', matTesto: p.materiale_testo ? String(p.materiale_testo) : '',
      codice: String(p.codice || foglio.codice || '').replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 40), sp: num(p.spessore), L: num(p.L), H: num(p.H), angoli: [], fori: [], gruppi: [], quote: [], blocca: [], controlla: [], info: [] };
    function B(t) { P.blocca.push(t); }
    function C(id, t) { P.controlla.push({ id: id, testo: t }); }
    /* dati base */
    if (!(P.L > 0)) B('Manca la misura in orizzontale (L) del pezzo.');
    if (!(P.H > 0)) B('Manca la misura in verticale (H) del pezzo.');
    if (!(P.sp > 0)) B('Manca lo spessore: sul foglio non l\'ho trovato. Scrivilo nella scheda prima di fare il DXF.');
    if (P.L > 5000 || P.H > 5000) B('Il pezzo è più grande di 5000 mm: controlla le misure.');
    if (!(P.qta > 0)) C('qta', 'Quantità: ' + (P.qtaTesto ? 'sul foglio c\'è scritto «' + P.qtaTesto + '», non è un numero sicuro.' : 'sul foglio non c\'è.') + ' Decidila tu prima del taglio.');
    else if (Math.abs(P.qta - Math.round(P.qta)) > 1e-9) B('La quantità deve essere un numero intero.');
    if (!P.mat) C('mat', 'Materiale: ' + (P.matTesto ? 'sul foglio c\'è «' + P.matTesto + '», non so a quale corrisponde.' : 'sul foglio non c\'è.') + ' Controllalo prima del taglio.');
    else if (!materialeOfficina(P.mat)) C('mat', 'Materiale «' + P.mat + '»: non è tra quelli dell\'officina (' + MATERIALI.join(', ') + '). Controllalo: senza materiale giusto non posso consigliare l\'ugello.');
    else { P.mat = materialeOfficina(P.mat); if (P.matTesto) P.info.push('Materiale sul foglio: «' + P.matTesto + '» → ' + P.mat + '.'); }
    if (!P.codice) C('codice', 'Codice del disegno: sul foglio non l\'ho trovato. Controlla (va nel nome del file).');
    /* angoli */
    var an = p.angoli || { tipo: 'vivo' }, tipoA = String(an.tipo || 'vivo');
    var dove = Array.isArray(an.dove) && an.dove.length ? an.dove : ANGOLI_ORD.slice();
    var sm = num(an.misura), gr = an.gradi == null ? 45 : num(an.gradi);
    if (tipoA === 'smusso') {
      if (!(sm > 0)) B('Smusso: manca la misura (es. «3 X 45°»).');
      if (!(gr > 0 && gr < 90)) B('Smusso: l\'angolo deve essere tra 1° e 89°.');
      if (an.gradi == null) C('ang-gradi', 'Smusso: i gradi non sono scritti, ho messo 45°. Controlla sul foglio.');
    } else if (tipoA === 'raggio') { if (!(sm > 0)) B('Raccordo: manca il raggio.'); }
    else if (tipoA !== 'vivo') B('Angoli: tipo «' + tipoA + '» non conosciuto (vivo, raggio o smusso).');
    dove.forEach(function (k) { if (ANGOLI_ORD.indexOf(k) < 0) B('Angoli: «' + k + '» non è un angolo (bs, bd, ad, as).'); });
    P.angoli = ANGOLI_ORD.map(function (k) { var su = dove.indexOf(k) >= 0 && tipoA !== 'vivo'; return { k: k, t: su ? (tipoA === 'raggio' ? 'r' : 's') : 'v', lx: su ? sm || 0 : 0, ly: su ? (tipoA === 'raggio' ? sm || 0 : (sm || 0) * Math.tan((gr || 45) * Math.PI / 180)) : 0 }; });
    P.angTipo = tipoA; P.angMisura = sm; P.angGradi = gr;
    /* fori */
    (Array.isArray(p.fori) ? p.fori : []).forEach(function (g, gi) {
      var tipo = String(g.tipo || 'foro'), nome = 'Gruppo di fori ' + (gi + 1);
      var fil = g.filetto ? String(g.filetto).toUpperCase().replace(/\s/g, '') : '', mm = fil ? num((fil.match(/^M(\d+(?:[.,]\d+)?)/) || [])[1]) : null;
      var d = num(g.d), nota = '';
      if (fil) {
        if (mm == null) B(nome + ': filetto «' + g.filetto + '» non leggibile (scrivi per esempio M16).');
        else {
          var pm = fil.match(/^M\d+(?:[.,]\d+)?[X×](\d+(?:[.,]\d+)?)$/), passo = pm ? num(pm[1]) : null;
          var grosso = PASSO_GROSSO[mm], pre = null, desc = '';
          if (/[X×]/.test(fil) && !(passo > 0)) B(nome + ': filetto «' + g.filetto + '»: il passo non è leggibile (scrivi per esempio M16x1,5).');
          else if (passo > 0 && grosso != null && !uguali(passo, grosso)) {
            /* passo fine scritto sul foglio: preforo = diametro - passo (regola ISO 2306 / DIN 336), arrotondato a 0,1 */
            pre = Math.round((mm - passo) * 10) / 10; desc = 'passo fine ' + F(passo);
            if ((PASSI_FINI[mm] || []).indexOf(passo) < 0) C('fil-passo-' + gi, nome + ': M' + F(mm) + '×' + F(passo) + ' non è tra i passi fini della tabella ISO 262. Controlla il passo sul foglio (foro calcolato Ø' + F(pre) + ').');
          } else if (PREFORO[mm] != null) { pre = PREFORO[mm]; desc = 'passo grosso ' + F(grosso); }
          if (pre != null) {
            if (d == null) { d = pre; nota = fil + ': il laser taglia il foro da filettare Ø' + F(d) + ' (' + desc + '), la filettatura si fa dopo.'; }
            else if (!uguali(d, pre)) C('fil-' + gi, nome + ': filetto ' + fil + ' ma il foro scritto è Ø' + F(d) + ' (di solito Ø' + F(pre) + ', ' + desc + '). Quale tagliamo?');
          } else if (d == null && !/[X×]/.test(fil) || d == null && passo > 0) B(nome + ': filetto ' + fil + ' fuori tabella: scrivi il diametro del foro da tagliare.');
        }
        P.info.push(nota || (nome + ': filetto ' + fil + ', foro Ø' + F(d) + '.'));
      }
      if (!(d > 0)) { B(nome + ': manca il diametro del foro.'); return; }
      var punti = [];
      if (tipo === 'foro') { var x = num(g.x), y = num(g.y); if (x == null || y == null) { B(nome + ': manca la posizione X o Y.'); return; } punti.push([x, y]); }
      else if (tipo === 'griglia') {
        var x0 = num(g.x), y0 = num(g.y), nx = num(g.nx) || 1, ny = num(g.ny) || 1, px = num(g.px), py = num(g.py);
        if (x0 == null || y0 == null) { B(nome + ': manca la posizione del primo foro (in basso a sinistra).'); return; }
        if (nx > 1 && !(px > 0)) { B(nome + ': manca il passo in X.'); return; }
        if (ny > 1 && !(py > 0)) { B(nome + ': manca il passo in Y.'); return; }
        if (nx * ny > 400) { B(nome + ': troppi fori.'); return; }
        for (var r = 0; r < ny; r++) for (var c = 0; c < nx; c++) punti.push([x0 + c * (px || 0), y0 + r * (py || 0)]);
      } else if (tipo === 'cerchio') {
        var cx = num(g.cx), cy = num(g.cy), rr = num(g.r), n = num(g.n), a0 = g.ang == null ? null : num(g.ang);
        if (cx == null || cy == null) { B(nome + ': manca il centro del cerchio dei fori.'); return; }
        if (!(rr > 0)) { B(nome + ': manca il raggio del cerchio dei fori.'); return; }
        if (!(n >= 1) || Math.abs(n - Math.round(n)) > 1e-9) { B(nome + ': manca quanti fori ci sono sul cerchio.'); return; }
        if (a0 == null) { C('ang-' + gi, nome + ': non è scritto dove parte il primo foro sul cerchio. Ho messo 0° (a destra del centro): controlla sul disegno.'); a0 = 0; }
        for (var k = 0; k < n; k++) { var a = (a0 + k * 360 / n) * Math.PI / 180; punti.push([Math.round((cx + rr * Math.cos(a)) * 1e6) / 1e6, Math.round((cy + rr * Math.sin(a)) * 1e6) / 1e6]); }
        P.gruppi.push({ gi: gi, cerchio: { cx: cx, cy: cy, r: rr } });
      } else { B(nome + ': tipo «' + tipo + '» non conosciuto (foro, griglia, cerchio).'); return; }
      var gr2 = { gi: gi, tipo: tipo, d: d, fil: fil, mm: mm, punti: punti, centrato: g.centrato === true };
      var esiste = P.gruppi.filter(function (x) { return x.gi === gi; })[0];
      if (esiste) { esiste.tipo = tipo; esiste.d = d; esiste.fil = fil; esiste.mm = mm; esiste.punti = punti; } else P.gruppi.push(gr2);
      punti.forEach(function (q) { P.fori.push({ gi: gi, d: d, x: q[0], y: q[1], fil: fil, mm: mm }); });
    });
    /* fori: dentro il pezzo (anche con smussi e raccordi) e non uno sopra l'altro */
    if (P.L > 0 && P.H > 0) {
      P.fori.forEach(function (f, k) {
        var r = f.d / 2;
        if (f.x - r < -TOL || f.x + r > P.L + TOL || f.y - r < -TOL || f.y + r > P.H + TOL) B('Il foro ' + (k + 1) + ' (X ' + F(f.x) + ', Y ' + F(f.y) + ', Ø' + F(f.d) + ') esce dal pezzo.');
      });
      for (var a1 = 0; a1 < P.fori.length; a1++) for (var b1 = a1 + 1; b1 < P.fori.length; b1++) {
        var f1 = P.fori[a1], f2 = P.fori[b1], dd = Math.hypot(f1.x - f2.x, f1.y - f2.y);
        if (dd < (f1.d + f2.d) / 2 - TOL) B('I fori ' + (a1 + 1) + ' e ' + (b1 + 1) + ' si toccano o sono uno sopra l\'altro (X ' + F(f1.x) + ' Y ' + F(f1.y) + ').');
      }
    }
    /* quote: ognuna confrontata con la geometria */
    var qx = [], qy = [];
    (Array.isArray(p.quote) ? p.quote : []).forEach(function (q, qi) {
      var A = analizzaTesto(q.testo), tipo = q.tipo || (q.asse ? 'lineare' : 'nota'), Q = { qi: qi, testo: String(q.testo || ''), tipo: tipo, asse: q.asse, da: num(q.da), a: num(q.a), fila: num(q.fila) || 1, lato: q.lato || '', rif: q.rif || '', simm: !!q.simmetrica, rifTesto: A.rif, err: '' };
      if (!Q.testo.trim()) { B('La quota ' + (qi + 1) + ' non ha il testo.'); return; }
      function sbaglia(t) { Q.err = t; B('Quota «' + Q.testo + '»: ' + t); }
      if (tipo === 'lineare') {
        if (Q.asse !== 'x' && Q.asse !== 'y') sbaglia('manca l\'asse (x o y).');
        else if (Q.da == null || Q.a == null) sbaglia('mancano i punti da cui parte e dove arriva.');
        else if (A.valore == null) sbaglia('non c\'è un numero.');
        else {
          var lung = Math.abs(Q.a - Q.da), tot = Q.asse === 'x' ? P.L : P.H;
          if (!uguali(A.valore, lung)) sbaglia('sul foglio è ' + F(A.valore) + ', ma tra i punti segnati ci sono ' + F(lung) + ' mm. Va riletta.');
          else if (tot > 0 && (Math.min(Q.da, Q.a) < -TOL || Math.max(Q.da, Q.a) > tot + TOL)) sbaglia('va fuori dal pezzo.');
          else if (Q.simm && tot > 0 && !uguali((Q.da + Q.a) / 2, tot / 2)) sbaglia('è segnata simmetrica («==») ma non è centrata nel pezzo.');
          (Q.asse === 'x' ? qx : qy).push(Q);
        }
      } else if (tipo === 'raggio' || tipo === 'diametro') {
        var g = gruppoDa(Q.rif), v = tipo === 'raggio' ? (A.raggio != null ? A.raggio : A.valore) : (A.diam != null ? A.diam : A.valore);
        if (!g) sbaglia('non so a quale cerchio si riferisce (rif).');
        else if (!g.cerchio && tipo === 'diametro') { if (!uguali(g.d, v)) sbaglia('sul foglio è Ø' + F(v) + ', ma i fori della scheda hanno Ø' + F(g.d) + '.'); }
        else if (!g.cerchio) sbaglia('si riferisce a fori che non sono su un cerchio.');
        else if (!uguali(tipo === 'raggio' ? g.cerchio.r : g.cerchio.r * 2, v)) sbaglia('sul foglio è ' + F(v) + ', ma il cerchio della scheda ha ' + (tipo === 'raggio' ? 'raggio ' + F(g.cerchio.r) : 'diametro ' + F(g.cerchio.r * 2)) + '.');
      } else if (tipo === 'spessore') {
        if (A.valore == null) sbaglia('non c\'è un numero.');
        else if (P.sp > 0 && !uguali(A.valore, P.sp)) sbaglia('sul foglio lo spessore è ' + F(A.valore) + ', nella scheda ' + F(P.sp) + '.');
        else if (!(P.sp > 0)) P.info.push('Sul foglio c\'è una quota di spessore «' + Q.testo + '»: se è lo spessore, scrivilo nella scheda.');
      } else if (tipo === 'nota') {
        if (Q.rif === 'angoli') {
          if (A.smusso != null && P.angTipo === 'smusso') { if (!uguali(A.smusso, P.angMisura) || !uguali(A.gradi, P.angGradi)) sbaglia('sul foglio è ' + F(A.smusso) + ' × ' + F(A.gradi) + '°, nella scheda ' + F(P.angMisura) + ' × ' + F(P.angGradi) + '°.'); }
          else if (A.raggio != null && P.angTipo === 'raggio') { if (!uguali(A.raggio, P.angMisura)) sbaglia('sul foglio è R' + F(A.raggio) + ', nella scheda R' + F(P.angMisura) + '.'); }
          else sbaglia('sul foglio gli angoli sono scritti così, ma nella scheda sono «' + P.angTipo + '».');
        } else if (/^fori\.\d+$/.test(Q.rif)) {
          var g2 = gruppoDa(Q.rif);
          if (!g2) sbaglia('non so a quali fori si riferisce.');
          else {
            if (A.n != null && A.n !== g2.punti.length) sbaglia('sul foglio i fori sono ' + A.n + ', nella scheda ' + g2.punti.length + '.');
            else if (A.filetto != null && !uguali(A.filetto, g2.mm)) sbaglia('sul foglio è M' + F(A.filetto) + ', nella scheda ' + (g2.fil || 'senza filetto') + '.');
            else if (A.diam != null && !uguali(A.diam, g2.d)) sbaglia('sul foglio è Ø' + F(A.diam) + ', nella scheda Ø' + F(g2.d) + '.');
          }
        }
      } else sbaglia('tipo di quota non conosciuto.');
      P.quote.push(Q);
    });
    function gruppoDa(rif) { var m = /^fori\.(\d+)$/.exec(String(rif || '')); if (!m) return null; return P.gruppi.filter(function (g) { return g.gi === Number(m[1]); })[0] || null; }
    /* ogni posizione dei fori deve venire da una quota del foglio (o dal centro del pezzo, o da una quota simmetrica) */
    if (P.L > 0 && P.H > 0) {
      function coperto(v, lista, tot) {
        if (uguali(v, 0) || uguali(v, tot)) return true;
        return lista.some(function (q) { return !q.err && (uguali(q.da, v) || uguali(q.a, v) || (q.simm && (uguali(tot - q.da, v) || uguali(tot - q.a, v)))); });
      }
      var assi = { x: P.L / 2, y: P.H / 2 };
      P.gruppi.forEach(function (g) {
        if (g.cerchio) {
          var c = g.cerchio, rq = P.quote.some(function (q) { return (q.tipo === 'raggio' || q.tipo === 'diametro') && q.rif === 'fori.' + g.gi && !q.err; });
          if (!rq) C('pcd-' + g.gi, 'Gruppo di fori ' + (g.gi + 1) + ': sul foglio non trovo la quota del cerchio (R o Ø): controlla il raggio ' + F(c.r) + '.');
          if (!(uguali(c.cx, assi.x) || coperto(c.cx, qx, P.L)) || !(uguali(c.cy, assi.y) || coperto(c.cy, qy, P.H))) C('pcdc-' + g.gi, 'Gruppo di fori ' + (g.gi + 1) + ': il centro del cerchio (X ' + F(c.cx) + ', Y ' + F(c.cy) + ') non è al centro del pezzo e non ha quote: controllalo.');
          return;
        }
        var sx = {}, sy = {};
        /* foro sugli assi di simmetria del pezzo (linee d'asse sul disegno, senza quote): vale solo se il lettore lo dichiara «centrato» */
        g.punti.forEach(function (q) { if (!(g.centrato && uguali(q[0], assi.x)) && !coperto(q[0], qx, P.L)) sx[F(q[0])] = 1; if (!(g.centrato && uguali(q[1], assi.y)) && !coperto(q[1], qy, P.H)) sy[F(q[1])] = 1; });
        if (g.centrato && g.punti.some(function (q) { return !uguali(q[0], assi.x) || !uguali(q[1], assi.y); })) C('centr-' + g.gi, 'Gruppo di fori ' + (g.gi + 1) + ': è segnato «centrato» ma non è al centro del pezzo. Controlla.');
        var mx = Object.keys(sx), my = Object.keys(sy);
        if (mx.length || my.length) C('pos-' + g.gi, 'Gruppo di fori ' + (g.gi + 1) + ': ' + (mx.length ? 'X ' + mx.join(', ') : '') + (mx.length && my.length ? ' e ' : '') + (my.length ? 'Y ' + my.join(', ') : '') + ' non vengono da una quota del foglio. Controlla che sia giusto.');
      });
      /* la misura totale deve esserci sul foglio */
      if (!qx.some(function (q) { return !q.err && uguali(Math.abs(q.a - q.da), P.L); })) C('tot-x', 'Sul foglio non trovo la misura totale in orizzontale (' + F(P.L) + '): controllala.');
      if (!qy.some(function (q) { return !q.err && uguali(Math.abs(q.a - q.da), P.H); }) && !uguali(P.L, P.H)) C('tot-y', 'Sul foglio non trovo la misura totale in verticale (' + F(P.H) + '): controllala.');
      else if (!qy.some(function (q) { return !q.err && uguali(Math.abs(q.a - q.da), P.H); }) && !P.quote.some(function (q) { return /□/.test(q.testo); })) C('tot-y', 'Sul foglio non trovo la misura totale in verticale (' + F(P.H) + '): controllala.');
      if (P.angTipo !== 'vivo' && !P.quote.some(function (q) { return q.rif === 'angoli' && !q.err; })) C('ang-q', 'Angoli: nella scheda c\'è ' + (P.angTipo === 'smusso' ? 'uno smusso' : 'un raccordo') + ' ma sul foglio non trovo la quota. Controlla.');
      if (!P.quote.some(function (q) { return q.tipo === 'spessore' && !q.err; }) && P.sp > 0) C('sp-q', 'Spessore ' + F(P.sp) + ': sul foglio non trovo la quota dello spessore. Controllalo.');
    }
    /* controllo col peso del cartiglio (15/12/2026): area vera × spessore × densità del materiale */
    var pesoFoglio = num(p.peso_kg), DENS = { ferro: 7.85, zincata: 7.85, inox: 7.93, alluminio: 2.70 };
    if (pesoFoglio != null && pesoFoglio >= 0 && P.L > 0 && P.H > 0 && DENS[P.mat]) {
      var area = P.L * P.H, tg = Math.tan((P.angGradi || 45) * Math.PI / 180);
      P.angoli.forEach(function (a) { if (a.t === 's') area -= P.angMisura * P.angMisura * tg / 2; else if (a.t === 'r') area -= P.angMisura * P.angMisura * (1 - Math.PI / 4); });
      P.fori.forEach(function (f) { if (f.d > 0) area -= Math.PI * f.d * f.d / 4; });
      var kgMm = area * DENS[P.mat] * 1e-6;
      if (P.sp > 0) {
        var kg = kgMm * P.sp, toll = Math.max(0.05 * pesoFoglio, 0.006);
        P.info.push('Peso calcolato ' + F(Math.round(kg * 1000) / 1000) + ' kg, sul cartiglio ' + F(pesoFoglio) + ' kg.');
        if (Math.abs(kg - pesoFoglio) > toll) C('peso', 'Il peso non torna: calcolato ' + F(Math.round(kg * 100) / 100) + ' kg, sul cartiglio ' + F(pesoFoglio) + ' kg. Controlla spessore, misure e materiale (dal peso lo spessore verrebbe circa ' + F(Math.round(pesoFoglio / kgMm * 10) / 10) + ' mm).');
      } else if (pesoFoglio > 0) P.info.push('Dal peso del cartiglio (' + F(pesoFoglio) + ' kg) lo spessore verrebbe circa ' + F(Math.round(pesoFoglio / kgMm * 10) / 10) + ' mm: è solo un indizio, va scritto quello del foglio.');
    }
    /* blocchi del lettore automatico: cose che non ha saputo ricostruire (fori senza posizione, catene che non tornano) */
    (Array.isArray(p.blocchi) ? p.blocchi : []).forEach(function (m) { B('Lettura automatica: ' + m); });
    /* dubbi del lettore: sempre da spuntare */
    (Array.isArray(p.dubbi) ? p.dubbi : []).forEach(function (t, k) { if (String(t || '').trim()) C('dubbio-' + k, 'Lettura: ' + String(t).trim()); });
    /* dati per il motore del Pezzo veloce (modello piastra, fori liberi) */
    P.v = { sp: P.sp, L: P.L, H: P.H, angoli: P.angoli.map(function (a) { return a.t; }), fori: P.fori.map(function (f) { return { d: f.d, x: f.x, y: f.y }; }) };
    if (P.angTipo === 'smusso') { P.v.smusso = P.angMisura; P.v.smussoAng = P.angGradi; }
    if (P.angTipo === 'raggio') P.v.raggio = P.angMisura;
    return P;
  }

  /* ============ anteprima 2D: il pezzo ricostruito con TUTTE le quote del foglio ============ */
  function contorno(P) {
    var L = P.L, H = P.H, c = P.angoli, out = [];
    function ang(i) { return c[i] || { t: 'v', lx: 0, ly: 0 }; }
    /* in senso antiorario da basso-sinistra; per ogni angolo: punto di entrata e di uscita */
    var bs = ang(0), bd = ang(1), ad = ang(2), as = ang(3);
    out.push({ p: [bs.lx, 0] }); out.push({ p: [L - bd.lx, 0] });
    if (bd.t !== 'v') out.push({ p: [L, bd.ly], arco: bd.t === 'r' ? bd.lx : 0 });
    out.push({ p: [L, H - ad.ly] });
    if (ad.t !== 'v') out.push({ p: [L - ad.lx, H], arco: ad.t === 'r' ? ad.lx : 0 });
    out.push({ p: [as.lx, H] });
    if (as.t !== 'v') out.push({ p: [0, H - as.ly], arco: as.t === 'r' ? as.lx : 0 });
    out.push({ p: [0, bs.ly] });
    if (bs.t !== 'v') out.push({ p: [bs.lx, 0], arco: bs.t === 'r' ? bs.lx : 0 });
    return out;
  }
  function svg(P, opz) {
    opz = opz || {};
    if (!(P.L > 0 && P.H > 0)) return '<svg class="sc-svg" viewBox="0 0 300 80" role="img" aria-label="Anteprima non disponibile"><text x="10" y="40" class="sc-t">Mancano le misure del pezzo</text></svg>';
    var lin = P.quote.filter(function (q) { return q.tipo === 'lineare' && q.da != null && q.a != null; });
    var note = P.quote.filter(function (q) { return q.tipo !== 'lineare'; });
    function file(asse, lato) { return lin.filter(function (q) { return q.asse === asse && (q.lato || (asse === 'x' ? 'sotto' : 'sinistra')) === lato; }).reduce(function (m, q) { return Math.max(m, q.fila); }, 0); }
    var RIGA = 30, FT = 15;
    var mS = 30 + file('x', 'sotto') * RIGA, mN = 24 + file('x', 'sopra') * RIGA, mW = 30 + file('y', 'sinistra') * RIGA, mE = 24 + file('y', 'destra') * RIGA;
    var colNote = note.length ? 230 : 0;
    var W = opz.larghezza || 640, disp = W - mW - mE - colNote - 10, s = disp / P.L;
    var maxH = opz.altezzaMax || 620; if (P.H * s > maxH) s = maxH / P.H;
    /* le quote orizzontali troppo strette per il loro numero vanno fuori a destra (come sul foglio): lascio lo spazio prima delle note */
    var fuori = 0;
    lin.forEach(function (q) { if (q.asse !== 'x') return; var lw = Math.abs(q.a - q.da) * s, tw = (String(q.testo).length + (q.simm ? 3 : 0)) * FT * 0.6; if (tw > lw - 4) fuori = Math.max(fuori, (Math.max(q.da, q.a) - P.L) * s + 6 + tw + 10); });
    if (fuori > mE) { var extra = fuori - mE; s = Math.min(s, (disp - extra) / P.L); mE = fuori; }
    var w = P.L * s, hh = P.H * s, ox = mW, oy = mN + hh, Wt = mW + w + mE + colNote + 10, Ht = Math.max(oy + mS, 40 + note.length * 46);
    function X(x) { return (ox + x * s).toFixed(2); } function Y(y) { return (oy - y * s).toFixed(2); }
    var o = [];
    o.push('<svg class="sc-svg" viewBox="0 0 ' + Wt.toFixed(0) + ' ' + Ht.toFixed(0) + '" role="img" aria-label="Anteprima 2D di ' + esc(P.nome) + ' con le quote del foglio" data-testid="sc-anteprima-svg">');
    /* contorno */
    var C = contorno(P), d = 'M' + X(C[0].p[0]) + ' ' + Y(C[0].p[1]);
    for (var k = 1; k < C.length; k++) d += C[k].arco ? ' A' + (C[k].arco * s).toFixed(2) + ' ' + (C[k].arco * s).toFixed(2) + ' 0 0 0 ' + X(C[k].p[0]) + ' ' + Y(C[k].p[1]) : ' L' + X(C[k].p[0]) + ' ' + Y(C[k].p[1]);
    o.push('<path class="sc-pezzo" d="' + d + ' Z"/>');
    /* cerchi di riferimento (tratto-punto: solo disegno, non vanno nel DXF) e assi */
    P.gruppi.forEach(function (g) {
      if (!g.cerchio) return;
      var c = g.cerchio;
      o.push('<circle class="sc-rif" cx="' + X(c.cx) + '" cy="' + Y(c.cy) + '" r="' + (c.r * s).toFixed(2) + '"/>');
      o.push('<line class="sc-asse" x1="' + X(c.cx - c.r - 8 / s) + '" y1="' + Y(c.cy) + '" x2="' + X(c.cx + c.r + 8 / s) + '" y2="' + Y(c.cy) + '"/><line class="sc-asse" x1="' + X(c.cx) + '" y1="' + Y(c.cy - c.r - 8 / s) + '" x2="' + X(c.cx) + '" y2="' + Y(c.cy + c.r + 8 / s) + '"/>');
    });
    /* fori */
    P.fori.forEach(function (f) {
      var r = Math.max(2, f.d / 2 * s), cx = X(f.x), cy = Y(f.y);
      o.push('<circle class="sc-foro" cx="' + cx + '" cy="' + cy + '" r="' + r.toFixed(2) + '"/>');
      if (f.mm) o.push('<circle class="sc-filetto" cx="' + cx + '" cy="' + cy + '" r="' + Math.max(3, f.mm / 2 * s).toFixed(2) + '"/>');
      o.push('<line class="sc-croce" x1="' + (Number(cx) - r - 3) + '" y1="' + cy + '" x2="' + (Number(cx) + r + 3) + '" y2="' + cy + '"/><line class="sc-croce" x1="' + cx + '" y1="' + (Number(cy) - r - 3) + '" x2="' + cx + '" y2="' + (Number(cy) + r + 3) + '"/>');
    });
    /* quote lineari, come sul foglio */
    function freccia(x, y, dx, dy, cl) { var a = 7, b = 3; return '<path class="' + cl + '" d="M' + x + ' ' + y + ' L' + (x - dx * a - dy * b) + ' ' + (y - dy * a + dx * b) + ' L' + (x - dx * a + dy * b) + ' ' + (y - dy * a - dx * b) + ' Z"/>'; }
    lin.forEach(function (q) {
      var cl = q.err ? 'sc-q sc-err' : 'sc-q', clf = q.err ? 'sc-fr sc-err' : 'sc-fr', t = esc(q.testo);
      if (q.asse === 'x') {
        var sotto = (q.lato || 'sotto') === 'sotto', yq = sotto ? oy + q.fila * RIGA - 8 : mN - q.fila * RIGA + 8;
        var x1 = Number(X(Math.min(q.da, q.a))), x2 = Number(X(Math.max(q.da, q.a))), yb = sotto ? oy + 3 : mN - 3;
        o.push('<g data-quota="' + q.qi + '"' + (q.err ? ' data-err="1"' : '') + '>');
        o.push('<line class="' + cl + ' sc-rich" x1="' + x1 + '" y1="' + yb + '" x2="' + x1 + '" y2="' + (yq + (sotto ? 4 : -4)) + '"/><line class="' + cl + ' sc-rich" x1="' + x2 + '" y1="' + yb + '" x2="' + x2 + '" y2="' + (yq + (sotto ? 4 : -4)) + '"/>');
        o.push('<line class="' + cl + '" x1="' + x1 + '" y1="' + yq + '" x2="' + x2 + '" y2="' + yq + '"/>');
        if (x2 - x1 > 18) o.push(freccia(x1, yq, -1, 0, clf) + freccia(x2, yq, 1, 0, clf));
        var tw = t.length * FT * 0.6, tx = (x1 + x2) / 2;
        if (tw > x2 - x1 - 4) tx = x2 + 6 + tw / 2;
        o.push('<text class="sc-t' + (q.err ? ' sc-err' : '') + '" x="' + tx.toFixed(1) + '" y="' + (yq - 5) + '" text-anchor="middle">' + t + (q.simm ? ' ==' : '') + '</text></g>');
      } else {
        var sx = (q.lato || 'sinistra') === 'sinistra', xq = sx ? ox - q.fila * RIGA + 8 : ox + w + q.fila * RIGA - 8;
        var y1 = Number(Y(Math.min(q.da, q.a))), y2 = Number(Y(Math.max(q.da, q.a))), xb = sx ? ox - 3 : ox + w + 3;
        o.push('<g data-quota="' + q.qi + '"' + (q.err ? ' data-err="1"' : '') + '>');
        o.push('<line class="' + cl + ' sc-rich" x1="' + xb + '" y1="' + y1 + '" x2="' + (xq + (sx ? -4 : 4)) + '" y2="' + y1 + '"/><line class="' + cl + ' sc-rich" x1="' + xb + '" y1="' + y2 + '" x2="' + (xq + (sx ? -4 : 4)) + '" y2="' + y2 + '"/>');
        o.push('<line class="' + cl + '" x1="' + xq + '" y1="' + y1 + '" x2="' + xq + '" y2="' + y2 + '"/>');
        if (y1 - y2 > 18) o.push(freccia(xq, y1, 0, 1, clf) + freccia(xq, y2, 0, -1, clf));
        var tw2 = t.length * FT * 0.6, ty = (y1 + y2) / 2;
        if (tw2 > y1 - y2 - 4) ty = y2 - 6 - tw2 / 2;
        o.push('<text class="sc-t' + (q.err ? ' sc-err' : '') + '" x="' + (xq - 5) + '" y="' + ty.toFixed(1) + '" text-anchor="middle" transform="rotate(-90 ' + (xq - 5) + ' ' + ty.toFixed(1) + ')">' + t + (q.simm ? ' ==' : '') + '</text></g>');
      }
    });
    /* note (Ø, M, R, smusso, spessore): colonna a destra con la freccia verso la cosa a cui si riferiscono */
    var xn = ox + w + mE + 16;
    note.forEach(function (q, k) {
      var yn = 30 + k * 46, ancora = null, cl = q.err ? ' sc-err' : '';
      if (/^fori\.\d+$/.test(q.rif)) {
        var gi = Number(q.rif.split('.')[1]), g = P.gruppi.filter(function (x) { return x.gi === gi; })[0];
        if (g && q.tipo === 'raggio' && g.cerchio) { var a = Math.PI / 4; ancora = [g.cerchio.cx + g.cerchio.r * Math.cos(a), g.cerchio.cy + g.cerchio.r * Math.sin(a)]; o.push('<line class="sc-q' + cl + '" x1="' + X(g.cerchio.cx) + '" y1="' + Y(g.cerchio.cy) + '" x2="' + X(ancora[0]) + '" y2="' + Y(ancora[1]) + '"/>'); }
        else if (g && g.punti.length) { var best = g.punti.slice().sort(function (p1, p2) { return p2[0] - p1[0] || p2[1] - p1[1]; })[0]; ancora = best; }
      } else if (q.rif === 'angoli') {
        var ia = 0; for (var z = 0; z < 4; z++) if (P.angoli[z].t !== 'v') { ia = z; if (z === 2) break; }
        var ca = P.angoli[ia], pts = { 0: [ca.lx / 2, ca.ly / 2], 1: [P.L - ca.lx / 2, ca.ly / 2], 2: [P.L - ca.lx / 2, P.H - ca.ly / 2], 3: [ca.lx / 2, P.H - ca.ly / 2] };
        ancora = pts[ia];
      }
      o.push('<g data-nota="' + q.qi + '"' + (q.err ? ' data-err="1"' : '') + '>');
      if (ancora) o.push('<polyline class="sc-q sc-rich' + cl + '" points="' + X(ancora[0]) + ',' + Y(ancora[1]) + ' ' + (xn - 6) + ',' + (yn - 5) + '"/>');
      o.push('<text class="sc-t sc-nota' + cl + '" x="' + xn + '" y="' + yn + '">' + esc(q.testo) + '</text>');
      if (q.tipo === 'spessore') o.push('<text class="sc-t sc-piccolo" x="' + xn + '" y="' + (yn + 17) + '">spessore</text>');
      o.push('</g>');
    });
    o.push('</svg>');
    return o.join('');
  }

  /* ============ PARTE 2: interfaccia ============ */
  var D = null, ST = { testo: '', risultato: null, errore: '', spunte: {}, visto: {}, esiti: {}, foto: null, fotoUrl: '' };
  var ESEMPIO = { scanner: 1, foglio: { titolo: 'Esempio: piastra 400 × 400 con fori su cerchio' }, pezzi: [{
    nome: 'Piastra 400x400', quantita: 1, materiale: null, spessore: 20, L: 400, H: 400,
    angoli: { tipo: 'smusso', misura: 20, gradi: 45 },
    fori: [{ tipo: 'griglia', d: 20, x: 30, y: 30, nx: 2, ny: 2, px: 340, py: 340 }, { tipo: 'cerchio', filetto: 'M16', cx: 200, cy: 200, r: 170, n: 4, ang: 0 }],
    quote: [{ testo: '□400', asse: 'x', da: 0, a: 400, fila: 1, lato: 'sotto' }, { testo: '340', asse: 'x', da: 30, a: 370, fila: 1, lato: 'sopra', simmetrica: true },
      { testo: '340', asse: 'y', da: 30, a: 370, fila: 1, lato: 'destra', simmetrica: true }, { testo: 'Ø20 (x4)', tipo: 'nota', rif: 'fori.0' },
      { testo: 'M16 (x4)', tipo: 'nota', rif: 'fori.1' }, { testo: 'R170', tipo: 'raggio', rif: 'fori.1' }, { testo: '20 X 45°', tipo: 'nota', rif: 'angoli' }, { testo: '20', tipo: 'spessore' }],
    dubbi: ['Il materiale non si legge: il cartiglio è tagliato nella foto.']
  }] };

  function statoPezzo(P) {
    if (P.blocca.length) return { stato: 'bloccato', n: P.blocca.length };
    var aperte = P.controlla.filter(function (c) { return !ST.spunte[P.indice + ':' + c.id]; }).length;
    if (aperte) return { stato: 'controlla', n: aperte };
    if (!ST.visto[P.indice]) return { stato: 'guarda', n: 0 };
    return { stato: 'pronto', n: 0 };
  }
  /* nome del file (14/12/2026, come lo vuole Antonio): pezzo_quantità_spessore_materiale_ugello_codice del disegno */
  function base(P) {
    var parti = [P.nome];
    if (P.qta > 0) parti.push(P.qta + 'pz');
    if (P.sp > 0) parti.push('sp' + F(P.sp));
    if (P.mat) parti.push(P.mat);
    return D.nomeFile(parti.join('_'));
  }
  function coda(P) { return P.codice ? '_cod' + D.nomeFile(P.codice) : ''; }
  function dxfDi(P) { return root.DIS.pezzoVeloce('piastra', P.v); }
  /* il DXF si rilegge e si confronta con la SCHEDA (misure del pezzo, ogni foro al centesimo), non con sé stesso */
  function atteso(P) { try { return root.PEZ ? root.PEZ.attesoDxf({ fam: 'piastra', v: P.v }) : null; } catch (e) { return null; } }
  function ugelloSuffisso(P) { try { return P.mat && D.ugello ? D.ugello(P.mat, P.sp) || '' : ''; } catch (e) { return ''; } }
  function nomeDxf(P) { return base(P) + ugelloSuffisso(P) + coda(P) + '.dxf'; }
  function esito(P, t) { ST.esiti[P.indice] = t; disegna(); }
  async function salvaDxf(P, inCartella) {
    var R = dxfDi(P);
    if (R.errori && R.errori.length) return esito(P, 'Non ho fatto il DXF: ' + R.errori.map(function (e) { return e.msg || e; }).join(' '));
    var nome = nomeDxf(P), att = atteso(P);
    if (inCartella) {
      if (!D.portone(R.dxf, nome, att)) return esito(P, 'Non l\'ho salvato: rileggendo il file, le misure non sono uguali alla scheda.');
      var ok = await D.salvaCartella(nome, R.dxf, ST.risultato && ST.risultato.foglio && ST.risultato.foglio.cliente || '', {});
      return esito(P, ok ? 'DXF salvato nella cartella che hai scelto (controllato rileggendolo dal disco).' : 'Il DXF non è stato salvato nella cartella.');
    }
    var okS = D.scarica(nome, R.dxf, 'application/dxf', att);
    esito(P, okS ? 'Scaricato ' + nome + ' (misure ricontrollate con la scheda).' : 'Non l\'ho scaricato: le misure del file non sono uguali alla scheda.');
  }
  function stepDi(P, R) {
    var A = root.DIS.analizzaLettura(root.DIS.leggi(R.dxf), { fattore: 1, pieghe: [] });
    var S = root.DIS.solido(A, { spessore: P.sp, pieghe: [] });
    return root.DIS.step(S.corpi, base(P) + coda(P) + '_3D');
  }
  async function salvaStep(P, inCartella) {
    var R = dxfDi(P);
    if (R.errori && R.errori.length) return esito(P, 'Non ho fatto lo STEP: il DXF ha errori.');
    var testo; try { testo = stepDi(P, R); } catch (e) { return esito(P, 'Lo STEP non è riuscito: ' + String(e && e.message || e).slice(0, 120)); }
    var nome = base(P) + coda(P) + '_3D.step';
    if (inCartella) {
      var ok = await D.salvaCartella(nome, testo, ST.risultato && ST.risultato.foglio && ST.risultato.foglio.cliente || '', { t3: true, mime: 'application/step' });
      return esito(P, ok ? 'STEP salvato nella cartella del 3D che hai scelto.' : 'Lo STEP non è stato salvato nella cartella.');
    }
    D.scarica(nome, testo, 'application/step');
    esito(P, 'Scaricato ' + nome + '.');
  }

  function schedaPezzo(P) {
    var h = D.h, st = statoPezzo(P), R = null;
    if (!P.blocca.length) { try { R = dxfDi(P); } catch (e) { R = { errori: [{ msg: 'Errore del motore: ' + String(e.message || e) }] }; } }
    var motoreErr = R && R.errori && R.errori.length ? R.errori.map(function (e) { return e.msg || String(e); }) : [];
    var blocchi = P.blocca.concat(motoreErr);
    if (motoreErr.length) st = { stato: 'bloccato', n: blocchi.length };
    var etichetta = { bloccato: ['ko', 'Non torna: ' + st.n + (st.n === 1 ? ' cosa' : ' cose') + ' da sistemare'], controlla: ['att', 'Da controllare: ' + st.n], guarda: ['att', 'Guarda l\'anteprima e conferma'], pronto: ['ok', 'Pronto: puoi scaricare'] }[st.stato];
    var fig = h('div', { class: 'sc-fig', testid: 'sc-anteprima' }); fig.innerHTML = svg(P);
    var dati = [P.qta > 0 ? P.qta + (P.qta === 1 ? ' pezzo' : ' pezzi') : 'quantità ?', P.mat || 'materiale ?', P.sp > 0 ? 'spessore ' + F(P.sp) : 'spessore ?', F(P.L) + ' × ' + F(P.H) + ' mm', P.fori.length + (P.fori.length === 1 ? ' foro' : ' fori')].join(' · ');
    var kids = [
      h('div', { class: 'lett-testa' }, [h('h3', { text: P.nome }), h('span', { class: 'lett-badge ' + etichetta[0], testid: 'sc-stato', 'data-stato': st.stato, text: etichetta[1] })]),
      h('p', { class: 'dis-riga', testid: 'sc-dati', text: dati + (P.codice ? ' · codice ' + P.codice : '') }),
      h('p', { class: 'dis-riga', testid: 'sc-ugello', text: (function () { var u = ''; try { u = P.mat && P.sp > 0 && D.ugelloTesto ? D.ugelloTesto(P.mat, P.sp) : ''; } catch (e) {} return u ? 'Consigliato: ' + u + '.' : 'Ugello: scegli prima materiale e spessore giusti.'; })() }),
      h('p', { class: 'dis-riga', testid: 'sc-nomefile', text: 'Nome del file: ' + nomeDxf(P) }),
      ST.fotoUrl ? h('div', { class: 'sc-doppia' }, [fig, h('figure', { class: 'sc-foto' }, [h('img', { src: ST.fotoUrl, alt: 'Foto del foglio' }), h('figcaption', { text: 'La foto, per confrontare' })])]) : fig
    ];
    if (blocchi.length) kids.push(h('div', { class: 'dis-box err', testid: 'sc-blocca', role: 'alert' }, [h('p', { class: 'pv-et', text: 'Non torna: il DXF è bloccato finché non si sistema' }), h('ul', { class: 'pz-lista' }, blocchi.map(function (t) { return h('li', { class: 'pz-voce', text: t }); }))]));
    if (P.controlla.length) kids.push(h('div', { class: 'cmd-ipotesi', testid: 'sc-controlla' }, [h('p', { class: 'pv-et', text: 'Da controllare: spunta ognuna dopo averla guardata sul foglio' })].concat(P.controlla.map(function (c) {
      var k = P.indice + ':' + c.id, id = 'sc-c-' + P.indice + '-' + c.id;
      return h('label', { class: 'sc-spunta', for: id }, [h('input', { type: 'checkbox', id: id, testid: 'sc-spunta', checked: ST.spunte[k] ? true : null, onchange: function (ev) { ST.spunte[k] = ev.target.checked; disegna(); } }), h('span', { text: c.testo })]);
    }))));
    if (P.info.length) kids.push(h('ul', { class: 'pz-lista sc-info', testid: 'sc-info' }, P.info.map(function (t) { return h('li', { class: 'pz-voce', text: t }); })));
    if (!blocchi.length) {
      var idv = 'sc-visto-' + P.indice;
      kids.push(h('label', { class: 'sc-spunta sc-visto', for: idv }, [h('input', { type: 'checkbox', id: idv, testid: 'sc-visto', checked: ST.visto[P.indice] ? true : null, onchange: function (ev) { ST.visto[P.indice] = ev.target.checked; disegna(); } }), h('strong', { text: 'Ho controllato l\'anteprima: forma, fori e quote sono come sul foglio.' })]));
    }
    var pronto = st.stato === 'pronto' && !blocchi.length, cart = !!(D.haCartelle && D.haCartelle());
    kids.push(h('div', { class: 'ct-azioni' }, cart ? [
      h('button', { class: 'btn primary dis-grande', testid: 'sc-dxf-cartella', disabled: pronto ? null : true, onclick: function () { salvaDxf(P, true); } }, 'Salva il DXF nella cartella del cliente'),
      h('button', { class: 'btn dis-grande', testid: 'sc-step-cartella', disabled: pronto ? null : true, onclick: function () { salvaStep(P, true); } }, 'Salva lo STEP nella cartella del 3D'),
      h('button', { class: 'btn', testid: 'sc-dxf', disabled: pronto ? null : true, onclick: function () { salvaDxf(P, false); } }, 'Scarica il DXF'),
      h('button', { class: 'btn', testid: 'sc-step', disabled: pronto ? null : true, onclick: function () { salvaStep(P, false); } }, 'Scarica lo STEP')
    ] : [
      h('button', { class: 'btn primary dis-grande', testid: 'sc-dxf', disabled: pronto ? null : true, onclick: function () { salvaDxf(P, false); } }, 'Scarica il DXF per il laser'),
      h('button', { class: 'btn dis-grande', testid: 'sc-step', disabled: pronto ? null : true, onclick: function () { salvaStep(P, false); } }, 'Scarica lo STEP (3D)')
    ]));
    if (!cart) kids.push(h('p', { class: 'dis-riga', testid: 'sc-senza-cartelle', text: 'Per salvarlo direttamente nella cartella del cliente serve Chrome o Edge sul computer, con la cartella Laser collegata in «Cartelle».' }));
    if (!pronto) kids.push(h('p', { class: 'pv-aiuto', text: blocchi.length ? 'Prima va sistemato quello che non torna (nella scheda: te la correggo io in chat).' : 'I file si sbloccano quando hai spuntato tutto e controllato l\'anteprima.' }));
    if (ST.esiti[P.indice]) kids.push(h('p', { class: 'dis-box ok', role: 'status', testid: 'sc-esito', text: ST.esiti[P.indice] }));
    return h('article', { class: 'lett-pezzo sc-pezzo', testid: 'sc-pezzo', 'data-stato': st.stato }, kids);
  }

  var radice = null;
  function disegna() {
    if (!radice || !D) return;
    var h = D.h;
    var ta = h('textarea', { class: 'cmd-ta sc-ta', rows: '6', testid: 'sc-testo', spellcheck: 'false', 'aria-label': 'Scheda dello scanner', placeholder: 'Incolla qui la scheda che ti prepara Claude dalla foto del foglio (inizia con { "scanner": 1 …).', oninput: function (ev) { ST.testo = ev.target.value; } });
    ta.value = ST.testo;
    var fotoIn = h('input', { type: 'file', accept: 'image/*', class: 'dis-nascosto', testid: 'sc-foto-file', 'aria-label': 'Foto del foglio', onchange: function (ev) {
      var f = ev.target.files && ev.target.files[0]; ev.target.value = ''; if (!f) return;
      if (ST.fotoUrl) { try { URL.revokeObjectURL(ST.fotoUrl); } catch (e) {} }
      ST.foto = f; ST.fotoUrl = URL.createObjectURL(f); disegna();
      if (ST.autoDopo) { ST.autoDopo = false; leggiFoto(); }
    } });
    var kids = [
      h('div', { class: 'sc-testa' }, [h('button', { class: 'btn piccolo', testid: 'sc-indietro', text: '‹ Indietro', onclick: function () { D.indietro(); } }), D.computer && D.computer() ? null : h('h1', { text: 'Scanner disegni' }), h('span', { class: 'lett-badge att', text: 'Prova' })]),
      h('p', { class: 'dis-sotto', text: 'Per i fogli già quotati (disegno fatto bene, con quote e cartiglio). Niente viene inventato: quello che non torna o non è scritto te lo metto per iscritto.' }),
      h('ol', { class: 'pz-lista sc-passi' }, [
        h('li', { class: 'pz-voce', text: 'Scegli la foto del foglio e premi «Leggi la foto»: il lettore scrive la scheda da solo (prova, sbaglia ancora: controlla). Oppure incolla la scheda che ti prepara Claude in chat.' }),
        h('li', { class: 'pz-voce', text: 'Per ogni pezzo guardi l\'anteprima con tutte le quote del foglio e spunti le cose da controllare.' }),
        h('li', { class: 'pz-voce', text: 'Solo allora si sbloccano il DXF per il laser e lo STEP.' })
      ]),
      h('section', { class: 'dk-card sc-carta', testid: 'sc-ingresso' }, [
        h('p', { class: 'pv-et', text: 'Scheda dello scanner' }), ta,
        h('div', { class: 'ct-azioni' }, [
          h('button', { class: 'btn primary dis-grande', testid: 'sc-auto', disabled: ST.lavoro ? 'disabled' : null, text: ST.lavoro ? 'Sto leggendo…' : 'Leggi la foto', onclick: function () { if (ST.foto) leggiFoto(); else { ST.autoDopo = true; fotoIn.click(); } } }),
          h('button', { class: 'btn dis-grande', testid: 'sc-leggi', text: 'Leggi la scheda', onclick: function () { leggiOra(); } }),
          h('button', { class: 'btn dis-grande', testid: 'sc-foto', text: ST.foto ? 'Cambia la foto' : 'Metti la foto accanto (facoltativa)', onclick: function () { fotoIn.click(); } }), fotoIn,
          h('button', { class: 'btn', testid: 'sc-esempio', text: 'Esempio', onclick: function () { ST.testo = JSON.stringify(ESEMPIO, null, 1); leggiOra(); } }),
          ST.risultato ? h('button', { class: 'btn', testid: 'sc-svuota', text: 'Svuota', onclick: function () { ST.testo = ''; ST.risultato = null; ST.errore = ''; ST.spunte = {}; ST.visto = {}; ST.esiti = {}; disegna(); } }) : null
        ]),
        ST.auto ? h('p', { class: 'dis-box ' + (ST.autoErr ? 'err' : 'att'), role: 'status', testid: 'sc-auto-stato', text: ST.auto }) : null,
        h('p', { class: 'dis-riga', text: 'La foto resta su questo dispositivo: viene letta qui, non viene caricata da nessuna parte.' })
      ])
    ];
    if (ST.errore) kids.push(h('p', { class: 'dis-box err', role: 'alert', testid: 'sc-errore', text: ST.errore }));
    if (ST.risultato) {
      var f = ST.risultato.foglio || {}, info = [f.titolo, f.commessa ? 'commessa ' + f.commessa : ''].filter(Boolean).join(' · ');
      if (info) kids.push(h('p', { class: 'dis-riga', testid: 'sc-foglio', text: 'Sul foglio: ' + info }));
      (Array.isArray(f.note) ? f.note : []).forEach(function (n) { kids.push(h('p', { class: 'dis-box att', testid: 'sc-nota-foglio', text: String(n) })); });
      var pz = ST.risultato.pezzi;
      kids.push(h('h2', { class: 'sez-titolo', testid: 'sc-conta', text: pz.length === 1 ? '1 pezzo sul foglio' : pz.length + ' pezzi sul foglio' }));
      pz.forEach(function (P) { kids.push(schedaPezzo(P)); });
    }
    radice.replaceChildren.apply(radice, kids);
  }
  function leggiOra() {
    var r = leggi(ST.testo);
    ST.spunte = {}; ST.visto = {}; ST.esiti = {};
    if (!r.ok) { ST.errore = r.errore; ST.risultato = null; }
    else { ST.errore = ''; ST.risultato = { foglio: r.foglio, pezzi: r.pezzi.map(function (p, i) { return prepara(p, i, r.foglio); }) }; }
    disegna();
  }
  /* lettura automatica della foto: motore e modelli si caricano solo alla prima volta */
  function carica(src) {
    return new Promise(function (ok, ko) {
      if (document.querySelector('script[data-sc="' + src + '"]')) return ok();
      var s = document.createElement('script'); s.src = src; s.setAttribute('data-sc', src); s.onload = function () { ok(); }; s.onerror = function () { ko(new Error('non riesco a caricare ' + src)); };
      document.head.appendChild(s);
    });
  }
  function apriFoto(f) {
    return new Promise(function (ok, ko) { var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ko(new Error('foto non leggibile')); }; im.src = URL.createObjectURL(f); });
  }
  async function leggiFoto() {
    if (!ST.foto || ST.lavoro) return;
    ST.lavoro = true; ST.autoErr = false;
    var avviso = function (t) { ST.auto = t; disegna(); };
    try {
      avviso('Preparo il lettore…');
      await carica('prova-lettore/ort/ort.wasm.min.js'); await carica('lettore-foto.js'); await carica('compositore.js');
      await window.LF.carica('prova-lettore/', avviso);
      var img = await apriFoto(ST.foto);
      var l = await window.LF.leggi(img, avviso);
      ST.ultimaLettura = l;
      var c = window.COMP.componi(l);
      ST.testo = JSON.stringify(c.scheda, null, 1);
      ST.auto = 'Letta in ' + (Math.round(l.tempi.totale / 100) / 10).toString().replace('.', ',') + ' s' + (l.giro ? ', pagina girata di ' + l.giro + '°' : '') + ', ' + l.testi.length + ' scritte. Scheda scritta qui sopra: controlla tutto.' + (c.info.length ? ' ' + c.info.join(' ') : '');
      ST.lavoro = false;
      leggiOra();
    } catch (e) {
      ST.lavoro = false; ST.autoErr = true; ST.auto = 'Lettura non riuscita: ' + (e && e.message ? e.message : e) + '. Puoi sempre incollare la scheda di Claude.';
      disegna();
    }
  }
  function view() {
    if (!radice) radice = D.h('div', { class: 'sc', testid: 'scanner' });
    disegna();
    return radice;
  }

  root.SCAN = { init: function (dip) { D = dip; }, ultimaLettura: function () { return ST.ultimaLettura; }, view: view, leggi: leggi, prepara: prepara, svg: svg, analizzaTesto: analizzaTesto, ESEMPIO: ESEMPIO, PREFORO: PREFORO };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.SCAN;
})(typeof window !== 'undefined' ? window : globalThis);
