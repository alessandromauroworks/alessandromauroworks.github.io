/* Officina · «Cosa manca» e riassunto del pezzo: UNA SOLA struttura di regole per tutto il pannello
   (Disegno rapido, CAD 3D e comando rapido «Dimmi il pezzo»).
   spec = { fam, sp, mat, qta, v, raggioNonScelto?, ipotesi? }
     fam  = nome del modello del motore dei disegni (piastra, asole, striscia, base, griglia, flangia, disco, fazzoletto,
            staffaL, staffaU, cono, cilindro, quadrotondo, tramoggia) oppure 'vassoio' (solo CAD 3D)
     v    = i numeri del modello, come li vuole DIS.pezzoVeloce (null = vuoto)
   Le regole stanno in DATI (FAMIGLIE): per aggiungere un dato obbligatorio si aggiunge una riga.
   - COSA MANCA: dati obbligatori che non ci sono. Blocca «Genera» / «Conferma».
   - NON TORNA: valori impossibili (il motore dei disegni li rifiuta). Blocca.
   - DA CONTROLLARE: valori sospetti (foro piccolo rispetto allo spessore, poco materiale, fori che si toccano, quantità 0, spigoli vivi).
     Non blocca: va letto e confermato. Nessuna IA, nessuna rete. */
(function (root) {
  'use strict';
  var PI = Math.PI;
  function ok(x) { return typeof x === 'number' && isFinite(x); }
  function pos(x) { return ok(x) && x > 0; }
  function nz(x) { return ok(x); }
  function F(x, d) { if (!ok(x)) return '…'; var n = d == null ? 2 : d; var s = (Math.round(x * Math.pow(10, n)) / Math.pow(10, n)).toFixed(n).replace(/\.?0+$/, ''); return (s === '-0' ? '0' : s).replace('.', ','); }
  function elenca(a) { return a.length <= 3 ? a.join(', ') : a.slice(0, 3).join(', ') + ' e altri ' + (a.length - 3); }

  /* una riga di regola: dato obbligatorio. quando(s) = vale solo se... */
  function r(id, frase, ok2, quando) { return { id: id, frase: frase, ok: ok2, quando: quando || null }; }
  function num(id, cosa, quando, tipo) { return r(id, 'Manca ' + cosa, function (s) { return (tipo === 'zero' ? nz : pos)(s.v[id]); }, quando); }
  function scelta(id, cosa, quando) { return r(id, 'Manca ' + cosa, function (s) { return !!s.v[id]; }, quando); }
  var OFFSET_X = 'la posizione del centro in X (offset dal bordo)', OFFSET_Y = 'la posizione del centro in Y (offset dal bordo)';
  /* righe di fori/asole: se una riga è scritta a metà, dice cosa manca in quella riga */
  function righe(lista, colonne, nome, pre) {
    return { righe: true, lista: lista, colonne: colonne, nome: nome, pre: pre };
  }

  var FAMIGLIE = {
    piastra: { nome: 'Piastra', raccordo: true, dati: [num('L', 'la larghezza (lato in orizzontale, X)'), num('H', 'la lunghezza (lato in verticale, Y)')],
      righe: [righe('fori', [['d', 'il diametro del foro', 'pos'], ['x', 'la posizione del centro in X (dal bordo sinistro)', 'zero'], ['y', 'la posizione del centro in Y (dal bordo in basso)', 'zero']], 'foro'),
        righe('asole', [['lung', 'la lunghezza dell\'asola', 'pos'], ['larg', 'la larghezza dell\'asola', 'pos'], ['x', 'la posizione del centro in X', 'zero'], ['y', 'la posizione del centro in Y', 'zero'], ['ori', 'l\'orientamento (lungo X o lungo Y)', 'testo']], 'asola'),
        righe('quadri', [['l', 'il lato in orizzontale', 'pos'], ['h', 'il lato in verticale', 'pos'], ['x', 'la posizione del centro in X', 'zero'], ['y', 'la posizione del centro in Y', 'zero']], 'foro quadro')] },
    striscia: { nome: 'Piastra', raccordo: true, dati: [num('L', 'la larghezza (lato in orizzontale, X)'), num('H', 'la lunghezza (lato in verticale, Y)')], righe: [] },
    base: { nome: 'Piastra con 4 fori agli angoli', raccordo: true,
      dati: [num('L', 'la larghezza (lato in orizzontale, X)'), num('H', 'la lunghezza (lato in verticale, Y)'), num('d', 'il diametro dei fori'),
        num('ox', 'la posizione del centro dei fori dal bordo, lato larghezza (offset X)'), num('oy', 'la posizione del centro dei fori dal bordo, lato lunghezza (offset Y)')], righe: [] },
    asole: { nome: 'Piastra con asole', raccordo: true, dati: [num('L', 'la larghezza (lato in orizzontale, X)'), num('H', 'la lunghezza (lato in verticale, Y)')],
      righe: [righe('asole', [['lung', 'la lunghezza dell\'asola', 'pos'], ['larg', 'la larghezza dell\'asola', 'pos'], ['x', 'la posizione del centro in X', 'zero'], ['y', 'la posizione del centro in Y', 'zero'], ['ori', 'l\'orientamento (lungo X o lungo Y)', 'testo']], 'asola')],
      almenoUna: { lista: 'asole', frase: 'Manca almeno un\'asola' } },
    griglia: { nome: 'Piastra con griglia di fori', raccordo: true,
      dati: [num('L', 'la larghezza (lato in orizzontale, X)'), num('H', 'la lunghezza (lato in verticale, Y)'), num('d', 'il diametro dei fori'), num('righe', 'quante righe di fori'), num('colonne', 'quante colonne di fori'),
        num('px', 'il passo tra i fori in X (da centro a centro)', function (s) { return s.v.colonne > 1; }), num('py', 'il passo tra i fori in Y (da centro a centro)', function (s) { return s.v.righe > 1; }),
        num('bx', 'la posizione del primo foro in X dal bordo (al centro)'), num('by', 'la posizione del primo foro in Y dal bordo (al centro)')], righe: [] },
    flangia: { nome: 'Flangia', raccordo: false,
      dati: [num('De', 'il diametro esterno'), num('Di', 'il diametro interno (scrivi 0 se la flangia è cieca)', null, 'zero'), num('N', 'quanti fori (scrivi 0 se non ce ne sono)', null, 'zero'),
        num('Dc', 'il diametro della circonferenza dei fori (interasse)', function (s) { return s.v.N > 0; }), num('Df', 'il diametro dei fori', function (s) { return s.v.N > 0; }),
        r('rotModo', 'Manca la posizione angolare del primo foro', function (s) { return ok(s.v.gradi) || !!s.v.rotModo; }, function (s) { return s.v.N > 0; }),
        num('N2', 'quanti fori nel secondo giro', function (s) { return s.v.giro2 === 1; }), num('Dc2', 'il diametro della circonferenza del secondo giro', function (s) { return s.v.giro2 === 1; }), num('Df2', 'il diametro dei fori del secondo giro', function (s) { return s.v.giro2 === 1; })], righe: [righe('liberi', [['d', 'il diametro del foro', 'pos'], ['x', 'X dal centro del pezzo', 'zero'], ['y', 'Y dal centro del pezzo', 'zero']], 'foro in più'), righe('quadri', [['l', 'il lato in orizzontale', 'pos'], ['h', 'il lato in verticale', 'pos'], ['x', 'X dal centro del pezzo', 'zero'], ['y', 'Y dal centro del pezzo', 'zero']], 'foro quadro'), righe('asole', [['lung', 'la lunghezza dell\'asola', 'pos'], ['larg', 'la larghezza dell\'asola', 'pos'], ['x', 'X dal centro del pezzo', 'zero'], ['y', 'Y dal centro del pezzo', 'zero'], ['ori', 'l\'orientamento (lungo X o lungo Y)', 'testo']], 'asola')] },
    disco: { nome: 'Disco', raccordo: false, dati: [num('De', 'il diametro esterno')], righe: [righe('liberi', [['d', 'il diametro del foro', 'pos'], ['x', 'X dal centro del pezzo', 'zero'], ['y', 'Y dal centro del pezzo', 'zero']], 'foro in più'), righe('quadri', [['l', 'il lato in orizzontale', 'pos'], ['h', 'il lato in verticale', 'pos'], ['x', 'X dal centro del pezzo', 'zero'], ['y', 'Y dal centro del pezzo', 'zero']], 'foro quadro'), righe('asole', [['lung', 'la lunghezza dell\'asola', 'pos'], ['larg', 'la larghezza dell\'asola', 'pos'], ['x', 'X dal centro del pezzo', 'zero'], ['y', 'Y dal centro del pezzo', 'zero'], ['ori', 'l\'orientamento (lungo X o lungo Y)', 'testo']], 'asola')] },
    rettangoli: { nome: 'Rettangoli e quadrati', raccordo: true, dati: [], righe: [righe('rett', [['L', 'la lunghezza', 'pos'], ['H', 'l\'altezza', 'pos'], ['n', 'quanti pezzi', 'pos']], 'rettangolo')], almenoUna: { lista: 'rett', frase: 'Manca almeno un rettangolo' } },
    discoForato: { nome: 'Disco forato', raccordo: false, dati: [num('De', 'il diametro esterno'), num('Df', 'il diametro dei fori'), num('passo', 'il passo tra i fori (da centro a centro)'), num('bordo', 'il bordo pieno (scrivi 0 se i fori arrivano al bordo)', null, 'zero')], righe: [] },
    fazzoletto: { nome: 'Fazzoletto triangolare', raccordo: false, dati: [num('A', 'il cateto A'), num('B', 'il cateto B'),
      num('d', 'il diametro del foro', function (s) { return ok(s.v.x) || ok(s.v.y); }), num('x', 'la posizione del foro in X', function (s) { return pos(s.v.d) || ok(s.v.y); }, 'zero'), num('y', 'la posizione del foro in Y', function (s) { return pos(s.v.d) || ok(s.v.x); }, 'zero')], righe: [] },
    staffaL: { nome: 'Staffa a L', raccordo: false, dati: [num('A', 'il lato A'), num('B', 'il lato B'), num('W', 'la larghezza della staffa'), num('ang', 'l\'angolo della piega'), scelta('misure', 'se le misure dei lati sono esterne o interne')],
      righe: [righe('fA', [['d', 'il diametro del foro', 'pos'], ['x', 'la posizione X', 'zero'], ['y', 'la posizione Y', 'zero']], 'foro sul lato A'), righe('fB', [['d', 'il diametro del foro', 'pos'], ['x', 'la posizione X', 'zero'], ['y', 'la posizione Y', 'zero']], 'foro sul lato B')] },
    staffaU: { nome: 'Staffa a U', raccordo: false, dati: [num('A', 'il lato A'), num('B', 'il fondo B'), num('C', 'il lato C'), num('W', 'la larghezza della staffa'), scelta('misure', 'se le misure dei lati sono esterne o interne')],
      righe: [righe('fA', [['d', 'il diametro del foro', 'pos'], ['x', 'la posizione X', 'zero'], ['y', 'la posizione Y', 'zero']], 'foro sul lato A'), righe('fB', [['d', 'il diametro del foro', 'pos'], ['x', 'la posizione X', 'zero'], ['y', 'la posizione Y', 'zero']], 'foro sul fondo B'), righe('fC', [['d', 'il diametro del foro', 'pos'], ['x', 'la posizione X', 'zero'], ['y', 'la posizione Y', 'zero']], 'foro sul lato C')] },
    cono: { nome: 'Tronco di cono', raccordo: false, dati: [num('D', 'il diametro maggiore'), num('d', 'il diametro minore (0 = cono intero)', null, 'zero'), num('h', 'l\'altezza'), scelta('misure', 'se le misure sono interne, esterne o medie')], righe: [] },
    cilindro: { nome: 'Tubo tagliato', raccordo: false, dati: [num('D', 'il diametro del tubo'), num('h', 'l\'altezza'), scelta('misure', 'se le misure sono interne, esterne o medie')], righe: [] },
    quadrotondo: { nome: 'Quadro-tondo', raccordo: false, dati: [num('A', 'il lato A'), num('B', 'il lato B'), num('D', 'il diametro del tondo'), num('H', 'l\'altezza'), scelta('misure', 'se le misure sono interne, esterne o medie')], righe: [] },
    tramoggia: { nome: 'Tramoggia', raccordo: false, dati: [num('A', 'il lato A della bocca grande'), num('B', 'il lato B della bocca grande'), num('a', 'il lato a della bocca piccola'), num('b', 'il lato b della bocca piccola'), num('H', 'l\'altezza'), scelta('misure', 'se le misure sono interne, esterne o medie')], righe: [] },
    vassoio: { nome: 'Vassoio', raccordo: false, dati: [num('L', 'la lunghezza'), num('W', 'la larghezza'), num('H', 'l\'altezza delle sponde'), scelta('misure', 'se le misure sono interne o esterne')], righe: [] }
  };
  var COMUNI = [
    r('sp', 'Manca lo spessore', function (s) { return pos(s.sp); }),
    r('mat', 'Manca il materiale', function (s) { return !!String(s.mat || '').trim(); }),
    r('qta', 'Manca la quantità (quanti pezzi)', function (s) { return ok(s.qta); })
  ];

  /* ============ Fori e contorno, dai numeri ============ */
  function elencoFori(s) {
    var v = s.v || {}, out = [], L = v.L, H = v.H, f = s.fam;
    function tondo(c, d, nome) { out.push({ tipo: 'tondo', c: c, d: d, nome: nome }); }
    /* piastra: anche le asole, insieme ai fori tondi e quadri (04/12/2026) */
    if (f === 'piastra') (v.asole || []).forEach(function (q, i) { if (pos(q.lung) && pos(q.larg) && ok(q.x) && ok(q.y)) out.push({ tipo: 'asola', c: [q.x, q.y], lung: q.lung, larg: q.larg, ori: q.ori === 'v' ? 'v' : 'o', nome: 'Asola ' + (i + 1) }); });
    if (f === 'piastra') { (v.fori || []).forEach(function (q, i) { if (pos(q.d) && ok(q.x) && ok(q.y)) tondo([q.x, q.y], q.d, 'Foro ' + (i + 1)); }); (v.quadri || []).forEach(function (q, i) { if (pos(q.l) && pos(q.h) && ok(q.x) && ok(q.y)) out.push({ tipo: 'sagomato', c: [q.x, q.y], l: q.l, h: q.h, nome: 'Foro quadro ' + (i + 1) }); }); }
    else if (f === 'base') {
      if (pos(v.d) && pos(v.ox) && pos(v.oy) && pos(L) && pos(H)) [[v.ox, v.oy], [L - v.ox, v.oy], [v.ox, H - v.oy], [L - v.ox, H - v.oy]].forEach(function (c, i) { tondo(c, v.d, 'Foro ' + (i + 1)); });
      if (pos(v.Dcen) && pos(L) && pos(H)) tondo([L / 2, H / 2], v.Dcen, 'Foro centrale');
    } else if (f === 'asole') (v.asole || []).forEach(function (q, i) { if (pos(q.lung) && pos(q.larg) && ok(q.x) && ok(q.y)) out.push({ tipo: 'asola', c: [q.x, q.y], lung: q.lung, larg: q.larg, ori: q.ori === 'v' ? 'v' : 'o', nome: 'Asola ' + (i + 1) }); });
    else if (f === 'griglia') {
      if (pos(v.d) && pos(v.righe) && pos(v.colonne) && ok(v.bx) && ok(v.by) && v.righe * v.colonne <= 400) for (var a = 0; a < v.righe; a++) for (var b = 0; b < v.colonne; b++) tondo([v.bx + b * (v.px || 0), v.by + a * (v.py || 0)], v.d, 'Foro riga ' + (a + 1) + ' colonna ' + (b + 1));
    } else if (f === 'flangia' || f === 'disco') {
      if (pos(v.De)) {
        var cc = [v.De / 2, v.De / 2];
        if (pos(v.Di)) tondo(cc, v.Di, 'Foro centrale');
        /* fori in più, misurati dal centro (anche fuori centro) */
        (v.liberi || []).forEach(function (q, i) { if (pos(q.d) && ok(q.x) && ok(q.y)) tondo([cc[0] + q.x, cc[1] + q.y], q.d, 'Foro in più ' + (i + 1)); });
        (v.quadri || []).forEach(function (q, i) { if (pos(q.l) && pos(q.h) && ok(q.x) && ok(q.y)) out.push({ tipo: 'sagomato', c: [cc[0] + q.x, cc[1] + q.y], l: q.l, h: q.h, nome: 'Foro quadro ' + (i + 1) }); });
        (v.asole || []).forEach(function (q, i) { if (pos(q.lung) && pos(q.larg) && ok(q.x) && ok(q.y)) out.push({ tipo: 'asola', c: [cc[0] + q.x, cc[1] + q.y], lung: q.lung, larg: q.larg, ori: q.ori === 'v' ? 'v' : 'o', nome: 'Asola ' + (i + 1) }); });
        if (f === 'flangia') [['', v.N, v.Dc, v.Df, v.gradi, v.rotModo, v.arco], ['2', v.giro2 === 1 ? v.N2 : 0, v.Dc2, v.Df2, v.gradi2, v.rotModo2, v.arco2]].forEach(function (g) {
          var N = g[1], Dc = g[2], Df = g[3];
          if (!(pos(N) && pos(Dc) && pos(Df))) return;
          var pa = !(pos(g[6]) && g[6] < 360) ? 360 / N : N > 1 ? g[6] / (N - 1) : 0;   /* arco: come nel motore */
          var a0 = ok(g[4]) ? g[4] : g[5] === '90' ? 90 : g[5] === 'mezzo' ? pa / 2 : 0;
          for (var k = 0; k < N; k++) { var an = (a0 + pa * k) * PI / 180; tondo([cc[0] + Dc / 2 * Math.cos(an), cc[1] + Dc / 2 * Math.sin(an)], Df, (g[0] ? 'Secondo giro: ' : '') + 'Foro ' + (k + 1)); }
        });
      }
    } else if (f === 'fazzoletto') { if (pos(v.d) && ok(v.x) && ok(v.y)) tondo([v.x, v.y], v.d, 'Il foro'); }
    return out;
  }
  /* misure dell'ingombro piano (solo modelli piani) */
  function contorno(s) {
    var v = s.v || {}, f = s.fam;
    if (f === 'piastra' || f === 'striscia' || f === 'base' || f === 'asole' || f === 'griglia') return { tipo: 'rett', L: v.L, H: v.H, R: ok(v.raggio) && v.raggio > 0 ? v.raggio : 0 };
    if (f === 'flangia' || f === 'disco') return { tipo: 'tondo', De: v.De };
    if (f === 'fazzoletto') return { tipo: 'tri', A: v.A, B: v.B };
    return null;
  }
  /* atteso per il controllo del DXF (solo modelli piani) */
  function attesoDxf(s) {
    var c = contorno(s), fo = elencoFori(s);
    if (!c) return null;
    var fori = fo.map(function (q) { return q.tipo === 'asola' ? { tipo: 'asola', c: q.c, lung: q.lung, larg: q.larg } : q.tipo === 'sagomato' ? { tipo: 'sagomato', c: q.c, l: q.l, h: q.h } : { tipo: 'tondo', c: q.c, d: q.d }; });
    if (c.tipo === 'rett') { if (!(pos(c.L) && pos(c.H))) return null; return { L: c.L, H: c.H, origine: [0, 0], fori: fori, archi: c.R > 0 ? [c.R, c.R, c.R, c.R] : [], cerchio: null }; }
    if (c.tipo === 'tondo') { if (!pos(c.De)) return null; return { L: c.De, H: c.De, origine: [0, 0], fori: fori, archi: [], cerchio: c.De }; }
    return null;
  }

  /* ============ Revisione ============ */
  function revisiona(s, engine) {
    var fam = FAMIGLIE[s.fam], manca = [], controlla = [], errori = [], v = s.v || {};
    if (!fam) return { manca: [], controlla: [], errori: ['Famiglia non riconosciuta.'], ok: false, nMancanti: 0 };
    /* 1) dati obbligatori */
    COMUNI.concat(fam.dati).forEach(function (q) { if (q.quando && !q.quando(s)) return; if (!q.ok(s)) manca.push({ id: q.id, frase: q.frase }); });
    if (fam.raccordo && !ok(v.raggio)) manca.push({ id: 'raggio', frase: 'Manca il raccordo degli angoli (scegli Vivo, R2, R3, R5 o un altro valore)' });
    (fam.righe || []).forEach(function (g) {
      if (g.righe) {
        var arr = v[g.lista] || [], pieni = 0;
        arr.forEach(function (riga, i) {
          var usate = g.colonne.filter(function (c) { var x = riga[c[0]]; return c[2] === 'testo' ? false : x != null; });
          if (!usate.length) return; pieni++;
          g.colonne.forEach(function (c) {
            var x = riga[c[0]], buono = c[2] === 'testo' ? !!x : c[2] === 'pos' ? pos(x) : nz(x);
            if (!buono) manca.push({ id: g.lista + '.' + i + '.' + c[0], frase: 'Manca ' + c[1] + ' (' + g.nome + ' ' + (i + 1) + ')' });
          });
        });
        if (fam.almenoUna && fam.almenoUna.lista === g.lista && !pieni) manca.push({ id: g.lista, frase: fam.almenoUna.frase });
      }
    });
    /* quanti fori richiesti dalla frase ma senza diametro ecc. sono già in «manca» (spec.mancaExtra: cose che il comando ha letto a metà) */
    (s.mancaExtra || []).forEach(function (m) { manca.push({ id: m.id || 'extra', frase: m.frase }); });
    /* 2) valori che il motore rifiuta */
    if (!manca.length && engine !== false && root.DIS && fam && s.fam !== 'vassoio') {
      try {
        var R = root.DIS.pezzoVeloce(s.fam, Object.assign({}, v, { sp: s.sp }));
        R.errori.forEach(function (e) { errori.push(e.msg); });
        (R.avvisi || []).forEach(function (a) { if (/troppo vicino al bordo|più piccolo dello spessore|meno dello spessore|rischia di non farlo/.test(a)) return; controlla.push({ id: 'avviso', frase: a }); });
      } catch (e) { errori.push('Il motore dei disegni non riesce a leggere queste misure.'); }
    }
    /* 3) da controllare */
    var sp = pos(s.sp) ? s.sp : null, fo = elencoFori(s);
    if (ok(s.qta) && s.qta === 0) controlla.push({ id: 'qta0', frase: 'Quantità 0: vuoi davvero 0 pezzi?' });
    if (ok(s.qta) && s.qta > 0 && Math.abs(s.qta - Math.round(s.qta)) > 1e-9) controlla.push({ id: 'qtaFraz', frase: 'La quantità ' + F(s.qta) + ' non è un numero intero di pezzi.' });
    if (fam.raccordo && ok(v.raggio) && v.raggio === 0 && !(ok(v.smusso) && v.smusso > 0)) controlla.push({ id: 'vivo', frase: 'Spigoli vivi: voluto? (di solito le piastre si raccordano, di base R3)' });
    if (sp) {
      var piccoli = [];
      fo.forEach(function (q) { var d = q.tipo === 'asola' ? q.larg : q.d; if (d < sp - 1e-9) piccoli.push(q.nome + ' (Ø ' + F(d) + ')'); });
      if (piccoli.length) controlla.push({ id: 'fPiccolo', frase: 'Fori più piccoli dello spessore (' + F(sp) + '): ' + elenca(piccoli) + '. Al laser i fori piccoli rispetto allo spessore vengono male: da confermare.' });
      var c = contorno(s);
      var pochi = [];
      fo.forEach(function (q) {
        var rq = (q.tipo === 'asola' ? q.larg : q.d) / 2, web = null;
        if (c && c.tipo === 'rett' && pos(c.L) && pos(c.H)) {
          var hx = q.tipo === 'asola' && q.ori !== 'v' ? (q.lung - q.larg) / 2 : 0, hy = q.tipo === 'asola' && q.ori === 'v' ? (q.lung - q.larg) / 2 : 0;
          web = Math.min(q.c[0] - hx, c.L - q.c[0] - hx, q.c[1] - hy, c.H - q.c[1] - hy) - rq;
        } else if (c && c.tipo === 'tondo' && pos(c.De)) web = c.De / 2 - Math.hypot(q.c[0] - c.De / 2, q.c[1] - c.De / 2) - rq;
        if (web != null && web >= -1e-9 && web < sp - 1e-9) pochi.push(q.nome + ' (restano ' + F(web) + ' mm)');
      });
      if (pochi.length) controlla.push({ id: 'poco', frase: 'Da chiarire: tra il bordo del foro e il bordo del pezzo resta meno di uno spessore (' + F(sp) + '): ' + elenca(pochi) + '.' });
    }
    var tondi = fo.filter(function (q) { return q.tipo === 'tondo'; }), toccati = 0, ex = '';
    if (tondi.length <= 400) for (var i = 0; i < tondi.length; i++) for (var j = i + 1; j < tondi.length; j++) {
      var gap = Math.hypot(tondi[i].c[0] - tondi[j].c[0], tondi[i].c[1] - tondi[j].c[1]) - (tondi[i].d + tondi[j].d) / 2;
      if (gap < (sp || 0) - 1e-9) { toccati++; if (!ex) ex = tondi[i].nome.toLowerCase() + ' e ' + tondi[j].nome.toLowerCase() + ' (restano ' + F(Math.max(gap, 0)) + ' mm)'; }
    }
    if (toccati) controlla.push({ id: 'toccano', frase: 'Fori troppo vicini' + (toccati > 1 ? ' (' + toccati + ' coppie)' : '') + ': ' + ex + '. Tra due fori deve restare almeno uno spessore.' });
    (s.ipotesi || []).forEach(function (t) { controlla.push({ id: 'ipotesi', frase: t, ipotesi: true }); });
    return { manca: manca, errori: errori, controlla: controlla, ok: !manca.length && !errori.length, nMancanti: manca.length };
  }

  /* ============ Riga riassuntiva da rileggere ============ */
  function riassunto(s) {
    var v = s.v || {}, f = s.fam, fam = FAMIGLIE[f] || { nome: f }, p = [], nome = fam.nome;
    var q = ok(s.qta) ? s.qta : null;
    function mis(a, b) { return F(a) + ' × ' + F(b); }
    var foriTxt = '';
    if (f === 'piastra' || f === 'striscia' || f === 'base' || f === 'asole' || f === 'griglia') {
      p.push(nome + ' ' + mis(v.L, v.H));
      if (f === 'base') foriTxt = '4 fori Ø ' + F(v.d) + ' con centro a ' + F(v.ox) + ' e ' + F(v.oy) + ' dal bordo' + (pos(v.Dcen) ? ', foro centrale Ø ' + F(v.Dcen) : '');
      else if (f === 'piastra') { var fo = (v.fori || []).filter(function (r2) { return r2.d != null || r2.x != null || r2.y != null; }); if (fo.length) foriTxt = fo.length + (fo.length === 1 ? ' foro Ø ' : ' fori Ø ') + fo.map(function (r2) { return F(r2.d); }).filter(function (x, i, a) { return a.indexOf(x) === i; }).join(' / '); }
      else if (f === 'asole') { var a2 = (v.asole || []).filter(function (r2) { return r2.lung != null || r2.larg != null; }); if (a2.length) foriTxt = a2.length + (a2.length === 1 ? ' asola ' : ' asole ') + a2.map(function (r2) { return F(r2.lung) + '×' + F(r2.larg); }).join(', '); }
      else if (f === 'griglia') foriTxt = F(v.righe, 0) + ' × ' + F(v.colonne, 0) + ' fori Ø ' + F(v.d) + ', primo foro a ' + F(v.bx) + ' e ' + F(v.by) + ' dal bordo';
    } else if (f === 'flangia') {
      p.push('Flangia Ø ' + F(v.De) + (ok(v.Di) && v.Di > 0 ? ', foro Ø ' + F(v.Di) : ok(v.Di) ? ', cieca' : ''));
      if (pos(v.N)) foriTxt = v.N + ' fori Ø ' + F(v.Df) + ' su circonferenza Ø ' + F(v.Dc) + ', primo foro ' + (ok(v.gradi) ? 'a ' + F(v.gradi) + '°' : v.rotModo === 'mezzo' ? 'a cavallo dell\'asse' : v.rotModo === '90' ? 'a 90°' : v.rotModo === '0' ? 'sull\'asse' : '…') + (pos(v.arco) && v.arco < 360 ? ', su un arco di ' + F(v.arco) + '°' : ''); else if (ok(v.N)) foriTxt = 'senza fori';
    } else if (f === 'disco') p.push('Disco Ø ' + F(v.De) + (pos(v.Di) ? ', foro Ø ' + F(v.Di) : ''));
    else if (f === 'fazzoletto') { p.push('Fazzoletto ' + mis(v.A, v.B) + (ok(v.S) && v.S > 0 ? ' con smusso ' + F(v.S) + ' × ' + F(ok(v.Sang) && v.Sang > 0 ? v.Sang : 45) + '°' : '')); if (pos(v.d)) foriTxt = 'foro Ø ' + F(v.d) + ' a ' + F(v.x) + ' e ' + F(v.y); }
    else if (f === 'staffaL') p.push('Staffa a L ' + F(v.A) + ' + ' + F(v.B) + ', larga ' + F(v.W));
    else if (f === 'staffaU') p.push('Staffa a U ' + F(v.A) + ' + ' + F(v.B) + ' + ' + F(v.C) + ', larga ' + F(v.W));
    else if (f === 'cono') p.push('Tronco di cono Ø ' + F(v.D) + ' / Ø ' + F(v.d) + ', altezza ' + F(v.h));
    else if (f === 'cilindro') p.push('Tubo Ø ' + F(v.D) + ', altezza ' + F(v.h));
    else if (f === 'quadrotondo') p.push('Quadro-tondo ' + mis(v.A, v.B) + ' su Ø ' + F(v.D) + ', altezza ' + F(v.H));
    else if (f === 'tramoggia') p.push('Tramoggia ' + mis(v.A, v.B) + ' → ' + mis(v.a, v.b) + ', altezza ' + F(v.H));
    else if (f === 'vassoio') p.push('Vassoio ' + F(v.L) + ' × ' + F(v.W) + ' × ' + F(v.H));
    else p.push(nome);
    p.push('spessore ' + F(s.sp));
    p.push(String(s.mat || '').trim() ? String(s.mat).trim().toLowerCase() : 'materiale …');
    /* il «pezzo libero»: asole e fori quadri nella piastra, fori in più in flangia e disco */
    (function () {
      var pieni = function (arr, k) { return (arr || []).filter(function (r2) { return k.some(function (c) { return r2[c] != null; }); }).length; };
      var nA = (f === 'piastra' || f === 'flangia' || f === 'disco') ? pieni(v.asole, ['lung', 'larg', 'x', 'y']) : 0, nQ = (f === 'piastra' || f === 'flangia' || f === 'disco') ? pieni(v.quadri, ['l', 'h', 'x', 'y']) : 0, nL = (f === 'flangia' || f === 'disco') ? pieni(v.liberi, ['d', 'x', 'y']) : 0;
      var pz = [];
      if (nL) pz.push(nL + (nL === 1 ? ' foro in più' : ' fori in più') + ' (dal centro)');
      if (nA) pz.push(nA + (nA === 1 ? ' asola' : ' asole'));
      if (nQ) pz.push(nQ + (nQ === 1 ? ' foro quadro' : ' fori quadri'));
      if (pz.length) foriTxt = (foriTxt ? foriTxt + ', ' : '') + pz.join(', ');
    })();
    if (foriTxt) p.push(foriTxt);
    if (fam.raccordo) p.push(ok(v.smusso) && v.smusso > 0 && !(ok(v.raggio) && v.raggio > 0) ? 'smusso ' + F(v.smusso) + ' × ' + F(ok(v.smussoAng) && v.smussoAng > 0 ? v.smussoAng : 45) + '°' : ok(v.raggio) ? (v.raggio > 0 ? 'raccordo R' + F(v.raggio) : 'spigoli vivi') : 'raccordo …');
    p.push(q == null ? 'quantità …' : q === 1 ? '1 pezzo' : F(q) + ' pezzi');
    return p.join(', ');
  }

  /* ============ Riquadro «Cosa manca» (sempre visibile sopra Genera / Conferma) ============ */
  function riquadro(h, rev, o) {
    o = o || {};
    var kids = [];
    kids.push(h('p', { class: 'pz-titolo', text: 'Cosa manca' }));
    var tutto = rev.manca.map(function (m) { return { frase: m.frase, id: m.id }; }).concat(rev.errori.map(function (e) { return { frase: 'Non torna: ' + e, id: 'err' }; }));
    if (!tutto.length) kids.push(h('p', { class: 'pz-ok', testid: 'cosa-manca-ok', text: 'Non manca niente: i dati ci sono tutti.' }));
    else kids.push(h('ul', { class: 'pz-lista', testid: 'cosa-manca-lista' }, tutto.map(function (m) { return h('li', { class: 'pz-voce', testid: 'cosa-manca-voce', 'data-id': m.id, text: m.frase }); })));
    var da = rev.controlla;
    if (da.length) {
      kids.push(h('p', { class: 'pz-titolo pz-sec', text: 'Da controllare (non blocca)' }));
      kids.push(h('ul', { class: 'pz-lista pz-att', testid: 'da-controllare-lista' }, da.map(function (m) { return h('li', { class: 'pz-voce', testid: 'da-controllare-voce', 'data-id': m.id, text: m.frase }); })));
    }
    return h('section', { class: 'pz-box ' + (tutto.length ? 'pz-manca' : 'pz-pieno'), testid: o.testid || 'cosa-manca', role: 'status', 'aria-live': 'polite', 'data-manca': String(tutto.length) }, kids);
  }

  root.PEZ = { FAMIGLIE: FAMIGLIE, COMUNI: COMUNI, revisiona: revisiona, riassunto: riassunto, riquadro: riquadro, elencoFori: elencoFori, contorno: contorno, attesoDxf: attesoDxf, F: F };
  if (typeof module !== 'undefined' && module.exports) module.exports = root.PEZ;
})(typeof window !== 'undefined' ? window : globalThis);
