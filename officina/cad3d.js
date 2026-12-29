/* Officina · CAD 3D «Dal foglio al 3D».
   Antonio sceglie la FAMIGLIA del pezzo (piastra, vassoio, staffa, flangia, disco, cilindro, cono, tramoggia),
   scrive solo le misure che servono, il REVISORE controlla con regole fisse se il disegno è completo e coerente,
   poi «Genera» costruisce il pezzo SOLO dal modello con le quote (niente geometria a occhio) e controlla che l'ingombro
   del 3D sia uguale alle quote (tolleranza 0,01 mm).
   - Le famiglie e le regole stanno in due liste (FAMIGLIE e REGOLE_COMUNI): per aggiungerne una si aggiunge un oggetto.
   - I pezzi piani, le staffe e i calandrati passano dal motore che c'è già (DIS.pezzoVeloce → analizza → solido, in lettore-dxf.js).
     Il vassoio è nuovo: guscio con pieghe tonde costruito qui (vassoioMaglia), sviluppo piano con il ritaglio degli angoli.
   - Archivio: tabella officina_disegni_3d (migrazione in supabase/migrazioni/officina_disegni_3d.sql, da applicare a mano).
   Nessun nome di cliente e nessuna foto nel codice: l'esempio è generico («Vassoio inox»). */
