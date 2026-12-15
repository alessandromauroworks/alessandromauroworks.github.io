/* Compositore dello scanner (fase 4-6, prima versione, 15/12/2026).
   Dai testi letti sulla foto (testo, posizione, verso) alla scheda del pezzo (formato scanner 1).
   Regola d'oro: niente misure dai pixel; le posizioni vengono solo dalle quote scritte.
   Quello che non torna non si indovina: diventa un dubbio, e il pannello blocca o chiede conferma.
   Perimetro di questa versione: un pezzo piano per foglio, contorno rettangolare (anche quadrato «□»),
   fori in griglia, foro singolo al centro, fori su cerchio con centro quotato. */
(function (radice) {
  'use strict';
  var NUM = '(\\d+(?:[.,]\\d+)?)';
  function n(s) { return s == null ? null : parseFloat(String(s).replace(',', '.')); }
  function quasi(a, b, t) { return Math.abs(a - b) <= (t == null ? 0.051 : t); }
  function pulisci(t) {
    return String(t).replace(/[Φ@⌀]/g, 'Ø').replace(/口/g, '□').replace(/[（]/g, '(').replace(/[）]/g, ')').replace(/[：]/g, ':').replace(/\s+/g, ' ').trim();
  }
  var MATERIALI = [
    [/S\s?235|S\s?275|S\s?355|FE\s?3[67]0|FE\s?4[34]0|FE\s?510|ST\s?37|ST\s?52|DC0\d|DD1\d|C\s?40|S\s?355MC|S\s?420MC/i, 'ferro'],
    [/AISI|INOX|1\.4[0-9]{3}|X\d+CR/i, 'inox'],
    [/EN\s?AW|ALLUMIN|AL\s?MG|5754|5083|6082|1050/i, 'alluminio'],
    [/DX5\dD|ZINC|\+Z\d/i, 'zincata'],
    [/CORTEN|S355J2W/i, 'corten']
  ];
  var ETICHETTE_CARTIGLIO = /^(\S{0,3}ATA\b|\S?\.?\s?T[AÀ]\b|\S?\.TA|\S*MESSA|\S*ESSA|COMM|Comm|Peso|Weight|POIDS|Scala|Scale|Formato|Size|Fg|Sheet|Date|Drawing|Disegno)/i;

  function componi(lettura, opz) {
    opz = opz || {};
    var testi = (lettura.testi || []).map(function (t, i) { return { i: i, t: pulisci(t.t), s: t.s, x: t.x, y: t.y, w: t.w, h: t.h, v: t.verso === 'v' }; });
    var dubbi = [], usati = {}, info = [], blocchi = [];
    /* numeri spezzati in due scatole vicine e allineate («48,» + «50» → «48,50») */
    for (var a = 0; a < testi.length; a++) for (var b2 = 0; b2 < testi.length; b2++) {
      var A = testi[a], Bt = testi[b2];
      if (a === b2 || A.morto || Bt.morto || A.v !== Bt.v) continue;
      var primo = A.v ? (A.y > Bt.y) : (A.x < Bt.x);   /* verticale: si legge dal basso; orizzontale: da sinistra */
      if (!primo) continue;
      var allineati = A.v ? Math.abs(A.x - Bt.x) < Math.max(A.w, Bt.w) * 0.6 : Math.abs(A.y - Bt.y) < Math.max(A.h, Bt.h) * 0.6;
      var vicini = A.v ? (A.y - A.h / 2) - (Bt.y + Bt.h / 2) < Math.max(A.w, Bt.w) * 0.8 && A.y - Bt.y > 0 : (Bt.x - Bt.w / 2) - (A.x + A.w / 2) < Math.max(A.h, Bt.h) * 0.8 && Bt.x - A.x > 0;
      var unito = A.t + Bt.t;
      if (allineati && vicini && /^\d+[.,]$/.test(A.t) && /^\d+\)?$/.test(Bt.t) && /^\d+[.,]\d+\)?$/.test(unito)) {
        A.t = unito; A.x = (A.x + Bt.x) / 2; A.y = (A.y + Bt.y) / 2; if (A.v) A.h += Bt.h; else A.w += Bt.w; Bt.morto = true;
      }
    }
    testi = testi.filter(function (t) { return !t.morto; });
    function usa(t) { usati[t.i] = 1; }

    /* --- zona del cartiglio: dal testo «SBAVARE»/«Materiale»/«Progetto» in giù e a destra --- */
    var ancore = testi.filter(function (t) { return /SBAVARE|Materia|Progetto|Project|MATIERE|Denominazione|Quote senza/i.test(t.t); });
    var cart = ancore.length ? { x: Math.min.apply(null, ancore.map(function (t) { return t.x - t.w / 2; })) - 20, y: Math.min.apply(null, ancore.map(function (t) { return t.y - t.h / 2; })) - 20 } : null;
    function inCartiglio(t) { return cart && t.x > cart.x && t.y > cart.y; }
    /* scritte a mano accanto a COMMESSA / DATA / Q.TA (stessa riga, a destra) */
    var etich = testi.filter(function (t) { return ETICHETTE_CARTIGLIO.test(t.t); });
    var righeData = testi.filter(function (t) { return /^\d{1,2}\s?\/\s?\d{1,2}\s?\/?\s?\d{2,4}$/.test(t.t.replace(/1(?=\d{2}$)/, '/')) || /\d{2}\/\d{1,2}\d{2,4}/.test(t.t); });
    function accantoEtichetta(t) {
      if (righeData.some(function (d) { return d !== t && Math.abs(d.x - t.x) < d.w * 1.6 && Math.abs(d.y - t.y) < d.h * 2.2; })) return true;
      return etich.some(function (e) { return e !== t && Math.abs(e.y - t.y) < Math.max(e.h, t.h) * 0.9 && t.x > e.x && t.x - e.x < 420; });
    }

    /* --- cartiglio: codice, materiale, peso, quantità, commessa --- */
    var scheda = { nome: '', codice: '', quantita: null, quantita_testo: '', materiale: null, materiale_testo: '', spessore: null, L: null, H: null, fori: [], quote: [], dubbi: dubbi };
    testi.forEach(function (t) {
      var m = t.t.match(/(\d{4})\s?-\s?(\d{2})\s?-\s?(\d{3})/);
      if (m && !scheda.codice) { scheda.codice = m[1] + '-' + m[2] + '-' + m[3]; usa(t); }
    });
    for (var k = 0; k < testi.length && !scheda.materiale; k++) {
      for (var j = 0; j < MATERIALI.length; j++) if (MATERIALI[j][0].test(testi[k].t)) { scheda.materiale = MATERIALI[j][1]; scheda.materiale_testo = testi[k].t; usa(testi[k]); break; }
    }
    if (scheda.materiale === 'corten') { dubbi.push('Materiale «' + scheda.materiale_testo + '»: Corten, in officina non si usa. Da decidere.'); scheda.materiale = null; }
    var nomi = testi.filter(function (t) { return /^(Denominazione\s*)?(PIASTRA|TASSELLO|STAFFA|FLANGIA|SQUADRETTA|FAZZOLETTO|CARTER|COPERTURA|SUPPORTO|PIATTO|DISTANZIALE|RONDELLA)\b/i.test(t.t); });
    if (nomi.length) scheda.nome = nomi[0].t.replace(/^Denominazione\s*/i, '');
    /* peso: numero vicino a «Peso / Weight» o «POIDS» */
    var pesoEt = testi.filter(function (t) { return /P[aeo]s[oa]\b|Weig|POID/i.test(t.t); });
    pesoEt.forEach(function (e) {
      if (scheda.peso_kg != null) return;
      var c = testi.filter(function (t) { return !usati[t.i] && /^\d+[.,]\d+$/.test(t.t.replace(/\s*kg/i, '')) && Math.abs(t.x - e.x) < 120 && t.y > e.y - 5 && t.y - e.y < 60; });
      if (c.length) { scheda.peso_kg = n(c[0].t); usa(c[0]); }
    });
    /* quantità: «4+4 (8)» scritta a mano, oppure «Q.tà: 1» */
    testi.forEach(function (t) {
      var m = t.t.match(/^(\d+)\s*\+\s*(\d+)(?:\s*\(?\s*(\d+)\s*\)?)?$/);
      if (m && scheda.quantita == null) {
        if (!accantoEtichetta(t)) dubbi.push('Quantità presa da «' + t.t + '» scritto sul foglio (non ho letto l\'etichetta Q.TÀ accanto). Controlla.');
        var somma = +m[1] + +m[2]; scheda.quantita = somma; scheda.quantita_testo = t.t; usa(t);
        var tot = testi.filter(function (u) { return /^\(?\s*\d+\s*\)?$/.test(u.t) && Math.abs(u.y - t.y) < t.h && u.x > t.x && u.x - t.x < t.w * 2; });
        if (tot.length) { usa(tot[0]); if (+tot[0].t.replace(/\D/g, '') !== somma) dubbi.push('Quantità: ' + t.t + ' fa ' + somma + ', ma accanto c\'è scritto ' + tot[0].t + '. Quanti pezzi?'); }
      }
      var q = t.t.match(/Q\.?\s?t[aà]\.?\s*:?\s*(\d+)/i);
      if (q && scheda.quantita == null) { scheda.quantita = +q[1]; scheda.quantita_testo = t.t; usa(t); }
    });
    if (scheda.quantita == null) dubbi.push('Quantità: non l\'ho trovata sul foglio. Quanti pezzi?');
    testi.forEach(function (t) { if (accantoEtichetta(t) || inCartiglio(t)) usa(t); });

    /* --- note: smusso, fori, filetti, diametri, raggi, quadro --- */
    var note = { smusso: null, fori: [], diam: [], raggi: [], quadro: null, angoli: [], spessore: [] };
    testi.forEach(function (t) {
      if (usati[t.i]) return;
      var m;
      if ((m = t.t.match(new RegExp('^' + NUM + '\\s*[xX×]\\s*' + NUM + '\\s*°$')))) { note.smusso = { misura: n(m[1]), gradi: n(m[2]), t: t }; usa(t); return; }
      if ((m = t.t.match(new RegExp('\\(?\\s*(\\d+)\\s*[xX×]\\s*\\)?\\s*Ø\\s*' + NUM)))) { note.fori.push({ n: +m[1], d: n(m[2]), t: t }); usa(t); return; }
      if ((m = t.t.match(new RegExp('^Ø\\s*' + NUM + '\\s*\\(\\s*[xX×]\\s*(\\d+)\\s*\\)')))) { note.fori.push({ n: +m[2], d: n(m[1]), t: t }); usa(t); return; }
      if ((m = t.t.match(/^M(\d+)(?:\s*[xX×]\s*(\d+(?:[.,]\d+)?))?(?:\s*\(\s*[xX×]\s*(\d+)\s*\))?/))) { note.fori.push({ n: m[3] ? +m[3] : 1, filetto: 'M' + m[1] + (m[2] ? 'x' + m[2].replace('.', ',') : ''), t: t }); usa(t); return; }
      if ((m = t.t.match(new RegExp('^Ø\\s*' + NUM + '$')))) { note.diam.push({ d: n(m[1]), t: t }); usa(t); return; }
      if ((m = t.t.match(new RegExp('^R\\s*' + NUM + '$')))) { note.raggi.push({ r: n(m[1]), t: t }); usa(t); return; }
      if ((m = t.t.match(new RegExp('^□\\s*' + NUM + '$')))) { note.quadro = { v: n(m[1]), t: t }; usa(t); return; }
      if ((m = t.t.match(/^(\d+)\s*°$/))) { note.angoli.push(+m[1]); usa(t); return; }
      if (/PASSANT|SEZIONE|VISTA|SCALA|^[A-Z]$/i.test(t.t)) usa(t);
    });

    /* --- quote: numeri puri fuori dal cartiglio --- */
    var quote = testi.filter(function (t) { return !usati[t.i] && /^\(?\s*\d+(?:[.,]\d+)?\s*\)?$/.test(t.t); })
      .map(function (t) { return { t: t, v: n(t.t.replace(/[()\s]/g, '')), rif: /^\(/.test(t.t) }; })
      .filter(function (q) { return q.v > 0 && q.v < 6000 && q.t.w * q.t.h >= 250; });   /* scatole minuscole = sporco o numeri del bordo */

    function catena(lista, orizz) {
      /* righe (orizzontali) o colonne (verticali) di quote vicine */
      var gruppi = [];
      lista.forEach(function (q) {
        var g = gruppi.filter(function (g) { return Math.abs((orizz ? g.c : g.c) - (orizz ? q.t.y : q.t.x)) < (orizz ? q.t.h : q.t.w) * 0.8; })[0];
        if (g) { g.q.push(q); g.c = (g.c * (g.q.length - 1) + (orizz ? q.t.y : q.t.x)) / g.q.length; } else gruppi.push({ c: orizz ? q.t.y : q.t.x, q: [q] });
      });
      gruppi.forEach(function (g) { g.q.sort(function (a, b) { return orizz ? a.t.x - b.t.x : b.t.y - a.t.y; }); g.somma = g.q.reduce(function (s, q) { return s + q.v; }, 0); });
      return gruppi;
    }
    function asse(lista, orizz, totaleNoto) {
      var gr = catena(lista, orizz), r = { totale: null, punti: [], quote: [], dal: null };
      if (!gr.length && totaleNoto == null) return r;
      var singoli = gr.filter(function (g) { return g.q.length === 1; });
      var tutti = []; gr.forEach(function (g) { if (g.q.length === 1) tutti.push(g.q[0].v); });
      var conCatena = tutti.filter(function (v) { return gr.some(function (g) { return g.q.length >= 2 && g.somma <= v + 0.11 && g.somma >= v * 0.5; }); });
      var catenaMax = gr.filter(function (g) { return g.q.length >= 2; }).sort(function (a, b) { return b.somma - a.somma; })[0];
      var tot;
      if (totaleNoto != null) tot = totaleNoto;
      else if (conCatena.length) tot = Math.max.apply(null, conCatena);
      else if (catenaMax && catenaMax.somma >= Math.max.apply(null, tutti.concat([0]))) {
        tot = Math.round(catenaMax.somma * 1000) / 1000;
        dubbi.push('Misura totale su ' + (orizz ? 'X' : 'Y') + ' non letta: la ricavo dalla catena ' + catenaMax.q.map(function (q) { return q.t.t; }).join(' + ') + ' = ' + tot + '. Controlla.');
      } else tot = Math.max.apply(null, gr.map(function (g) { return Math.max.apply(null, g.q.map(function (q) { return q.v; })); }));
      r.totale = tot;
      var totQ = null;
      gr.forEach(function (g) { g.q.forEach(function (q) { if (totQ == null && quasi(q.v, tot) && g.q.length === 1) totQ = q; }); });
      if (totQ) { r.quote.push({ q: totQ, da: 0, a: tot, fila: 2 }); }
      /* catena completa: somma = totale */
      var piena = gr.filter(function (g) { return g.q.length >= 2 && quasi(g.somma, tot, 0.11); })[0];
      if (piena) {
        var pos = 0;
        piena.q.forEach(function (q, i) { r.quote.push({ q: q, da: pos, a: pos + q.v, fila: 1 }); pos += q.v; if (i < piena.q.length - 1) r.punti.push(Math.round(pos * 1000) / 1000); });
        r.dal = 'catena';
        return r;
      }
      /* catena con UN anello mancante (quota non letta): il valore mancante = totale − somma; si sceglie
         l'estremità (inizio o fine) con cui i testi letti stanno meglio in fila. Sempre un dubbio. */
      var corta = gr.filter(function (g) { return g.q.length >= 2 && g.somma < tot - 0.05; })[0];
      if (corta && totQ) {
        var manca = Math.round((tot - corta.somma) * 1000) / 1000;
        var prova = function (inizio) {
          var pos = inizio ? manca : 0, pt = [];
          corta.q.forEach(function (q) { pt.push([pos + q.v / 2, orizz ? q.t.x : q.t.y]); pos += q.v; });
          pt.push([tot / 2, orizz ? totQ.t.x : totQ.t.y]);
          var n = pt.length, sx = 0, sy = 0, sxx = 0, sxy = 0;
          pt.forEach(function (p) { sx += p[0]; sy += p[1]; sxx += p[0] * p[0]; sxy += p[0] * p[1]; });
          var b = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1), a = (sy - b * sx) / n, err = 0;
          pt.forEach(function (p) { err += Math.pow(a + b * p[0] - p[1], 2); });
          return err;
        };
        var inizio = prova(true) < prova(false);
        var pos2 = inizio ? manca : 0;
        if (inizio) r.punti.push(manca);
        corta.q.forEach(function (q, i) { r.quote.push({ q: q, da: pos2, a: pos2 + q.v, fila: 1 }); pos2 += q.v; if (i < corta.q.length - 1 || !inizio) r.punti.push(Math.round(pos2 * 1000) / 1000); });
        if (!inizio) r.punti.pop();
        if (!inizio) r.punti.push(Math.round(corta.somma * 1000) / 1000);
        r.punti = r.punti.filter(function (p, i, a) { return a.indexOf(p) === i && p > 0 && p < tot; }).sort(function (a, b) { return a - b; });
        r.dal = 'catena';
        var lato = orizz ? (inizio ? 'a sinistra' : 'a destra') : (inizio ? 'in basso' : 'in alto');
        dubbi.push('Su ' + (orizz ? 'X' : 'Y') + ' una quota non l\'ho letta: vale ' + manca + ' (' + tot + ' − ' + corta.q.map(function (q) { return q.t.t; }).join(' − ') + ') e sta ' + lato + '. Controlla sul foglio.');
        return r;
      }
      /* quota singola parziale: dal bordo più vicino al suo testo */
      var parz = gr.filter(function (g) { return g.q.length === 1 && g.q[0] !== totQ && g.q[0].v < tot; }).map(function (g) { return g.q[0]; });
      if (parz.length === 1 && totQ) {
        var q = parz[0];
        var verso = orizz ? (q.t.x < totQ.t.x ? 'sinistra' : 'destra') : (q.t.y > totQ.t.y ? 'basso' : 'alto');
        var p = (verso === 'sinistra' || verso === 'basso') ? q.v : tot - q.v;
        r.punti.push(p); r.quote.push({ q: q, da: p === q.v ? 0 : p, a: p === q.v ? q.v : tot, fila: 1 }); r.dal = verso;
        dubbi.push('Quota ' + q.t.t + ': l\'ho presa dal bordo ' + verso + ' (dove sta scritta). Controlla sul foglio.');
      } else if (parz.length > 1) {
        blocchi.push('Quote ' + parz.map(function (q) { return q.t.t; }).join(', ') + ' su ' + (orizz ? 'X' : 'Y') + ': non formano una catena che torna con ' + tot + '. Vanno sistemate a mano.');
      }
      return r;
    }
    var qx = quote.filter(function (q) { return !q.t.v; }), qy = quote.filter(function (q) { return q.t.v; });
    var totaleQ = note.quadro ? note.quadro.v : null;
    var X = asse(qx, true, totaleQ), Y = asse(qy, false, totaleQ);
    scheda.L = X.totale; scheda.H = Y.totale;
    if (note.quadro) { scheda.L = scheda.H = note.quadro.v; scheda.quote.push({ testo: note.quadro.t.t, asse: 'x', da: 0, a: note.quadro.v, fila: 2, lato: 'sopra' }); }
    if (!(scheda.L > 0) || !(scheda.H > 0)) blocchi.push('Misure del pezzo: non ho trovato larghezza e altezza complete (L ' + (scheda.L || '?') + ', H ' + (scheda.H || '?') + ').');
    X.quote.forEach(function (c) { if (!(note.quadro && c.fila === 2)) scheda.quote.push({ testo: c.q.t.t, asse: 'x', da: c.da, a: c.a, fila: c.fila, lato: 'sopra' }); usa(c.q.t); });
    Y.quote.forEach(function (c) { if (!(note.quadro && c.fila === 2)) scheda.quote.push({ testo: c.q.t.t, asse: 'y', da: c.da, a: c.a, fila: c.fila, lato: 'sinistra' }); usa(c.q.t); });

    /* --- fori --- */
    note.fori.forEach(function (f, gi) {
      var nx = X.punti.length, ny = Y.punti.length;
      var pcd = note.diam.filter(function (d) { return f.d == null || d.d > f.d * 3; }).sort(function (a, b) { return b.d - a.d; })[0];
      var centrale = note.diam.filter(function (d) { return pcd && d !== pcd && d.d < pcd.d && d.d > (f.d || 0) * 2; })[0];
      if (pcd && nx >= 1 && ny >= 1 && f.n >= 3) {
        var ang = note.angoli.indexOf(45) >= 0 && f.n === 4 ? 45 : (note.angoli.length ? note.angoli[0] : 0);
        if (centrale) { scheda.fori.push({ tipo: 'foro', d: centrale.d, x: X.punti[0], y: Y.punti[0] }); scheda.quote.push({ testo: centrale.t.t, tipo: 'diametro', rif: 'fori.' + (scheda.fori.length - 1) }); }
        scheda.fori.push({ tipo: 'cerchio', d: f.d, filetto: f.filetto, cx: X.punti[0], cy: Y.punti[0], r: pcd.d / 2, n: f.n, ang: ang });
        scheda.quote.push({ testo: pcd.t.t, tipo: 'diametro', rif: 'fori.' + (scheda.fori.length - 1) });
        dubbi.push(f.n + ' fori su cerchio Ø' + pcd.d + ', primo foro a ' + ang + '°: controlla l\'angolo sul foglio.');
      } else if (f.n === nx * ny && nx > 0) {
        var g = { tipo: 'griglia', x: X.punti[0], y: Y.punti[0], nx: nx, ny: ny, px: nx > 1 ? X.punti[1] - X.punti[0] : 0, py: ny > 1 ? Y.punti[1] - Y.punti[0] : 0 };
        if (f.d != null) g.d = f.d; else g.filetto = f.filetto;
        scheda.fori.push(g);
      } else if (f.n === 1 && nx === 0 && ny === 0 && scheda.L > 0 && scheda.H > 0) {
        var c = { tipo: 'foro', x: scheda.L / 2, y: scheda.H / 2, centrato: true };
        if (f.d != null) c.d = f.d; else c.filetto = f.filetto;
        scheda.fori.push(c);
        dubbi.push('Foro ' + f.t.t + ' senza quote di posizione: l\'ho messo al centro (sugli assi del pezzo). Controlla.');
      } else {
        blocchi.push('Fori «' + f.t.t + '»: non riesco a ricavare le posizioni dalle quote (trovate ' + nx + ' su X e ' + ny + ' su Y). Vanno messi a mano.');
        return;
      }
      scheda.quote.push({ testo: f.t.t, tipo: 'nota', rif: 'fori.' + (scheda.fori.length - 1) });
    });

    /* --- smusso --- */
    if (note.smusso) {
      scheda.angoli = { tipo: 'smusso', misura: note.smusso.misura, gradi: note.smusso.gradi, dove: ['bs', 'bd', 'ad', 'as'] };
      scheda.quote.push({ testo: note.smusso.t.t, tipo: 'nota', rif: 'angoli' });
      dubbi.push('Smusso ' + note.smusso.t.t + ': l\'ho messo su tutti e 4 gli angoli. Controlla quali sono smussati sul disegno.');
    }
    var raccordi = note.raggi.filter(function (r) { return !scheda.fori.some(function (f) { return f.tipo === 'cerchio' && quasi(f.r, r.r); }); });
    if (raccordi.length && !note.smusso) dubbi.push('Raggi ' + raccordi.map(function (r) { return r.t.t; }).join(', ') + ': non so se sono raccordi degli angoli. Controlla.');

    /* --- spessore: numero piccolo rimasto fuori dalle catene; il peso del cartiglio fa da controllo --- */
    var resto = quote.filter(function (q) { return !usati[q.t.i] && q.v <= 40; });
    var area = (scheda.L || 0) * (scheda.H || 0), dens = { ferro: 7.85, zincata: 7.85, inox: 7.93, alluminio: 2.7 }[scheda.materiale];
    var sceltaSp = null;
    if (resto.length && scheda.peso_kg >= 0.05 && area && dens) {   /* un peso «0,00» non conferma niente */
      resto.forEach(function (q) { var kg = area * q.v * dens * 1e-6; if (Math.abs(kg - scheda.peso_kg) <= Math.max(0.12 * scheda.peso_kg, 0.01)) sceltaSp = sceltaSp || q; });
    }
    var confermato = !!sceltaSp;
    if (!sceltaSp && resto.length === 1 && resto[0].v === Math.round(resto[0].v) && resto[0].v <= 25)
      info.push('Possibile spessore ' + resto[0].v + ' (numero piccolo rimasto fuori dalle quote), non confermato: se è giusto scrivilo nella scheda.');
    if (sceltaSp) {
      scheda.spessore = sceltaSp.v; usa(sceltaSp.t);
      scheda.quote.push({ testo: sceltaSp.t.t, tipo: 'spessore' });
      dubbi.push('Spessore ' + sceltaSp.v + ': ' + (confermato ? 'preso dalla vista laterale e confermato dal peso del cartiglio' : 'unico numero piccolo rimasto, NON confermato dal peso') + '. Controlla.');
    } else if (scheda.peso_kg > 0 && area && dens) {
      /* spessore ricavato dal peso del cartiglio: solo se UNO SOLO degli spessori commerciali dà quel peso arrotondato */
      var netta = area, dec = (String(scheda.peso_kg).split('.')[1] || '').length || 2;
      scheda.fori.forEach(function (f) { var d = f.d || 0, k = f.tipo === 'griglia' ? f.nx * f.ny : (f.n || 1); netta -= k * Math.PI * d * d / 4; });
      if (scheda.angoli && scheda.angoli.tipo === 'smusso') netta -= 4 * scheda.angoli.misura * scheda.angoli.misura / 2;
      var STD = [0.8, 1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10, 12, 15, 20, 25, 30, 35, 40, 50];
      var toll = 0.5 * Math.pow(10, -dec) + 0.01 * scheda.peso_kg;
      var buoni = STD.filter(function (sp) { return Math.abs(netta * sp * dens * 1e-6 - scheda.peso_kg) <= toll; });
      if (buoni.length === 1) {
        scheda.spessore = buoni[0];
        dubbi.push('Spessore ' + buoni[0] + ': NON l\'ho letto sul foglio, l\'ho ricavato dal peso del cartiglio (' + scheda.peso_kg + ' kg è l\'unico spessore commerciale che torna). Controllalo sulla vista laterale.');
      } else info.push('Spessore non trovato: dal peso verrebbe circa ' + Math.round(scheda.peso_kg / (netta * dens * 1e-6) * 10) / 10 + ' mm' + (buoni.length ? ' (possibili: ' + buoni.join(', ') + ')' : '') + '.');
    }
    var avanzi = quote.filter(function (q) { return !usati[q.t.i]; });
    if (avanzi.length) dubbi.push('Numeri letti ma non usati: ' + avanzi.map(function (q) { return q.t.t; }).join(', ') + '. Se sono quote del pezzo, va sistemato a mano.');
    scheda.blocchi = blocchi;
    dubbi.unshift('Scheda letta in automatico dalla foto: controlla misure, fori e cartiglio prima del taglio.');
    if (!scheda.nome) scheda.nome = 'Pezzo';
    if (scheda.L && scheda.H) scheda.nome += ' ' + scheda.L + 'x' + scheda.H;
    return { scheda: { scanner: 1, foglio: { titolo: 'Letto dalla foto', commessa: '' }, pezzi: [scheda] }, info: info, rotazione: lettura.giro || 0 };
  }

  var COMP = { componi: componi };
  if (typeof module !== 'undefined' && module.exports) module.exports = COMP; else radice.COMP = COMP;
})(typeof window !== 'undefined' ? window : this);