(function () {
  'use strict';
  var D = null;              /* dipendenze date da index.html (CAD3D.init) */
  var DIS = window.DIS;
  var K_TAB = 'officina_cad3d_scheda';
  var TOLL_3D = 0.01;         /* tolleranza del controllo dell'ingombro, in mm */
  var MATERIALI = ['Ferro', 'Inox', 'Alluminio', 'Zincato', 'Bugnata', 'Mandorlato'];

  function h(a, b, c) { return D.h(a, b, c); }
  function F(x, n) { return DIS.fmt(x, n == null ? 2 : n); }
  function ordina2(a) { return a.slice().sort(function (x, y) { return x - y; }); }
  function testo2(a) { var s = ordina2(a); return F(s[0], 1) + ' × ' + F(s[1], 1); }

  /* ============ Numeri scritti a mano ============ */
  /* '' = null; non numero = NaN; accetta la virgola */
  function num(s) {
    s = String(s == null ? '' : s).trim();
    if (s === '') return null;
    if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(s)) return NaN;
    return parseFloat(s.replace(',', '.'));
  }
  /* spessore: anche «20/10» (decimi di millimetro, come si scrive sui fogli) = 2 mm */
  function numSp(s) {
    var t = String(s == null ? '' : s).trim(), m = /^(\d+(?:[.,]\d+)?)\s*\/\s*10$/.exec(t);
    if (m) return parseFloat(m[1].replace(',', '.')) / 10;
    return num(t.replace(/\s*mm$/i, ''));
  }
  /* lamiera di partenza: «1040x620», «1040 × 620», «1040*620», «1040 620» → [corto, lungo] */
  function leggiLamiera(s) {
    var t = String(s == null ? '' : s).trim();
    if (!t) return null;
    var m = /^(\d+(?:[.,]\d+)?)\s*(?:[x×X*]|\s)\s*(\d+(?:[.,]\d+)?)$/.exec(t);
    if (!m) return NaN;
    return ordina2([parseFloat(m[1].replace(',', '.')), parseFloat(m[2].replace(',', '.'))]);
  }
  function scriviLamiera(s) { var l = leggiLamiera(s); return Array.isArray(l) ? F(l[0], 2) + ' × ' + F(l[1], 2) : s; }

  /* ============ Campi ============
     tipo: num | sp | scelta | testo | lam.  obbl = obbligatorio per la famiglia (il revisore dice «Manca»). */
  var CAMPO = {
    nome: { id: 'nome', et: 'Nome del pezzo', tipo: 'testo', aiuto: 'Facoltativo. Per esempio «Vassoio inox».' },
    materiale: { id: 'materiale', et: 'Materiale', tipo: 'scelta', obbl: true, voci: MATERIALI.map(function (m) { return [m, m]; }) },
    sp: { id: 'sp', et: 'Spessore (mm)', tipo: 'sp', obbl: true, aiuto: 'Anche come sul foglio: 20/10 = 2 mm.', ph: 'es. 2' },
    pezzi: { id: 'pezzi', et: 'Numero pezzi', tipo: 'num', obbl: true, intero: true, ph: 'es. 3' },
    misure: { id: 'misure', et: 'Le misure sono', tipo: 'scelta', obbl: true, bottoni: true, voci: [['int', 'Interne'], ['est', 'Esterne']], aiuto: 'Interne = prese dentro il pezzo. Esterne = prese fuori, comprese le lamiere.' },
    rInt: { id: 'rInt', et: 'Raggio interno di piega (mm)', tipo: 'num', zero: true, aiuto: 'Vuoto = uguale allo spessore.', ph: '= spessore' },
    K: { id: 'K', et: 'Fattore K', tipo: 'num', aiuto: 'Vuoto = 0,33 per le pieghe.', ph: '0,33' },
    Kc: { id: 'K', et: 'Fattore K', tipo: 'num', aiuto: 'Vuoto = 0,5 (di solito per i pezzi calandrati).', ph: '0,5' },
    lamiera: { id: 'lamiera', et: 'Lamiera di partenza (facoltativa)', tipo: 'lam', aiuto: 'Lo sviluppo scritto sul foglio, per esempio 620 × 1040. Si scrive sempre il lato corto per primo.', ph: 'es. 620 × 1040' },
    toll: { id: 'toll', et: 'Tolleranza sviluppo (± mm)', tipo: 'num', aiuto: 'Vuoto = ± 1 mm.', ph: '1' }
  };
  function cNum(id, et, o) { o = o || {}; return { id: id, et: et, tipo: 'num', obbl: o.obbl !== false, zero: !!o.zero, intero: !!o.intero, aiuto: o.aiuto || '', ph: o.ph || '' }; }
  var SPIGOLI = { id: 'spigoli', et: 'Spigoli tondi', tipo: 'scelta', bottoni: true, voci: [['si', 'Sì'], ['no', 'No']] };
  /* Piastra: raccordo di base R3. Vivo = 'no', R2/R3/R5 = 'r2'/'r3'/'r5', Altro = 'si' (con il raggio scritto a mano). */
  var SPIGOLI_P = { id: 'spigoli', et: 'Spigoli', tipo: 'scelta', bottoni: true, obbl: true, manca: 'la scelta degli spigoli (Vivo, R2, R3, R5 o Altro)', voci: [['no', 'Vivo'], ['r2', 'R2'], ['r3', 'R3'], ['r5', 'R5'], ['si', 'Altro']],
    aiuto: 'Raccordo su tutti gli angoli esterni, tagliato dal laser. I fori e gli angoli interni non cambiano.' };
  function raccordoBase() { try { var x = parseFloat(String(localStorage.getItem('officina_raccordo_base')).replace(',', '.')); return isFinite(x) && x >= 0 ? x : 3; } catch (e) { return 3; } }
  function datiPiastraIniziali() { var b = raccordoBase(); if (b === 0) return { spigoli: 'no' }; if (b === 2 || b === 3 || b === 5) return { spigoli: 'r' + b }; return { spigoli: 'si', rA: String(b).replace('.', ',') }; }

  /* ============ Famiglie di pezzo ============
     Ogni famiglia dice: che misure servono (campi), come si costruisce (motore o costruisci), che ingombro deve avere il 3D
     (ingombro), che quote mostrare (quote), che sviluppo piano viene (sviluppo), le sue regole del revisore e la struttura.
     c = contesto: c.v (valori letti), c.s (spessore), c.r (raggio interno), c.K, c.int (misure interne). */
  function BA(c, gradi) { return (gradi || 90) * Math.PI / 180 * (c.r + c.K * c.s); }
  function lab(c) { return c.int ? ' int.' : ' est.'; }
  function estInt(c, val, est) { return c.int ? F(est) + ' est. (' + F(val) + ' int.)' : F(val) + ' est.'; }
  function motoreSv(c) { if (c._sv === undefined) { c._sv = null; var m = this.motore(c); try { var R = DIS.pezzoVeloce(m.modello, m.dati); if (!R.errori.length && R.sv) c._sv = R.sv; } catch (e) {} } return c._sv; }

  var FAMIGLIE = [
    {
      id: 'piastra', corto: 'Piastra', nome: 'Piastra', riga: 'Lamiera piana rettangolare', ico: 'M3 14l9-5 9 5-9 5-9-5zM3 14v2.2l9 5 9-5V14',
      campi: [cNum('L', 'Lunghezza (mm)', { ph: 'es. 240' }), cNum('W', 'Larghezza (mm)', { ph: 'es. 110' }), SPIGOLI_P, cNum('rA', 'Raggio degli angoli (mm)', { obbl: false, aiuto: 'Lo taglia il laser (è una quota).' })],
      motore: function (c) { var v = c.v; return { modello: 'striscia', dati: { sp: c.s, L: v.L, H: v.W, raggio: v.spigoli === 'si' && v.rA > 0 ? v.rA : null } }; },
      ingombro: function (c) { return [c.v.L, c.v.W, c.s]; },
      quote: function (c) { return [{ val: c.v.L, testo: 'L ' + F(c.v.L) }, { val: c.v.W, testo: 'W ' + F(c.v.W) }, { val: c.s, testo: null }]; },
      spessore3d: true,
      sviluppo: function (c) { return [c.v.L, c.v.W]; },
      regole: [
        { id: 'raggio-altro', tipo: 'manca', descr: 'Con «Altro» il raggio degli spigoli va scritto', f: function (c) { if (c.v.spigoli === 'si' && !(c.v.rA > 0)) return ['il raggio degli spigoli (scrivilo, oppure scegli Vivo)']; } },
        { id: 'spigoli-vivi', tipo: 'nota', descr: 'Spigoli vivi: va chiesto se è voluto', f: function (c) { if (c.v.spigoli === 'no') return 'Spigoli vivi: voluto?'; } },
        { id: 'raggio-meta', tipo: 'impossibile', descr: 'Il raggio degli angoli non è più grande di metà del lato corto', f: function (c) { var v = c.v; if (c.ha(['L', 'W', 'rA']) && v.rA > Math.min(v.L, v.W) / 2) return 'Il raggio degli angoli (' + F(v.rA) + ') è più grande di metà del lato corto (' + F(Math.min(v.L, v.W) / 2) + ').'; } }
      ],
      struttura: function (c) { var v = c.v; return ['Lamiera piana ' + F(v.L) + ' × ' + F(v.W), v.spigoli === 'si' ? (v.rA > 0 ? '4 angoli R ' + F(v.rA) + ' (taglio laser)' : 'Spigoli tondi a mola (indicativo)') : 'Spigoli vivi']; },
      massa: function (c) { var v = c.v, r = v.spigoli === 'si' && v.rA > 0 ? v.rA : 0; return (v.L * v.W - (4 - Math.PI) * r * r) * c.s; }
    },
    {
      id: 'vassoio', corto: 'Vassoio', nome: 'Vassoio / vasca', riga: 'Fondo con 4 sponde piegate, angoli saldati', ico: 'M2.5 9.5L12 5l9.5 4.5L12 14zM2.5 9.5V13l9.5 4.5 9.5-4.5V9.5M12 14v3.5',
      misure: true, pieghe: true,
      campi: [cNum('L', 'Lunghezza (mm)', { ph: 'es. 980' }), cNum('W', 'Larghezza (mm)', { ph: 'es. 560' }), cNum('H', 'Altezza sponde (mm)', { ph: 'es. 30' }), SPIGOLI, cNum('rS', 'Raggio degli spigoli (mm, indicativo)', { obbl: false, aiuto: 'Gli angoli si saldano e poi si molano: il raggio è indicativo, non è una quota.' })],
      ingombro: function (c) { var v = c.v, s = c.s; return c.int ? [v.L + 2 * s, v.W + 2 * s, v.H + s] : [v.L, v.W, v.H]; },
      interne: function (c) { var v = c.v, s = c.s; return c.int ? { L: v.L, W: v.W, H: v.H } : { L: v.L - 2 * s, W: v.W - 2 * s, H: v.H - s }; },
      quote: function (c) {
        var v = c.v, s = c.s, l = lab(c), ins = c.int ? s : 0;
        return [{ val: this.ingombro(c)[0], testo: 'L ' + F(v.L) + l, asse: 0, d0: ins, d1: ins }, { val: this.ingombro(c)[1], testo: 'W ' + F(v.W) + l, asse: 1, d0: ins, d1: ins }, { val: this.ingombro(c)[2], testo: 'H ' + F(v.H) + l, asse: 2, d0: ins, d1: 0 }];
      },
      sviluppo: function (c) { var i = this.interne(c), r = c.r, ba = BA(c); return [i.L - 2 * r + 2 * (i.H - r) + 2 * ba, i.W - 2 * r + 2 * (i.H - r) + 2 * ba]; },
      regole: [
        { id: 'sp-altezza', tipo: 'impossibile', descr: 'Lo spessore è più piccolo dell\'altezza delle sponde', f: function (c) { if (c.ha(['H', 'sp']) && c.s >= c.v.H) return 'Lo spessore (' + F(c.s) + ') è uguale o più grande dell\'altezza delle sponde (' + F(c.v.H) + ').'; } },
        { id: 'sponda-piega', tipo: 'impossibile', descr: 'Le sponde sono più alte della piega (raggio + spessore)', f: function (c) { if (!c.ha(['H', 'sp']) || c.s >= c.v.H) return; var i = FAM.vassoio.interne(c); if (i.H <= c.r + 1) return 'Le sponde sono troppo basse per piegarle: con raggio ' + F(c.r) + ' servono almeno ' + F(c.r + 1 + (c.int ? 0 : c.s)) + ' mm.'; } },
        { id: 'fondo-piega', tipo: 'impossibile', descr: 'Il fondo è più largo delle due pieghe', f: function (c) { if (!c.ha(['L', 'W', 'sp'])) return; var i = FAM.vassoio.interne(c); if (Math.min(i.L, i.W) <= 2 * c.r + 1) return 'Il fondo è troppo stretto per le due pieghe.'; } },
        { id: 'raggio-meta', tipo: 'impossibile', descr: 'Il raggio degli spigoli non è più grande di metà del lato corto', f: function (c) { var v = c.v; if (c.ha(['L', 'W', 'rS']) && v.rS > Math.min(v.L, v.W) / 2) return 'Il raggio degli spigoli (' + F(v.rS) + ') è più grande di metà del lato corto (' + F(Math.min(v.L, v.W) / 2) + ').'; } },
        /* regola (b) confermata da Alessandro: nel vassoio gli angoli verticali si saldano e poi si molano tondi */
        { id: 'angoli-saldati', tipo: 'nota', descr: 'Angoli verticali del vassoio: saldati e poi molati tondi', f: function () { return 'Angoli verticali: si ritagliano a squadra, si piegano le sponde, si saldano e poi si molano tondi.'; } }
      ],
      struttura: function (c) {
        var i = this.interne(c), v = c.v;
        return ['Fondo ' + F(i.L) + ' × ' + F(i.W) + ' (int.)', '4 sponde alte ' + F(i.H) + ' (int.)', '4 pieghe a 90°, R ' + F(c.r) + ' interno', '4 angoli ritagliati, saldati e molati' + (v.spigoli === 'si' ? (v.rS > 0 ? ' (R ' + F(v.rS) + ' indicativo)' : ' (raggio a mola)') : '')];
      },
      massa: function (c) { var sv = this.sviluppo(c), a = this.ritaglio(c); return (sv[0] * sv[1] - 4 * a * a) * c.s; },
      ritaglio: function (c) { var i = this.interne(c); return i.H - c.r + BA(c); },
      costruisci: function (c) {
        var b = this.ingombro(c), r = c.r, s = c.s;
        return { S: { prismi: [], maglie: [vassoioMaglia(b[0], b[1], b[2], s, r, 8)], piegato: true } };
      }
    },
    {
      id: 'staffaL', corto: 'Staffa L', nome: 'Staffa a L', riga: 'Una piega a 90°', ico: 'M5 4v15h15v-3.2H8.2V4z', misure: true, pieghe: true,
      campi: [cNum('A', 'Lato A (mm)', { ph: 'es. 100' }), cNum('B', 'Lato B (mm)', { ph: 'es. 60' }), cNum('W', 'Larghezza (mm)', { ph: 'es. 80' })],
      est: function (c) { var v = c.v, s = c.int ? c.s : 0; return { A: v.A + s, B: v.B + s }; },
      motore: function (c) { var e = this.est(c); return { modello: 'staffaL', dati: { sp: c.s, A: e.A, B: e.B, W: c.v.W, ang: 90, r: c.r, K: c.K, fA: [], fB: [] } }; },
      ingombro: function (c) { var e = this.est(c); return [e.A, c.v.W, e.B]; },
      quote: function (c) { var e = this.est(c); return [{ val: e.A, testo: 'A ' + estInt(c, c.v.A, e.A) }, { val: c.v.W, testo: 'W ' + F(c.v.W) }, { val: e.B, testo: 'B ' + estInt(c, c.v.B, e.B) }]; },
      sviluppo: function (c) { var e = this.est(c), os = c.r + c.s; return [e.A - os + e.B - os + BA(c), c.v.W]; },
      regole: [],
      struttura: function (c) { var e = this.est(c); return ['Lato A ' + F(e.A) + ' est.', 'Lato B ' + F(e.B) + ' est.', 'Larghezza ' + F(c.v.W), '1 piega a 90°, R ' + F(c.r) + ' interno']; },
      massa: function (c) { return this.sviluppo(c)[0] * c.v.W * c.s; }
    },
    {
      id: 'staffaU', corto: 'Staffa U', nome: 'Staffa a U', riga: 'Due pieghe a 90°', ico: 'M4 5v14h16V5h-3.2v10.8H7.2V5z', misure: true, pieghe: true,
      campi: [cNum('A', 'Lato A (mm)', { ph: 'es. 50' }), cNum('B', 'Fondo B (mm)', { ph: 'es. 100' }), cNum('C', 'Lato C (mm)', { ph: 'es. 50' }), cNum('W', 'Larghezza (mm)', { ph: 'es. 80' })],
      est: function (c) { var v = c.v, s = c.int ? c.s : 0; return { A: v.A + s, B: v.B + 2 * s, C: v.C + s }; },
      motore: function (c) { var e = this.est(c); return { modello: 'staffaU', dati: { sp: c.s, A: e.A, B: e.B, C: e.C, W: c.v.W, r: c.r, K: c.K, fA: [], fB: [], fC: [] } }; },
      ingombro: function (c) { var e = this.est(c); return [e.B, c.v.W, Math.max(e.A, e.C)]; },
      quote: function (c) { var e = this.est(c), v = c.v; return [{ val: e.B, testo: 'B ' + estInt(c, v.B, e.B) }, { val: v.W, testo: 'W ' + F(v.W) }, { val: Math.max(e.A, e.C), testo: Math.abs(e.A - e.C) < 1e-9 ? 'A = C ' + estInt(c, v.A, e.A) : (e.A > e.C ? 'A ' + estInt(c, v.A, e.A) : 'C ' + estInt(c, v.C, e.C)) }]; },
      sviluppo: function (c) { var e = this.est(c), os = c.r + c.s; return [e.A + e.B + e.C - 4 * os + 2 * BA(c), c.v.W]; },
      regole: [],
      struttura: function (c) { var e = this.est(c); return ['Lato A ' + F(e.A) + ' est.', 'Fondo B ' + F(e.B) + ' est.', 'Lato C ' + F(e.C) + ' est.', 'Larghezza ' + F(c.v.W), '2 pieghe a 90°, R ' + F(c.r) + ' interno']; },
      massa: function (c) { return this.sviluppo(c)[0] * c.v.W * c.s; }
    },
    {
      id: 'flangia', corto: 'Flangia', nome: 'Flangia', riga: 'Tonda, con foro e fori in cerchio', ico: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 15a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM12 5.8v.01M12 18.2v.01M5.8 12h.01M18.2 12h.01',
      campi: [cNum('De', 'Ø esterno (mm)', { ph: 'es. 200' }), cNum('Di', 'Ø foro centrale (mm)', { obbl: false, zero: true, aiuto: 'Vuoto o 0 = senza foro al centro.' }), cNum('N', 'Numero fori in cerchio', { obbl: false, zero: true, intero: true, aiuto: 'Vuoto o 0 = senza fori.' }), cNum('Dc', 'Ø del cerchio dei fori (mm)', { obbl: false }), cNum('Df', 'Ø dei fori (mm)', { obbl: false })],
      motore: function (c) { var v = c.v; return { modello: 'flangia', dati: { sp: c.s, De: v.De, Di: v.Di || 0, N: v.N || 0, Dc: v.N > 0 ? v.Dc : null, Df: v.N > 0 ? v.Df : null, rotModo: '0', gradi: null, giro2: 0, rotModo2: '0' } }; },
      ingombro: function (c) { return [c.v.De, c.v.De, c.s]; },
      quote: function (c) { return [{ val: c.v.De, testo: 'Ø ' + F(c.v.De) }, { val: c.v.De, testo: null }, { val: c.s, testo: null }]; },
      spessore3d: true,
      sviluppo: function (c) { return [c.v.De, c.v.De]; },
      regole: [
        { id: 'fori-dati', tipo: 'manca', descr: 'Con i fori in cerchio servono Ø del cerchio e Ø dei fori', f: function (c) { var v = c.v, m = []; if (v.N > 0) { if (v.Dc == null) m.push('il Ø del cerchio dei fori'); if (v.Df == null) m.push('il Ø dei fori'); } return m; } },
        { id: 'foro-centrale', tipo: 'impossibile', descr: 'Il foro centrale è più piccolo del Ø esterno', f: function (c) { if (c.ha(['De', 'Di']) && c.v.Di >= c.v.De) return 'Il foro centrale (Ø ' + F(c.v.Di) + ') non è più piccolo del Ø esterno (' + F(c.v.De) + ').'; } },
        { id: 'fori-dentro', tipo: 'impossibile', descr: 'I fori in cerchio stanno dentro la flangia', f: function (c) { var v = c.v; if (v.N > 0 && c.ha(['De', 'Dc', 'Df'])) { if (v.Dc + v.Df > v.De) return 'I fori escono dal bordo: Ø cerchio + Ø foro (' + F(v.Dc + v.Df) + ') è più grande del Ø esterno (' + F(v.De) + ').'; if (v.Di > 0 && v.Dc - v.Df < v.Di) return 'I fori toccano il foro centrale.'; } } }
      ],
      struttura: function (c) { var v = c.v, out = ['Disco Ø ' + F(v.De)]; if (v.Di > 0) out.push('Foro centrale Ø ' + F(v.Di)); if (v.N > 0) out.push(v.N + ' fori Ø ' + F(v.Df) + ' su cerchio Ø ' + F(v.Dc)); return out; },
      massa: function (c) { var v = c.v; return Math.PI / 4 * (v.De * v.De - (v.Di || 0) * (v.Di || 0) - (v.N > 0 ? v.N * v.Df * v.Df : 0)) * c.s; }
    },
    {
      id: 'disco', corto: 'Disco', nome: 'Disco', riga: 'Tondo pieno o con foro', ico: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18zM12 13.6a1.6 1.6 0 1 0 0-3.2 1.6 1.6 0 0 0 0 3.2z',
      campi: [cNum('De', 'Ø esterno (mm)', { ph: 'es. 300' }), cNum('Di', 'Ø foro (mm)', { obbl: false, zero: true, aiuto: 'Vuoto o 0 = pieno.' })],
      motore: function (c) { return { modello: 'disco', dati: { sp: c.s, De: c.v.De, Di: c.v.Di > 0 ? c.v.Di : null } }; },
      ingombro: function (c) { return [c.v.De, c.v.De, c.s]; },
      quote: function (c) { return [{ val: c.v.De, testo: 'Ø ' + F(c.v.De) }, { val: c.v.De, testo: null }, { val: c.s, testo: null }]; },
      spessore3d: true,
      sviluppo: function (c) { return [c.v.De, c.v.De]; },
      regole: [{ id: 'foro', tipo: 'impossibile', descr: 'Il foro è più piccolo del Ø esterno', f: function (c) { if (c.ha(['De', 'Di']) && c.v.Di >= c.v.De) return 'Il foro (Ø ' + F(c.v.Di) + ') non è più piccolo del Ø esterno (' + F(c.v.De) + ').'; } }],
      struttura: function (c) { return ['Disco Ø ' + F(c.v.De)].concat(c.v.Di > 0 ? ['Foro Ø ' + F(c.v.Di)] : []); },
      massa: function (c) { var v = c.v; return Math.PI / 4 * (v.De * v.De - (v.Di || 0) * (v.Di || 0)) * c.s; }
    },
    {
      id: 'cilindro', corto: 'Cilindro', nome: 'Cilindro', riga: 'Tubo calandrato, taglio dritto', ico: 'M5 6c0-1.7 3.1-3 7-3s7 1.3 7 3-3.1 3-7 3-7-1.3-7-3zM5 6v12c0 1.7 3.1 3 7 3s7-1.3 7-3V6', misure: true, calandra: true,
      campi: [cNum('D', 'Ø (mm)', { ph: 'es. 200' }), cNum('H', 'Altezza (mm)', { ph: 'es. 300' })],
      motore: function (c) { return { modello: 'cilindro', dati: { sp: c.s, D: c.v.D, h: c.v.H, hTipo: 'min', ang: 0, estremi: 'uno', modoDue: 'spicchio', giunz: 'corto', misure: c.int ? 'int' : 'est', parti: 1, sovr: null, K: c.K } }; },
      ingombro: function (c) { var d = c.int ? c.v.D + 2 * c.s : c.v.D; return [d, d, c.v.H]; },
      quote: function (c) { var d = this.ingombro(c)[0]; return [{ val: d, testo: 'Ø ' + estInt(c, c.v.D, d) }, { val: d, testo: null }, { val: c.v.H, testo: 'H ' + F(c.v.H) }]; },
      sviluppo: function (c) { var sv = motoreSv.call(this, c); return sv ? sv.ingombro : null; },
      regole: [{ id: 'sp-diametro', tipo: 'impossibile', descr: 'Lo spessore è più piccolo della metà del Ø', f: function (c) { if (c.ha(['D', 'sp']) && 2 * c.s >= c.v.D) return 'Lo spessore (' + F(c.s) + ') è troppo grande per un Ø ' + F(c.v.D) + '.'; } }],
      struttura: function (c) { return ['Lamiera calandrata Ø ' + F(c.v.D) + lab(c), 'Altezza ' + F(c.v.H), '1 saldatura dritta']; },
      massa: function (c) { var sv = motoreSv.call(this, c); return sv ? sv.area * c.s : 0; }
    },
    {
      id: 'cono', corto: 'Cono', nome: 'Cono', riga: 'Tronco di cono (anche intero)', ico: 'M3 6c0-1.4 4-2.5 9-2.5S21 4.6 21 6s-4 2.5-9 2.5S3 7.4 3 6zM3 6l6.2 13.2c.6 1 5 1 5.6 0L21 6', misure: true, calandra: true,
      campi: [cNum('D', 'Ø grande (mm)', { ph: 'es. 400' }), cNum('d', 'Ø piccolo (mm)', { zero: true, aiuto: '0 = cono intero, con la punta.', ph: 'es. 200' }), cNum('H', 'Altezza (mm)', { ph: 'es. 300' })],
      motore: function (c) { return { modello: 'cono', dati: { sp: c.s, D: c.v.D, d: c.v.d, h: c.v.H, misure: c.int ? 'int' : 'est', parti: 1, sovr: null, K: c.K } }; },
      ingombro: function (c) { var v = c.v, d = v.D; if (c.int) d = v.D + 2 * c.s / Math.cos(Math.atan((v.D - v.d) / 2 / v.H)); return [d, d, v.H]; },
      quote: function (c) { var d = this.ingombro(c)[0]; return [{ val: d, testo: 'Ø ' + estInt(c, c.v.D, d) }, { val: d, testo: null }, { val: c.v.H, testo: 'H ' + F(c.v.H) }]; },
      sviluppo: function (c) { var sv = motoreSv.call(this, c); return sv ? sv.ingombro : null; },
      regole: [{ id: 'diametri', tipo: 'impossibile', descr: 'Il Ø piccolo è più piccolo del Ø grande', f: function (c) { if (c.ha(['D', 'd']) && c.v.d >= c.v.D) return 'Il Ø piccolo (' + F(c.v.d) + ') non è più piccolo del Ø grande (' + F(c.v.D) + ').'; } }],
      struttura: function (c) { return ['Ø grande ' + F(c.v.D) + lab(c), c.v.d > 0 ? 'Ø piccolo ' + F(c.v.d) + lab(c) : 'Cono intero (con la punta)', 'Altezza ' + F(c.v.H), '1 saldatura dritta']; },
      massa: function (c) { var sv = motoreSv.call(this, c); return sv ? sv.area * c.s : 0; }
    },
    {
      id: 'tramoggia', corto: 'Tramoggia', nome: 'Tramoggia', riga: 'Da rettangolo a rettangolo, centrata', ico: 'M2 5h20l-6.5 9h-7zM8.5 14v6h7v-6', misure: true, calandra: true,
      campi: [cNum('A', 'Bocca grande: lato A (mm)', { ph: 'es. 400' }), cNum('B', 'Bocca grande: lato B (mm)', { ph: 'es. 300' }), cNum('a', 'Bocca piccola: lato a (mm)', { ph: 'es. 100' }), cNum('b', 'Bocca piccola: lato b (mm)', { ph: 'es. 80' }), cNum('H', 'Altezza (mm)', { ph: 'es. 250' })],
      motore: function (c) { var v = c.v; return { modello: 'tramoggia', dati: { sp: c.s, A: v.A, B: v.B, a: v.a, b: v.b, H: v.H, ex: 0, ey: 0, misure: c.int ? 'int' : 'est', parti: 1, giunz: 'spigolo', sovr: null, K: c.K } }; },
      ingombro: function (c) { var v = c.v; if (!c.int) return [v.A, v.B, v.H]; return [v.A + 2 * c.s / Math.cos(Math.atan((v.A - v.a) / 2 / v.H)), v.B + 2 * c.s / Math.cos(Math.atan((v.B - v.b) / 2 / v.H)), v.H]; },
      quote: function (c) { var g = this.ingombro(c), v = c.v; return [{ val: g[0], testo: 'A ' + estInt(c, v.A, g[0]) }, { val: g[1], testo: 'B ' + estInt(c, v.B, g[1]) }, { val: v.H, testo: 'H ' + F(v.H) }]; },
      sviluppo: function (c) { var sv = motoreSv.call(this, c); return sv ? sv.ingombro : null; },
      regole: [{ id: 'bocche', tipo: 'impossibile', descr: 'La bocca piccola è più piccola della grande', f: function (c) { var v = c.v, m = []; if (c.ha(['A', 'a']) && v.a >= v.A) m.push('Il lato a (' + F(v.a) + ') non è più piccolo del lato A (' + F(v.A) + ').'); if (c.ha(['B', 'b']) && v.b >= v.B) m.push('Il lato b (' + F(v.b) + ') non è più piccolo del lato B (' + F(v.B) + ').'); return m; } }],
      struttura: function (c) { var v = c.v; return ['Bocca grande ' + F(v.A) + ' × ' + F(v.B) + lab(c), 'Bocca piccola ' + F(v.a) + ' × ' + F(v.b) + lab(c), 'Altezza ' + F(v.H) + ', centrata', '4 facce, 1 saldatura sullo spigolo']; },
      massa: function (c) { var sv = motoreSv.call(this, c); return sv ? sv.area * c.s : 0; }
    }
  ];
  var FAM = {}; FAMIGLIE.forEach(function (f) { FAM[f.id] = f; });
  var ALTRA = { id: 'altra', corto: 'La mia forma non c\'è', nome: 'La mia forma non c\'è', riga: 'Cosa fare se non è in elenco', ico: 'M9.5 9a2.5 2.5 0 1 1 3.5 2.3c-.6.3-1 .9-1 1.6v.6M12 17h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z' };

  /* campi completi di una famiglia: prima le misure del pezzo, poi lamiera, poi i valori di piega e il controllo */
  function campiDi(f) {
    var out = [CAMPO.nome].concat(f.campi.filter(function (x) { return x.id !== 'spigoli' && x.id !== 'rA' && x.id !== 'rS'; }));
    if (f.misure) out.push(CAMPO.misure);
    out.push(CAMPO.materiale, CAMPO.sp, CAMPO.pezzi);
    f.campi.forEach(function (x) { if (x.id === 'spigoli' || x.id === 'rA' || x.id === 'rS') out.push(x); });
    if (f.pieghe) out.push(CAMPO.rInt, CAMPO.K);
    if (f.calandra) out.push(CAMPO.Kc);
    out.push(CAMPO.lamiera, CAMPO.toll);
    return out;
  }

  /* ============ Contesto: dai testi scritti ai numeri ============ */
  function contesto(f, d) {
    var c = { fam: f, d: d, v: {}, mancano: [], formato: [], zeri: [] };
    campiDi(f).forEach(function (k) {
      var raw = d[k.id], x;
      if (k.tipo === 'testo') { c.v[k.id] = String(raw || '').trim(); return; }
      if (k.tipo === 'scelta') { x = raw || null; c.v[k.id] = x; if (k.obbl && !x) c.mancano.push(k.manca || (k.id === 'misure' ? 'se le misure sono interne o esterne' : k.et.toLowerCase())); return; }
      if (k.tipo === 'lam') { x = leggiLamiera(raw); c.v.lamiera = Array.isArray(x) ? x : null; if (x !== null && !Array.isArray(x)) c.formato.push('Lamiera di partenza: scrivi due numeri, per esempio 620 × 1040.'); return; }
      x = k.tipo === 'sp' ? numSp(raw) : num(raw);
      if (x === null) { c.v[k.id] = null; if (k.obbl) c.mancano.push(nomeCorto(k)); return; }
      if (isNaN(x)) { c.v[k.id] = null; c.formato.push(k.et + ': scrivi solo un numero, per esempio 120 o 12,5.'); return; }
      c.v[k.id] = x;
      if (x < 0 || (x === 0 && !k.zero)) c.zeri.push(k.et.replace(/ \(.*\)$/, '') + ' deve essere più grande di zero.');
      else if (k.intero && Math.abs(x - Math.round(x)) > 1e-9) c.formato.push(k.et + ': scrivi un numero intero.');
    });
    if (f.id === 'piastra' && /^r\d+$/.test(String(c.v.spigoli || ''))) { c.v.rA = parseFloat(String(c.v.spigoli).slice(1)); c.v.spigoli = 'si'; }
    c.s = c.v.sp;
    c.r = c.v.rInt != null ? c.v.rInt : c.s;
    c.K = c.v.K != null ? c.v.K : (f.calandra ? 0.5 : 0.33);
    c.toll = c.v.toll != null && c.v.toll > 0 ? c.v.toll : 1;
    c.int = c.v.misure === 'int';
    c.ha = function (ids) { return ids.every(function (id) { var k = id === 'sp' ? c.s : c.v[id]; return typeof k === 'number' && isFinite(k) && k > 0; }); };
    return c;
  }
  function nomeCorto(k) { return k.et.replace(/ \(.*\)$/, '').toLowerCase(); }

  /* ============ Regole comuni del revisore (valgono per tutte le famiglie) ============
     tipo: manca (dato obbligatorio assente) · impossibile (valore che non si può fare: blocca Genera) ·
           incoerente (i numeri non tornano tra loro: avviso, Genera resta acceso) · nota (nota di lavorazione, non è un errore) */
  var REGOLE_COMUNI = [
    { id: 'obbligatori', tipo: 'manca', descr: 'Ci sono tutti i dati obbligatori della famiglia', f: function (c) { return c.mancano.slice(); } },
    { id: 'formato', tipo: 'impossibile', descr: 'Ogni casella contiene un numero scritto bene', f: function (c) { return c.formato.slice(); } },
    { id: 'positivi', tipo: 'impossibile', descr: 'Nessuna misura è zero o negativa', f: function (c) { return c.zeri.slice(); } },
    { id: 'valori-piega', tipo: 'impossibile', descr: 'Fattore K tra 0 e 1, raggio di piega non negativo', f: function (c) { var m = []; if (c.v.K != null && !(c.v.K > 0 && c.v.K <= 1)) m.push('Il fattore K deve stare tra 0 e 1 (di solito 0,33 per le pieghe, 0,5 per i calandrati).'); return m; } },
    { id: 'motore', tipo: 'impossibile', descr: 'Il motore dei disegni accetta le misure (stesse regole di Disegno rapido)', f: function (c) {
      var f = c.fam; if (!f.motore || c.mancano.length || c.formato.length || c.zeri.length) return;
      try { var m = f.motore(c), R = DIS.pezzoVeloce(m.modello, m.dati); return R.errori.map(function (e) { return e.msg; }); } catch (e) { return ['Il motore non riesce a fare questo pezzo.']; }
    } },
    { id: 'spigoli-a-mola', tipo: 'nota', descr: 'Spigoli tondi senza raggio = finitura a mano con la mola (non è un dato mancante)', f: function (c) {
      /* regola (a) confermata da Alessandro */
      if (c.fam.id === 'piastra') return;
      var rid = c.fam.id === 'vassoio' ? 'rS' : 'rA';
      if (c.v.spigoli !== 'si') return;
      if (!(c.v[rid] > 0)) return 'Spigoli tondi senza raggio: finitura a mano con la mola, raggio indicativo.';
      if (c.fam.id === 'vassoio') return 'Spigoli tondi R ' + F(c.v.rS) + ': indicativo, finitura a mola (non è una quota).';
    } },
    { id: 'lamiera', tipo: 'incoerente', descr: 'Lo sviluppo calcolato è uguale alla lamiera scritta sul foglio (± tolleranza)', f: function (c) {
      var sv = sviluppoDi(c); if (!sv) return;
      if (!c.v.lamiera) return { nota: 'Lamiera di partenza non scritta: lo sviluppo calcolato è ' + testo2(sv) + ' mm.' };
      var a = ordina2(sv), b = c.v.lamiera, d0 = a[0] - b[0], d1 = a[1] - b[1];
      if (Math.abs(d0) > c.toll + 1e-9 || Math.abs(d1) > c.toll + 1e-9) return 'Lo sviluppo calcolato è ' + testo2(sv) + ' mm, sul foglio c\'è ' + testo2(b) + ' (differenza ' + F(d0, 1) + ' e ' + F(d1, 1) + ', tolleranza ± ' + F(c.toll) + ').';
    } }
  ];
  function sviluppoDi(c) {
    if (c._svil !== undefined) return c._svil;
    c._svil = null;
    if (c.mancano.length || c.formato.length || c.zeri.length) return null;
    try { var s = c.fam.sviluppo(c); if (s && s.every(function (x) { return isFinite(x) && x > 0; })) c._svil = s; } catch (e) {}
    return c._svil;
  }

  /* Revisore: regole fisse, tre esiti. Certifica completezza e coerenza dei dati, NON l'intenzione del cliente. */
  function revisiona(fid, dati) {
    var f = FAM[fid]; if (!f) return { esito: 'non_coperta', motivi: ['Questa forma non è ancora coperta.'], note: [], righe: [], genera: false };
    var c = contesto(f, dati || {}), righe = [], manca = [], nonTorna = [], blocca = false, note = [], blocchi = [], avvisi = [];
    REGOLE_COMUNI.concat(f.regole).forEach(function (r) {
      var m; try { m = r.f(c); } catch (e) { m = null; }
      if (m && m.nota) { note.push(m.nota); righe.push({ r: r, msg: [], nota: m.nota }); return; }
      m = m == null ? [] : [].concat(m).filter(Boolean);
      righe.push({ r: r, msg: m });
      if (!m.length) return;
      if (r.tipo === 'nota') note = note.concat(m);
      else if (r.tipo === 'manca') manca = manca.concat(m);
      else { nonTorna = nonTorna.concat(m); if (r.tipo === 'impossibile') { blocca = true; blocchi = blocchi.concat(m); } else avvisi = avvisi.concat(m); }
    });
    var esito = manca.length ? 'manca' : nonTorna.length ? 'non_torna' : 'completo';
    var motivi = manca.length ? ['Manca: ' + manca.join(', ') + '.'] : [];
    motivi = motivi.concat(nonTorna);
    return { esito: esito, manca: manca, nonTorna: nonTorna, blocchi: blocchi, avvisi: avvisi, motivi: motivi, note: note, righe: righe, c: c, genera: !manca.length && !blocca, sviluppo: sviluppoDi(c) };
  }
  function testoEsito(R) {
    if (R.esito === 'completo') return 'Completo';
    if (R.esito === 'manca') return 'Manca: ' + R.manca.join(', ');
    if (R.esito === 'non_torna') return 'Non torna';
    return 'Forma non coperta';
  }

  /* ============ Vassoio: guscio con le pieghe tonde ============
     Superficie esterna = distanza ρe = r+s da un «nocciolo» (rettangolo alzato), interna = distanza r dallo stesso nocciolo:
     lo spessore è s dappertutto, le pieghe hanno raggio interno r. Ingombro esatto: Lo × Wo × Ho. */
  function vassoioMaglia(Lo, Wo, Ho, s, r, N) {
    var re = r + s, x0 = re, x1 = Lo - re, y0 = re, y1 = Wo - re, zc = re, V = [], Fc = [];
    var ang = [Math.PI, 1.5 * Math.PI, 0, 0.5 * Math.PI], ang1 = [1.5 * Math.PI, 2 * Math.PI, 0.5 * Math.PI, Math.PI], cc = [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
    var giro = [];
    for (var k = 0; k < 4; k++) for (var j = 0; j <= N; j++) { var a = ang[k] + (ang1[k] - ang[k]) * j / N; giro.push({ c: cc[k], n: [Math.cos(a), Math.sin(a)], k: k }); }
    var M = Math.max(2, Math.round(N)), n = giro.length;
    function guscio(rho) {
      var righe = [];
      righe.push(giro.map(function (g) { V.push([g.c[0] + rho * g.n[0], g.c[1] + rho * g.n[1], Ho]); return V.length - 1; }));
      for (var i = 0; i < M; i++) {
        var p = i / M * Math.PI / 2, cp = Math.cos(p), sp = Math.sin(p);
        righe.push(giro.map(function (g) { V.push([g.c[0] + rho * cp * g.n[0], g.c[1] + rho * cp * g.n[1], zc - rho * sp]); return V.length - 1; }));
      }
      var fondo = cc.map(function (q) { V.push([q[0], q[1], zc - rho]); return V.length - 1; });
      righe.push(giro.map(function (g) { return fondo[g.k]; }));
      return { righe: righe, fondo: fondo };
    }
    function quad(a, b, c2, d) { var p = [a, b, c2, d].filter(function (x, i, arr) { return arr.indexOf(x) === i; }); if (p.length >= 3) Fc.push(p); }
    var E = guscio(re), I = guscio(r);
    [E, I].forEach(function (G, gi) {
      for (var rr = 0; rr + 1 < G.righe.length; rr++) for (var i = 0; i < n; i++) {
        var i2 = (i + 1) % n, A = G.righe[rr], B = G.righe[rr + 1];
        if (gi === 0) quad(A[i], A[i2], B[i2], B[i]); else quad(A[i2], A[i], B[i], B[i2]);
      }
      Fc.push(gi === 0 ? G.fondo.slice().reverse() : G.fondo.slice());
    });
    for (var t = 0; t < n; t++) { var t2 = (t + 1) % n; quad(E.righe[0][t2], E.righe[0][t], I.righe[0][t], I.righe[0][t2]); }
    return { V: V, F: Fc };
  }

  /* ingombro di un solido del motore (prismi e maglie), in mm */
  function bboxSolido(S) {
    var mn = [Infinity, Infinity, Infinity], mx = [-Infinity, -Infinity, -Infinity];
    function add(p) { for (var i = 0; i < 3; i++) { if (p[i] < mn[i]) mn[i] = p[i]; if (p[i] > mx[i]) mx[i] = p[i]; } }
    (S.maglie || []).forEach(function (M) { M.V.forEach(add); });
    (S.prismi || []).forEach(function (P) {
      DIS.puntiBordi(P.anelli[0], 3).forEach(function (q) {
        [0, P.h].forEach(function (z) { add([P.O[0] + P.X[0] * q[0] + P.Y[0] * q[1] + P.Z[0] * z, P.O[1] + P.X[1] * q[0] + P.Y[1] * q[1] + P.Z[1] * z, P.O[2] + P.X[2] * q[0] + P.Y[2] * q[1] + P.Z[2] * z]); });
      });
    });
    return { mn: mn, mx: mx, dim: [mx[0] - mn[0], mx[1] - mn[1], mx[2] - mn[2]] };
  }
  function volumeSolido(S) {
    var v = 0;
    (S.prismi || []).forEach(function (P) { try { v += DIS.volumePrisma(P); } catch (e) {} });
    (S.maglie || []).forEach(function (M) { try { v += Math.abs(DIS.svVolume(M)); } catch (e) {} });
    return v;
  }
  /* confronto quote ↔ 3D: le tre misure (in qualunque ordine) devono essere uguali entro 0,01 mm */
  function confrontaIngombro(atteso, dim) {
    var a = atteso.slice().sort(function (x, y) { return x - y; }), b = dim.slice().sort(function (x, y) { return x - y; });
    var righe = a.map(function (x, i) { return { atteso: x, vero: b[i], diff: b[i] - x }; });
    return { ok: righe.every(function (r) { return Math.abs(r.diff) <= TOLL_3D + 1e-9; }), righe: righe };
  }

  /* ============ Stato ============ */
  var ESEMPIO = { nome: 'Vassoio inox', materiale: 'Inox', sp: '2', misure: 'int', L: '980', W: '560', H: '30', spigoli: 'si', rS: '3', lamiera: '620 × 1040', pezzi: '3', rInt: '', K: '', toll: '' };
  var C = { fam: 'vassoio', dati: {}, scheda: 'disegno2d', lato: 'misure', vista: '3d', quote: true, gen: null, v: null, stage: null, root: null, archivio: null, archivioAssente: false, nota: '', autore: 'Antonio', salvataggio: '' };
  function datiFam(fid) { if (!C.dati[fid]) C.dati[fid] = fid === 'piastra' ? datiPiastraIniziali() : {}; return C.dati[fid]; }
  function caricaEsempio() { C.fam = 'vassoio'; C.dati.vassoio = JSON.parse(JSON.stringify(ESEMPIO)); C.gen = null; C.salvataggio = ''; C.fileMsg = ''; }
  caricaEsempio();
  function revCorrente() { return revisiona(C.fam, datiFam(C.fam)); }
  function firma(fid, d) { return fid + '|' + JSON.stringify(d); }

  /* ============ Costruzione del pezzo ============ */
  /* CAD interattivo (03/12/2026): mentre scrivi le misure il pezzo si rifà da solo dopo un attimo (3D e 2D),
     senza perdere il punto dove stai scrivendo e senza spostare la vista. «Genera» resta per chi lo vuole premere. */
  function programmaVivo() {
    clearTimeout(C.tVivo);
    C.tVivo = setTimeout(function () {
      if (!C.root || !C.root.isConnected || !FAM[C.fam] || aggiornato()) return;
      if (!revCorrente().genera) return;
      genera({ vivo: true });
    }, 350);
  }
  function genera(opz) {
    var vivo = !!(opz && opz.vivo), primo = !(C.gen && C.gen.S);
    var f = FAM[C.fam]; if (!f) return;
    var R = revCorrente(); if (!R.genera) return;
    var c = R.c, out = null, errore = '';
    try {
      if (f.costruisci) out = f.costruisci(c);
      else { var m = f.motore(c); out = D.solidoDaModello(m.modello, m.dati); if (out.errori && out.errori.length) { errore = out.errori[0].msg; out = null; } }
    } catch (e) { errore = 'Il pezzo non si riesce a costruire con queste misure.'; out = null; }
    if (!out || !out.S) { C.gen = { errore: errore || 'Il pezzo non si riesce a costruire con queste misure.', firma: firma(C.fam, datiFam(C.fam)) }; if (vivo) aggiornaLato(true); else ridisegna(); return; }
    var bb = bboxSolido(out.S), att = f.ingombro(c), cf = confrontaIngombro(att, bb.dim);
    C.gen = { fam: f, c: c, R: R, S: out.S, A: out.A || null, RM: out.R || null, pieghe: out.pieghe || [], bb: bb, atteso: att, cf: cf, firma: firma(C.fam, datiFam(C.fam)), quote: assegnaQuote(f.quote(c), bb), sviluppo: R.sviluppo, vol: volumeSolido(out.S) };
    C.gen.raggio = Math.max(1, Math.hypot(bb.dim[0], bb.dim[1], bb.dim[2]) / 2);
    if (vivo) { costruisci3D(primo); aggiornaLato(true); return; }
    /* dopo «Genera» resta la vista scelta (di base il 2D, poi il 3D con un tocco) */
    costruisci3D(true);
    ridisegna();
  }
  /* ogni quota va sull'asse del 3D che ha la sua stessa lunghezza */
  function assegnaQuote(lista, bb) {
    var liberi = [0, 1, 2], out = [];
    lista.forEach(function (q) { if (q.asse != null) liberi.splice(liberi.indexOf(q.asse), 1); });
    lista.forEach(function (q) {
      var asse = q.asse;
      if (asse == null) { var best = null; liberi.forEach(function (a) { var d = Math.abs(bb.dim[a] - q.val); if (!best || d < best.d) best = { a: a, d: d }; }); asse = best ? best.a : 0; liberi.splice(liberi.indexOf(asse), 1); }
      if (q.testo) out.push({ asse: asse, testo: q.testo, d0: q.d0 || 0, d1: q.d1 || 0 });
    });
    return out;
  }
  function aggiornato() { return C.gen && !C.gen.errore && C.gen.firma === firma(C.fam, datiFam(C.fam)); }

  /* ============ Visualizzatore 3D ============ */
  function T() { return D.getT(); }
  function scuro() { return D.temaEffettivo() === 'dark'; }
  function creaVista() {
    if (C.v || !T()) return;
    var v = D.v3Crea(T(), { classe: 'c3-box', testid: 'cad-3d-box', canvas: 'cad-3d-canvas', aria: 'Il pezzo in 3D: trascina per girarlo, rotellina o due dita per ingrandire' });
    C.v = v;
    var strato = h('div', { class: 'c3-strato', 'aria-hidden': 'true', testid: 'cad-quote-strato' });
    var cubo = h('canvas', { class: 'c3-cubo', testid: 'cad-cubo', width: '200', height: '200', title: 'Cubo delle viste: tocca una faccia', 'aria-hidden': 'true' });
    var assi = h('canvas', { class: 'c3-assi', width: '150', height: '150', 'aria-hidden': 'true' });
    var chip = h('p', { class: 'c3-chip', testid: 'cad-chip-ingombro' });
    C.stage = h('div', { class: 'c3-stage', testid: 'cad-stage' }, [v.box, strato, cubo, assi, chip]);
    C.strato = strato; C.cubo = cubo; C.assi = assi; C.chip = chip; C.etichette = {};
    if (!v.ren) return;
    v.prima = function () { try { primaDelDisegno(v); } catch (e) {} };
    cubo.addEventListener('click', function (ev) { var r = cubo.getBoundingClientRect(); var f = cuboFaccia(ev.clientX - r.left, ev.clientY - r.top); if (f) vaiVista(f); });
    cubo.addEventListener('pointerdown', function (ev) { ev.stopPropagation(); });
    v.ingombro = true;   /* le quote stanno attorno all'ingombro: nel riquadro deve entrare tutto, non solo il pezzo */
    v.auto = true;   /* vero = il pezzo si inquadra da solo; ingrandendo a mano comanda chi guarda, fino a «Adatta» o a un prospetto */
    v.box.addEventListener('pointerdown', function (ev) { C.ultimaVista = ''; v.girato = true; if (!ev.isPrimary) v.auto = false; aggiornaBottoniVista(); });
    v.box.addEventListener('wheel', function () { v.auto = false; }, { passive: true });
    v.alReset = function () { v.auto = true; v.girato = false; };
  }
  /* acciaio chiaro e opaco, come nell'immagine di riferimento; le linee degli spigoli restano sottili e scure */
  function materialePezzo(v) { v.materiale = (C.gen && C.gen.c && C.gen.c.v && C.gen.c.v.materiale) || 'Ferro'; return D.v3Materiali(v); }
  function materialeQuote() {
    var v = C.v, Tt = T();
    if (v.matQ && v.matQt === D.temaEffettivo()) return v.matQ;
    if (v.matQ) v.matQ.dispose();
    v.matQt = D.temaEffettivo();
    v.matQ = new Tt.LineBasicMaterial({ color: scuro() ? 0xd7dee6 : 0x2f383f, depthTest: false, depthWrite: false, transparent: true });
    return v.matQ;
  }
  /* nessun pezzo valido: la scena si svuota del tutto (niente pezzo vecchio, niente quote che sembrano buone) */
  function svuota3D() {
    var v = C.v; if (!v || !v.ren) return;
    D.v3Svuota(v);
    if (v.gQ) { while (v.gQ.children.length) { var o = v.gQ.children.pop(); if (o.geometry) o.geometry.dispose(); } }
    if (C.strato) C.strato.replaceChildren();
    C.disegnato = null;
    D.v3Subito(v);
  }
  function costruisci3D(primo) {
    var v = C.v, G = C.gen; if (!v || !v.ren || !G || !G.S) return;
    D.v3Svuota(v);
    D.gruppoDaSolido(T(), G.S, v.gruppo, materialePezzo(v));
    D.v3Adatta(v, primo || !v.visto); v.visto = true;
    if (primo) { v.th = VISTE.iso[0]; v.ph = VISTE.iso[1]; v.auto = true; v.girato = false; }
    C.tema3d = D.temaEffettivo(); C.disegnato = G;
    /* quote: una LineSegments per quota (2 linee di richiamo, la linea di quota, 4 tratti di freccia) */
    if (v.gQ) { while (v.gQ.children.length) { var o = v.gQ.children.pop(); if (o.geometry) o.geometry.dispose(); } }
    else { v.gQ = new (T().Group)(); v.scena.add(v.gQ); }
    var mat = materialeQuote();
    G.quote.forEach(function (q) {
      var g = new (T().BufferGeometry)(); g.setAttribute('position', new (T().Float32BufferAttribute)(new Float32Array(14 * 3), 3));
      var l = new (T().LineSegments)(g, mat); l.renderOrder = 999; l.frustumCulled = false; q.linea = l; v.gQ.add(l);
    });
    v.gQ.visible = C.quote && aggiornato();
    C.strato.replaceChildren(); C.etichette = {};
    G.quote.forEach(function (q, i) { q.el = h('span', { class: 'c3-q', testid: 'cad-quota', 'data-asse': 'xyz'[q.asse], text: q.testo }); C.strato.append(q.el); });
    G.spEl = null;
    if (G.fam.spessore3d || G.fam.id === 'vassoio') { G.spEl = h('span', { class: 'c3-q c3-sp', testid: 'cad-quota-sp', text: 'Sp. ' + F(G.c.s) }); C.strato.append(G.spEl); }
    C.strato.hidden = !C.quote || !aggiornato();
    D.v3Misura(v); D.v3Subito(v);
  }
  var VISTE = { fronte: [-Math.PI / 2, Math.PI / 2], retro: [Math.PI / 2, Math.PI / 2], sinistra: [Math.PI, Math.PI / 2], destra: [0, Math.PI / 2], sopra: [-Math.PI / 2, 0.0008], sotto: [-Math.PI / 2, Math.PI - 0.0008], iso: [-3 * Math.PI / 4, Math.acos(1 / Math.sqrt(3))] };
  var NOMI_VISTE = [['fronte', 'Fronte'], ['retro', 'Retro'], ['sinistra', 'Sinistra'], ['destra', 'Destra'], ['sopra', 'Sopra'], ['sotto', 'Sotto'], ['iso', 'Iso']];
  function vaiVista(nome) {
    var v = C.v; if (!v || !v.ren || !VISTE[nome]) return;
    C.ultimaVista = nome; v.auto = true; v.girato = false; aggiornaBottoniVista();
    var a = VISTE[nome], th0 = v.th, ph0 = v.ph, th1 = a[0], ph1 = a[1];
    var dth = th1 - th0; dth = ((dth + Math.PI) % (2 * Math.PI) + 2 * Math.PI) % (2 * Math.PI) - Math.PI;
    var rid = false; try { rid = window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch (e) {}
    var id = (C.animId = (C.animId || 0) + 1);
    if (rid || !window.requestAnimationFrame) { v.th = th0 + dth; v.ph = ph1; D.v3Subito(v); return; }
    var t0 = performance.now(), dur = 320;
    (function passo(ora) {
      if (C.animId !== id) return;
      var k = Math.min(1, (ora - t0) / dur), e = k * k * (3 - 2 * k);
      v.th = th0 + dth * e; v.ph = ph0 + (ph1 - ph0) * e; VISTA3D.muovi(v, function () { D.v3Subito(v); });
      if (k < 1) requestAnimationFrame(passo);
    })(t0);
  }
  function zoom(f) { var v = C.v; if (!v || !v.ren) return; v.auto = false; v.dist = Math.max(v.raggio * 0.6, Math.min(v.raggio * 30, v.dist * f)); VISTA3D.muovi(v, function () { D.v3Disegna(v); }); }
  /* il pezzo resta intero, con le sue quote, da qualunque parte lo si guardi: si reinquadra a ogni disegno. Mentre lo si gira a mano
     la distanza può solo crescere, così non fa avanti e indietro sotto la mano */
  function tieniDentro(v) {
    if (!v.auto || !v.v3dBox || !v.box.isConnected || !v.box.clientWidth || !v.box.clientHeight) return;
    var d0 = v.dist, stretto = v.box.clientWidth < 500; v.toccato = true; v.margine = stretto ? [56, 44, 56, 56] : [90, 60, 90, 80];
    VISTA3D.inquadra(v.T, v, v.margine); if (v.girato) v.dist = Math.max(v.dist, d0);
    v.cam.position.set(v.centro.x + v.dist * Math.sin(v.ph) * Math.cos(v.th), v.centro.y + v.dist * Math.sin(v.ph) * Math.sin(v.th), v.centro.z + v.dist * Math.cos(v.ph)); v.cam.lookAt(v.centro);
  }
  function adatta() { var v = C.v; if (!v || !v.ren) return; v.auto = true; v.girato = false; D.v3Subito(v); }
  function mostraQuote(si) {
    C.quote = si;
    var valido = aggiornato();
    if (C.v && C.v.gQ) C.v.gQ.visible = si && valido;
    if (C.strato) C.strato.hidden = !si || !valido;
    document.querySelectorAll('[data-testid="cad-quote-si"],[data-testid="cad-quote-no"]').forEach(function (b) { b.setAttribute('aria-pressed', (b.getAttribute('data-testid') === 'cad-quote-si') === si ? 'true' : 'false'); });
    if (C.stage) C.stage.setAttribute('data-quote', si ? 'si' : 'no');
    if (C.v) D.v3Subito(C.v);
  }
  function aggiornaBottoniVista() { document.querySelectorAll('[data-cad-vista]').forEach(function (b) { b.setAttribute('aria-pressed', b.getAttribute('data-cad-vista') === C.ultimaVista ? 'true' : 'false'); }); }

  /* ---- ogni volta che il 3D si ridisegna: quote che seguono il pezzo, cubo delle viste, assi ---- */
  function vec(a, b, k) { return [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function primaDelDisegno(v) {
    tieniDentro(v);
    v.cam.updateMatrixWorld(true);
    var e = v.cam.matrixWorld.elements, dx = [e[0], e[1], e[2]], su = [e[4], e[5], e[6]], dietro = [e[8], e[9], e[10]];
    C.cam = { dx: dx, su: su, dietro: dietro };
    if (C.stage) { C.stage.setAttribute('data-oggetti', String(v.gruppo.children.length)); C.stage.setAttribute('data-linee-quote', v.gQ && v.gQ.visible ? 'si' : 'no'); C.stage.setAttribute('data-th', String(Math.round(v.th * 1000) / 1000)); C.stage.setAttribute('data-ph', String(Math.round(v.ph * 1000) / 1000)); C.stage.setAttribute('data-dist', String(Math.round(v.dist * 10) / 10)); }
    disegnaCubo(); disegnaAssi();
    var G = C.gen; if (!G || !G.S || !v.gQ || !C.quote || !aggiornato() || C.disegnato !== G) return;
    var W = v.box.clientWidth, Hh = v.box.clientHeight; if (!W || !Hh) return;
    var Tt = T(), P = new Tt.Vector3();
    function proietta(p) { P.set(p[0], p[1], p[2]).project(v.cam); return [(P.x + 1) / 2 * W, (1 - P.y) / 2 * Hh, P.z]; }
    var mn = G.bb.mn, mx = G.bb.mx, R = G.raggio;
    /* sagoma del pezzo sullo schermo: inviluppo dei 8 angoli dell'ingombro */
    var ang = []; [0, 1].forEach(function (i) { [0, 1].forEach(function (j) { [0, 1].forEach(function (k) { ang.push(proietta([i ? mx[0] : mn[0], j ? mx[1] : mn[1], k ? mx[2] : mn[2]])); }); }); });
    var sagoma = inviluppo(ang);
    /* pixel per millimetro (circa): sul telefono il pezzo è piccolo e la distanza delle quote deve valere almeno ~22 px, se no finiscono sopra il pezzo */
    var sxs = sagoma.map(function (q) { return q[0]; }), sys = sagoma.map(function (q) { return q[1]; });
    var ppm = Math.hypot(Math.max.apply(null, sxs) - Math.min.apply(null, sxs), Math.max.apply(null, sys) - Math.min.apply(null, sys)) / (2 * R) || 1;
    C.stage.setAttribute('data-sagoma', JSON.stringify(sagoma.map(function (p) { return [Math.round(p[0]), Math.round(p[1])]; })));
    /* zone già occupate: cubo delle viste, assi e riquadro dell'ingombro */
    var occupati = [], r0 = C.stage.getBoundingClientRect();
    [C.cubo, C.assi, C.chip].forEach(function (el) { if (!el || !el.getClientRects().length) return; var b = el.getBoundingClientRect(); if (b.width && b.height) occupati.push([b.left - r0.left - 4, b.top - r0.top - 4, b.right - r0.left + 4, b.bottom - r0.top + 4]); });
    G.quote.forEach(function (q) {
      var a = q.asse, b = (a + 1) % 3, c = (a + 2) % 3, cand = [];
      [0, 1].forEach(function (sb) { [0, 1].forEach(function (sc) {
        var nb = [0, 0, 0], nc = [0, 0, 0]; nb[b] = sb ? 1 : -1; nc[c] = sc ? 1 : -1;
        var fb = dot(nb, dietro) > 0.02, fc = dot(nc, dietro) > 0.02;
        if (fb === fc) return;                       /* spigolo nascosto o in mezzo: non è sul contorno */
        [nb, nc].forEach(function (dir) {
          var sx = dot(dir, dx), sy = -dot(dir, su), lung = Math.hypot(sx, sy);
          if (lung < 0.3) return;
          /* le quote orizzontali stanno a terra, verso chi guarda o in basso; quella verticale a destra */
          cand.push({ p: (a === 2 ? sx : sy) + lung * 0.3 + (a !== 2 && dir[2] === 0 ? 0.6 : 0) + (a === 2 && dir[2] === 0 ? 0.3 : 0), dir: dir, sb: sb, sc: sc });
        });
      }); });
      cand.sort(function (x, y) { return y.p - x.p; });
      var lg = q.linea.geometry.getAttribute('position');
      function nascondi() { q.el.hidden = true; for (var i = 0; i < lg.array.length; i++) lg.array[i] = 0; lg.needsUpdate = true; }
      if (!cand.length) return nascondi();
      var el = q.el; el.hidden = false;
      var lw = el.offsetWidth || 60, lh = el.offsetHeight || 22, scelta = null, riserva = null, corta = true;
      cand.forEach(function (cd) {
        if (scelta) return;
        var base = [0, 0, 0]; base[b] = cd.sb ? mx[b] : mn[b]; base[c] = cd.sc ? mx[c] : mn[c];
        var p0 = base.slice(), p1 = base.slice(); p0[a] = mn[a] + q.d0; p1[a] = mx[a] - q.d1;
        var s0 = proietta(p0), s1 = proietta(p1);
        if (Math.hypot(s1[0] - s0[0], s1[1] - s0[1]) < 4) return;
        corta = false;
        /* distanze di prova: prima quelle di sempre, in fondo due più strette (per i pezzi piatti, dove la quota H starebbe fuori vista) */
        for (var tent = 0, ks = [1, 1.3, 1.69, 2.2, 2.86, 3.71, 0.6, 0.35]; tent < ks.length; tent++) {
          var k = ks[tent], off = Math.max(R * 0.11, 22 / ppm) * k, q0 = vec(p0, cd.dir, off), q1 = vec(p1, cd.dir, off), m0 = proietta(q0), m1 = proietta(q1);
          var pos = [(m0[0] + m1[0]) / 2, (m0[1] + m1[1]) / 2];
          var rett = [pos[0] - lw / 2 - 4, pos[1] - lh / 2 - 4, pos[0] + lw / 2 + 4, pos[1] + lh / 2 + 4];
          var fuori = rett[0] < 2 || rett[1] < 2 || rett[2] > W - 2 || rett[3] > Hh - 2;
          if (fuori) continue;           /* qui esce dalla vista: si prova un'altra distanza e poi un altro spigolo */
          var tento = { cd: cd, p0: p0, p1: p1, q0: q0, q1: q1, pos: pos };
          if (!riserva && tent < 6) riserva = tento;   /* le due distanze strette in fondo valgono solo se il posto è libero: meglio niente che una quota sopra il pezzo */
          if (!rettSagoma(rett, sagoma) && !occupati.some(function (o) { return rettRett(o, rett); })) { scelta = tento; break; }
        }
      });
      if (corta) return nascondi();
      scelta = scelta || riserva;
      if (!scelta) return nascondi();     /* non c'è posto dentro la vista: meglio niente che una quota tagliata */
      var best = scelta.cd, p0 = scelta.p0, p1 = scelta.p1, q0 = scelta.q0, q1 = scelta.q1, pos = scelta.pos;
      occupati.push([pos[0] - lw / 2, pos[1] - lh / 2, pos[0] + lw / 2, pos[1] + lh / 2]);
      el.style.transform = 'translate(' + Math.round(pos[0] - lw / 2) + 'px,' + Math.round(pos[1] - lh / 2) + 'px)';
      el.setAttribute('data-x', String(Math.round(pos[0]))); el.setAttribute('data-y', String(Math.round(pos[1])));
      /* linee: richiamo, quota, frecce */
      var u = [0, 0, 0]; u[a] = 1; var tk = R * 0.035, oltre = R * 0.03, arr = lg.array, n = 0;
      function seg(p, q2) { arr[n++] = p[0]; arr[n++] = p[1]; arr[n++] = p[2]; arr[n++] = q2[0]; arr[n++] = q2[1]; arr[n++] = q2[2]; }
      seg(vec(p0, best.dir, R * 0.02), vec(q0, best.dir, oltre)); seg(vec(p1, best.dir, R * 0.02), vec(q1, best.dir, oltre)); seg(q0, q1);
      seg(q0, vec(vec(q0, u, tk), best.dir, tk * 0.45)); seg(q0, vec(vec(q0, u, tk), best.dir, -tk * 0.45));
      seg(q1, vec(vec(q1, u, -tk), best.dir, tk * 0.45)); seg(q1, vec(vec(q1, u, -tk), best.dir, -tk * 0.45));
      lg.needsUpdate = true;
    });
    /* spessore: etichetta vicino allo spigolo più a destra sullo schermo */
    if (G.spEl) {
      var migl = null;
      [[mn[0], mn[1]], [mx[0], mn[1]], [mx[0], mx[1]], [mn[0], mx[1]]].forEach(function (xy) { var z = G.fam.id === 'vassoio' ? mx[2] : (mn[2] + mx[2]) / 2, sp = proietta([xy[0], xy[1], z]); if (!migl || sp[0] > migl[0]) migl = sp; });
      var w2 = G.spEl.offsetWidth || 50, h2 = G.spEl.offsetHeight || 22, px = migl[0] + 14, py = migl[1] - h2 - 14;
      function dentroVista() { px = Math.max(4, Math.min(W - w2 - 4, px)); py = Math.max(4, Math.min(Hh - h2 - 4, py)); return [px, py, px + w2, py + h2]; }
      var rr = dentroVista(), prova = 0;
      while ((rettSagoma(rr, sagoma) || occupati.some(function (o) { return rettRett(o, rr); })) && prova < 10) { px += 12; py -= 8; if (px > W - w2 - 4) { px = migl[0] - w2 - 14 - prova * 6; } rr = dentroVista(); prova++; }
      G.spEl.hidden = rettSagoma(rr, sagoma) || occupati.some(function (o) { return rettRett(o, rr); });
      G.spEl.style.transform = 'translate(' + Math.round(px) + 'px,' + Math.round(py) + 'px)';
    }
  }
  function inviluppo(pts) {
    var p = pts.map(function (x) { return [x[0], x[1]]; }).sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; });
    function cr(o, a, b) { return (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0]); }
    var lo = [], up = [];
    p.forEach(function (q) { while (lo.length >= 2 && cr(lo[lo.length - 2], lo[lo.length - 1], q) <= 0) lo.pop(); lo.push(q); });
    p.slice().reverse().forEach(function (q) { while (up.length >= 2 && cr(up[up.length - 2], up[up.length - 1], q) <= 0) up.pop(); up.push(q); });
    return lo.slice(0, -1).concat(up.slice(0, -1));
  }
  function dentroPoli(pt, poly) {
    var s = 0; for (var i = 0; i < poly.length; i++) { var a = poly[i], b = poly[(i + 1) % poly.length], c = (b[0] - a[0]) * (pt[1] - a[1]) - (b[1] - a[1]) * (pt[0] - a[0]); if (c !== 0) { if (s && Math.sign(c) !== s) return false; s = Math.sign(c); } }
    return true;
  }
  function segInt(p1, p2, p3, p4) {
    function cr(a, b, c) { return (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]); }
    var d1 = cr(p3, p4, p1), d2 = cr(p3, p4, p2), d3 = cr(p1, p2, p3), d4 = cr(p1, p2, p4);
    return ((d1 > 0) !== (d2 > 0)) && ((d3 > 0) !== (d4 > 0));
  }
  function rettSagoma(r, poly) {
    if (poly.length < 3) return false;
    var cs = [[r[0], r[1]], [r[2], r[1]], [r[2], r[3]], [r[0], r[3]]];
    if (cs.some(function (p) { return dentroPoli(p, poly); })) return true;
    if (poly.some(function (p) { return p[0] >= r[0] && p[0] <= r[2] && p[1] >= r[1] && p[1] <= r[3]; })) return true;
    for (var i = 0; i < poly.length; i++) for (var j = 0; j < 4; j++) if (segInt(poly[i], poly[(i + 1) % poly.length], cs[j], cs[(j + 1) % 4])) return true;
    return false;
  }
  function rettRett(a, b) { return a[0] < b[2] && b[0] < a[2] && a[1] < b[3] && b[1] < a[3]; }

  /* ---- cubo delle viste (disegnato su canvas, si gira con il pezzo) ---- */
  var FACCE = [{ n: [0, 0, 1], t: 'SOPRA', v: 'sopra' }, { n: [0, 0, -1], t: 'SOTTO', v: 'sotto' }, { n: [0, -1, 0], t: 'FRONTE', v: 'fronte' }, { n: [0, 1, 0], t: 'RETRO', v: 'retro' }, { n: [-1, 0, 0], t: 'SIN.', v: 'sinistra' }, { n: [1, 0, 0], t: 'DESTRA', v: 'destra' }];
  function facceCubo() {
    var cam = C.cam; if (!cam) return [];
    var S = 40, cx = 50, cy = 50, out = [];
    FACCE.forEach(function (f) {
      var prof = dot(f.n, cam.dietro); if (prof < 0.06) return;
      var a = f.n.map(function (x) { return x === 0 ? 1 : 0; }), u = [0, 0, 0], w = [0, 0, 0], i0 = a.indexOf(1), i1 = a.lastIndexOf(1);
      u[i0] = 1; w[i1] = 1;
      var pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(function (k) { var p = [f.n[0] + u[0] * k[0] + w[0] * k[1], f.n[1] + u[1] * k[0] + w[1] * k[1], f.n[2] + u[2] * k[0] + w[2] * k[1]]; return [cx + dot(p, cam.dx) * S * 0.62, cy - dot(p, cam.su) * S * 0.62]; });
      var cen = [cx + dot(f.n, cam.dx) * S * 0.62, cy - dot(f.n, cam.su) * S * 0.62];
      out.push({ f: f, pts: pts, cen: cen, prof: prof });
    });
    return out.sort(function (a, b) { return a.prof - b.prof; });
  }
  function disegnaCubo() {
    var cv = C.cubo; if (!cv) return;
    var ctx = cv.getContext('2d'), k = cv.width / 100, dk = scuro();
    ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, 100, 100);
    facceCubo().forEach(function (o) {
      ctx.beginPath(); o.pts.forEach(function (p, i) { if (i) ctx.lineTo(p[0], p[1]); else ctx.moveTo(p[0], p[1]); }); ctx.closePath();
      var l = Math.round(232 + 18 * o.prof);
      ctx.fillStyle = dk ? 'rgba(' + (40 + Math.round(30 * o.prof)) + ',' + (44 + Math.round(30 * o.prof)) + ',' + (52 + Math.round(30 * o.prof)) + ',0.96)' : 'rgba(' + Math.min(255, l) + ',' + Math.min(255, l + 1) + ',' + Math.min(255, l + 4) + ',0.97)';
      ctx.fill(); ctx.lineWidth = 1.2; ctx.strokeStyle = dk ? 'rgba(220,226,235,.55)' : 'rgba(47,56,63,.45)'; ctx.stroke();
      if (o.prof > 0.3) {
        var lw = Math.min(Math.hypot(o.pts[1][0] - o.pts[0][0], o.pts[1][1] - o.pts[0][1]), Math.hypot(o.pts[2][0] - o.pts[1][0], o.pts[2][1] - o.pts[1][1]), Math.abs(Math.max.apply(null, o.pts.map(function (p) { return p[0]; })) - Math.min.apply(null, o.pts.map(function (p) { return p[0]; }))));
        var fsz = 9; ctx.font = '700 ' + fsz + 'px system-ui,sans-serif';
        var tw = ctx.measureText(o.f.t).width; if (tw > lw * 0.82) { fsz = Math.max(5.5, fsz * lw * 0.82 / tw); ctx.font = '700 ' + fsz + 'px system-ui,sans-serif'; }
        ctx.fillStyle = dk ? '#E6EAF0' : '#2F383F'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText(o.f.t, o.cen[0], o.cen[1]);
      }
    });
  }
  function cuboFaccia(x, y) {
    var cv = C.cubo, sc = 100 / (cv.clientWidth || 100), p = [x * sc, y * sc], ff = facceCubo().reverse();
    for (var i = 0; i < ff.length; i++) if (dentroPoli(p, ff[i].pts)) return ff[i].f.v;
    return null;
  }
  function disegnaAssi() {
    var cv = C.assi, cam = C.cam; if (!cv || !cam) return;
    var ctx = cv.getContext('2d'), k = cv.width / 75; ctx.setTransform(k, 0, 0, k, 0, 0); ctx.clearRect(0, 0, 75, 75);
    var o = [22, 52], L = 20;
    [[[1, 0, 0], '#D7263D', 'X'], [[0, 1, 0], '#2E9B47', 'Y'], [[0, 0, 1], '#2F6FD6', 'Z']].forEach(function (a) {
      var ex = o[0] + dot(a[0], cam.dx) * L, ey = o[1] - dot(a[0], cam.su) * L;
      ctx.strokeStyle = a[1]; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(o[0], o[1]); ctx.lineTo(ex, ey); ctx.stroke();
      ctx.fillStyle = a[1]; ctx.font = '700 11px system-ui,sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
      var ll = Math.hypot(ex - o[0], ey - o[1]) || 1; ctx.fillText(a[2], ex + (ex - o[0]) / ll * 8, ey + (ey - o[1]) / ll * 8);
    });
  }

  /* ============ Sviluppo piano ============ */
  function svgEl(t, at, txt) { var e = document.createElementNS('http://www.w3.org/2000/svg', t); Object.keys(at || {}).forEach(function (k) { e.setAttribute(k, at[k]); }); if (txt != null) e.textContent = txt; return e; }
  /* geometria dello sviluppo del vassoio (mm, origine nell'angolo in basso a sinistra): contorno con i 4 ritagli e le 4 linee di piega.
     La usano il disegno qui sotto e il DXF per il laser, così hanno per forza le stesse misure. */
  function geomVassoio(c) {
    var f = FAM.vassoio, sv = f.sviluppo(c), X = sv[0], Y = sv[1], a = f.ritaglio(c), i = f.interne(c), ba = BA(c), fl = i.H - c.r, bl = fl + ba / 2;
    return {
      X: X, Y: Y, a: a, fl: fl, ba: ba, bl: bl,
      p: [[a, 0], [X - a, 0], [X - a, a], [X, a], [X, Y - a], [X - a, Y - a], [X - a, Y], [a, Y], [a, Y - a], [0, Y - a], [0, a], [a, a]],
      pieghe: [[[a, bl], [X - a, bl]], [[a, Y - bl], [X - a, Y - bl]], [[bl, a], [bl, Y - a]], [[X - bl, a], [X - bl, Y - a]]]
    };
  }
  /* DXF dello sviluppo piano per il laser: contorno con i ritagli = layer TAGLIO (linee), pieghe = layer PIEGA, unità mm.
     Usa lo stesso scrittore dei file «_LASER.dxf» del motore dei disegni (DIS.ScrittoreDxf). */
  function dxfSviluppoVassoio(c) {
    var g = geomVassoio(c), w = new DIS.ScrittoreDxf(), n = g.p.length;
    for (var k = 0; k < n; k++) w.linea(g.p[k], g.p[(k + 1) % n], 'TAGLIO');
    g.pieghe.forEach(function (l) { w.linea(l[0], l[1], 'PIEGA'); });
    return w.chiudi([0, 0, g.X, g.Y], [['TAGLIO', 7], ['PIEGA', 3]], { mm: true });
  }
  function nomeFile(c, fine) {
    var b = String(c.v.nome || 'Vassoio').normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^A-Za-z0-9_-]+/g, '_').replace(/^_+|_+$/g, '') || 'Vassoio';
    return b + fine;
  }
  function scaricaDxf() {
    var R = revCorrente();
    if (C.fam !== 'vassoio' || R.esito !== 'completo') return;
    var nome = nomeFile(R.c, '_SVILUPPO.dxf');
    try { var gV = geomVassoio(R.c), okV = D.disScarica(nome, dxfSviluppoVassoio(R.c), 'application/dxf', { L: gV.X, H: gV.Y, origine: [0, 0], fori: [], archi: [] }); C.fileMsg = okV ? 'Scaricato ' + nome + ': sviluppo ' + testo2(R.sviluppo) + ' mm, 4 ritagli e 4 pieghe (layer PIEGA). DXF controllato: misure uguali al disegno.' : 'Non l\'ho scaricato: ' + D.dxfPerche(); C.fileErr = !okV; }
    catch (e) { C.fileMsg = 'Non sono riuscito a preparare il file. Riprova.'; C.fileErr = true; }
    C.tieniMsg = true; aggiornaLato(); C.tieniMsg = false;
  }
  function sviluppoVassoio(c) {
    var f = FAM.vassoio, sv = f.sviluppo(c), X = sv[0], Y = sv[1], a = f.ritaglio(c), i = f.interne(c), ba = BA(c), fl = i.H - c.r;
    var m = Math.max(X, Y) * 0.09, vb = [-m * 1.4, -m * 1.25, X + m * 2.8, Y + m * 2.5];
    var svg = svgEl('svg', { viewBox: vb.join(' '), class: 'c3-svil', role: 'img', 'data-testid': 'cad-sviluppo-svg', 'aria-label': 'Sviluppo piano del vassoio: ' + testo2(sv) + ' mm con il ritaglio dei 4 angoli' });
    var fs = Math.max(X, Y) * 0.024, sw = Math.max(X, Y) * 0.0022;
    function lin(x1, y1, x2, y2, cl) { svg.append(svgEl('line', { x1: x1, y1: y1, x2: x2, y2: y2, class: cl || 'q', 'stroke-width': sw })); }
    function txt(x, y, s, anc, rot) { var t = svgEl('text', { x: x, y: y, 'text-anchor': anc || 'middle', 'font-size': fs, class: 't' }, s); if (rot) t.setAttribute('transform', 'rotate(-90 ' + x + ' ' + y + ')'); svg.append(t); }
    function quota(x1, y1, x2, y2, s, dx, dy) { lin(x1, y1, x1 + dx, y1 + dy); lin(x2, y2, x2 + dx, y2 + dy); lin(x1 + dx * 0.8, y1 + dy * 0.8, x2 + dx * 0.8, y2 + dy * 0.8, 'q fr'); txt((x1 + x2) / 2 + dx * 0.8 + (dy ? 0 : -fs * 0.5), (y1 + y2) / 2 + dy * 0.8 + (dy ? -fs * 0.35 : 0), s, 'middle', !dy); }
    /* contorno con i 4 ritagli (y verso il basso nello SVG) */
    var p = geomVassoio(c).p;
    svg.append(svgEl('polygon', { points: p.map(function (q) { return q.join(','); }).join(' '), class: 'pz', 'stroke-width': sw * 1.6 }));
    var bl = fl + ba / 2;
    lin(a, bl, X - a, bl, 'pg'); lin(a, Y - bl, X - a, Y - bl, 'pg'); lin(bl, a, bl, Y - a, 'pg'); lin(X - bl, a, X - bl, Y - a, 'pg');
    svg.querySelectorAll('.pg').forEach(function (l) { l.setAttribute('stroke-dasharray', (sw * 8) + ' ' + (sw * 5)); });
    quota(0, Y, X, Y, F(X) + ' (sviluppo)', 0, m * 0.9);
    quota(X, 0, X, Y, F(Y) + ' (sviluppo)', m * 0.9, 0);
    quota(0, 0, a, 0, F(a), 0, -m * 0.55);
    quota(0, 0, 0, a, F(a), -m * 0.55, 0);
    txt(X / 2, Y / 2 - fs * 0.6, 'Fondo ' + F(i.L) + ' × ' + F(i.W) + ' (int.)');
    txt(X / 2, Y / 2 + fs * 0.9, 'Pieghe a 90° · R ' + F(c.r) + ' int. · K ' + F(c.K));
    txt(a + fs * 0.4, a - fs * 0.5, 'Ritaglio ' + F(a) + ' × ' + F(a), 'start');
    var wrap = h('div', { class: 'c3-svil-w', testid: 'cad-sviluppo' }, [svg, h('p', { class: 'c3-svil-n', text: 'Linee tratteggiate = pieghe (al centro della piega). Ritaglio a squadra degli angoli = ' + F(fl) + ' di sponda dritta + ' + F(ba) + ' di piega. Dopo la piega gli angoli si saldano e si molano.' })]);
    return wrap;
  }
  function vistaSviluppo() {
    var G = C.gen;
    if (!G || G.errore) return h('div', { class: 'c3-vuoto', text: 'Scrivi le misure: il 2D piano compare da solo.' });
    if (G.fam.id === 'vassoio') return sviluppoVassoio(G.c);
    if (G.A) { try { return h('div', { class: 'c3-svil-w', testid: 'cad-sviluppo' }, [D.disSvg({ A: G.A, sp: G.c.s, materiale: G.c.v.materiale || '', extra: G.RM ? G.RM.extra : null, pieghe: G.pieghe, testid: 'cad-sviluppo-svg' }), h('p', { class: 'c3-svil-n', text: 'Sviluppo ' + (G.sviluppo ? testo2(G.sviluppo) : '') + ' mm. Lo stesso disegno, con i file per il laser, lo fai in Disegno rapido.' })]); } catch (e) {} }
    return h('div', { class: 'c3-vuoto', text: 'Lo sviluppo di questo pezzo non si riesce a disegnare.' });
  }

  /* ============ Interfaccia ============ */
  function svgIco(d, px) {
    var s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', px || 26); s.setAttribute('height', px || 26); s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '1.7'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS('http://www.w3.org/2000/svg', 'path'); p.setAttribute('d', d); s.append(p); return s;
  }
  function view() {
    var root = h('div', { class: 'c3', testid: 'cad3d' });
    C.root = root;
    if (C.scheda !== 'disegno2d') prepara3D();
    riempi(root);
    if (!C.archivio && !C.archivioAssente && !C.archivioProvato && D.getSb()) { C.archivioProvato = true; caricaArchivio(); }
    return root;
  }
  /* il 3D si carica solo quando si apre «Pieghe 3D»: chi disegna in 2D non lo aspetta (29/12/2026). La vista è una sola e si riusa */
  function prepara3D() {
    if (C.v && C.tema3d && C.tema3d !== D.temaEffettivo() && C.gen && C.gen.S) costruisci3D(false);
    if (T()) creaVista();
    else if (!C.carico3D) {
      C.carico3D = true;
      var fine = function () { C.carico3D = false; creaVista(); if (C.gen && C.gen.S) costruisci3D(true); if (C.scheda === 'modella') ridisegna(); };
      D.caricaThree().then(fine, fine);
    }
    if (!C.gen && FAM[C.fam] && revCorrente().genera) genera();
    else if (C.v && C.gen && C.gen.S && !C.disegnato) costruisci3D(true);
  }
  /* si passa da «Disegno 2D» a «Pieghe 3D» e ritorno: ognuno tiene il suo pezzo, i suoi dati e la sua vista */
  function apri(scheda) {
    C.scheda = scheda;
    if (scheda === 'archivio') caricaArchivio();
    if (scheda !== 'disegno2d') prepara3D();
    ridisegna();
  }
  function ridisegna() { if (C.root && C.root.isConnected) riempi(C.root); }
  function riempi(root) {
    var y = window.scrollY, attivo = document.activeElement && root.contains(document.activeElement) ? document.activeElement.getAttribute('data-testid') : null;
    root.replaceChildren(testa(), C.scheda === 'revisione' ? vistaRevisione() : C.scheda === 'archivio' ? vistaArchivio() : C.scheda === 'rapidi' ? vistaRapidi() : C.scheda === 'disegno2d' ? vista2D() : corpo());
    if (attivo) { var el = root.querySelector('[data-testid="' + attivo + '"]'); if (el && el.focus) el.focus(); }
    if (Math.abs(window.scrollY - y) > 1) window.scrollTo(0, y);
    misuraFoglio();
    if (C.v && C.v.ren) { D.v3Misura(C.v); D.v3Subito(C.v); }
    if (!root.isConnected) setTimeout(misuraFoglio, 0);
  }
  /* sul computer il foglio 2D e il riquadro 3D finiscono dentro la finestra: alti quanto lo spazio che resta.
     Si rimisura solo quando si apre la vista, cambia la finestra o i piani vanno su un'altra riga: mai mentre si scrive o si disegna */
  function misuraFoglio() {
    var root = C.root; if (!root || !root.isConnected) return;
    var el = root.querySelector('.c3-vp,.c2-svg'), area = el && el.closest('.c3-area,.c2-area'), largo = window.matchMedia('(min-width:1280px)').matches;
    root.classList.toggle('c3-misurato', !!(area && largo)); if (!area || !largo) return;
    var a = area.getBoundingClientRect(), e = el.getBoundingClientRect(), su = area.parentNode.getBoundingClientRect().top + window.scrollY;
    root.style.setProperty('--c3-alto', Math.max(240, Math.floor(window.innerHeight - su - (e.top - a.top) - (a.bottom - e.bottom) - 12)) + 'px');
  }
  window.addEventListener('resize', misuraFoglio);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(misuraFoglio);
  /* «Tutti i pezzi» (04/12/2026): lo stesso disegno rapido (piastre con fori, asole e quadri, dischi, flange, staffe, strisce,
     fazzoletti, griglie, rettangoli, coni, tubi, tramogge) dentro il CAD, con 2D e 3D in diretta. Un solo motore, niente doppioni. */
  /* Disegno 2D tipo AutoCAD (cad2d.js, 04/12/2026) */
  function vista2D() {
    var host = h('div', { class: 'c3-2d', testid: 'cad-2d' });
    if (window.CAD2D) setTimeout(function () { 
      if (!host.isConnected) return;
      window.CAD2D.monta(host); misuraFoglio();
      if (C.ossPiani) C.ossPiani.disconnect();
      if (window.ResizeObserver) { C.ossPiani = new ResizeObserver(misuraFoglio); C.ossPiani.observe(host.querySelector('.c2-piani')); }
    }, 0);
    else host.append(h('p', { class: 'c3-aiuto', text: 'Il disegno 2D non si è caricato: ricarica la pagina.' }));
    return host;
  }
  function vistaRapidi() {
    var host = h('div', { class: 'c3-rapidi', testid: 'cad-rapidi' });
    if (D.montaRapidi) setTimeout(function () { if (host.isConnected) { D.montaRapidi(host, C.rapido || null); C.rapido = null; } }, 0);
    else host.append(h('p', { class: 'c3-aiuto', text: 'Il disegno rapido non è disponibile.' }));
    return host;
  }
  function testa() {
    /* 29/12/2026 (richiesta di Alessandro: «metti il CAD 3D dentro il 2D»): in alto un interruttore a due, si parte sempre dal 2D.
       «Tutti i pezzi» e «Revisione», tolti il 10/12/2026 perché doppioni del Disegno rapido, restano tolti.
       L'archivio si apre da «Ho già fatto un disegno così?», come prima. */
    var due = h('div', { class: 'c3-seg', role: 'group', 'aria-label': 'Disegno 2D o pieghe 3D', testid: 'cad-due' }, [['disegno2d', 'Disegno 2D', 'cad-vai-2d'], ['modella', 'Pieghe 3D', 'cad-vai-3d']].map(function (s) {
      var su = s[0] === 'disegno2d' ? C.scheda === 'disegno2d' : C.scheda !== 'disegno2d';
      var b = h('button', { type: 'button', class: 'c3-seg-b', testid: s[2], 'aria-pressed': su ? 'true' : 'false', text: s[1], onclick: function () { if (C.scheda !== s[0]) apri(s[0]); } });
      /* Invio e Spazio sono di questo tasto: senza, il foglio 2D li prenderebbe per i suoi comandi */
      b.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' || ev.key === ' ') ev.stopPropagation(); });
      return b;
    }));
    if (C.scheda === 'disegno2d') return h('div', { class: 'c3-testa c3-testa-due' }, [due, h('p', { class: 'c3-aiuto', testid: 'cad-solo-2d', text: 'Disegna a mano, come in AutoCAD. Vassoi e staffe: «Pieghe 3D».' })]);
    return h('div', { class: 'c3-testa c3-testa-due' }, [due,
      C.scheda !== 'modella' ? h('div', { class: 'c3-azioni' }, h('button', { class: 'btn c3-btn', testid: 'cad-torna-pezzo', text: 'Torna al pezzo', onclick: function () { apri('modella'); } })) : h('div', { class: 'c3-azioni' }, [
        h('button', { class: 'btn c3-btn', testid: 'cad-esempio', onclick: function () { caricaEsempio(); C.scheda = 'modella'; genera(); ridisegna(); } }, [svgIco('M4 5h16v14H4zM8 9h8M8 13h5', 22), 'Esempio: Vassoio inox']),
        h('button', { class: 'btn c3-btn', testid: 'cad-nuovo', onclick: function () { if (FAM[C.fam]) C.dati[C.fam] = C.fam === 'piastra' ? datiPiastraIniziali() : {}; C.gen = null; C.salvataggio = ''; C.fileMsg = ''; ridisegna(); } }, [svgIco('M12 5v14M5 12h14', 22), 'Nuovo pezzo'])
      ])
    ]);
  }
  function corpo() {
    var f = FAM[C.fam];
    var sinistra = h('section', { class: 'c3-area dk-card', 'aria-label': 'Area di modellazione' }, [barraFamiglie(), viewport(), barraBassa()]);
    var rapida = sezioneRapida();
    var destra = h('div', { class: 'c3-lato' }, f ? [schedaMisure(f), schedaRevisore(), schedaAzioni(), schedaProprieta(), schedaFile(), schedaSalva()] : [schedaNonCoperta()]);
    return h('div', { class: 'c3-corpo' }, [rapida, h('div', { class: 'c3-griglia' }, [sinistra, destra])]);
  }
  /* ---- sezione rapida: le tre cose che si fanno più spesso, sempre in vista ---- */
  function sezioneRapida() {
    function b(tid, titolo, sotto, ico, fn, primario, tutto) {
      return h('button', { type: 'button', class: 'c3-rap-b' + (primario ? ' primario' : ''), testid: tid, title: tutto || sotto, onclick: fn }, [svgIco(ico, 28), h('span', { class: 'c3-rap-t' }, [h('strong', { text: titolo }), h('span', { text: sotto })])]);
    }
    return h('section', { class: 'dk-card c3-rapida', testid: 'cad-rapida', 'aria-label': 'Pezzo rapido' }, [
      h('div', { class: 'c3-rap-riga' }, [
        b('cad-rapida-dimmi', 'Scrivi o detta il pezzo', 'es. «piastra 200 per 100, sp. 5»', 'M12 3a3 3 0 0 1 3 3v5a3 3 0 0 1-6 0V6a3 3 0 0 1 3-3zM6 11a6 6 0 0 0 12 0M12 17v4', function () { if (D.dimmi) D.dimmi(); }, true, 'es. «piastra 200 per 100, spessore 5, inox, 4 fori da 12»'),
        b('cad-rapida-cerca', 'Ho già fatto un disegno così?', 'nome, misura, cliente', 'M11 4a7 7 0 1 0 0 14 7 7 0 0 0 0-14zM20 20l-4-4', function () { C.archivioQ = ''; C.archivioFam = ''; C.scheda = 'archivio'; ridisegna(); setTimeout(function () { var i = C.root && C.root.querySelector('[data-testid="cad-archivio-cerca"]'); if (i) i.focus(); }, 60); }, false, 'cerca per nome, misura, materiale o cliente'),
        b('cad-rapida-foto', 'Da foto o da file DXF', 'si legge e diventa il pezzo', 'M4 7h3l2-2h6l2 2h3v12H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7z', function () {
          var inp = h('input', { type: 'file', accept: 'image/*,.dxf,.dwg', class: 'file-nascosto', testid: 'cad-rapida-file', 'aria-hidden': 'true', tabindex: '-1' });
          inp.addEventListener('change', function () { var f = inp.files && inp.files[0]; inp.remove(); if (f && D.apriFile) D.apriFile(f); });
          document.body.append(inp); inp.click();
        }, false, 'un DXF si apre già pronto per il laser; una foto si legge e diventa il pezzo')
      ])
    ]);
  }
  /* i pezzi del disegno rapido, sotto quelli del CAD (04/12/2026): piastre con fori e asole, dischi, flange… si aprono in «Tutti i pezzi» */
  function barraRapidi() {
    var lista = D.modelliRapidi ? D.modelliRapidi() : [];
    if (!lista.length) return null;
    return h('div', { class: 'c3-rapidi-barra', testid: 'cad-rapidi-barra' }, [
      h('p', { class: 'c3-rapidi-t', text: 'Tutti i pezzi del Disegno rapido: con fori, asole e fori quadri dove vuoi, 2D e 3D mentre scrivi' }),
      h('div', { class: 'c3-fam c3-fam-rapidi', role: 'toolbar', 'aria-label': 'Pezzi del disegno rapido' }, lista.map(function (x) {
        return h('button', { class: 'c3-fam-b', testid: 'cad-rapido-' + x.id, title: x.nome + ': ' + x.riga, 'aria-label': x.nome + ' (' + x.riga + ')', onclick: function () { C.rapido = x.id; C.scheda = 'rapidi'; ridisegna(); window.scrollTo(0, 0); } },
          [D.iconaRapido ? D.iconaRapido(x.id) : null, h('span', { class: 'c3-fam-n', text: x.nome })]);
      }))
    ]);
  }
  /* 29/12/2026 (Alessandro): in vista solo i pezzi piegati; le altre forme stanno sotto «Altre forme», nessuna è stata tolta */
  var IN_VISTA = ['vassoio', 'staffaL', 'staffaU'];
  function scegliFam(f) {
    if (C.fam !== f.id) { C.fam = f.id; C.gen = null; C.salvataggio = ''; C.fileMsg = ''; if (FAM[f.id] && revCorrente().genera) genera(); }
    ridisegna();
  }
  function barraFamiglie() {
    var altre = FAMIGLIE.filter(function (f) { return IN_VISTA.indexOf(f.id) < 0; }).concat([ALTRA]);
    var scelta = altre.filter(function (f) { return f.id === C.fam; })[0] || null;
    var tasti = IN_VISTA.map(function (id) {
      var f = FAM[id];
      return h('button', { class: 'c3-fam-b', testid: 'cad-fam-' + f.id, 'aria-pressed': C.fam === f.id ? 'true' : 'false', title: f.nome + ': ' + f.riga, 'aria-label': f.nome + ' (' + f.riga + ')', onclick: function () { scegliFam(f); } }, [svgIco(f.ico, 26), h('span', { text: f.corto || f.nome })]);
    });
    var menu = h('div', { class: 'c3-altre-m', id: 'c3-altre-m', role: 'menu', 'aria-label': 'Altre forme', testid: 'cad-altre-elenco' }, altre.map(function (f) {
      return h('button', { type: 'button', class: 'c3-altre-v' + (f.id === 'altra' ? ' ultima' : ''), role: 'menuitemradio', tabindex: '-1', testid: 'cad-fam-' + f.id, 'aria-checked': C.fam === f.id ? 'true' : 'false', onclick: function () { apriAltre(false, true); scegliFam(f); } }, [svgIco(f.ico, 26), h('span', null, [h('b', { text: f.nome }), h('span', { class: 'c3-aiuto', text: f.riga })])]);
    }));
    menu.hidden = true;
    /* il tasto dice quale forma è aperta, se è una di queste */
    var tasto = h('button', { type: 'button', class: 'c3-fam-b c3-altre-b', testid: 'cad-altre', 'aria-haspopup': 'menu', 'aria-expanded': 'false', 'aria-controls': 'c3-altre-m', 'aria-pressed': scelta ? 'true' : 'false', 'aria-label': scelta ? 'Altre forme, aperta: ' + scelta.nome : 'Altre forme', onclick: function () { apriAltre(menu.hidden); } }, [
      svgIco(scelta ? scelta.ico : 'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM17 14a3 3 0 1 0 0 6 3 3 0 0 0 0-6z', 26),
      h('span', null, scelta ? [h('span', { class: 'c3-altre-p', text: 'Altre forme: ' }), scelta.corto] : 'Altre forme'), svgIco('M6 9l6 6 6-6', 18)]);
    tasto.addEventListener('keydown', function (ev) { if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); apriAltre(true); if (ev.key === 'ArrowUp') menu.lastChild.focus(); } else if (ev.key === 'Escape' && !menu.hidden) { ev.preventDefault(); ev.stopPropagation(); apriAltre(false, true); } });
    menu.addEventListener('keydown', function (ev) {
      var v = Array.prototype.slice.call(menu.children), i = v.indexOf(document.activeElement), k = { ArrowDown: (i + 1) % v.length, ArrowUp: (i - 1 + v.length) % v.length, Home: 0, End: v.length - 1 }[ev.key];
      if (k != null) { ev.preventDefault(); v[k].focus(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); apriAltre(false, true); }
      else if (ev.key === 'Tab') apriAltre(false, true);   /* chiude e il Tab prosegue dal tasto */
    });
    return h('div', { class: 'c3-fam', role: 'group', 'aria-label': 'Forma del pezzo', testid: 'cad-famiglie' }, tasti.concat([h('div', { class: 'c3-altre' }, [tasto, menu])]));
  }
  function apriAltre(si, fuoco) {
    var m = C.root && C.root.querySelector('.c3-altre-m'), b = C.root && C.root.querySelector('.c3-altre-b'); if (!m || !b) return;
    m.hidden = !si; b.setAttribute('aria-expanded', si ? 'true' : 'false');
    if (si) (m.querySelector('[aria-checked="true"]') || m.firstChild).focus(); else if (fuoco) b.focus();
  }
  document.addEventListener('pointerdown', function (ev) { if (C.root && C.root.isConnected && !(ev.target.closest && ev.target.closest('.c3-altre'))) apriAltre(false); });
  function viewport() {
    var f = FAM[C.fam], kids = [];
    if (!f) kids.push(h('div', { class: 'c3-vuoto c3-nonc', testid: 'cad-non-coperta-3d' }, [svgIco(ALTRA.ico, 44), h('strong', { text: 'Questa forma non è ancora coperta' }), h('span', { text: 'Il pannello non inventa la geometria: niente 3D a occhio.' })]));
    else if (C.vista === 'sviluppo') kids.push(vistaSviluppo());
    else {
      if (C.stage) {
        kids.push(C.stage);
        var G = C.gen;
        C.stage.classList.toggle('vuota', !(G && G.S));
        if (C.chip) {
          C.chip.replaceChildren();
          if (G && G.S && aggiornato()) { C.chip.className = 'c3-chip ' + (G.cf.ok ? 'ok' : 'ko'); C.chip.append(G.cf.ok ? '✓ Ingombro uguale alle quote: ' : '✗ Ingombro diverso dalle quote: ', h('strong', { text: G.bb.dim.map(function (x) { return F(x); }).join(' × ') + ' mm' })); }
          else C.chip.className = 'c3-chip nascosto';
        }
        C.stage.setAttribute('data-quote', C.quote ? 'si' : 'no');
        if (G && G.S) { C.stage.setAttribute('data-bbox', G.bb.dim.map(function (x) { return Math.round(x * 1000) / 1000; }).join(',')); C.stage.setAttribute('data-bbox-ok', G.cf.ok ? 'si' : 'no'); C.stage.setAttribute('data-famiglia', G.fam.id); }
        var valido = !!(G && G.S && aggiornato());
        if (!(G && G.S)) { if (C.disegnato) svuota3D(); }
        C.stage.classList.toggle('non-valida', !!(G && G.S) && !valido);
        if (C.strato) C.strato.hidden = !C.quote || !valido;
        if (C.v && C.v.gQ) C.v.gQ.visible = C.quote && valido;
        C.stage.setAttribute('data-valida', valido ? 'si' : 'no');
        if (C.v && C.v.ren) D.v3Disegna(C.v);
        if (!(G && G.S)) kids.push(h('div', { class: 'c3-avv-box', testid: 'cad-vuoto', role: 'status' }, [h('strong', { text: G && G.errore ? 'Il pezzo non si può costruire' : 'Nessun pezzo' }), h('span', { text: G && G.errore ? G.errore : messaggioVuoto() })]));
        else if (!valido) {
          var Rv = revCorrente();
          kids.push(h('div', { class: 'c3-avv-box c3-avv-alto', testid: 'cad-cambiate', role: 'status' }, [
            h('strong', { text: Rv.manca.length ? 'Anteprima non valida' : 'Le misure sono cambiate' }),
            h('span', { text: Rv.manca.length ? 'Mancano: ' + Rv.manca.join(', ') + '. Quello che vedi è il pezzo di prima, senza quote.' : (Rv.genera ? 'Aggiorno il pezzo con le misure nuove…' : 'Ci sono valori da sistemare (vedi il revisore). Quello che vedi è il pezzo di prima, senza quote.') })
          ]));
        }
        if (C.v && !C.v.ren) kids.push(h('div', { class: 'c3-vuoto c3-sopra', text: 'Il 3D non si vede su questo dispositivo (manca WebGL). Il revisore e lo sviluppo funzionano lo stesso.' }));
      } else kids.push(h('div', { class: 'c3-vuoto', testid: 'cad-carico', text: D.threeErr() ? 'Il 3D non si è caricato. Riprova ad aprire la pagina.' : 'Un attimo, preparo il 3D…' }));
    }
    return h('div', { class: 'c3-vp' }, kids);
  }
  function messaggioVuoto() {
    var R = revCorrente();
    if (R.manca.length) return 'Mancano: ' + R.manca.join(', ') + '. Il pezzo si costruisce solo dalle quote.';
    if (!R.genera) return 'Ci sono valori da sistemare: vedi il revisore.';
    return 'Premi «Genera»: il pezzo si costruisce solo dalle quote.';
  }
  function seg(gruppo, aria, voci, attiva, onsel, testidBase) {
    return h('div', { class: 'c3-seg', role: 'group', 'aria-label': aria }, voci.map(function (v) {
      return h('button', { class: 'c3-seg-b', testid: testidBase + v[0], 'aria-pressed': attiva === v[0] ? 'true' : 'false', text: v[1], onclick: function () { onsel(v[0]); } });
    }));
  }
  function barraBassa() {
    var f = FAM[C.fam]; if (!f) return null;
    var tre = C.vista !== 'sviluppo';
    return h('div', { class: 'c3-barra', testid: 'cad-barra' }, [
      h('div', { class: 'c3-gr' }, [h('span', { class: 'c3-et', text: 'Vista:' }), seg('vista', 'Cosa vedere', [['sviluppo', '2D piano (laser)'], ['3d', '3D']], C.vista, function (x) { C.vista = x; ridisegna(); }, 'cad-mostra-')]),
      tre ? h('div', { class: 'c3-gr' }, [h('span', { class: 'c3-et', text: 'Quote:' }), seg('quote', 'Quote sul 3D', [['si', 'Sì'], ['no', 'No']], C.quote ? 'si' : 'no', function (x) { mostraQuote(x === 'si'); }, 'cad-quote-')]) : null,
      tre ? h('div', { class: 'c3-gr c3-viste', role: 'group', 'aria-label': 'Viste del pezzo' }, NOMI_VISTE.map(function (v) { return h('button', { class: 'c3-seg-b c3-v', testid: 'cad-vista-' + v[0], 'data-cad-vista': v[0], 'aria-pressed': C.ultimaVista === v[0] ? 'true' : 'false', text: v[1], onclick: function () { vaiVista(v[0]); } }); })) : null,
      tre ? h('div', { class: 'c3-gr' }, [
        h('button', { class: 'c3-ib', testid: 'cad-zoom-meno', title: 'Rimpicciolisci', 'aria-label': 'Rimpicciolisci', onclick: function () { zoom(1.25); } }, svgIco('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5L16 16M8 11h6', 24)),
        h('button', { class: 'c3-ib', testid: 'cad-zoom-piu', title: 'Ingrandisci', 'aria-label': 'Ingrandisci', onclick: function () { zoom(1 / 1.25); } }, svgIco('M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14zM20.5 20.5L16 16M8 11h6M11 8v6', 24)),
        h('button', { class: 'c3-ib', testid: 'cad-adatta', title: 'Tutto il pezzo', 'aria-label': 'Mostra tutto il pezzo', onclick: adatta }, svgIco('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5', 24))
      ]) : null,
      h('span', { class: 'c3-unita', text: 'Unità: mm' })
    ]);
  }
  /* ---- scheda «Misure che servono» ---- */
  function schedaMisure(f) {
    var d = datiFam(f.id), corpoS;
    if (C.lato === 'struttura') corpoS = struttura(f);
    else {
      var campi = campiDi(f), gruppi = [], mancaId = {};
      campi.forEach(function (k) { if (k.obbl && (d[k.id] == null || String(d[k.id]).trim() === '')) mancaId[k.id] = true; });
      campi.forEach(function (k) {
        if (k.id === 'materiale') gruppi.push(h('p', { class: 'c3-gt', text: 'Lamiera' }));
        if (k.id === 'rInt') gruppi.push(h('p', { class: 'c3-gt', text: 'Valori di piega (modificabili)' }));
        if (k.id === 'K' && f.calandra) gruppi.push(h('p', { class: 'c3-gt', text: 'Calandratura' }));
        if (k.id === 'lamiera') gruppi.push(h('p', { class: 'c3-gt', text: 'Controllo dello sviluppo' }));
        if ((k.id === 'rA' || k.id === 'rS') && d.spigoli !== 'si') return;
        gruppi.push(campo(f, k, d, !!mancaId[k.id]));
      });
      /* 04/12/2026: svuotare i campi con un tocco (le misure di esempio, o un pezzo finito, per ripartire da zero) */
      var eEsempio = f.id === 'vassoio' && JSON.stringify(d) === JSON.stringify(ESEMPIO);
      var svuota = function () { C.dati[f.id] = f.id === 'piastra' ? datiPiastraIniziali() : {}; C.gen = null; C.salvataggio = ''; C.fileMsg = ''; ridisegna(); D.showSaved && D.showSaved('Campi svuotati: scrivi le tue misure'); };
      var barraSv = eEsempio
        ? h('div', { class: 'c3-esempio', testid: 'cad-esempio-nota' }, [h('p', { text: 'Sono le misure di esempio.' }), h('button', { class: 'btn c3-btn', testid: 'cad-svuota', onclick: svuota }, 'Svuota e scrivi le tue')])
        : h('div', { class: 'c3-svuota-riga' }, [h('button', { class: 'btn piccolo', testid: 'cad-svuota', onclick: svuota }, 'Svuota i campi')]);
      corpoS = h('div', { class: 'c3-campi', testid: 'cad-misure' }, [h('p', { class: 'c3-fam-t' }, [svgIco(f.ico, 24), h('strong', { text: f.nome })]), h('p', { class: 'c3-aiuto c3-fam-r', text: f.riga }), barraSv].concat(gruppi));
    }
    return h('section', { class: 'dk-card c3-card', 'aria-label': 'Misure e struttura' }, [
      h('div', { class: 'c3-tabs2', role: 'tablist' }, [['misure', 'Misure che servono'], ['struttura', 'Struttura']].map(function (t) {
        return h('button', { role: 'tab', class: 'c3-tab2', testid: 'cad-lato-' + t[0], 'aria-selected': C.lato === t[0] ? 'true' : 'false', text: t[1], onclick: function () { C.lato = t[0]; ridisegna(); } });
      })),
      corpoS
    ]);
  }
  function campo(f, k, d, manca) {
    var id = 'c3-' + f.id + '-' + k.id, val = d[k.id] == null ? '' : String(d[k.id]);
    var lab = h('label', { for: id, text: k.et + (k.obbl ? '' : '') });
    var aiuto = k.aiuto ? h('p', { class: 'c3-aiuto', text: k.aiuto }) : null;
    var segno = manca ? h('p', { class: 'c3-manca', testid: 'cad-manca-' + k.id, text: 'Obbligatorio' }) : null;
    if (k.tipo === 'scelta' && k.bottoni) {
      return h('div', { class: 'c3-campo' + (manca ? ' manca' : ''), testid: 'cad-campo-' + k.id }, [
        h('span', { class: 'c3-lab', id: id, text: k.et }),
        h('div', { class: 'c3-seg c3-seg-largo', role: 'group', 'aria-labelledby': id }, k.voci.map(function (v) {
          return h('button', { class: 'c3-seg-b', testid: 'cad-' + k.id + '-' + v[0], 'aria-pressed': d[k.id] === v[0] ? 'true' : 'false', text: v[1], onclick: function () { d[k.id] = d[k.id] === v[0] && !k.obbl ? '' : v[0]; ridisegna(); } });
        })), segno, aiuto
      ]);
    }
    if (k.tipo === 'scelta') {
      var sel = h('select', { id: id, testid: 'cad-in-' + k.id, onchange: function () { d[k.id] = sel.value; ridisegna(); } }, [h('option', { value: '', text: 'Scegli…' })].concat(k.voci.map(function (v) { var o = h('option', { value: v[0], text: v[1] }); if (d[k.id] === v[0]) o.selected = true; return o; })));
      return h('div', { class: 'c3-campo' + (manca ? ' manca' : ''), testid: 'cad-campo-' + k.id }, [lab, sel, segno, aiuto]);
    }
    var inp = h('input', { id: id, testid: 'cad-in-' + k.id, type: 'text', inputmode: k.tipo === 'testo' || k.tipo === 'lam' || k.tipo === 'sp' ? 'text' : 'decimal', autocomplete: 'off', maxlength: k.tipo === 'testo' ? '80' : '24', placeholder: k.ph || '', value: val });
    inp.addEventListener('input', function () { d[k.id] = inp.value; aggiornaLato(); });
    inp.addEventListener('change', function () {
      if (k.tipo === 'lam') { var n = scriviLamiera(inp.value); if (n !== inp.value) { inp.value = n; d[k.id] = n; aggiornaLato(); } }
    });
    inp.addEventListener('keydown', function (ev) { if (ev.key === 'Enter') { ev.preventDefault(); if (revCorrente().genera) { if (k.tipo === 'lam') { inp.value = d[k.id] = scriviLamiera(inp.value); } genera(); } } });
    /* opzione filetto (09/12/2026): M10 / M10x1 in un campo in mm → pulsanti «Da filettare» e «Passante» (stessa funzione del Disegno rapido) */
    if (k.tipo === 'num' && /mm\)/.test(k.et || '') && window.FILETTO) setTimeout(function () { if (inp.isConnected && !inp.__fil) { inp.__fil = true; window.FILETTO.attacca(inp, inp, function (v) { inp.value = v; d[k.id] = v; inp.dispatchEvent(new Event('input')); aggiornaLato(); }); } }, 0);
    var extra = k.tipo === 'lam' && Array.isArray(leggiLamiera(val)) ? h('p', { class: 'c3-aiuto', testid: 'cad-lamiera-norm', text: 'Letto come ' + scriviLamiera(val) + ' (lato corto per primo).' }) : null;
    return h('div', { class: 'c3-campo' + (manca ? ' manca' : ''), testid: 'cad-campo-' + k.id }, [lab, inp, segno, extra, aiuto]);
  }
  /* mentre scrivi: si rifanno solo revisore, proprietà e i segni «obbligatorio» (il cursore resta dov'è) */
  function aggiornaLato(daVivo) {
    if (!C.root) return;
    if (!daVivo) programmaVivo();
    var f = FAM[C.fam]; if (!f) return;
    var d = datiFam(f.id);
    campiDi(f).forEach(function (k) {
      var box = C.root.querySelector('[data-testid="cad-campo-' + k.id + '"]'); if (!box) return;
      var vuoto = !!(k.obbl && (d[k.id] == null || String(d[k.id]).trim() === ''));
      box.classList.toggle('manca', vuoto);
      var s = box.querySelector('.c3-manca');
      if (vuoto && !s) { var lab = box.querySelector('input,select,.c3-seg'); var p = h('p', { class: 'c3-manca', testid: 'cad-manca-' + k.id, text: 'Obbligatorio' }); if (lab && lab.nextSibling) box.insertBefore(p, lab.nextSibling); else box.append(p); }
      if (!vuoto && s) s.remove();
      if (k.tipo === 'lam') { var n = box.querySelector('[data-testid="cad-lamiera-norm"]'), l = leggiLamiera(d[k.id]); if (Array.isArray(l)) { if (!n) { n = h('p', { class: 'c3-aiuto', testid: 'cad-lamiera-norm' }); var inp = box.querySelector('input'); inp.after(n); } n.textContent = 'Letto come ' + scriviLamiera(d[k.id]) + ' (lato corto per primo).'; } else if (n) n.remove(); }
    });
    if (!C.tieniMsg) C.fileMsg = '';
    ['cad-revisore', 'cad-azioni', 'cad-proprieta', 'cad-file', 'cad-salva'].forEach(function (tid) {
      var vecchio = C.root.querySelector('[data-testid="' + tid + '"]'); if (!vecchio) return;
      var nuovo = tid === 'cad-revisore' ? schedaRevisore() : tid === 'cad-azioni' ? schedaAzioni() : tid === 'cad-proprieta' ? schedaProprieta() : tid === 'cad-file' ? schedaFile() : schedaSalva();
      if (nuovo) vecchio.replaceWith(nuovo); else vecchio.remove();
    });
    var vp = C.root.querySelector('.c3-vp'); if (vp) vp.replaceWith(viewport());
  }
  function struttura(f) {
    var G = C.gen, R = revCorrente(), voci = [];
    if (G && G.S && aggiornato()) voci = f.struttura(G.c);
    else if (R.genera) { try { voci = f.struttura(R.c); } catch (e) { voci = []; } }
    var nome = (R.c.v.nome || f.nome);
    return h('div', { class: 'c3-albero', testid: 'cad-struttura' }, [
      h('p', { class: 'c3-radice' }, [svgIco('M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5', 22), h('strong', { text: nome })]),
      voci.length ? h('ul', null, voci.map(function (t) { return h('li', null, [h('span', { class: 'c3-pt', 'aria-hidden': 'true' }), h('span', { text: t })]); })) : h('p', { class: 'c3-aiuto', text: 'Quando i dati sono completi qui compare com\'è fatto il pezzo.' })
    ]);
  }
  /* ---- scheda «Revisore del disegno» ---- */
  function schedaRevisore() {
    var R = revCorrente(), G = C.gen;
    var classe = { completo: 'ok', manca: 'manca', non_torna: 'ko' }[R.esito];
    var kids = [
      h('div', { class: 'c3-rev-t' }, [h('h2', { text: 'Revisore del disegno' }), h('span', { class: 'c3-esito ' + classe, testid: 'cad-esito', 'data-esito': R.esito, text: R.esito === 'completo' ? '✓ Completo' : R.esito === 'manca' ? 'Manca' : '✗ Non torna' })]),
      R.motivi.length ? h('ul', { class: 'c3-motivi', testid: 'cad-motivi' }, R.motivi.map(function (m) { return h('li', { text: m }); })) : h('p', { class: 'c3-rev-ok', text: 'Ci sono tutti i dati e i numeri tornano tra loro.' }),
      R.note.length ? h('div', { class: 'c3-note', testid: 'cad-note' }, [h('p', { class: 'c3-gt', text: 'Note di lavorazione' })].concat(R.note.map(function (n) { return h('p', { class: 'c3-nota', text: n }); }))) : null,
      R.sviluppo ? h('p', { class: 'c3-svil-r', testid: 'cad-sviluppo-calc' }, [h('span', { text: 'Sviluppo calcolato: ' }), h('strong', { text: testo2(R.sviluppo) + ' mm' }), R.c.v.lamiera ? h('span', { text: ' · sul foglio ' + testo2(R.c.v.lamiera) }) : null]) : null,
      cosaManca(R),
      G && G.S && aggiornato() ? controlloIngombro(G) : (G && G.errore ? h('p', { class: 'c3-ko', text: G.errore }) : null),
      h('p', { class: 'c3-disclaimer', testid: 'cad-disclaimer', text: 'Il revisore certifica che i dati sono completi e coerenti tra loro, non l\'intenzione del cliente: se sul foglio c\'è un numero sbagliato, resta sbagliato.' })
    ];
    return h('section', { class: 'dk-card c3-card c3-rev', testid: 'cad-revisore', 'aria-live': 'polite' }, kids);
  }
  /* i due tasti principali: sul computer restano fermi in basso nella colonna, sul telefono stanno sotto il revisore */
  function schedaAzioni() {
    var R = revCorrente(), G = C.gen, ha2D = R.esito === 'completo' && G && !G.errore && (C.fam === 'vassoio' || !!G.A);
    return h('section', { class: 'dk-card c3-card c3-fisse', testid: 'cad-azioni', 'aria-label': 'Genera e scarica' }, [
      h('div', { class: 'c3-fisse-r' }, [
        h('button', { class: 'btn primary c3-genera', testid: 'cad-genera', title: 'Genera il pezzo (2D e 3D)', disabled: !R.genera, onclick: function () { genera(); } }, 'Genera il pezzo'),
        h('button', { class: 'btn c3-btn', testid: 'cad-scarica-dxf', title: 'Scarica 2D per il laser (DXF)', 'aria-label': 'Scarica DXF per il laser', disabled: !ha2D, onclick: scaricaDxf2D }, [svgIco('M12 4v10M8 10l4 4 4-4M5 19h14', 22), 'DXF per il laser'])
      ]),
      !R.genera ? h('p', { class: 'c3-aiuto', testid: 'cad-genera-perche', text: R.manca.length ? 'Si accendono quando ci sono tutti i dati obbligatori.' : 'Si accendono quando i valori impossibili sono sistemati.' }) : null,
      C.fileMsg && C.fileDove === 'dxf' ? h('p', { class: C.fileErr ? 'c3-ko' : 'c3-rev-ok', testid: 'cad-file-esito', role: 'status', text: C.fileMsg }) : null
    ]);
  }
  /* «Cosa manca» (unica regola del pannello, pezzi.js) sopra Genera, con la riga che dice cosa sto per fare */
  function cosaManca(R) {
    var rev = { manca: R.manca.map(function (m, i) { return { id: 'm' + i, frase: 'Manca ' + m }; }), errori: R.blocchi.slice(),
      controlla: R.note.map(function (n, i) { return { id: 'n' + i, frase: n }; }).concat(R.avvisi.map(function (n, i) { return { id: 'a' + i, frase: n }; })), ok: false, nMancanti: R.manca.length + R.blocchi.length };
    var f = FAM[C.fam], riga = null;
    if (!rev.nMancanti) { try { var c = R.c; riga = f.nome + ': ' + f.struttura(c).join(', ') + ', spessore ' + F(c.s) + ', ' + c.v.materiale + ', ' + F(c.v.pezzi, 0) + (c.v.pezzi === 1 ? ' pezzo' : ' pezzi'); } catch (e) { riga = null; } }
    return h('div', { class: 'pv-cm', testid: 'cad-cosa-manca' }, [window.PEZ.riquadro(h, rev, { testid: 'cosa-manca' }),
      h('p', { class: 'pz-riassunto', testid: 'cad-riassunto', text: riga ? 'Sto per fare: ' + riga : 'Appena i dati sono tutti, qui trovi la riga che riassume il pezzo.' })]);
  }
  function controlloIngombro(G) {
    return h('div', { class: 'c3-bb ' + (G.cf.ok ? 'ok' : 'ko'), testid: 'cad-controllo-ingombro', 'data-ok': G.cf.ok ? 'si' : 'no' }, [
      h('p', { class: 'c3-gt', text: 'Controllo del 3D (tolleranza 0,01 mm)' }),
      h('table', null, [h('thead', null, h('tr', null, [h('th', { text: 'Dalle quote' }), h('th', { text: 'Nel 3D' }), h('th', { text: 'Differenza' })])),
        h('tbody', null, G.cf.righe.map(function (r) { var ko = Math.abs(r.diff) > TOLL_3D + 1e-9; return h('tr', { class: ko ? 'ko' : '' }, [h('td', { text: F(r.atteso, 3) }), h('td', { text: F(r.vero, 3) }), h('td', { class: ko ? 'c3-rosso' : '', text: ko ? F(r.diff, 3) : '0' })]); }))]),
      h('p', { class: G.cf.ok ? 'c3-rev-ok' : 'c3-ko', text: G.cf.ok ? '✓ L\'ingombro del 3D è uguale alle quote.' : '✗ L\'ingombro del 3D NON è uguale alle quote: differenza in rosso. Non usare questo 3D.' })
    ]);
  }
  function schedaProprieta() {
    var f = FAM[C.fam], R = revCorrente(), c = R.c, G = aggiornato() ? C.gen : null, massa = null;
    if (G) { try { var mm3 = G.A && DIS.areaNetta ? DIS.areaNetta(G.A) * G.c.s : 0; if (!(mm3 > 0)) mm3 = f.massa(G.c);   /* area esatta del pezzo piano, fori tolti (04/12/2026) */ var dens = (DIS.SV_DENSITA || {})[G.c.v.materiale]; if (mm3 > 0 && typeof window.pesoTeoricoKg === 'function' && G.c.s > 0) massa = window.pesoTeoricoKg(mm3 / G.c.s, G.c.s, G.c.v.materiale); else if (mm3 > 0 && dens) massa = mm3 * dens / 1e6; } catch (e) {} }
    function riga(et, val, tid) { return h('div', { class: 'c3-pr' }, [h('span', { text: et }), h('strong', { testid: tid || null, text: val })]); }
    return h('section', { class: 'dk-card c3-card', testid: 'cad-proprieta', 'aria-label': 'Proprietà' }, [
      h('h2', { class: 'c3-h2' }, [svgIco('M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3zM12 12l8-4.5M12 12v9M12 12L4 7.5', 24), 'Proprietà']),
      riga('Materiale', c.v.materiale || '—'),
      riga('Spessore', c.s > 0 ? F(c.s) + ' mm' : '—'),
      riga('Pezzi', c.v.pezzi > 0 ? String(c.v.pezzi) : '—'),
      riga('Ingombro', G ? G.bb.dim.map(function (x) { return F(x, 1); }).join(' × ') + ' mm' : '—', 'cad-prop-ingombro'),
      riga('Sviluppo', R.sviluppo ? testo2(R.sviluppo) + ' mm' : '—', 'cad-prop-sviluppo'),
      riga('Peso di un pezzo', massa ? 'circa ' + F(massa, 2) + ' kg' : '—', 'cad-prop-peso'),
      massa && c.v.pezzi > 1 ? riga('Peso totale', 'circa ' + F(massa * c.v.pezzi, 2) + ' kg') : null
    ]);
  }
  /* ---- scheda «File»: per OGNI pezzo il file 2D (DXF per il laser) e il file 3D (STEP) (04/12/2026, richiesta di Alessandro) ---- */
  function scaricaDxf2D() {
    C.fileDove = 'dxf';
    var R = revCorrente(), G = C.gen; if (R.esito !== 'completo' || !G) return;
    if (C.fam === 'vassoio') { scaricaDxf(); return; }
    var DIS = window.DIS, nome = nomeFile(R.c, '_LASER.dxf');
    try { var ok = D.disScarica(nome, DIS.dxfLaser(G.A), 'application/dxf', DIS.attesoDaAnalisi(G.A)); C.fileMsg = ok ? 'Scaricato ' + nome + ': il 2D per il laser, ricontrollato.' : 'Non l\'ho scaricato: ' + D.dxfPerche(); C.fileErr = !ok; }
    catch (e) { C.fileMsg = 'Non sono riuscito a preparare il file 2D. Riprova.'; C.fileErr = true; }
    C.tieniMsg = true; aggiornaLato(); C.tieniMsg = false;
  }
  function scaricaStep() {
    C.fileDove = 'step';
    var R = revCorrente(), G = C.gen; if (R.esito !== 'completo' || !G || !G.S) return;
    var DIS = window.DIS, base = nomeFile(R.c, ''), nome = base + '_3D.step';
    try { D.disScarica(nome, DIS.step(G.S.corpi, base + '_3D'), 'application/step'); C.fileMsg = 'Scaricato ' + nome + ': il pezzo in 3D, si apre in SolidWorks, AutoCAD, Inventor.'; C.fileErr = false; }
    catch (e) { C.fileMsg = 'Non sono riuscito a preparare il file 3D. Riprova.'; C.fileErr = true; }
    C.tieniMsg = true; aggiornaLato(); C.tieniMsg = false;
  }
  function schedaFile() {
    var R = revCorrente(), G = C.gen, pronto = R.esito === 'completo' && G && !G.errore;
    var ha2D = pronto && (C.fam === 'vassoio' || !!(G && G.A)), ha3D = pronto && !!(G && G.S && G.S.corpi);
    return h('section', { class: 'dk-card c3-card c3-file', testid: 'cad-file', 'aria-label': 'File del pezzo' }, [
      h('h2', { class: 'c3-h2', text: 'File del pezzo' }),
      h('button', { class: 'btn c3-btn c3-file-bt', testid: 'cad-scarica-step', disabled: !ha3D, onclick: scaricaStep }, [svgIco('M12 4v10M8 10l4 4 4-4M5 19h14', 22), 'Scarica 3D (STEP)']),
      !pronto ? h('p', { class: 'c3-aiuto', testid: 'cad-file-perche', text: 'I file si accendono quando il revisore dice «Completo»: prima si sistemano i dati che mancano o non tornano.' }) : (!ha2D ? h('p', { class: 'c3-aiuto', testid: 'cad-file-no2d', text: 'Il 2D di questo pezzo si fa in «Disegno rapido».' }) : null),
      C.fileMsg && C.fileDove !== 'dxf' ? h('p', { class: C.fileErr ? 'c3-ko' : 'c3-rev-ok', testid: 'cad-file-esito', role: 'status', text: C.fileMsg }) : null,
      h('p', { class: 'c3-aiuto', text: 'DXF (tasto accanto a «Genera il pezzo»): il pezzo piatto in millimetri per il laser (taglio e pieghe), ricontrollato prima di uscire. STEP: il pezzo in 3D per vederlo o modificarlo nel CAD.' }),
      C.fam === 'vassoio' ? h('p', { class: 'c3-aiuto', testid: 'cad-file-step', text: 'Lo STEP del vassoio non c\'è ancora: qui il vassoio è disegnato per vederlo, non come solido per il CAD. Per tagliare usa il DXF.' }) : null
    ]);
  }
  function schedaNonCoperta() {
    return h('section', { class: 'dk-card c3-card c3-rev', testid: 'cad-non-coperta' }, [
      h('div', { class: 'c3-rev-t' }, [h('h2', { text: 'Revisore del disegno' }), h('span', { class: 'c3-esito ko', testid: 'cad-esito', 'data-esito': 'non_coperta', text: 'Non coperta' })]),
      h('p', { class: 'c3-nonc-t', text: 'Questa forma non è ancora coperta.' }),
      h('p', { text: 'Il pannello costruisce il 3D solo dalle famiglie che conosce, con le quote: non inventa una forma che non sa fare.' }),
      h('p', { class: 'c3-gt', text: 'Famiglie che sa fare' }),
      h('ul', { class: 'c3-motivi' }, FAMIGLIE.map(function (f) { return h('li', { text: f.nome + ' — ' + f.riga }); })),
      h('p', { class: 'c3-aiuto', text: 'Per questa forma usa SolidWorks. Se ti serve spesso, dillo ad Alessandro col pulsante «Non mi è chiaro»: si aggiunge come famiglia nuova.' }),
      h('button', { class: 'btn primary blocco c3-genera', testid: 'cad-genera', disabled: true }, 'Genera il pezzo (2D e 3D)')
    ]);
  }

  /* ============ Ricerca nell'archivio e «disegno già fatto» (funzioni pure, provate a parte) ============ */
  function norm(x) { return String(x == null ? '' : x).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/,/g, '.'); }
  function pezziValori(o, out) {
    if (o == null) return out;
    if (Array.isArray(o)) { o.forEach(function (x) { pezziValori(x, out); }); return out; }
    if (typeof o === 'object') { Object.keys(o).forEach(function (k) { pezziValori(o[k], out); }); return out; }
    var t = String(o).trim(); if (t !== '') out.push(t);
    return out;
  }
  function testoRiga(r) {
    var f = FAM[r.famiglia];
    var q = r.quote || {};
    return norm([r.nome, f ? f.nome + ' ' + f.corto : r.famiglia, r.note, r.autore].concat(pezziValori(q.scritte, []), pezziValori(q.valori, [])).join(' '));
  }
  /* ogni parola scritta deve comparire nella riga; i numeri devono coincidere con un numero intero della riga (200 non trova 2000) */
  function filtraArchivio(righe, testo, famiglia) {
    var parole = norm(testo).split(/\s+/).filter(Boolean);
    return (righe || []).filter(function (r) {
      if (famiglia && r.famiglia !== famiglia) return false;
      if (!parole.length) return true;
      var t = testoRiga(r), gettoni = t.split(/[^0-9a-z.]+/).filter(Boolean);
      return parole.every(function (w) { return /^[0-9.]+$/.test(w) ? gettoni.indexOf(w) >= 0 || gettoni.indexOf(w.replace(/\.0+$/, '')) >= 0 : t.indexOf(w) >= 0; });
    });
  }
  function impronta(famiglia, scritte) {
    function pulisci(o) {
      if (Array.isArray(o)) return o.map(pulisci);
      if (o && typeof o === 'object') { var n = {}; Object.keys(o).sort().forEach(function (k) { if (k === 'nome' || k === 'note') return; var v = pulisci(o[k]); if (v !== '' && v != null && !(Array.isArray(v) && !v.length)) n[k] = v; }); return n; }
      return o == null ? '' : norm(String(o).trim()).replace(/\.0+$/, '');
    }
    return famiglia + '|' + JSON.stringify(pulisci(scritte || {}));
  }
  function uguali(righe, famiglia, scritte) {
    var mia = impronta(famiglia, scritte), v = pezziValori(scritte, []);
    if (!v.length) return [];
    return (righe || []).filter(function (r) { return r.famiglia === famiglia && r.quote && r.quote.scritte && impronta(r.famiglia, r.quote.scritte) === mia; });
  }

  /* ============ Archivio dei disegni (officina_disegni_3d) ============ */
  function tabellaAssente(err) {
    if (!err) return false;
    var t = String(err.code || '') + ' ' + String(err.message || '') + ' ' + String(err.details || '');
    return /42P01|PGRST205|PGRST202|does not exist|schema cache|Could not find the table/i.test(t) || err.status === 404;
  }
  function rigaArchivio() {
    var f = FAM[C.fam], R = revCorrente(), d = datiFam(C.fam), valori = {};
    Object.keys(R.c.v).forEach(function (k) { var x = R.c.v[k]; if (x != null && x !== '') valori[k] = x; });
    return { famiglia: f.id, nome: (R.c.v.nome || f.nome).slice(0, 120), quote: { scritte: JSON.parse(JSON.stringify(d)), valori: valori, raggio_interno: R.c.r, k: R.c.K, sviluppo: R.sviluppo || null, ingombro_3d: aggiornato() ? C.gen.bb.dim : null, ingombro_ok: aggiornato() ? C.gen.cf.ok : null }, esito: R.esito, motivi: R.motivi.concat(R.note.map(function (n) { return 'Nota: ' + n; })), note: C.nota.trim() ? C.nota.trim().slice(0, 1000) : null, autore: (C.autore || '').trim().slice(0, 60) || null, percorso_foto: null };
  }
  async function salvaArchivio() {
    var sb = D.getSb(); if (!FAM[C.fam]) return;
    if (C.archivioAssente) { C.salvataggio = 'assente'; aggiornaLato(); return; }
    C.salvataggio = 'invio'; aggiornaLato();
    try {
      if (!sb) throw new Error('senza-sb');
      var r = await sb.from('officina_disegni_3d').insert(rigaArchivio());
      if (r && r.error) { if (tabellaAssente(r.error) || r.status === 404) { C.archivioAssente = true; C.salvataggio = 'assente'; } else C.salvataggio = 'errore'; }
      else { C.salvataggio = 'ok'; C.archivio = null; setTimeout(caricaArchivio, 0); }
    } catch (e) { C.salvataggio = 'errore'; }
    aggiornaLato();
    if (C.salvataggio === 'ok') D.showSaved('Salvato in archivio ✓');
  }
  function schedaSalva() {
    if (!FAM[C.fam]) return null;
    var stato = C.salvataggio, msg = null;
    if (stato === 'assente') msg = h('p', { class: 'c3-avviso', testid: 'cad-archivio-assente', text: 'Archivio non ancora attivato: il disegno non è stato salvato. Lo attiva Alessandro (una volta sola).' });
    else if (stato === 'ok') msg = h('p', { class: 'c3-rev-ok', testid: 'cad-archivio-ok', text: '✓ Salvato in archivio, con l\'esito del revisore e le tue note.' });
    else if (stato === 'errore') msg = h('p', { class: 'c3-ko', testid: 'cad-archivio-errore', text: 'Non sono riuscito a salvare. Controlla la rete e riprova.' });
    var gia = C.archivio && C.archivio.righe ? uguali(C.archivio.righe, C.fam, datiFam(C.fam)) : [], boxGia = null;
    if (gia.length) {
      var g0 = gia[0], dg = g0.creato_il ? new Date(g0.creato_il).toLocaleDateString('it-IT') : '';
      boxGia = h('div', { class: 'c3-avviso c3-gia', testid: 'cad-gia-fatto', role: 'status' }, [
        h('strong', { text: gia.length === 1 ? 'Un disegno uguale è già in archivio' : gia.length + ' disegni uguali sono già in archivio' }),
        h('span', { text: '«' + (g0.nome || (FAM[g0.famiglia] ? FAM[g0.famiglia].nome : g0.famiglia)) + '»' + (dg ? ' del ' + dg : '') + ', stesse misure. Non serve rifarlo: lo trovi nell\'archivio.' }),
        h('button', { type: 'button', class: 'btn c3-btn', testid: 'cad-gia-vedi', text: 'Vedi in archivio', onclick: function () { C.archivioQ = ''; C.archivioFam = g0.famiglia; C.scheda = 'archivio'; ridisegna(); } })
      ]);
    }
    var ta = h('textarea', { testid: 'cad-nota', id: 'c3-nota', maxlength: '1000', rows: '2', placeholder: 'Per esempio: il cliente voleva le sponde esterne' });
    ta.value = C.nota; ta.addEventListener('input', function () { C.nota = ta.value; });
    var au = h('input', { testid: 'cad-autore', id: 'c3-autore', type: 'text', maxlength: '60', value: C.autore });
    au.addEventListener('input', function () { C.autore = au.value; });
    return h('section', { class: 'dk-card c3-card', testid: 'cad-salva', 'aria-label': 'Salva in archivio' }, [
      h('p', { class: 'c3-gt', text: 'Archivio dei disegni' }),
      boxGia,
      h('div', { class: 'c3-campo' }, [h('label', { for: 'c3-nota', text: 'Correzioni o note (facoltative)' }), ta]),
      h('div', { class: 'c3-campo' }, [h('label', { for: 'c3-autore', text: 'Chi lo salva' }), au]),
      h('div', { class: 'c3-salva-r' }, [
        h('span', { class: 'c3-esito ' + ({ completo: 'ok', manca: 'manca', non_torna: 'ko' }[revCorrente().esito]), text: testoEsito(revCorrente()).slice(0, 40) }),
        h('button', { class: 'btn dk-scuro c3-salva', testid: 'cad-salva-archivio', disabled: stato === 'invio', onclick: salvaArchivio }, [svgIco('M5 4h11l3 3v13H5zM8 4v5h7V4M8 20v-6h8v6', 22), stato === 'invio' ? 'Salvo…' : 'Salva in archivio'])
      ]),
      msg,
      h('p', { class: 'c3-aiuto', text: 'Si salvano famiglia, quote, esito e note: servono per far crescere le regole del revisore. Nessuna foto e nessun file.' })
    ]);
  }
  async function caricaArchivio() {
    var sb = D.getSb(); if (!sb || C.archivioAssente) { ridisegna(); return; }
    C.archivio = { carico: true, righe: [] }; ridisegna();
    try {
      var r = await sb.from('officina_disegni_3d').select('id,creato_il,famiglia,nome,esito,motivi,note,autore,quote').order('creato_il', { ascending: false }).limit(200);
      if (r.error) { if (tabellaAssente(r.error) || r.status === 404) C.archivioAssente = true; C.archivio = { errore: !C.archivioAssente, righe: [] }; }
      else C.archivio = { righe: r.data || [] };
    } catch (e) { C.archivio = { errore: true, righe: [] }; }
    ridisegna();
  }
  function rigaArchivioUI(r) {
      var f = FAM[r.famiglia], data = r.creato_il ? new Date(r.creato_il).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : '';
      return h('div', { class: 'c3-arch-r', testid: 'cad-archivio-riga' }, [
        h('span', { class: 'c3-arch-i' }, svgIco(f ? f.ico : ALTRA.ico, 26)),
        h('div', { class: 'c3-arch-t' }, [h('strong', { text: r.nome || (f ? f.nome : r.famiglia) }), h('span', { class: 'c3-aiuto', text: (f ? f.nome : r.famiglia) + ' · ' + data + (r.autore ? ' · ' + r.autore : '') + (r.note ? ' · ' + r.note : '') })]),
        h('span', { class: 'c3-esito ' + ({ completo: 'ok', manca: 'manca', non_torna: 'ko' }[r.esito] || ''), text: { completo: 'Completo', manca: 'Manca', non_torna: 'Non torna' }[r.esito] || r.esito }),
        f && r.quote && r.quote.scritte ? h('button', { class: 'btn c3-btn', text: 'Apri', onclick: function () { C.fam = f.id; C.dati[f.id] = JSON.parse(JSON.stringify(r.quote.scritte)); C.gen = null; C.salvataggio = ''; C.fileMsg = ''; apri('modella'); } }) : null
      ]);
  }
  function righeArchivio(righe) {
    var l = filtraArchivio(righe, C.archivioQ || '', C.archivioFam || '');
    if (!l.length) return [h('p', { class: 'c3-aiuto', testid: 'cad-archivio-nulla', text: righe && righe.length ? 'Nessun disegno trovato con queste parole. Prova con meno parole o togli il filtro.' : 'Ancora nessun disegno salvato.' })];
    return l.map(rigaArchivioUI);
  }
  function barraRicercaArchivio() {
    var lista = null, conta = null;
    function aggiorna() {
      lista = lista || C.root.querySelector('[data-testid="cad-archivio-lista"]'); conta = conta || C.root.querySelector('[data-testid="cad-archivio-conta"]');
      if (!lista) return;
      var tot = (C.archivio && C.archivio.righe) || [], vis = filtraArchivio(tot, C.archivioQ || '', C.archivioFam || '');
      lista.replaceChildren.apply(lista, righeArchivio(tot));
      if (conta) conta.textContent = vis.length === tot.length ? tot.length + (tot.length === 1 ? ' disegno' : ' disegni') : vis.length + ' su ' + tot.length;
    }
    var inp = h('input', { type: 'search', class: 'c3-cerca', testid: 'cad-archivio-cerca', autocomplete: 'off', 'aria-label': 'Cerca nei disegni salvati', placeholder: 'Cerca: nome, tipo di pezzo, misura (es. 200), materiale, note…', value: C.archivioQ || '' });
    inp.addEventListener('input', function () { C.archivioQ = inp.value; aggiorna(); });
    var chips = [{ id: '', nome: 'Tutti' }].concat(FAMIGLIE.map(function (f) { return { id: f.id, nome: f.corto || f.nome }; })).map(function (f) {
      return h('button', { type: 'button', class: 'c3-chip-f', testid: 'cad-archivio-fam-' + (f.id || 'tutti'), 'aria-pressed': (C.archivioFam || '') === f.id ? 'true' : 'false', text: f.nome, onclick: function (ev) {
        C.archivioFam = f.id; ev.currentTarget.parentNode.querySelectorAll('button').forEach(function (b) { b.setAttribute('aria-pressed', b === ev.currentTarget ? 'true' : 'false'); }); aggiorna(); } });
    });
    setTimeout(aggiorna, 0);
    return h('div', { class: 'c3-ricerca', testid: 'cad-archivio-ricerca' }, [inp, h('div', { class: 'c3-chips-f', role: 'group', 'aria-label': 'Filtra per tipo di pezzo' }, chips)]);
  }
  function vistaArchivio() {
    var A = C.archivio, kids = [h('h2', { text: 'Archivio dei disegni' }), h('p', { class: 'c3-aiuto', text: 'Ogni disegno salvato tiene famiglia, quote confermate, esito del revisore, correzioni e chi l\'ha salvato. Servono per aggiungere regole nuove al revisore.' })];
    if (C.archivioAssente) kids.push(h('p', { class: 'c3-avviso', testid: 'cad-archivio-assente', text: 'Archivio non ancora attivato. Lo attiva Alessandro (una volta sola); fino ad allora «Pieghe 3D» funziona, ma i disegni non si salvano.' }));
    else if (!A || A.carico) kids.push(h('p', { class: 'c3-aiuto', text: 'Carico l\'archivio…' }));
    else if (A.errore) kids.push(h('p', { class: 'c3-ko', text: 'L\'archivio non si è caricato. Controlla la rete e riprova.' }), h('button', { class: 'btn', text: 'Riprova', onclick: caricaArchivio }));
    else if (!A.righe.length) kids.push(h('p', { class: 'c3-aiuto', testid: 'cad-archivio-vuoto', text: 'Ancora nessun disegno salvato.' }));
    else kids.push(barraRicercaArchivio(), h('p', { class: 'c3-aiuto', testid: 'cad-archivio-conta' }), h('div', { class: 'c3-arch', testid: 'cad-archivio-lista' }, righeArchivio(A.righe)));
    return h('section', { class: 'dk-card c3-pagina', testid: 'cad-archivio' }, kids);
  }
  /* ---- scheda «Revisione»: tutte le regole della famiglia, una per riga ---- */
  function vistaRevisione() {
    var f = FAM[C.fam];
    if (!f) return h('section', { class: 'dk-card c3-pagina' }, [h('h2', { text: 'Revisione' }), h('p', { text: 'Questa forma non è ancora coperta: non ci sono regole.' })]);
    var R = revCorrente(), TIPI = { manca: 'Dato mancante', impossibile: 'Valore impossibile', incoerente: 'Numeri che non tornano', nota: 'Nota di lavorazione' };
    return h('section', { class: 'dk-card c3-pagina', testid: 'cad-revisione' }, [
      h('h2', { text: 'Revisione · ' + f.nome }),
      h('p', { class: 'c3-aiuto', text: 'Regole fisse: ' + REGOLE_COMUNI.length + ' comuni a tutte le famiglie e ' + f.regole.length + ' di questa famiglia. Esito: ' + testoEsito(R) + '.' }),
      h('table', { class: 'c3-regole' }, [h('thead', null, h('tr', null, [h('th', { text: 'Regola' }), h('th', { text: 'Tipo' }), h('th', { text: 'Risultato' })])),
        h('tbody', null, R.righe.map(function (x) {
          var ko = x.msg.length && x.r.tipo !== 'nota';
          return h('tr', { testid: 'cad-regola', 'data-regola': x.r.id, 'data-ok': ko ? 'no' : 'si' }, [h('td', { text: x.r.descr }), h('td', { text: TIPI[x.r.tipo] }), h('td', { class: ko ? 'c3-rosso' : '', text: x.msg.length ? x.msg.join(' ') : (x.nota || (x.r.tipo === 'nota' ? '—' : '✓')) })]);
        }))]),
      h('p', { class: 'c3-disclaimer', text: 'Il revisore certifica completezza e coerenza dei dati, non l\'intenzione del cliente.' })
    ]);
  }

  window.CAD3D = {
    init: function (dip) { D = dip; },
    view: view,
    /* dal menu si entra sempre dal Disegno 2D (il pezzo piegato resta di là, com'era) */
    parti2D: function () { C.scheda = 'disegno2d'; },
    /* Per il comando rapido «Dimmi il pezzo»: scrive i dati della famiglia (già confermati dalla card) e genera il pezzo */
    imposta: function (fid, dati) {
      if (!FAM[fid]) return false;
      C.fam = fid; C.dati[fid] = JSON.parse(JSON.stringify(dati || {})); C.gen = null; C.salvataggio = ''; C.fileMsg = ''; C.scheda = 'modella'; C.lato = 'misure';
      prepara3D(); ridisegna();
      return !!(C.gen && C.gen.S);
    },
    /* per i collaudi e per aggiungere famiglie: solo lettura */
    filtraArchivio: filtraArchivio, uguali: uguali, impronta: impronta, FAMIGLIE: FAMIGLIE, REGOLE_COMUNI: REGOLE_COMUNI, revisiona: revisiona, dxfSviluppoVassoio: dxfSviluppoVassoio, geomVassoio: geomVassoio, bboxSolido: bboxSolido, vassoioMaglia: vassoioMaglia, leggiLamiera: leggiLamiera, numSp: numSp
  };
})();
