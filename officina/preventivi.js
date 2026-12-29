/* Officina · «Preventivi» (rifatta il 09/12/2026 su misura per l'officina).
   Questo file ha TRE parti:
   1) il MOTORE (funzioni pure, tutto in centesimi interi, si prova con Node): calcolo, testi, scrittura del PDF;
   2) la PAGINA «Preventivi» (elenco, preventivo guidato, impostazioni);
   3) il collegamento con index.html (PREV.init).
   COME SI CALCOLA (risposte del titolare, 09/12/2026):
     totale = minuti macchina × €/minuto  +  peso con sfrido × €/kg del materiale  +  lavorazioni a pezzo.
   Il gas è già compreso nel minuto. Fori non a parte. Nessuna IVA, nessuno sconto, nessun minimo, nessuno stato.
   REGOLE: nessun prezzo è scritto qui dentro (solo il valore iniziale di 3 €/minuto, modificabile). Gli €/kg, i dati dell'officina,
   la validità, i tempi di consegna e il pagamento li scrive il titolare nelle Impostazioni: se mancano il pannello lo dice.
   Il cliente vede SOLO il prezzo finale: nel foglio non finiscono minuti, €/kg, pesi, prezzi per pezzo.
   DATI (10/12/2026): i preventivi nuovi e le impostazioni stanno SUL DATABASE (tabelle officina_preventivi con versione = 2 e
   officina_preventivi_impostazioni, colonna dati_v2), così si vedono dal telefono e dal computer. Il salvataggio è in due tempi:
   prima su questo computer (localStorage: veloce e funziona anche senza rete), poi online. Se la rete manca il preventivo resta
   «da caricare» e parte da solo appena torna: niente si perde mai. Il computer tiene sempre una copia.
   I preventivi vecchi (versione = 1) si possono solo guardare: qui dentro non si scrive e non si cancella niente. */
(function (radice) {
'use strict';

/* ============ MOTORE ============ */
var M = {};

/* Legge un numero scritto all'italiana ("1.234,56", "7,85", "7.85"). Vuoto o non valido: null. */
M.num = function (v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? v : null;
  var s = String(v).trim().replace(/\s/g, '').replace(/€/g, '');
  if (!s) return null;
  if (s.indexOf(',') !== -1) s = s.replace(/\./g, '').replace(',', '.');
  else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  if (!/^-?\d*\.?\d+$/.test(s)) return null;
  var n = Number(s);
  return isFinite(n) ? n : null;
};
/* euro → centesimi interi */
M.cent = function (eur) { var n = M.num(eur); if (n == null) return 0; return Math.round(n * 100 + (n >= 0 ? 1e-7 : -1e-7)); };
/* centesimi → "1.234,50 €" */
M.euro = function (c) {
  c = Math.round(Number(c) || 0);
  var neg = c < 0; if (neg) c = -c;
  var i = Math.floor(c / 100), d = c % 100;
  return (neg ? '-' : '') + String(i).replace(/\B(?=(\d{3})+(?!\d))/g, '.') + ',' + (d < 10 ? '0' : '') + d + ' €';
};
/* numero all'italiana con al massimo "dec" decimali (senza zeri inutili) */
M.fmt = function (n, dec) {
  if (n == null || !isFinite(n)) return '';
  var s = Number(n).toFixed(dec == null ? 2 : dec);
  if (s.indexOf('.') !== -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
  var p = s.split('.'), ip = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return p.length > 1 ? ip + ',' + p[1] : ip;
};
M.dataIt = function (iso) { var p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; };
M.fineValidita = function (iso, giorni) {
  var p = String(iso || '').slice(0, 10).split('-').map(Number), g = M.num(giorni);
  if (p.length !== 3 || !p[0] || g == null || g <= 0) return '';
  var dt = new Date(Date.UTC(p[0], p[1] - 1, p[2] + Math.floor(g)));
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
};

/* Materiali: quelli dell'officina (il Corten non esiste). "chiave" = nome usato dal motore dei disegni (pesi e densità). */
M.MATERIALI = [
  { id: 'ferro', nome: 'Ferro', chiave: 'Ferro', dens: 7.85 },
  { id: 'alluminio', nome: 'Alluminio', chiave: 'Alluminio', dens: 2.7 },
  { id: 'zincata', nome: 'Zincata', chiave: 'Zincato', dens: 7.85 },
  { id: 'bugnata', nome: 'Lamiera bugnata', chiave: 'Bugnata', dens: 7.85 },
  { id: 'mandorlato', nome: 'Mandorlato', chiave: 'Mandorlato', dens: 7.85 },
  { id: 'inox', nome: 'Inox', chiave: 'Inox', dens: 7.9 }
];
/* Lavorazioni extra, pagate a pezzo */
M.LAVORAZIONI = ['Piega', 'Saldatura', 'Calandratura', 'Sbavatura', 'Verniciatura', 'Filettatura'];
/* lavorazioni che si pagano a foro: prezzo × fori per pezzo × pezzi */
M.A_FORO = ['Filettatura'];
M.materiale = function (id) { for (var i = 0; i < M.MATERIALI.length; i++) if (M.MATERIALI[i].id === id) return M.MATERIALI[i]; return null; };
/* Capisce quale materiale è dal testo scritto nel disegno (se non è chiaro: vuoto) */
M.trovaMateriale = function (testo) {
  var t = String(testo || '').toLowerCase().trim();
  if (!t) return '';
  var esatto = M.MATERIALI.filter(function (m) { return m.nome.toLowerCase() === t || m.chiave.toLowerCase() === t; })[0];
  if (esatto) return esatto.id;
  var k = [[/inox|aisi|304|316/, 'inox'], [/zinc/, 'zincata'], [/bugnat/, 'bugnata'], [/mandorl|striat/, 'mandorlato'], [/allum|alu|anticorodal/, 'alluminio'], [/ferro|acciaio|s235|s275|s355|fe\s*360/, 'ferro']];
  for (var i = 0; i < k.length; i++) if (k[i][0].test(t)) return k[i][1];
  return '';
};

/* Velocità di taglio in mm/min: materiale → spessore ESATTO (mm) → velocità.
   Velocità da Smart Manager 6.36, schermate del 09/12/2026 (laser 6000 W, alluminio con azoto); per aggiungere un materiale si aggiunge solo qui.
   Gli altri materiali sono vuoti: senza dati NON c'è nessuna stima. Niente interpolazione: lo spessore deve essere in tabella. */
M.VELOCITA_TAGLIO = {
  alluminio: { 1: 25000, 2: 18000, 3: 12000, 4: 10000, 5: 3500, 6: 3000, 8: 2500, 10: 2000, 12: 1500, 15: 750, 20: 350 },
  ferro: {}, zincata: {}, bugnata: {}, mandorlato: {}, inox: {}
};
/* Stima SOLO del taglio: lunghezza di taglio × quantità / velocità × fattore di correzione, arrotondata per eccesso a 0,1 min. */
M.stimaMinuti = function (r, imp) {
  var tab = M.VELOCITA_TAGLIO[r.materiale], sp = M.num(r.sp), lung = M.num(r.lungTaglio), q = M.num(r.qta);
  if (!tab || !(sp > 0) || !(lung > 0) || !(q >= 1)) return null;
  var vel = tab[String(Math.round(sp * 100) / 100)];
  if (!(vel > 0)) return null;
  var f = M.num(imp && imp.fattoreTempo); if (!(f > 0)) f = 1;
  var lungTot = lung * Math.floor(q + 1e-9), min = Math.ceil(lungTot / vel * f * 10 - 1e-9) / 10;
  return { min: min, vel: vel, lungTot: lungTot, fattore: f };
};

/* Impostazioni di partenza: NESSUN prezzo al chilo, nessun dato dell'officina. Solo i 3 € al minuto (modificabili). */
M.impDefault = function () {
  var eur = {}; M.MATERIALI.forEach(function (m) { eur[m.id] = null; });
  return { euroMinuto: 3, fattoreTempo: 1, eurkg: eur, ultimi: {}, validita: null, consegna: '', pagamento: '',
    officina: { nome: '', indirizzo: '', piva: '', telefono: '', email: '', logo: '', logoW: 0, logoH: 0 } };
};
M.impUnisci = function (s) {
  var d = M.impDefault();
  if (!s || typeof s !== 'object') return d;
  if (M.num(s.euroMinuto) != null && M.num(s.euroMinuto) >= 0) d.euroMinuto = M.num(s.euroMinuto);
  else if (s.euroMinuto === null) d.euroMinuto = null;
  var ft = M.num(s.fattoreTempo); if (ft != null && ft > 0) d.fattoreTempo = ft;
  if (s.eurkg && typeof s.eurkg === 'object') Object.keys(d.eurkg).forEach(function (k) { var n = M.num(s.eurkg[k]); d.eurkg[k] = n != null && n >= 0 ? n : null; });
  if (s.ultimi && typeof s.ultimi === 'object') Object.keys(s.ultimi).forEach(function (k) { var n = M.num(s.ultimi[k]); if (n != null && n >= 0 && M.LAVORAZIONI.indexOf(k) !== -1) d.ultimi[k] = n; });
  var v = M.num(s.validita); d.validita = v != null && v > 0 ? Math.floor(v) : null;
  d.consegna = String(s.consegna || ''); d.pagamento = String(s.pagamento || '');
  if (s.officina && typeof s.officina === 'object') Object.keys(d.officina).forEach(function (k) { if (s.officina[k] != null) d.officina[k] = k === 'logoW' || k === 'logoH' ? Number(s.officina[k]) || 0 : String(s.officina[k]); });
  return d;
};

/* Peso al m² (kg) di una lamiera: la STESSA formula del pannello (DIS.pesoAlMq: liscia, zincata, bugnata, mandorlata). */
function pesoMq(mat, sp, env) {
  var f = env && env.pesoAlMq;
  if (typeof f !== 'function') { var g = typeof window !== 'undefined' ? window : globalThis; if (g.DIS && typeof g.DIS.pesoAlMq === 'function') f = g.DIS.pesoAlMq; }
  var dens = mat.dens;
  try { var g2 = typeof window !== 'undefined' ? window : globalThis; if (g2.DIS && g2.DIS.SV_DENSITA && g2.DIS.SV_DENSITA[mat.chiave] > 0) dens = g2.DIS.SV_DENSITA[mat.chiave]; } catch (e) {}
  if (env && env.dens && env.dens[mat.id] > 0) dens = env.dens[mat.id];
  var v = f ? f(mat.nome, sp, dens) : null;
  return v > 0 ? v : sp * dens;
}
function correzionePeso(env) {
  if (env && env.correzione != null) return Number(env.correzione) || 0;
  var g = typeof window !== 'undefined' ? window : globalThis;
  return typeof g.pesoCorrezione === 'function' ? Number(g.pesoCorrezione()) || 0 : 0;
}
/* peso di UN pezzo che occupa area (mm²), con lo stesso modo del pannello */
M.pesoDaArea = function (areaMm2, sp, matId, env) {
  var mat = M.materiale(matId), s = M.num(sp);
  if (!mat || !(s > 0) || !(areaMm2 > 0)) return null;
  return areaMm2 / 1e6 * pesoMq(mat, s, env) * (1 + correzionePeso(env) / 100);
};

/* Calcolo di UNA riga (un pezzo o un gruppo di pezzi uguali).
   Risposta: { ok, mancano:[testi], taglioC, matC, lavC, totC, pesoPezzo, pesoTot, pesoNetto, pesoMano, minuti, kgPrezzo } */
M.calcolaRiga = function (r, imp, env) {
  var man = [], out = { ok: false, mancano: man, taglioC: 0, matC: 0, lavC: 0, totC: 0, pesoPezzo: null, pesoTot: null, pesoNetto: null, pesoMano: false, minuti: null, kgPrezzo: null };
  var qta = M.num(r.qta); qta = qta != null && qta >= 1 ? Math.floor(qta + 1e-9) : null;
  if (qta == null) man.push('scrivi la quantità dei pezzi');
  var min = M.num(r.minuti);
  if (min == null || min < 0) man.push('scrivi i minuti macchina (anche 0 se non c\'è taglio)');
  else {
    out.minuti = min;
    var em = M.num(imp.euroMinuto);
    if (em == null || em < 0) man.push('manca il prezzo al minuto del taglio: scrivilo in Impostazioni preventivi');
    else out.taglioC = Math.round(min * em * 100 + 1e-7);
  }
  /* peso con sfrido: o scritto a mano (kg in tutto), o dal rettangolo che contiene il pezzo */
  var mano = M.num(r.pesoMano), mat = M.materiale(r.materiale), sp = M.num(r.sp), L = M.num(r.L), H = M.num(r.H), pesoTot = null;
  if (mano != null && mano >= 0) { pesoTot = mano; out.pesoMano = true; }
  else {
    if (!mat) man.push('scegli il materiale');
    else if (!(sp > 0) || !(L > 0) || !(H > 0)) man.push('scrivi spessore e misure del pezzo (oppure il peso a mano)');
    else {
      out.pesoPezzo = M.pesoDaArea(L * H, sp, mat.id, env);
      if (qta != null) pesoTot = out.pesoPezzo * qta;
    }
  }
  if (mat && sp > 0 && M.num(r.areaNetta) > 0) out.pesoNetto = M.pesoDaArea(M.num(r.areaNetta), sp, mat.id, env);
  out.pesoTot = pesoTot;
  if (pesoTot != null) {
    if (pesoTot > 0) {
      if (!mat) { if (man.indexOf('scegli il materiale') === -1) man.push('scegli il materiale'); }
      else {
        var kg = M.num((imp.eurkg || {})[mat.id]);
        if (kg == null || kg < 0) man.push('manca il prezzo al chilo di ' + mat.nome.toLowerCase() + ': scrivilo in Impostazioni preventivi');
        else { out.kgPrezzo = kg; out.matC = Math.round(pesoTot * kg * 100 + 1e-7); }
      }
    }
  }
  /* lavorazioni a pezzo */
  (r.lav || []).forEach(function (l) {
    var pr = M.num(l.prezzo);
    var aForo = M.A_FORO.indexOf(l.tipo) !== -1;
    if (pr == null || pr < 0) { man.push(aForo ? 'scrivi il prezzo a foro della lavorazione «' + l.tipo + '»' : 'scrivi il prezzo a pezzo della lavorazione «' + (l.tipo || '') + '»'); return; }
    var fori = 1;
    if (aForo) {
      fori = M.num(l.fori);
      if (fori == null || fori < 1) { man.push('scrivi quanti fori per pezzo ha la «' + l.tipo + '»'); return; }
      fori = Math.floor(fori + 1e-9);
    }
    var q = M.num(l.qta); q = q != null && q >= 0 ? q : qta;
    if (q == null) return;
    out.lavC += Math.round(pr * fori * q * 100 + 1e-7);
  });
  out.totC = out.taglioC + out.matC + out.lavC;
  out.ok = man.length === 0;
  return out;
};
/* Calcolo di tutto il preventivo: il totale esiste solo se TUTTE le righe sono complete */
M.calcola = function (p, imp, env) {
  var righe = [], man = [];
  var lista = (p && p.righe) || [];
  if (!lista.length) man.push('aggiungi almeno un pezzo');
  lista.forEach(function (r, i) {
    var c = M.calcolaRiga(r, imp, env);
    righe.push(c);
    c.mancano.forEach(function (t) { man.push((lista.length > 1 ? 'Pezzo ' + (i + 1) + (r.nome ? ' (' + r.nome + ')' : '') + ': ' : '') + t); });
  });
  var tot = 0; righe.forEach(function (c) { tot += c.totC; });
  return { ok: man.length === 0, mancano: man, righe: righe, totC: man.length === 0 ? tot : null };
};

/* Senza i dati fissi dell'officina (nome, logo, indirizzo, partita IVA, telefono, email) il PDF NON si fa (10/12/2026, richiesta di Alessandro): il cliente deve vedere subito chi ha fatto il preventivo */
M.mancaIntestazione = function (imp) {
  var o = (imp && imp.officina) || {}, m = [];
  if (!String(o.nome || '').trim()) m.push('il nome dell\'officina');
  if (!o.logo) m.push('il logo');
  if (!String(o.indirizzo || '').trim()) m.push('l\'indirizzo');
  if (!String(o.piva || '').trim()) m.push('la partita IVA');
  if (!String(o.telefono || '').trim()) m.push('il telefono');
  if (!String(o.email || '').trim()) m.push('l\'email');
  return m;
};
/* Che cosa manca sul foglio del cliente (validità, consegna e pagamento dipendono dal cliente: avvisano soltanto) */
M.mancanoFoglio = function (p, imp) {
  var o = imp.officina || {}, m = [];
  if (!String(o.nome || '').trim()) m.push('il nome dell\'officina');
  if (!String(o.indirizzo || '').trim()) m.push('l\'indirizzo');
  if (!String(o.piva || '').trim()) m.push('la partita IVA');
  if (!String(o.telefono || '').trim()) m.push('il telefono');
  if (!String(o.email || '').trim()) m.push('l\'email');
  if (!o.logo) m.push('il logo');
  if (!(M.num(M.valida(p, imp)) > 0)) m.push('la validità del prezzo');
  if (!String(M.scelta(p, imp, 'consegna')).trim()) m.push('i tempi di consegna');
  if (!String(M.scelta(p, imp, 'pagamento')).trim()) m.push('la modalità di pagamento');
  return m;
};
/* un campo del preventivo vale se scritto lì; se è vuoto vale quello delle Impostazioni */
M.scelta = function (p, imp, k) { var v = String((p && p[k]) || '').trim(); return v || String(imp[k] || ''); };
M.valida = function (p, imp) { var v = M.num(p && p.validita); return v != null && v > 0 ? v : imp.validita; };

/* Ciò che il CLIENTE vede: nome, foto, materiale, spessore, quantità, lavorazioni (senza prezzi) e SOLO il totale. */
M.foglio = function (p, imp, calc) {
  var o = imp.officina || {};
  var righe = (p.righe || []).map(function (r) {
    var mat = M.materiale(r.materiale), det = [];
    var parti = []; if (mat) parti.push(mat.nome); if (M.num(r.sp) > 0) parti.push('spessore ' + M.fmt(M.num(r.sp), 2) + ' mm');
    if (parti.length) det.push('Materiale: ' + parti.join(', '));
    var q = M.num(r.qta); if (q > 0) det.push('Quantità: ' + M.fmt(Math.floor(q), 0) + (q === 1 ? ' pezzo' : ' pezzi'));
    var tipi = []; (r.lav || []).forEach(function (l) { if (l.tipo && tipi.indexOf(l.tipo) === -1) tipi.push(l.tipo); });
    if (tipi.length) det.push('Lavorazioni: ' + tipi.join(', '));
    return { nome: String(r.nome || '').trim() || 'Pezzo', righe: det, foto: r.foto ? { data: r.foto, w: r.fotoW, h: r.fotoH } : null };
  });
  var cond = [], v = M.valida(p, imp);
  if (v > 0) { var fine = M.fineValidita(p.data, v); cond.push(['Validità del prezzo', M.fmt(v, 0) + (v === 1 ? ' giorno' : ' giorni') + (fine ? ' (fino al ' + M.dataIt(fine) + ')' : '')]); }
  var cs = M.scelta(p, imp, 'consegna').trim(); if (cs) cond.push(['Tempi di consegna', cs]);
  var pg = M.scelta(p, imp, 'pagamento').trim(); if (pg) cond.push(['Modalità di pagamento', pg]);
  return {
    officina: { nome: String(o.nome || ''), righe: [o.indirizzo, o.piva ? 'P. IVA ' + o.piva : '', o.telefono ? 'Tel. ' + o.telefono : '', o.email].filter(function (x) { return String(x || '').trim(); }),
      logo: o.logo ? { data: o.logo, w: o.logoW, h: o.logoH } : null },
    titolo: 'Preventivo n. ' + p.numero, data: M.dataIt(p.data), cliente: String(p.cliente || '').trim(), oggetto: String(p.oggetto || '').trim(),
    righe: righe, totale: calc && calc.ok ? M.euro(calc.totC) : '', condizioni: cond, note: String(p.note || '').trim()
  };
};
/* testi brevi per email e WhatsApp (senza dettagli di prezzo: solo il totale) */
M.testoEmail = function (f) {
  var t = ['Buongiorno' + (f.cliente ? ' ' + f.cliente : '') + ',', '', 'le invio il preventivo n. ' + f.titolo.replace('Preventivo n. ', '') + ' del ' + f.data + (f.oggetto ? ' (' + f.oggetto + ')' : '') + '.', 'Totale: ' + f.totale + '.'];
  f.condizioni.forEach(function (c) { if (c[0] === 'Validità del prezzo') t.push(c[0] + ': ' + c[1] + '.'); });
  t.push('Il preventivo completo è in allegato.', '', 'Cordiali saluti', f.officina.nome || '');
  return t.join('\n').replace(/\n+$/, '');
};
M.testoWhatsapp = function (f) {
  return 'Buongiorno' + (f.cliente ? ' ' + f.cliente : '') + ', ecco il preventivo n. ' + f.titolo.replace('Preventivo n. ', '') + ' del ' + f.data + ': totale ' + f.totale + '.' + (f.officina.nome ? ' ' + f.officina.nome : '');
};
/* numero per wa.me: solo cifre; un cellulare italiano scritto senza prefisso prende 39 */
M.numeroWa = function (t) {
  var s = String(t || '').replace(/[^\d+]/g, '');
  if (!s) return '';
  if (s.indexOf('+') === 0) return s.slice(1).replace(/\D/g, '');
  s = s.replace(/\D/g, '');
  if (s.indexOf('00') === 0) return s.slice(2);
  if (/^3\d{8,9}$/.test(s)) return '39' + s;
  return s;
};

/* ---- scrittura del PDF (A4, font Helvetica, JPEG; niente librerie, niente rete) ---- */
var HW = [278,278,355,556,556,889,667,191,333,333,389,584,278,333,278,278,556,556,556,556,556,556,556,556,556,556,278,278,584,584,584,556,1015,667,667,722,722,667,611,778,722,278,500,667,556,833,722,778,667,778,722,667,611,722,667,944,667,667,611,278,278,278,469,556,333,556,556,500,556,556,278,556,556,222,222,500,222,833,556,556,556,556,333,500,278,556,500,722,500,500,500,334,260,334,584];
var BASE_ACC = { 'à':'a','á':'a','â':'a','ã':'a','ä':'a','å':'a','è':'e','é':'e','ê':'e','ë':'e','ì':'i','í':'i','î':'i','ï':'i','ò':'o','ó':'o','ô':'o','õ':'o','ö':'o','ù':'u','ú':'u','û':'u','ü':'u','À':'A','Á':'A','È':'E','É':'E','Ì':'I','Ò':'O','Ù':'U','ç':'c','Ç':'C','ñ':'n' };
function larghezza(s, size, bold) {
  var w = 0;
  for (var i = 0; i < s.length; i++) {
    var ch = s[i], c = ch.charCodeAt(0);
    if (BASE_ACC[ch]) c = BASE_ACC[ch].charCodeAt(0);
    w += c >= 32 && c <= 126 ? HW[c - 32] : 556;
  }
  return w * size / 1000 * (bold ? 1.08 : 1);
}
var CP1252 = { '€': 0x80, '‚': 0x82, '„': 0x84, '…': 0x85, '‘': 0x91, '’': 0x92, '“': 0x93, '”': 0x94, '•': 0x95, '–': 0x96, '—': 0x97 };
function pdfStr(s) {
  var o = '';
  for (var i = 0; i < s.length; i++) {
    var ch = s[i], c = ch.charCodeAt(0), b;
    if (CP1252[ch] != null) b = CP1252[ch]; else if (c < 256) b = c; else b = 63;
    if (b === 40 || b === 41 || b === 92) o += '\\' + String.fromCharCode(b);
    else if (b < 32 || b === 127) o += ' ';
    else o += String.fromCharCode(b);
  }
  return o;
}
function spezza(s, maxW, size, bold) {
  var out = [];
  String(s).split('\n').forEach(function (par) {
    var parole = par.split(/\s+/).filter(Boolean), riga = '';
    if (!parole.length) { out.push(''); return; }
    parole.forEach(function (w) {
      var prova = riga ? riga + ' ' + w : w;
      if (larghezza(prova, size, bold) <= maxW || !riga) {
        if (larghezza(prova, size, bold) > maxW && !riga) {   /* parola lunghissima: la taglio */
          var k = prova; while (k.length > 1 && larghezza(k, size, bold) > maxW) k = k.slice(0, -1);
          out.push(k); riga = prova.slice(k.length);
        } else riga = prova;
      } else { out.push(riga); riga = w; }
    });
    out.push(riga);
  });
  return out;
}
function b64Bytes(b64) {
  var bin = typeof atob === 'function' ? atob(b64) : Buffer.from(b64, 'base64').toString('binary');
  var u = new Uint8Array(bin.length); for (var i = 0; i < bin.length; i++) u[i] = bin.charCodeAt(i); return u;
}
function jpegDaDataUrl(d) { var m = /^data:image\/jpe?g;base64,(.+)$/.exec(String(d || '')); return m ? b64Bytes(m[1]) : null; }

M.pdf = function (f) {
  var W = 595.28, H = 841.89, MG = 42, CW = W - 2 * MG, BASSO = 64;
  var pagine = [], cur = null, y = 0, imgs = [];
  function nuova() { cur = []; pagine.push(cur); y = MG; }
  function testo(s, x, size, bold, grigio) {
    cur.push((grigio != null ? grigio + ' g ' : '0 g ') + 'BT /F' + (bold ? 2 : 1) + ' ' + size + ' Tf ' + x.toFixed(2) + ' ' + (H - y).toFixed(2) + ' Td (' + pdfStr(s) + ') Tj ET');
  }
  function linea(x1, x2, sp, grigio) { cur.push((grigio != null ? grigio : 0) + ' G ' + sp + ' w ' + x1.toFixed(2) + ' ' + (H - y).toFixed(2) + ' m ' + x2.toFixed(2) + ' ' + (H - y).toFixed(2) + ' l S'); }
  function immagine(img, x, top, maxW, maxH) {
    var bytes = jpegDaDataUrl(img.data); if (!bytes || !(img.w > 0) || !(img.h > 0)) return { w: 0, h: 0 };
    var sc = Math.min(maxW / img.w, maxH / img.h), w = img.w * sc, hh = img.h * sc;
    imgs.push({ bytes: bytes, w: img.w, h: img.h }); var n = imgs.length;
    cur.push('q ' + w.toFixed(2) + ' 0 0 ' + hh.toFixed(2) + ' ' + x.toFixed(2) + ' ' + (H - top - hh).toFixed(2) + ' cm /Im' + n + ' Do Q');
    return { w: w, h: hh };
  }
  nuova();
  /* intestazione: logo + dati dell'officina */
  var xt = MG, altoInt = 0, y0 = y;
  if (f.officina.logo) { var lg = immagine(f.officina.logo, MG, y, 120, 56); if (lg.w) { xt = MG + lg.w + 16; altoInt = lg.h; } }
  var yy = y;
  if (f.officina.nome) { y = yy + 12; testo(f.officina.nome, xt, 14, true); yy += 17; }
  f.officina.righe.forEach(function (t) { spezza(t, W - MG - xt, 10, false).forEach(function (r) { y = yy + 9; testo(r, xt, 10, false, 0.25); yy += 13; }); });
  y = Math.max(yy, y0 + altoInt) + 8; linea(MG, W - MG, 1, 0.6); y += 26;
  testo(f.titolo.toUpperCase(), MG, 18, true); y += 20;
  testo('Data: ' + f.data, MG, 11, false); y += 15;
  if (f.cliente) { spezza('Cliente: ' + f.cliente, CW, 11, false).forEach(function (r) { testo(r, MG, 11, false); y += 15; }); }
  if (f.oggetto) { spezza('Oggetto: ' + f.oggetto, CW, 11, false).forEach(function (r) { testo(r, MG, 11, false); y += 15; }); }
  y += 8;
  /* i pezzi */
  f.righe.forEach(function (r) {
    var BX = 130, BY = 98, conFoto = !!(r.foto && jpegDaDataUrl(r.foto.data)), xt2 = MG + (conFoto ? BX + 16 : 0), larg = W - MG - xt2;
    var righeT = spezza(r.nome, larg, 12, true), alto = righeT.length * 16 + 4 + r.righe.length * 14;
    r.righe.forEach(function (t) { alto += (spezza(t, larg, 10.5, false).length - 1) * 13; });
    var blocco = Math.max(alto, conFoto ? BY : 0) + 14;
    if (y + blocco > H - BASSO) { nuova(); }
    var top = y;
    if (conFoto) immagine(r.foto, MG, top, BX, BY);
    var ty = top + 12;
    righeT.forEach(function (t) { y = ty; testo(t, xt2, 12, true); ty += 16; });
    ty += 2;
    r.righe.forEach(function (t) { spezza(t, larg, 10.5, false).forEach(function (s) { y = ty + 3; testo(s, xt2, 10.5, false, 0.15); ty += 13; }); ty += 1; });
    y = top + blocco; linea(MG, W - MG, 0.5, 0.8); y += 12;
  });
  /* totale */
  if (y + 70 > H - BASSO) nuova();
  y += 6;
  cur.push('0.93 g ' + MG + ' ' + (H - y - 44).toFixed(2) + ' ' + CW.toFixed(2) + ' 44 re f');
  y += 28; testo('TOTALE', MG + 14, 13, true);
  var tw = larghezza(f.totale, 20, true); y += 2; testo(f.totale, W - MG - 14 - tw, 20, true); y += 30;
  /* condizioni e note */
  f.condizioni.forEach(function (c) {
    var righeC = spezza(c[1], CW - 150, 10.5, false), a = Math.max(righeC.length, 1) * 14;
    if (y + a > H - BASSO) nuova();
    y += 11; testo(c[0] + ':', MG, 10.5, true); righeC.forEach(function (t, i) { if (i) y += 14; testo(t, MG + 150, 10.5, false); }); y += 6;
  });
  if (f.note) {
    y += 8;
    spezza(f.note, CW, 10.5, false).forEach(function (t) { if (y + 16 > H - BASSO) nuova(); y += 13; testo(t, MG, 10.5, false, 0.2); y += 1; });
  }
  /* numero di pagina */
  pagine.forEach(function (pg, i) {
    pg.push('0.45 g BT /F1 9 Tf ' + (W / 2 - 30).toFixed(2) + ' 28 Td (' + pdfStr('Pagina ' + (i + 1) + ' di ' + pagine.length) + ') Tj ET');
  });
  /* oggetti */
  var parti = [], pos = 0, offs = [];
  function aggiungi(x) { parti.push(x); pos += typeof x === 'string' ? x.length : x.length; }
  function oggetto(n, corpo) { offs[n] = pos; aggiungi(n + ' 0 obj\n' + corpo + '\nendobj\n'); }
  aggiungi('%PDF-1.4\n%\xE2\xE3\xCF\xD3\n');
  var nImg = imgs.length, primoPag = 5 + nImg, ids = [];
  pagine.forEach(function (_, i) { ids.push(primoPag + i * 2); });
  oggetto(1, '<< /Type /Catalog /Pages 2 0 R >>');
  oggetto(2, '<< /Type /Pages /Kids [' + ids.map(function (i) { return i + ' 0 R'; }).join(' ') + '] /Count ' + pagine.length + ' >>');
  oggetto(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  oggetto(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  imgs.forEach(function (im, i) {
    var n = 5 + i; offs[n] = pos;
    aggiungi(n + ' 0 obj\n<< /Type /XObject /Subtype /Image /Width ' + Math.round(im.w) + ' /Height ' + Math.round(im.h) + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ' + im.bytes.length + ' >>\nstream\n');
    aggiungi(im.bytes); aggiungi('\nendstream\nendobj\n');
  });
  var xo = imgs.map(function (_, i) { return '/Im' + (i + 1) + ' ' + (5 + i) + ' 0 R'; }).join(' ');
  pagine.forEach(function (pg, i) {
    var np = primoPag + i * 2, nc = np + 1, cont = pg.join('\n');
    oggetto(np, '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> /XObject << ' + xo + ' >> >> /Contents ' + nc + ' 0 R >>');
    oggetto(nc, '<< /Length ' + cont.length + ' >>\nstream\n' + cont + '\nendstream');
  });
  var tot = primoPag + pagine.length * 2, xref = pos;
  var x = 'xref\n0 ' + tot + '\n0000000000 65535 f \n';
  for (var k = 1; k < tot; k++) x += String(offs[k]).padStart(10, '0') + ' 00000 n \n';
  aggiungi(x + 'trailer\n<< /Size ' + tot + ' /Root 1 0 R /Info << /Title (' + pdfStr(f.titolo) + ') /Producer (Officina) >> >>\nstartxref\n' + xref + '\n%%EOF\n');
  var out = new Uint8Array(pos), o = 0;
  parti.forEach(function (p) { if (typeof p === 'string') { for (var i = 0; i < p.length; i++) out[o++] = p.charCodeAt(i) & 255; } else { out.set(p, o); o += p.length; } });
  return out;
};

/* ============ PAGINA ============ */
if (typeof document === 'undefined') { radice.PREV_MOTORE = M; if (typeof module !== 'undefined' && module.exports) module.exports = M; return; }

var C = null;
var h = null;
var K_IMP = 'officina_prev2_imp', K_IDX = 'officina_prev2_idx', K_P = 'officina_prev2_p_';
var K_IMPM = 'officina_prev2_imp_meta', K_DEL = 'officina_prev2_da_cancellare';
var MAX_PREV = 1300000, MAX_IMP = 270000;   /* limiti della tabella (1.500.000 e 300.000 byte), con un po' di margine */
var P = { tab: 'lista', imp: null, idx: null, cur: null, root: null, salvaT: null, impT: null, statoEl: null, impStatoEl: null, dyn: [], calc: null,
  vecchi: null, vecchiErr: '', vecchiCarica: false, vecchio: null, cerca: '', lista: [], ultimoLink: '', mantieni: false, esito: '', esitoEl: null,
  sincBusy: false, sincDiNuovo: false, sincErr: '', sincT: null, sincPausa: 30000, sincInfoEl: null };
var MEM = {};
function lsGet(k) { try { return localStorage.getItem(k); } catch (e) { return Object.prototype.hasOwnProperty.call(MEM, k) ? MEM[k] : null; } }
function lsSet(k, v) {
  try { localStorage.setItem(k, v); return true; }
  catch (e) { if (e && (e.name === 'QuotaExceededError' || e.code === 22 || e.code === 1014)) return false; MEM[k] = v; return true; }
}
function lsDel(k) { try { localStorage.removeItem(k); } catch (e) { delete MEM[k]; } }
function leggiJson(k, dflt) { try { var t = lsGet(k); return t ? JSON.parse(t) : dflt; } catch (e) { return dflt; } }
function nid() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3); }
/* identificativo per il database (uuid): quelli nuovi nascono già così, i preventivi fatti prima di oggi con l'id corto lo ricevono al primo invio */
function uuid() {
  try { if (typeof crypto !== 'undefined' && crypto.randomUUID) return crypto.randomUUID(); } catch (e) {}
  var b = new Uint8Array(16);
  try { crypto.getRandomValues(b); } catch (e) { for (var i = 0; i < 16; i++) b[i] = Math.floor(Math.random() * 256); }
  b[6] = (b[6] & 0x0f) | 0x40; b[8] = (b[8] & 0x3f) | 0x80;
  var x = Array.prototype.map.call(b, function (n) { return (n < 16 ? '0' : '') + n.toString(16); }).join('');
  return x.slice(0, 8) + '-' + x.slice(8, 12) + '-' + x.slice(12, 16) + '-' + x.slice(16, 20) + '-' + x.slice(20);
}
function eUuid(s) { return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(s || '')); }
function numeroDa(anno, prog) { return anno + '/' + String(prog).padStart(3, '0'); }
function oggiIso() { var n = new Date(); return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0'); }
function numIn(v) { return v == null ? '' : String(v).replace('.', ','); }
function sb() { return C.getSb(); }

/* ---- dati su questo computer ---- */
function caricaImp() { if (!P.imp) P.imp = M.impUnisci(leggiJson(K_IMP, null)); return P.imp; }
function salvaImpSubito() {
  clearTimeout(P.impT); P.impT = null;
  var ok = lsSet(K_IMP, JSON.stringify(P.imp));
  if (ok) lsSet(K_IMPM, JSON.stringify({ agg: new Date().toISOString(), da: true }));
  if (P.impStatoEl) P.impStatoEl.textContent = ok ? 'Salvato ✓' + (sbOk() ? ' · lo carico online…' : ' · solo su questo computer per ora') : 'Non riesco a salvare: la memoria del computer è piena (togli il logo o qualche foto).';
  if (!ok) C.showError('Impostazioni non salvate: la memoria del computer è piena.');
  else sincronizza();
  return ok;
}
function impPianifica() { if (P.impStatoEl) P.impStatoEl.textContent = 'Salvo…'; clearTimeout(P.impT); P.impT = setTimeout(salvaImpSubito, 500); }
function caricaIdx() {
  if (P.idx) return P.idx;
  var a = leggiJson(K_IDX, []); P.idx = Array.isArray(a) ? a : [];
  /* le voci fatte prima di oggi non hanno «sync»: non sono mai state mandate online, quindi sono «da caricare» */
  P.idx.forEach(function (x) { if (x.sync !== 'ok') x.sync = 'da'; });
  ordinaIdx(); return P.idx;
}
function ordinaIdx() {
  P.idx.sort(function (a, b) { return (b.anno || 0) - (a.anno || 0) || (b.prog || 0) - (a.prog || 0); });
  P.lista = P.idx.map(function (x) { return { id: x.id, numero: x.numero, cliente_nome: x.cliente, titolo: x.oggetto, data: x.data, totale_cent: x.totale_cent }; });
}
/* sync: 'da' = salvato qui ma non ancora online · 'ok' = online uguale a qui. agg = quando è stato cambiato l'ultima volta. */
function voceIdx(p, calc, sync) {
  return { id: p.id, numero: p.numero, anno: p.anno, prog: p.prog, data: p.data, cliente: p.cliente || '', oggetto: p.oggetto || '', totale_cent: calc && calc.ok ? calc.totC : null,
    sync: sync || 'da', agg: p.aggiornato || '' };
}
function salvaPrevSubito() {
  var p = P.cur; if (!p) return true;
  clearTimeout(P.salvaT); P.salvaT = null;
  p.aggiornato = new Date().toISOString();
  var calc = M.calcola(p, caricaImp(), envPeso());
  var ok = lsSet(K_P + p.id, JSON.stringify(p));
  if (ok) {
    caricaIdx();
    var v = voceIdx(p, calc, 'da'), i = P.idx.map(function (x) { return x.id; }).indexOf(p.id);
    if (i === -1) P.idx.push(v); else P.idx[i] = v;
    ordinaIdx(); ok = lsSet(K_IDX, JSON.stringify(P.idx));
  }
  if (P.statoEl) P.statoEl.textContent = ok ? testoStato() : 'NON salvato: la memoria del computer è piena. Togli qualche foto o cancella preventivi vecchi.';
  if (!ok) C.showError('Preventivo non salvato: la memoria del computer è piena.');
  else sincronizza();
  return ok;
}
function pianifica() { if (P.statoEl) P.statoEl.textContent = 'Salvo…'; clearTimeout(P.salvaT); P.salvaT = setTimeout(salvaPrevSubito, 500); }
function sistemaPrev(p) {
  if (!p || typeof p !== 'object') return null;
  if (!Array.isArray(p.righe)) p.righe = [];
  p.righe.forEach(function (r) { if (!r.id) r.id = nid(); if (!Array.isArray(r.lav)) r.lav = []; r.lav.forEach(function (l) { if (!l.id) l.id = nid(); }); });
  return p;
}
function leggiPrev(id) { return sistemaPrev(leggiJson(K_P + id, null)); }
/* Testo sotto il titolo del preventivo: dice sempre se è anche online (comincia sempre con «Salvato») */
function testoStato() {
  var e = P.cur ? P.idx.filter(function (x) { return x.id === P.cur.id; })[0] : null;
  if (!e || e.sync === 'ok') return 'Salvato ✓' + (e ? ' · anche online' : '');
  if (P.sincBusy) return 'Salvato ✓ · lo carico online…';
  if (!sbOk()) return 'Salvato su questo computer ✓ · non ancora online (manca il collegamento): parte da solo appena torna';
  return 'Salvato su questo computer ✓ · NON ancora online' + (P.sincErr ? ' (' + P.sincErr + ')' : '') + ': riprovo da solo';
}
function envPeso() { return null; }

/* ---- preventivi vecchi (database): SOLO lettura ---- */
async function caricaVecchi() {
  if (P.vecchiCarica || P.vecchi || P.vecchiProvato) return;
  P.vecchiCarica = true; P.vecchiProvato = true;
  try {
    var s = sb(); if (!s) throw new Error('senza collegamento');
    var r = await s.from('officina_preventivi').select('id,numero,anno,progressivo,data,cliente_nome,titolo,imponibile_cent,iva_cent,totale_cent,con_iva:dati->>conIva')
      .eq('versione', 1).order('anno', { ascending: false }).order('progressivo', { ascending: false }).limit(300);
    if (r.error) throw r.error;
    P.vecchi = r.data || []; P.vecchiErr = '';
  } catch (e) { P.vecchiErr = 'Non riesco a leggere i preventivi fatti prima. ' + (C.errText ? C.errText(e) : ''); }
  P.vecchiCarica = false;
  if (P.root && P.tab === 'lista') ridisegna();
}

/* ---- online: preventivi nuovi e impostazioni (versione 2) ----
   Il database è la copia «di tutti i dispositivi»; questo computer tiene sempre la sua copia. Regole:
   · si salva prima qui, poi online; se l'invio fallisce il preventivo resta «da caricare» e si riprova da solo
   · mai si perde niente: un preventivo che qui c'è e online no viene (ri)mandato, mai cancellato
   · si cancella online solo con «Cancella» premuto da te, e solo righe con versione = 2 (i vecchi non si toccano mai)
   · se lo stesso preventivo è cambiato su due dispositivi, vale l'ultimo che salva */
function sbOk() { try { return C && C.getSb ? C.getSb() : null; } catch (e) { return null; } }
function msgErr(e) { var t = ''; try { t = C && C.errText ? C.errText(e) : (e && e.message) || ''; } catch (x) { t = (e && e.message) || ''; } return String(t || 'errore').slice(0, 140); }
function ioPrev(x) { return P.idx.filter(function (y) { return y.id === x; })[0]; }
function salvaIdx() { ordinaIdx(); return lsSet(K_IDX, JSON.stringify(P.idx)); }

async function maxProgDb(s, anno) {
  var r = await s.from('officina_preventivi').select('progressivo').eq('anno', anno).order('progressivo', { ascending: false }).limit(1);
  if (r.error) throw r.error;
  return r.data && r.data[0] ? Number(r.data[0].progressivo) || 0 : 0;
}
/* i preventivi fatti prima di oggi hanno un id corto: per il database serve un uuid, lo ricevono qui (una volta sola) */
function migraId(p) {
  if (eUuid(p.id)) return p.id;
  var vecchio = p.id, nuovo = uuid();
  if (P.cur && P.cur.id === vecchio) P.cur.id = nuovo;
  p.id = nuovo;
  lsSet(K_P + nuovo, JSON.stringify(p)); lsDel(K_P + vecchio);
  caricaIdx(); P.idx.forEach(function (x) { if (x.id === vecchio) x.id = nuovo; }); salvaIdx();
  return nuovo;
}
function rigaDb(p, calc) {
  var tot = calc && calc.ok ? Math.round(calc.totC) : 0;
  return { id: p.id, anno: p.anno, progressivo: p.prog, data: /^\d{4}-\d{2}-\d{2}$/.test(String(p.data || '')) ? p.data : oggiIso(), stato: 'bozza',
    cliente_nome: String(p.cliente || '').slice(0, 200), titolo: String(p.oggetto || '').slice(0, 200),
    imponibile_cent: tot, iva_cent: 0, totale_cent: tot, completo: !!(calc && calc.ok), versione: 2, dati_v2: p, aggiornato_il: p.aggiornato };
}
/* due dispositivi hanno preso lo stesso numero: questo (mai arrivato online) ne prende il primo libero */
async function rinumera(s, p) {
  var db = await maxProgDb(s, p.anno), loc = 0, vecchio = p.numero;
  P.idx.forEach(function (x) { if (x.anno === p.anno && x.id !== p.id && x.prog > loc) loc = x.prog; });
  p.prog = Math.max(db, loc) + 1; p.numero = numeroDa(p.anno, p.prog);
  lsSet(K_P + p.id, JSON.stringify(p));
  var e = ioPrev(p.id); if (e) { e.prog = p.prog; e.numero = p.numero; salvaIdx(); }
  if (P.cur && P.cur.id === p.id) {
    P.cur.prog = p.prog; P.cur.numero = p.numero;
    try { var t = document.querySelector('[data-testid="prev-titolo"]'); if (t) t.textContent = 'Preventivo ' + p.numero + ' · ' + M.dataIt(p.data); } catch (x) {}
  }
  C.showSaved('Il numero ' + vecchio + ' era già stato preso da un altro dispositivo: questo preventivo ora è il ' + p.numero);
}
async function inviaPrev(s, id) {
  var p = leggiPrev(id);
  if (!p) { var q = P.idx.filter(function (x) { return x.id !== id; }); if (q.length !== P.idx.length) { P.idx = q; salvaIdx(); } return; }   /* voce senza contenuto: niente da mandare */
  if (!p.aggiornato) p.aggiornato = p.creato || new Date().toISOString();
  id = migraId(p);
  var agg0 = p.aggiornato, calc = M.calcola(p, caricaImp(), envPeso());
  if (!(p.anno >= 2000 && p.anno <= 2999) || !(p.prog >= 1 && p.prog <= 99999)) throw new Error('numero del preventivo non valido');
  if (JSON.stringify(p).length > MAX_PREV) { var ep = new Error('troppo pesante'); ep.pesante = true; ep.numero = p.numero; throw ep; }
  var riga = rigaDb(p, calc);
  var r = await s.from('officina_preventivi').upsert(riga, { onConflict: 'id' });
  if (r.error && String(r.error.code) === '23505') { await rinumera(s, p); riga = rigaDb(p, calc); r = await s.from('officina_preventivi').upsert(riga, { onConflict: 'id' }); }
  if (r.error) throw r.error;
  var e = ioPrev(p.id);
  /* le voci fatte prima di oggi non hanno «agg»: valgono come «non cambiate mentre caricavo» */
  if (e && (e.agg || agg0) === agg0) { e.sync = 'ok'; e.agg = agg0; salvaIdx(); }
}
async function leggiRemoti(s) {
  var r = await s.from('officina_preventivi').select('id,anno,progressivo,data,cliente_nome,titolo,totale_cent,completo,aggiornato_il')
    .eq('versione', 2).order('anno', { ascending: false }).order('progressivo', { ascending: false }).limit(500);
  if (r.error) throw r.error;
  return r.data || [];
}
function unisciRemoti(righe) {
  caricaIdx();
  var del = leggiJson(K_DEL, []); if (!Array.isArray(del)) del = [];
  var cambiato = false, online = {};
  righe.forEach(function (x) {
    online[x.id] = true;
    if (del.indexOf(x.id) !== -1) return;   /* cancellato qui, la cancellazione online è in coda */
    var v = { id: x.id, numero: numeroDa(x.anno, x.progressivo), anno: x.anno, prog: x.progressivo, data: x.data, cliente: x.cliente_nome || '', oggetto: x.titolo || '',
      totale_cent: x.completo ? Number(x.totale_cent) : null, sync: 'ok', agg: x.aggiornato_il || '' };
    var e = ioPrev(x.id);
    if (!e) { P.idx.push(v); cambiato = true; }
    else if (e.sync === 'ok' && Date.parse(x.aggiornato_il) > Date.parse(e.agg || 0)) { P.idx[P.idx.indexOf(e)] = v; lsDel(K_P + x.id); cambiato = true; }   /* cambiato altrove: la copia di qui è vecchia, si riscarica quando serve */
  });
  /* in elenco come «già online» ma online non c'è (cancellato da un altro dispositivo o mai arrivato): non si perde, si rimanda */
  P.idx.forEach(function (e) { if (e.sync === 'ok' && !online[e.id] && lsGet(K_P + e.id) != null) { e.sync = 'da'; cambiato = true; } });
  P.idx = P.idx.filter(function (e) { return e.sync !== 'ok' || online[e.id] || lsGet(K_P + e.id) != null; });
  if (cambiato) salvaIdx(); else ordinaIdx();
}
async function sincCancellazioni(s) {
  var del = leggiJson(K_DEL, []); if (!Array.isArray(del)) return;
  for (var i = 0; i < del.length; i++) {
    var r = await s.from('officina_preventivi').delete().eq('id', del[i]).eq('versione', 2);
    if (r.error) throw r.error;
    lsSet(K_DEL, JSON.stringify((leggiJson(K_DEL, []) || []).filter(function (x) { return x !== del[i]; })));
  }
}
async function sincImp(s) {
  var m = leggiJson(K_IMPM, null) || {}, haLocale = lsGet(K_IMP) != null;
  var r = await s.from('officina_preventivi_impostazioni').select('dati_v2,aggiornato_il').maybeSingle();
  if (r.error) throw r.error;
  var rem = r.data && r.data.dati_v2 && typeof r.data.dati_v2 === 'object' && Object.keys(r.data.dati_v2).length ? r.data : null;
  var libero = P.tab !== 'imp' && !P.impT;   /* non si cambiano le impostazioni sotto le mani di chi le sta scrivendo */
  if (rem && libero && (!haLocale || (!m.da && m.agg && Date.parse(rem.aggiornato_il) > Date.parse(m.agg)))) {
    P.imp = M.impUnisci(rem.dati_v2); lsSet(K_IMP, JSON.stringify(P.imp)); lsSet(K_IMPM, JSON.stringify({ agg: rem.aggiornato_il, da: false }));
    return;
  }
  if (haLocale && (m.da || !rem || !m.agg)) {
    var I = caricaImp();
    if (JSON.stringify(I).length > MAX_IMP) { P.sincErr = 'le impostazioni sono troppo pesanti (il logo): usane uno più piccolo'; return; }
    var ora = new Date().toISOString();
    var w = await s.from('officina_preventivi_impostazioni').upsert({ dati_v2: I, aggiornato_il: ora }, { onConflict: 'user_id' });
    if (w.error) throw w.error;
    var m2 = leggiJson(K_IMPM, null) || {};
    if (!m2.agg || m2.agg === m.agg) lsSet(K_IMPM, JSON.stringify({ agg: ora, da: false }));
  }
}
async function sincPrev(s) {
  unisciRemoti(await leggiRemoti(s));
  var da = P.idx.filter(function (x) { return x.sync !== 'ok'; }).map(function (x) { return x.id; });
  for (var i = 0; i < da.length; i++) {
    try { await inviaPrev(s, da[i]); }
    catch (e) { if (e && e.pesante) P.sincErr = 'il preventivo ' + (e.numero || '') + ' è troppo pesante (le foto): togline qualcuna'; else throw e; }
  }
}
/* UNA sola sincronizzazione alla volta; se arriva un altro salvataggio mentre gira, dopo si rifà il giro */
async function sincronizza() {
  if (P.sincBusy) { P.sincDiNuovo = true; return; }
  var s = sbOk();
  if (!s) { aggiornaInfo(); return; }
  P.sincBusy = true; P.sincErr = ''; aggiornaInfo();
  try {
    do { P.sincDiNuovo = false; await sincCancellazioni(s); await sincImp(s); await sincPrev(s); } while (P.sincDiNuovo);
    P.sincPausa = 30000; clearTimeout(P.sincT); P.sincT = null;
  } catch (e) { P.sincErr = msgErr(e); riprovaTra(); }
  P.sincBusy = false; aggiornaInfo();
  if (P.disegnaLista && P.tab === 'lista') { try { P.disegnaLista(); } catch (e) {} }
}
function riprovaTra() {
  clearTimeout(P.sincT);
  P.sincT = setTimeout(function () { P.sincT = null; sincronizza(); }, P.sincPausa);
  P.sincPausa = Math.min(P.sincPausa * 2, 300000);
}
function daCaricare() { return (P.idx || []).filter(function (x) { return x.sync !== 'ok'; }).length; }
function aggiornaInfo() {
  var n = daCaricare();
  if (P.sincInfoEl) {
    P.sincInfoEl.hidden = !(n || P.sincErr);
    P.sincInfoEl.textContent = !(n || P.sincErr) ? '' : P.sincBusy ? 'Carico online i preventivi…'
      : (n ? n + (n === 1 ? ' preventivo è solo su questo computer: ' : ' preventivi sono solo su questo computer: ') : '') + (sbOk() ? 'non sono ancora online' + (P.sincErr ? ' (' + P.sincErr + ')' : '') + ', riprovo da solo.' : 'manca il collegamento, partono da soli appena torna.');
  }
  if (P.statoEl && P.cur && P.tab === 'prev' && !P.salvaT) P.statoEl.textContent = testoStato();
  if (P.impStatoEl && P.tab === 'imp' && !P.impT && lsGet(K_IMP) != null) {
    var mm = leggiJson(K_IMPM, null) || {};
    P.impStatoEl.textContent = mm.da ? (P.sincBusy ? 'Salvato ✓ · lo carico online…' : 'Salvato su questo computer ✓ · non ancora online') : 'Salvato ✓ · anche online';
  }
}
/* apre un preventivo che è solo online (fatto da un altro dispositivo): lo scarica e ne tiene una copia qui */
async function scaricaPrev(id) {
  var s = sbOk(); if (!s) throw new Error('manca il collegamento');
  var r = await s.from('officina_preventivi').select('id,anno,progressivo,data,cliente_nome,titolo,dati_v2,aggiornato_il').eq('id', id).eq('versione', 2).maybeSingle();
  if (r.error) throw r.error;
  var x = r.data; if (!x) return null;
  var d = x.dati_v2 && typeof x.dati_v2 === 'object' ? x.dati_v2 : {};
  var p = Object.assign({ cliente: x.cliente_nome || '', clienteTel: '', clienteEmail: '', oggetto: x.titolo || '', righe: [], validita: null, consegna: '', pagamento: '', note: '', creato: x.aggiornato_il }, d);
  p.id = x.id; p.anno = x.anno; p.prog = x.progressivo; p.data = x.data; p.numero = numeroDa(x.anno, x.progressivo); p.aggiornato = x.aggiornato_il;
  sistemaPrev(p);
  lsSet(K_P + p.id, JSON.stringify(p));
  caricaIdx(); var e = ioPrev(p.id); if (e) { e.sync = 'ok'; e.agg = x.aggiornato_il; salvaIdx(); }
  return p;
}

/* ---- elementi base ---- */
var CSS = [
  '.pv{max-width:1100px;margin:0 auto;font-size:18px;text-align:left}',
  '.pv h2{font-size:24px;margin:0 0 6px}.pv h3{font-size:20px;margin:0 0 6px}.pv p{margin:0 0 8px}',
  '.pv-card{background:var(--card-solid,var(--card));border:1px solid var(--card-edge,var(--line));border-radius:18px;padding:16px;margin:0 0 16px;min-width:0}',
  '.pv-aiuto{font-size:16px;color:var(--muted);margin:4px 0 0}',
  '.pv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px 12px;margin:0 0 8px}',
  '.pv-grid.largo{grid-template-columns:repeat(auto-fit,minmax(250px,1fr))}',
  '.pv-f{display:block;min-width:0}.pv-et{display:block;font-weight:600;font-size:16px;margin:0 0 4px}',
  '.pv-f input,.pv-f select,.pv-f textarea{width:100%;min-height:50px;font-size:19px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--text);box-sizing:border-box;font-family:inherit}',
  '.pv-f textarea{min-height:90px;resize:vertical}.pv-f input.pv-err{border-color:var(--red);border-width:2px}',
  '.pv-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}',
  '.pv-tabs .btn[aria-pressed="true"]{background:var(--primary);color:var(--on-primary);border-color:var(--primary);font-weight:700}',
  '.pv-azioni{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0}.pv-azioni .btn{min-height:54px;font-size:18px}',
  '.pv-riga-lista{display:flex;gap:10px;align-items:center;justify-content:space-between;width:100%;text-align:left;min-height:64px;padding:10px 14px;margin:0 0 8px;border:1px solid var(--line);border-radius:14px;background:var(--field);color:var(--text);font-size:17px;cursor:pointer;font-family:inherit;box-sizing:border-box}',
  '.pv-riga-lista>span{min-width:0;overflow-wrap:anywhere}.pv-riga-lista b{font-size:19px}.pv-sub{font-size:16px;color:var(--muted)}',
  '.pv-tot{font-size:36px;font-weight:800;margin:4px 0;overflow-wrap:anywhere}',
  '.pv-manca{color:var(--red-text);font-weight:700;font-size:17px;margin:2px 0}',
  '.pv-avv{background:var(--amber-bg);color:var(--amber);border-radius:12px;padding:10px 12px;font-weight:600;margin:0 0 10px;font-size:17px}',
  '.pv-avv ul{margin:4px 0 6px;padding-left:20px}',
  '.pv-ok{background:var(--ok-bg);color:var(--ok);border-radius:12px;padding:10px 12px;font-weight:600;margin:0 0 10px}',
  '.pv-calcolo{background:var(--primary-soft);border-radius:12px;padding:10px 12px;margin:8px 0 0;font-size:17px}.pv-calcolo p{margin:0 0 3px}',
  '.pv-solo{display:inline-block;font-size:14px;font-weight:700;letter-spacing:.03em;text-transform:uppercase;color:var(--muted);margin:0 0 4px}',
  '.pv-foto{display:flex;gap:12px;align-items:center;flex-wrap:wrap;margin:0 0 10px}.pv-foto img{max-width:150px;max-height:110px;border-radius:10px;border:1px solid var(--line);object-fit:contain;background:#fff}',
  '.pv-lav{display:grid;grid-template-columns:minmax(0,1.3fr) minmax(0,1fr) minmax(0,.8fr) 52px;gap:8px;align-items:end;margin:0 0 8px}',
  '.pv-x{min-height:50px;min-width:50px}',
  '.pv-doc{background:#fff;color:#111;border:1px solid var(--line);border-radius:10px;padding:16px;font-size:16px;overflow-wrap:anywhere}.pv-doc h4{margin:0 0 4px;font-size:18px}.pv-doc p{margin:0 0 4px}',
  '.pv-doc .t{font-size:24px;font-weight:800;text-align:right}.pv-doc img{max-width:120px;max-height:90px;object-fit:contain;float:left;margin:0 12px 6px 0}.pv-doc hr{border:0;border-top:1px solid #bbb;margin:10px 0;clear:both}',
  '.pv-stato{font-size:16px;color:var(--muted)}',
  '.pv details>summary{cursor:pointer;font-weight:700;font-size:19px;min-height:50px;display:flex;align-items:center}',
  /* schermo largo: modulo a sinistra, anteprima piccola e sempre in vista a destra; sotto i 1280 px resta solo quella in fondo (punto 4) */
  '.pv-ed-lato{display:none}',
  '@media (min-width:1280px){.pv{max-width:1240px}.pv-ed{display:grid;grid-template-columns:minmax(0,3fr) minmax(320px,2fr);gap:20px;align-items:start}.pv-ed-form{min-width:0}.pv-ed-lato{display:block;position:sticky;top:76px;max-height:calc(100vh - 96px);overflow:auto}.pv-ante-fondo{display:none}.pv-ed-lato .pv-doc{font-size:14px;padding:12px}.pv-ed-lato .pv-doc h4{font-size:16px}.pv-ed-lato .pv-doc .t{font-size:18px}.pv-ed-lato .pv-doc img{max-width:90px;max-height:64px}}',
  '@media (max-width:520px){.pv{font-size:18px}.pv-grid{grid-template-columns:1fr 1fr}.pv-f:has(select),.pv-f.pieno{grid-column:1/-1}.pv-grid.largo{grid-template-columns:1fr}.pv-lav{grid-template-columns:1fr 1fr}.pv-lav .pv-x{grid-column:1/-1}.pv-azioni .btn{flex:1 1 100%}.pv-tot{font-size:32px}}'
].join('\n');
function iniettaStile() { if (document.getElementById('pv-css')) return; var s = document.createElement('style'); s.id = 'pv-css'; s.textContent = CSS; document.head.append(s); }
function lab(et, ctrl, aiuto, cls) { return h('label', { class: 'pv-f' + (cls ? ' ' + cls : '') }, [h('span', { class: 'pv-et', text: et }), ctrl, aiuto ? h('span', { class: 'pv-aiuto', text: aiuto }) : null]); }
function inNum(v, on, o) {
  o = o || {};
  var i = h('input', { type: 'text', inputmode: o.int ? 'numeric' : 'decimal', autocomplete: 'off', maxlength: '14', placeholder: o.ph || '', value: numIn(v), testid: o.tid || null, 'aria-label': o.al || null });
  i.addEventListener('input', function () { var n = M.num(i.value), t = i.value.trim(); i.classList.toggle('pv-err', !!t && n == null); on(t ? n : null, i.value); });
  return i;
}
function inTxt(v, on, o) {
  o = o || {};
  var i = h('input', { type: o.tipo || 'text', autocomplete: 'off', maxlength: String(o.max || 200), placeholder: o.ph || '', value: v || '', testid: o.tid || null, list: o.lista || null, inputmode: o.modo || null, 'aria-label': o.al || null });
  i.addEventListener('input', function () { on(i.value); });
  return i;
}
function inArea(v, on, o) {
  o = o || {};
  var i = h('textarea', { maxlength: String(o.max || 1000), placeholder: o.ph || '', testid: o.tid || null, 'aria-label': o.al || null });
  i.value = v || ''; i.addEventListener('input', function () { on(i.value); }); return i;
}
function inSel(opz, val, on, o) {
  o = o || {};
  var s = h('select', { testid: o.tid || null, 'aria-label': o.al || null });
  opz.forEach(function (x) { s.append(h('option', { value: x.v, text: x.t })); });
  s.value = val == null ? '' : String(val);
  s.addEventListener('change', function () { on(s.value); }); return s;
}
function btn(testo, fn, cls, tid, extra) { return h('button', Object.assign({ class: 'btn' + (cls ? ' ' + cls : ''), text: testo, testid: tid || null, onclick: fn }, extra || {})); }
function card(titolo, aiuto, kids, tid) { return h('section', { class: 'pv-card', testid: tid || null }, [titolo ? h('h3', { text: titolo }) : null, aiuto ? h('p', { class: 'pv-aiuto', text: aiuto }) : null].concat(kids)); }
function conserva(fn) { var y = window.scrollY; fn(); try { window.scrollTo(0, y); } catch (e) {} }
function kgTxt(kg) { return kg == null ? '' : M.fmt(kg, kg < 10 ? 3 : 2) + ' kg'; }

/* riduce una foto (o il logo) in JPEG leggero: si tiene solo il JPEG e le sue misure */
async function riduciImg(file, lato, qualita) {
  var src, w, hh, bmp = null, urlTmp = null;
  try { bmp = await createImageBitmap(file, { imageOrientation: 'from-image' }); } catch (e) { bmp = null; }
  if (bmp) { src = bmp; w = bmp.width; hh = bmp.height; }
  else {
    urlTmp = URL.createObjectURL(file);
    src = await new Promise(function (ok, ko) { var im = new Image(); im.onload = function () { ok(im); }; im.onerror = function () { ko(new Error('foto non leggibile')); }; im.src = urlTmp; });
    w = src.naturalWidth; hh = src.naturalHeight;
  }
  var sc = Math.min(1, lato / Math.max(w, hh)), cv = document.createElement('canvas');
  cv.width = Math.max(1, Math.round(w * sc)); cv.height = Math.max(1, Math.round(hh * sc));
  var cx = cv.getContext('2d'); cx.fillStyle = '#fff'; cx.fillRect(0, 0, cv.width, cv.height); cx.drawImage(src, 0, 0, cv.width, cv.height);
  if (bmp && bmp.close) bmp.close(); if (urlTmp) URL.revokeObjectURL(urlTmp);
  return { data: cv.toDataURL('image/jpeg', qualita), w: cv.width, h: cv.height };
}

/* ============ Pagina ============ */
function view() {
  iniettaStile(); caricaImp(); caricaIdx();
  if (!P.mantieni) { P.tab = 'lista'; P.cur = null; }
  P.mantieni = false;
  var root = h('div', { class: 'pv', testid: 'preventivi' });
  P.root = root; ridisegna();
  sincronizza();   /* ogni volta che si apre «Preventivi»: carica quelli da caricare e scarica quelli fatti da altri dispositivi */
  return root;
}
function ridisegna() {
  var root = P.root; if (!root) return;
  var kids;
  if (P.tab === 'prev' && P.cur) kids = disEditor();
  else if (P.tab === 'imp') kids = disImp();
  else if (P.tab === 'vecchio' && P.vecchio) kids = disVecchio();
  else kids = disLista();
  root.replaceChildren.apply(root, kids);
}
function schede() {
  return h('div', { class: 'pv-tabs', role: 'group', 'aria-label': 'Preventivi' }, [
    h('button', { class: 'btn', text: 'Preventivi', testid: 'prev-tab-lista', 'aria-pressed': P.tab !== 'imp' ? 'true' : 'false', onclick: function () { vaiA('lista'); } }),
    h('button', { class: 'btn', text: 'Impostazioni preventivi', testid: 'prev-tab-imp', 'aria-pressed': P.tab === 'imp' ? 'true' : 'false', onclick: function () { vaiA('imp'); } })
  ]);
}
function vaiA(tab) {
  if (P.cur) salvaPrevSubito();
  if (P.tab === 'imp') salvaImpSubito();
  if (tab === 'lista') { P.cur = null; P.vecchio = null; }
  P.tab = tab; ridisegna(); window.scrollTo(0, 0);
}
function mancaPrezzi() { var I = caricaImp(); return M.MATERIALI.filter(function (m) { return !(M.num(I.eurkg[m.id]) >= 0 && I.eurkg[m.id] != null); }); }

/* ---------- Elenco ---------- */
function disLista() {
  var I = caricaImp(); caricaVecchi();
  var k = [h('h2', { text: 'Preventivi' }), schede()];
  k.push(h('div', { class: 'pv-azioni' }, [btn('+ Nuovo preventivo', function () { nuovoPrev(); }, 'primary dis-grande', 'prev-nuovo')]));
  var nm = mancaPrezzi();
  if (nm.length) k.push(h('div', { class: 'pv-avv', testid: 'prev-avv-prezzi' }, [h('p', { text: 'Prima di fare un preventivo scrivi il prezzo al chilo dei materiali (' + nm.map(function (m) { return m.nome.toLowerCase(); }).join(', ') + ').' }), btn('Vai alle Impostazioni', function () { vaiA('imp'); }, 'piccolo', 'prev-vai-imp')]));
  var cerca = h('input', { type: 'search', class: 'pv-cerca', placeholder: 'Cerca per numero, cliente o oggetto', value: P.cerca, testid: 'prev-cerca', 'aria-label': 'Cerca un preventivo', style: 'width:100%;min-height:50px;font-size:19px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--text);box-sizing:border-box;margin:0 0 10px' });
  var box = h('div', { testid: 'prev-elenco' });
  P.sincInfoEl = h('p', { class: 'pv-avv', testid: 'prev-sinc', role: 'status', hidden: true });
  function disegna() {
    var q = P.cerca.trim().toLowerCase();
    var l = P.idx.filter(function (x) { return !q || (x.numero + ' ' + x.cliente + ' ' + x.oggetto).toLowerCase().indexOf(q) !== -1; });
    box.replaceChildren();
    if (!P.idx.length) box.append(h('p', { class: 'pv-aiuto', testid: 'prev-vuoto', text: 'Nessun preventivo ancora. Premi «Nuovo preventivo».' }));
    else if (!l.length) box.append(h('p', { class: 'pv-aiuto', text: 'Nessun preventivo trovato.' }));
    l.forEach(function (x) {
      box.append(h('button', { class: 'pv-riga-lista', testid: 'prev-riga-' + x.numero.replace('/', '-'), onclick: function () { apriPrev(x.id); } }, [
        h('span', null, [h('b', { text: x.numero }), ' · ' + (x.cliente || 'Senza cliente'), h('br'), h('span', { class: 'pv-sub', text: (x.oggetto || 'Senza oggetto') + ' · ' + M.dataIt(x.data) + (x.sync !== 'ok' ? ' · solo su questo computer' : '') })]),
        h('span', { style: 'text-align:right;white-space:nowrap' }, [x.totale_cent != null ? h('b', { text: M.euro(x.totale_cent) }) : h('span', { class: 'pv-sub', text: 'da completare' })])]));
    });
    aggiornaInfo();
  }
  P.disegnaLista = disegna;
  cerca.addEventListener('input', function () { P.cerca = cerca.value; disegna(); });
  disegna();
  k.push(P.sincInfoEl, cerca, box);
  /* quelli di prima: solo da guardare */
  var nv = P.vecchi ? P.vecchi.length : 0;
  var det = h('details', { class: 'pv-card', testid: 'prev-vecchi' }, [h('summary', { text: 'Preventivi fatti prima' + (P.vecchi ? ' (' + nv + ')' : '') + ' · solo da guardare' })]);
  if (P.vecchiCarica && !P.vecchi) det.append(h('p', { class: 'pv-aiuto', text: 'Un attimo, li leggo…' }));
  else if (P.vecchiErr) det.append(h('p', { class: 'pv-manca', testid: 'prev-vecchi-err', text: P.vecchiErr }), btn('Riprova', function () { P.vecchiErr = ''; P.vecchi = null; P.vecchiProvato = false; caricaVecchi(); ridisegna(); }, 'piccolo'));
  else if (P.vecchi && !nv) det.append(h('p', { class: 'pv-aiuto', text: 'Non ce ne sono.' }));
  else if (P.vecchi) {
    det.append(h('p', { class: 'pv-aiuto', text: 'Sono i preventivi fatti con la versione precedente. Si possono solo guardare: non si cambiano e non si cancellano.' }));
    P.vecchi.forEach(function (x) {
      var con = x.con_iva === 'true', tot = con ? x.totale_cent : x.imponibile_cent;
      det.append(h('button', { class: 'pv-riga-lista', testid: 'prev-vecchio-' + x.numero, onclick: function () { apriVecchio(x.id); } }, [
        h('span', null, [h('b', { text: x.numero }), ' · ' + (x.cliente_nome || 'Senza cliente'), h('br'), h('span', { class: 'pv-sub', text: (x.titolo || 'Senza oggetto') + ' · ' + M.dataIt(x.data) })]),
        h('span', { style: 'text-align:right;white-space:nowrap' }, [h('b', { text: M.euro(tot) })])]));
    });
  }
  k.push(det);
  return k;
}
async function apriVecchio(id) {
  try {
    var r = await sb().from('officina_preventivi').select('*').eq('id', id).single();
    if (r.error) throw r.error;
    P.vecchio = r.data; P.tab = 'vecchio'; ridisegna(); window.scrollTo(0, 0);
  } catch (e) { C.showError('Non riesco ad aprire il preventivo. ' + (C.errText ? C.errText(e) : '')); }
}
function disVecchio() {
  var x = P.vecchio, d = x.dati || {}, con = d.conIva === true;
  var righe = (d.righe || []).map(function (r) { return h('li', { text: (r.nome || 'Pezzo') + (r.qta ? ' × ' + r.qta : '') }); });
  var k = [btn('← Tutti i preventivi', function () { vaiA('lista'); }, 'piccolo', 'prev-indietro'),
    h('h2', { text: 'Preventivo ' + x.numero + ' (fatto prima)' }),
    h('p', { class: 'pv-avv', text: 'Questo preventivo è della versione precedente: lo puoi solo guardare. Per rifarlo usa «Nuovo preventivo».' }),
    card(null, null, [
      h('p', null, [h('b', { text: 'Data: ' }), M.dataIt(x.data)]),
      h('p', null, [h('b', { text: 'Cliente: ' }), x.cliente_nome || '—']),
      h('p', null, [h('b', { text: 'Oggetto: ' }), x.titolo || '—']),
      righe.length ? h('ul', null, righe) : null,
      h('p', { class: 'pv-tot', testid: 'prev-vecchio-totale', text: (con ? 'Totale con IVA: ' : 'Totale senza IVA: ') + M.euro(con ? x.totale_cent : x.imponibile_cent) }),
      con ? h('p', { class: 'pv-sub', text: 'Prima dell\'IVA: ' + M.euro(x.imponibile_cent) + ' · IVA: ' + M.euro(x.iva_cent) }) : null
    ], 'prev-vecchio-dettaglio')];
  return k;
}

/* ---------- Nuovo / apri ---------- */
function rigaVuota() { return { id: nid(), nome: '', materiale: '', sp: null, qta: 1, minuti: null, lungTaglio: null, L: null, H: null, areaNetta: null, pesoMano: null, lav: [], foto: '', fotoW: 0, fotoH: 0 }; }
async function nuovoPrev(riga) {
  if (P.cur) salvaPrevSubito();
  caricaImp(); caricaIdx();
  try { await Promise.race([caricaVecchi(), new Promise(function (r) { setTimeout(r, 4000); })]); } catch (e) {}
  var anno = new Date().getFullYear(), max = 0;
  P.idx.forEach(function (x) { if (x.anno === anno && x.prog > max) max = x.prog; });
  (P.vecchi || []).forEach(function (x) { if (x.anno === anno && x.progressivo > max) max = x.progressivo; });
  /* il numero più alto già preso online (vecchi e nuovi, da qualsiasi dispositivo): così PC e telefono non si pestano i piedi */
  try {
    var s0 = sbOk();
    if (s0) { var mdb = await Promise.race([maxProgDb(s0, anno), new Promise(function (r) { setTimeout(function () { r(null); }, 4000); })]); if (mdb != null && mdb > max) max = mdb; }
  } catch (e) {}
  var prog = max + 1;
  var p = { id: uuid(), numero: numeroDa(anno, prog), anno: anno, prog: prog, data: oggiIso(), cliente: '', clienteTel: '', clienteEmail: '', oggetto: '',
    righe: [riga || rigaVuota()], validita: null, consegna: '', pagamento: '', note: '', creato: new Date().toISOString() };
  P.cur = p; P.tab = 'prev'; P.mantieni = true;
  if (!salvaPrevSubito()) { P.cur = null; P.tab = 'lista'; }
  C.go('preventivi'); ridisegna(); window.scrollTo(0, 0);
}
async function apriPrev(id) {
  var p = leggiPrev(id);
  if (!p) {
    if (P.vecchi && P.vecchi.some(function (x) { return x.id === id; })) { apriVecchio(id); return; }
    if (ioPrev(id)) {   /* è nell'elenco ma qui non c'è il contenuto: fatto da un altro dispositivo, lo scarico */
      try { p = await scaricaPrev(id); } catch (e) { C.showError('Non riesco ad aprire il preventivo: serve il collegamento. ' + msgErr(e)); return; }
    }
    if (!p) { C.showError('Non trovo il preventivo.'); return; }
  }
  P.cur = p; P.tab = 'prev'; P.mantieni = true; P.esito = '';
  if (P.root && C.S && C.S.view === 'preventivi') { ridisegna(); window.scrollTo(0, 0); }
}
async function eliminaPrev() {
  var p = P.cur; if (!p) return;
  var ok = await C.conferma({ titolo: 'Cancellare il preventivo ' + p.numero + '?', corpo: h('p', { text: 'Sparisce da questo computer, dal telefono e da ogni altro dispositivo, e non si può riprendere.' }), no: 'No, tienilo', si: 'Sì, cancella' });
  if (!ok) return;
  clearTimeout(P.salvaT); P.salvaT = null;
  var id = p.id;
  lsDel(K_P + id); caricaIdx(); P.idx = P.idx.filter(function (x) { return x.id !== id; }); salvaIdx();
  /* online si cancella solo se è già stato mandato (id uuid); se la rete manca la cancellazione resta in coda e parte da sola */
  if (eUuid(id)) { var del = leggiJson(K_DEL, []); if (!Array.isArray(del)) del = []; if (del.indexOf(id) === -1) del.push(id); lsSet(K_DEL, JSON.stringify(del)); }
  P.cur = null; P.tab = 'lista'; C.showSaved('Preventivo cancellato'); ridisegna(); window.scrollTo(0, 0);
  sincronizza();
}

/* ---------- Preventivo ---------- */
function agg() {
  P.calc = M.calcola(P.cur, caricaImp(), envPeso());
  P.dyn.forEach(function (f) { try { f(); } catch (e) {} });
}
function cambiato() { agg(); pianifica(); }
function disEditor() {
  var p = P.cur, I = caricaImp();
  P.dyn = []; P.esitoEl = null;
  var k = [];
  P.statoEl = h('span', { class: 'pv-stato', testid: 'prev-stato', role: 'status', text: 'Salvato ✓' });
  k.push(h('div', { class: 'pv-azioni' }, [btn('← Tutti i preventivi', function () { vaiA('lista'); }, 'piccolo', 'prev-indietro'), P.statoEl]));
  k.push(h('h2', { testid: 'prev-titolo', text: 'Preventivo ' + p.numero + ' · ' + M.dataIt(p.data) }));
  /* 1 · cliente */
  var dl = h('datalist', { id: 'pv-clienti' }, ((C.S && C.S.clienti) || []).map(function (c) { return h('option', { value: c.nome }); }));
  k.push(card('1 · Per chi è', 'Il numero e la data si mettono da soli.', [dl,
    h('div', { class: 'pv-grid largo' }, [
      lab('Cliente', inTxt(p.cliente, function (v) { p.cliente = v; cambiato(); }, { tid: 'prev-cliente', lista: 'pv-clienti', al: 'Nome del cliente' })),
      lab('Oggetto (facoltativo)', inTxt(p.oggetto, function (v) { p.oggetto = v; cambiato(); }, { tid: 'prev-oggetto', ph: 'es. cancello', al: 'Oggetto del preventivo' })),
      lab('Telefono del cliente', inTxt(p.clienteTel, function (v) { p.clienteTel = v; cambiato(); }, { tid: 'prev-tel', tipo: 'tel', modo: 'tel', ph: 'per WhatsApp', al: 'Telefono del cliente' })),
      lab('Email del cliente', inTxt(p.clienteEmail, function (v) { p.clienteEmail = v; cambiato(); }, { tid: 'prev-email', tipo: 'email', modo: 'email', ph: 'per l\'email', al: 'Email del cliente' }))])], 'prev-cliente-box'));
  /* 2 · pezzi */
  var pezziBox = h('div', { testid: 'prev-pezzi' });
  function disegnaPezzi() { P.dyn = P.dyn.filter(function (f) { return !f.riga; }); pezziBox.replaceChildren(); p.righe.forEach(function (r, i) { pezziBox.append(cardRiga(r, i)); }); }
  disegnaPezzi();
  k.push(h('h3', { text: '2 · I pezzi' }), pezziBox,
    h('div', { class: 'pv-azioni' }, [btn('+ Aggiungi un altro pezzo', function () { p.righe.push(rigaVuota()); conserva(function () { disegnaPezzi(); agg(); }); pianifica(); }, '', 'prev-aggiungi-pezzo')]));
  /* 3 · totale */
  var totBox = h('div', { testid: 'prev-totale-box' });
  P.dyn.push(function () {
    var c = P.calc, nodi = [h('span', { class: 'pv-solo', text: 'Solo per te: il cliente vede solo il totale' })];
    if (c.ok) {
      nodi.push(h('p', { class: 'pv-tot', testid: 'prev-totale', text: M.euro(c.totC) }));
      if (p.righe.length > 1) c.righe.forEach(function (rc, i) { nodi.push(h('p', { class: 'pv-sub', text: 'Pezzo ' + (i + 1) + (p.righe[i].nome ? ' (' + p.righe[i].nome + ')' : '') + ': ' + M.euro(rc.totC) })); });
    } else {
      nodi.push(h('p', { class: 'pv-manca', testid: 'prev-totale-manca', text: 'Il totale non c\'è ancora. Manca:' }));
      nodi.push(h('ul', { testid: 'prev-mancano' }, c.mancano.map(function (t) { return h('li', { text: t }); })));
      if (c.mancano.some(function (t) { return /Impostazioni/.test(t); })) nodi.push(btn('Vai alle Impostazioni', function () { vaiA('imp'); }, 'piccolo', 'prev-vai-imp-2'));
    }
    totBox.replaceChildren.apply(totBox, nodi);
  });
  k.push(card('3 · Il totale', null, [totBox], 'prev-totale-card'));
  /* 4 · foglio per il cliente */
  var avvBox = h('div', { testid: 'prev-avv-foglio' }), anteBox = h('div', { class: 'pv-ante-fondo', testid: 'prev-anteprima' });
  k.push(card('4 · Il foglio per il cliente', 'Sul foglio ci sono: logo, dati dell\'officina, numero e data, i pezzi con la foto, il totale, validità, consegna e pagamento. Non ci sono prezzi dei singoli pezzi, minuti, €/kg e pesi.', [
    h('div', { class: 'pv-grid largo' }, [
      lab('Validità del prezzo (giorni)', inNum(p.validita, function (n) { p.validita = n; cambiato(); }, { tid: 'prev-validita', int: true, ph: I.validita ? 'da Impostazioni: ' + I.validita : 'es. 30', al: 'Giorni di validità' })),
      lab('Tempi di consegna', inTxt(p.consegna, function (v) { p.consegna = v; cambiato(); }, { tid: 'prev-consegna', ph: I.consegna || 'es. 10 giorni lavorativi', al: 'Tempi di consegna' })),
      lab('Modalità di pagamento', inTxt(p.pagamento, function (v) { p.pagamento = v; cambiato(); }, { tid: 'prev-pagamento', ph: I.pagamento || 'es. bonifico anticipato', al: 'Modalità di pagamento' }))]),
    lab('Note per il cliente (facoltative)', inArea(p.note, function (v) { p.note = v; cambiato(); }, { tid: 'prev-note', al: 'Note per il cliente' }), null, 'pieno'),
    avvBox, anteBox], 'prev-foglio-card'));
  /* anteprima del foglio, scritta due volte: di fianco al modulo (schermo largo, sempre in vista mentre scrivi) e in fondo, al punto 4 (sempre).
     Si aggiorna a ogni lettera, perché parte da agg() come il totale. */
  var latoBox = h('div', { testid: 'prev-anteprima-lato' });
  function disegnaFoglio(box, lato) {
    var im = caricaImp();
    var f = M.foglio(p, im, P.calc), d = h('div', { class: 'pv-doc' });
    if (f.officina.logo) d.append(h('img', { src: f.officina.logo.data, alt: 'Logo' }));
    if (f.officina.nome) d.append(h('h4', { text: f.officina.nome }));
    f.officina.righe.forEach(function (t) { d.append(h('p', { text: t })); });
    d.append(h('hr'), h('p', { class: 't', text: f.titolo.toUpperCase() }), h('p', { text: 'Data: ' + f.data }));
    if (f.cliente) d.append(h('p', { text: 'Cliente: ' + f.cliente })); if (f.oggetto) d.append(h('p', { text: 'Oggetto: ' + f.oggetto }));
    f.righe.forEach(function (r) { d.append(h('hr')); if (r.foto) d.append(h('img', { src: r.foto.data, alt: 'Foto del pezzo' })); d.append(h('h4', { text: r.nome })); r.righe.forEach(function (t) { d.append(h('p', { text: t })); }); });
    d.append(h('hr'), h('p', { class: 't', testid: lato ? 'prev-lato-totale' : 'prev-anteprima-totale', text: f.totale ? 'TOTALE ' + f.totale : 'TOTALE: da completare' }));
    f.condizioni.forEach(function (c) { d.append(h('p', null, [h('b', { text: c[0] + ': ' }), c[1]])); });
    if (f.note) d.append(h('p', { text: f.note }));
    box.replaceChildren(h('span', { class: 'pv-solo', text: 'Anteprima del foglio (come lo vede il cliente)' }), d);
  }
  P.dyn.push(function () {
    var im = caricaImp(), m = M.mancanoFoglio(p, im);
    avvBox.replaceChildren();
    if (m.length) avvBox.append(h('div', { class: 'pv-avv', testid: 'prev-completa' }, [h('p', { text: 'Completa i dati dell\'officina: sul foglio mancano ' + m.join(', ') + '.' }), btn('Vai alle Impostazioni', function () { vaiA('imp'); }, 'piccolo', 'prev-vai-imp-3')]));
    disegnaFoglio(anteBox, false); disegnaFoglio(latoBox, true);
  });
  /* 5 · invio */
  var invioBtns = [];
  function b(t, fn, tid, cls) { var x = btn(t, fn, cls || '', tid); invioBtns.push(x); return x; }
  P.esitoEl = h('p', { class: 'pv-aiuto', role: 'status', testid: 'prev-esito', text: P.esito || '' });
  P.intEl = h('p', { class: 'pv-avv', role: 'status', testid: 'prev-manca-intestazione', text: '' });
  k.push(card('5 · Manda al cliente', 'Il PDF si scarica sul computer. Con l\'email il PDF va allegato a mano (la email non può allegarlo da sola); su telefono si apre la condivisione col file già pronto.', [
    P.intEl,
    h('div', { class: 'pv-azioni' }, [b('Scarica il PDF', function () { azionePdf('scarica'); }, 'prev-pdf', 'primary'), b('Stampa', function () { azionePdf('stampa'); }, 'prev-stampa'), b('Email', function () { azionePdf('email'); }, 'prev-invia-email'), b('WhatsApp', function () { azionePdf('wa'); }, 'prev-invia-wa')]),
    P.esitoEl,
    h('div', { class: 'pv-azioni' }, [btn('Cancella questo preventivo', eliminaPrev, 'danger piccolo', 'prev-elimina')])], 'prev-invio-card'));
  P.dyn.push(function () { var mi = M.mancaIntestazione(caricaImp()); invioBtns.forEach(function (x) { x.disabled = !P.calc.ok || mi.length > 0; }); if (P.intEl) P.intEl.textContent = mi.length ? 'Per fare il PDF servono ' + mi.join(' e ') + ': mettili nelle Impostazioni dei preventivi (Vai alle Impostazioni, qui sopra).' : ''; });
  agg();
  return [h('div', { class: 'pv-ed' }, [h('div', { class: 'pv-ed-form' }, k), h('aside', { class: 'pv-ed-lato', 'aria-label': 'Anteprima del preventivo' }, [latoBox])])];
}

function cardRiga(r, i) {
  var p = P.cur, I = caricaImp(), calcBox = h('div', { class: 'pv-calcolo', testid: 'prev-calcolo-' + (i + 1), 'aria-live': 'polite' }), pesoBox = h('div', { class: 'pv-calcolo', testid: 'prev-peso-' + (i + 1) });
  var fotoBox = h('div', { class: 'pv-foto' }), lavBox = h('div');
  function disegnaFoto() {
    fotoBox.replaceChildren();
    if (r.foto) fotoBox.append(h('img', { src: r.foto, alt: 'Foto del pezzo', testid: 'prev-foto-img-' + (i + 1) }));
    var inp = h('input', { type: 'file', accept: 'image/*', hidden: true, testid: 'prev-foto-file-' + (i + 1) });
    inp.addEventListener('change', async function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      try { var q = await riduciImg(f, 900, 0.72); r.foto = q.data; r.fotoW = q.w; r.fotoH = q.h; disegnaFoto(); cambiato(); }
      catch (e) { C.showError('Non riesco a leggere la foto. Prova un\'altra.'); }
    });
    fotoBox.append(inp, btn(r.foto ? 'Cambia la foto' : 'Scatta o scegli la foto', function () { inp.click(); }, '', 'prev-foto-' + (i + 1)));
    if (r.foto) fotoBox.append(btn('Togli la foto', function () { r.foto = ''; r.fotoW = r.fotoH = 0; disegnaFoto(); cambiato(); }, 'piccolo'));
  }
  function disegnaLav() {
    lavBox.replaceChildren();
    r.lav.forEach(function (l, j) {
      lavBox.append(h('div', { class: 'pv-lav', testid: 'prev-lav-' + (i + 1) + '-' + (j + 1) }, [
        lab('Lavorazione', inSel(M.LAVORAZIONI.map(function (t) { return { v: t, t: t }; }), l.tipo, function (v) { l.tipo = v; var u = I.ultimi[v]; if (u != null && M.num(l.prezzo) == null) { l.prezzo = u; } disegnaLav(); cambiato(); }, { tid: 'prev-lav-tipo-' + (i + 1) + '-' + (j + 1) })),
        lab(M.A_FORO.indexOf(l.tipo) !== -1 ? '€ a foro' : '€ a pezzo', inNum(l.prezzo, function (n) { l.prezzo = n; if (n != null && n >= 0) { I.ultimi[l.tipo] = n; impPianifica(); } cambiato(); }, { tid: 'prev-lav-prezzo-' + (i + 1) + '-' + (j + 1), al: 'Prezzo a pezzo della lavorazione' })),
        M.A_FORO.indexOf(l.tipo) !== -1 ? lab('Fori per pezzo', inNum(l.fori, function (n) { l.fori = n; cambiato(); }, { tid: 'prev-lav-fori-' + (i + 1) + '-' + (j + 1), int: true, al: 'Quanti fori per pezzo' })) : null,
        lab('Pezzi', inNum(l.qta, function (n) { l.qta = n; cambiato(); }, { tid: 'prev-lav-qta-' + (i + 1) + '-' + (j + 1), int: true, ph: M.num(r.qta) != null ? String(M.num(r.qta)) : '', al: 'Quanti pezzi hanno questa lavorazione' })),
        btn('✕', function () { r.lav.splice(j, 1); conserva(disegnaLav); cambiato(); }, 'pv-x', 'prev-lav-togli-' + (i + 1) + '-' + (j + 1), { 'aria-label': 'Togli la lavorazione' })]));
    });
    lavBox.append(btn('+ Aggiungi una lavorazione (piega, saldatura, filettatura…)', function () {
      var t = M.LAVORAZIONI[0]; r.lav.push({ id: nid(), tipo: t, prezzo: I.ultimi[t] != null ? I.ultimi[t] : null, qta: null }); conserva(disegnaLav); cambiato();
    }, 'piccolo', 'prev-lav-aggiungi-' + (i + 1)));
  }
  disegnaFoto(); disegnaLav();
  var f = function () {
    var c = P.calc && P.calc.righe[i]; if (!c) return;
    var em = M.num(I.euroMinuto), nodi = [h('span', { class: 'pv-solo', text: 'Solo per te' })];
    if (c.minuti != null && em != null) nodi.push(h('p', { text: 'Taglio: ' + M.fmt(c.minuti, 2) + ' min × ' + M.euro(Math.round(em * 100)) + ' = ' + M.euro(c.taglioC) }));
    if (c.pesoTot != null && c.pesoTot > 0 && c.kgPrezzo != null) nodi.push(h('p', { text: 'Materiale: ' + kgTxt(c.pesoTot) + ' × ' + M.euro(Math.round(c.kgPrezzo * 100)) + '/kg = ' + M.euro(c.matC) }));
    if (r.lav.length && c.lavC) nodi.push(h('p', { text: 'Lavorazioni: ' + M.euro(c.lavC) }));
    if (c.ok) nodi.push(h('p', { testid: 'prev-totale-riga-' + (i + 1), text: 'Totale di questo pezzo: ' + M.euro(c.totC) }));
    else c.mancano.forEach(function (t) { nodi.push(h('p', { class: 'pv-manca', text: 'Manca: ' + t })); });
    calcBox.replaceChildren.apply(calcBox, nodi);
    /* peso */
    var pn = [h('span', { class: 'pv-solo', text: 'Peso con sfrido (ingombro)' })];
    if (c.pesoMano) pn.push(h('p', { testid: 'prev-peso-testo-' + (i + 1), text: 'Peso con sfrido: ' + kgTxt(c.pesoTot) + ' (scritto a mano)' }));
    else if (c.pesoPezzo != null) pn.push(h('p', { testid: 'prev-peso-testo-' + (i + 1), text: 'Peso con sfrido (ingombro): ' + kgTxt(c.pesoPezzo) + ' per pezzo, ' + kgTxt(c.pesoTot) + ' in tutto' }));
    else pn.push(h('p', { class: 'pv-aiuto', text: 'Scrivi materiale, spessore e misure: il peso si calcola da solo.' }));
    if (c.pesoNetto != null) pn.push(h('p', { class: 'pv-sub', text: 'Peso netto del pezzo (senza lo sfrido): ' + kgTxt(c.pesoNetto) }));
    pesoBox.replaceChildren.apply(pesoBox, pn);
  };
  f.riga = true; P.dyn.push(f);
  var minInp = inNum(r.minuti, function (n) { r.minuti = n; cambiato(); }, { tid: 'prev-minuti-' + (i + 1), al: 'Minuti macchina' }), stimaBox = h('div', { class: 'pv-calcolo', testid: 'prev-stima-' + (i + 1) });
  var fs = function () {
    var e = M.stimaMinuti(r, caricaImp()); stimaBox.replaceChildren(); stimaBox.hidden = !e; minInp.placeholder = e ? 'stima ' + M.fmt(e.min, 1) : '';
    if (!e) return;
    stimaBox.append(h('p', { testid: 'prev-stima-testo-' + (i + 1), text: 'Stima: ' + M.fmt(e.min, 1) + ' min (' + M.fmt(e.lungTot, 1) + ' mm di taglio ÷ ' + M.fmt(e.vel, 0) + ' mm/min' + (e.fattore !== 1 ? ' × ' + M.fmt(e.fattore, 3) : '') + ').' }),
      h('p', { class: 'pv-sub', text: 'Stima solo del taglio: non conta sfondamenti, spostamenti e rallentamenti — controlla con Smart Composer.' }),
      btn('Usa questa stima', function () { r.minuti = e.min; minInp.value = numIn(e.min); minInp.classList.remove('pv-err'); cambiato(); }, 'piccolo', 'prev-usa-stima-' + (i + 1)));
  };
  fs.riga = true; P.dyn.push(fs);
  var ingr = h('div', { class: 'pv-grid' }, [
    lab('Materiale', inSel([{ v: '', t: 'Scegli…' }].concat(M.MATERIALI.map(function (m) { return { v: m.id, t: m.nome }; })), r.materiale, function (v) { r.materiale = v; cambiato(); }, { tid: 'prev-materiale-' + (i + 1), al: 'Materiale' })),
    lab('Spessore (mm)', inNum(r.sp, function (n) { r.sp = n; cambiato(); }, { tid: 'prev-sp-' + (i + 1), al: 'Spessore in millimetri' })),
    lab('Quantità (pezzi)', inNum(r.qta, function (n) { r.qta = n; cambiato(); }, { tid: 'prev-qta-' + (i + 1), int: true, al: 'Quantità dei pezzi' })),
    lab('Lunghezza (mm)', inNum(r.L, function (n) { r.L = n; cambiato(); }, { tid: 'prev-L-' + (i + 1), al: 'Lunghezza del rettangolo che contiene il pezzo' })),
    lab('Altezza (mm)', inNum(r.H, function (n) { r.H = n; cambiato(); }, { tid: 'prev-H-' + (i + 1), al: 'Altezza del rettangolo che contiene il pezzo' }))]);
  return h('section', { class: 'pv-card', testid: 'prev-pezzo-' + (i + 1) }, [
    h('div', { class: 'pv-azioni', style: 'justify-content:space-between;align-items:center' }, [h('h3', { text: 'Pezzo ' + (i + 1), style: 'margin:0' }),
      p.righe.length > 1 ? btn('Togli questo pezzo', function () { p.righe.splice(i, 1); P.dyn = P.dyn.filter(function (x) { return !x.riga; }); ridisegna(); pianifica(); }, 'piccolo danger', 'prev-togli-pezzo-' + (i + 1)) : null]),
    lab('Nome del pezzo', inTxt(r.nome, function (v) { r.nome = v; cambiato(); }, { tid: 'prev-nome-' + (i + 1), ph: 'es. piastra, staffa…', al: 'Nome del pezzo' })),
    fotoBox, ingr,
    p.righe.length ? h('p', { class: 'pv-aiuto', text: 'Lunghezza e altezza sono quelle del rettangolo che contiene il pezzo: serve a contare lo sfrido nel peso.' }) : null,
    lab('Lunghezza di taglio di un pezzo (mm, facoltativa)', inNum(r.lungTaglio, function (n) { r.lungTaglio = n; cambiato(); }, { tid: 'prev-lung-' + (i + 1), al: 'Lunghezza di taglio di un pezzo in millimetri' }), 'Contorno esterno + fori. Serve solo per la stima dei minuti.'),
    lab('Minuti macchina (in tutto, per tutti i pezzi di questo gruppo)', minInp, 'Li leggi da Smart Composer. Il gas è già compreso nel prezzo al minuto.'),
    stimaBox,
    pesoBox,
    lab('Correggi il peso a mano (kg in tutto, facoltativo)', inNum(r.pesoMano, function (n) { r.pesoMano = n; cambiato(); }, { tid: 'prev-pesomano-' + (i + 1), ph: 'vuoto = automatico', al: 'Peso corretto a mano in chilogrammi' })),
    h('h3', { text: 'Lavorazioni extra (a pezzo)', style: 'margin-top:10px' }), lavBox, calcBox]);
}

/* ---------- Invio ---------- */
function nomeFile(p) { return 'Preventivo_' + String(p.numero).replace('/', '-') + (p.cliente ? '_' + p.cliente.replace(/[^\w\-]+/g, '_').slice(0, 30) : '') + '.pdf'; }
function toccoSchermo() { try { return window.matchMedia('(pointer:coarse)').matches; } catch (e) { return false; } }
function apriLink(url) {
  P.ultimoLink = url;
  var a = document.createElement('a'); a.href = url; a.rel = 'noopener';
  if (/^https?:/.test(url)) a.target = '_blank';
  a.style.display = 'none'; document.body.append(a); a.click(); a.remove();
}
function scaricaBlob(blob, nome) {
  var u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = nome; a.style.display = 'none'; document.body.append(a); a.click(); a.remove();
  setTimeout(function () { URL.revokeObjectURL(u); }, 15000);
  if (C && C.suonoSalvato) C.suonoSalvato();
}
function esito(t) { P.esito = t; if (P.esitoEl) P.esitoEl.textContent = t; }
async function azionePdf(cosa) {
  var p = P.cur; if (!p) return;
  salvaPrevSubito(); agg();
  if (!P.calc.ok) { C.showError('Prima completa il preventivo: ' + P.calc.mancano[0]); return; }
  var I = caricaImp(), mi = M.mancaIntestazione(I);
  if (mi.length) { C.showError('Prima metti ' + mi.join(' e ') + ' nelle Impostazioni dei preventivi: senza non faccio il PDF.'); return; }
  var f = M.foglio(p, I, P.calc), bytes;
  try { bytes = M.pdf(f); } catch (e) { C.showError('Non riesco a fare il PDF. ' + (e && e.message ? e.message : '')); return; }
  var blob = new Blob([bytes], { type: 'application/pdf' }), nome = nomeFile(p);
  if (cosa === 'scarica') { scaricaBlob(blob, nome); esito('PDF scaricato: ' + nome); C.showSaved('PDF scaricato ✓'); return; }
  if (cosa === 'stampa') {
    var u = URL.createObjectURL(blob), w = null;
    try { w = window.open(u, '_blank'); } catch (e) { w = null; }
    if (!w) { scaricaBlob(blob, nome); esito('Non ho potuto aprire la stampa: ho scaricato il PDF, aprilo e stampa da lì.'); }
    else esito('Ho aperto il PDF in una nuova scheda: stampa da lì.');
    setTimeout(function () { URL.revokeObjectURL(u); }, 60000); return;
  }
  var testo = cosa === 'email' ? M.testoEmail(f) : M.testoWhatsapp(f);
  var file = null; try { file = new File([blob], nome, { type: 'application/pdf' }); } catch (e) { file = null; }
  if (file && toccoSchermo() && navigator.canShare && navigator.canShare({ files: [file] })) {
    try { await navigator.share({ files: [file], title: f.titolo, text: testo }); esito('Condiviso.'); return; }
    catch (e) { if (e && e.name === 'AbortError') return; }
  }
  scaricaBlob(blob, nome);
  if (cosa === 'email') {
    apriLink('mailto:' + encodeURIComponent(String(p.clienteEmail || '').trim()).replace(/%40/g, '@') + '?subject=' + encodeURIComponent(f.titolo + (f.officina.nome ? ' · ' + f.officina.nome : '')) + '&body=' + encodeURIComponent(testo));
    esito('Ho scaricato il PDF (' + nome + ') e aperto l\'email: ALLEGA il PDF prima di mandare.');
  } else {
    var n = M.numeroWa(p.clienteTel);
    apriLink('https://wa.me/' + n + '?text=' + encodeURIComponent(testo));
    esito('Ho scaricato il PDF (' + nome + ') e aperto WhatsApp: ALLEGA il PDF al messaggio.' + (n ? '' : ' Scegli tu il contatto (non c\'è il telefono del cliente).'));
  }
}

/* ---------- Impostazioni ---------- */
function disImp() {
  var I = caricaImp(), k = [h('h2', { text: 'Impostazioni preventivi' }), schede()];
  P.impStatoEl = h('p', { class: 'pv-stato', role: 'status', testid: 'prev-imp-stato', text: '' });
  k.push(P.impStatoEl);
  k.push(card('Prezzo del taglio', 'Il taglio si fa pagare a tempo macchina. Il gas è già compreso: non cambia il prezzo.', [
    h('div', { class: 'pv-grid' }, [lab('Euro al minuto', inNum(I.euroMinuto, function (n) { I.euroMinuto = n; impPianifica(); }, { tid: 'imp-euro-minuto', al: 'Euro al minuto del taglio' }), 'Valore iniziale: 3 €'),
      lab('Fattore di correzione tempo', inNum(I.fattoreTempo, function (n) { I.fattoreTempo = n != null && n > 0 ? n : 1; impPianifica(); }, { tid: 'imp-fattore-tempo', al: 'Fattore di correzione del tempo stimato' }), 'Valore iniziale 1. Moltiplica la stima dei minuti: confrontala con i tempi veri e correggilo (es. 1,2).')])], 'imp-taglio'));
  var kg = [];
  M.MATERIALI.forEach(function (m) { kg.push(lab(m.nome + ' (€ al chilo)', inNum(I.eurkg[m.id], function (n) { I.eurkg[m.id] = n != null && n >= 0 ? n : null; impPianifica(); }, { tid: 'imp-eurkg-' + m.id, al: 'Euro al chilo di ' + m.nome, ph: 'da scrivere' }))); });
  k.push(card('Prezzo del materiale (€ al chilo)', 'Un prezzo per ogni materiale. Lo sfrido si conta nel peso. Se un prezzo è vuoto, quel materiale non si può usare nei preventivi.', [h('div', { class: 'pv-grid' }, kg)], 'imp-materiali'));
  var O = I.officina;
  function campoO(et, ch, tid, tipo) { return lab(et, inTxt(O[ch], function (v) { O[ch] = v; impPianifica(); }, { tid: tid, tipo: tipo || 'text', al: et })); }
  var logoBox = h('div', { class: 'pv-foto' });
  function disegnaLogo() {
    logoBox.replaceChildren();
    if (O.logo) logoBox.append(h('img', { src: O.logo, alt: 'Logo', testid: 'imp-logo-img' }));
    var inp = h('input', { type: 'file', accept: 'image/*', hidden: true, testid: 'imp-logo-file' });
    inp.addEventListener('change', async function () {
      var f = inp.files && inp.files[0]; if (!f) return;
      try { var q = await riduciImg(f, 400, 0.85); O.logo = q.data; O.logoW = q.w; O.logoH = q.h; disegnaLogo(); salvaImpSubito(); } catch (e) { C.showError('Non riesco a leggere il logo.'); }
    });
    logoBox.append(inp, btn(O.logo ? 'Cambia il logo' : 'Carica il logo', function () { inp.click(); }, '', 'imp-logo'));
    if (O.logo) logoBox.append(btn('Togli il logo', function () { O.logo = ''; O.logoW = O.logoH = 0; disegnaLogo(); salvaImpSubito(); }, 'piccolo'));
  }
  disegnaLogo();
  k.push(card('Dati dell\'officina (vanno sul foglio del cliente)', 'Scrivili una volta sola. Se mancano, il foglio si fa lo stesso ma il pannello te lo ricorda.', [
    h('div', { class: 'pv-grid largo' }, [campoO('Nome dell\'officina', 'nome', 'imp-nome'), campoO('Indirizzo', 'indirizzo', 'imp-indirizzo'), campoO('Partita IVA', 'piva', 'imp-piva'), campoO('Telefono', 'telefono', 'imp-telefono', 'tel'), campoO('Email', 'email', 'imp-email', 'email')]),
    logoBox,
    btn('Prendi nome, indirizzo, partita IVA, telefono ed email dalle vecchie impostazioni', prendiVecchieImp, 'piccolo', 'imp-prendi-vecchie')], 'imp-officina'));
  k.push(card('Sul foglio del cliente', 'Valgono per tutti i preventivi; in ogni preventivo si possono cambiare.', [
    h('div', { class: 'pv-grid largo' }, [
      lab('Validità del prezzo (giorni)', inNum(I.validita, function (n) { I.validita = n != null && n > 0 ? Math.floor(n) : null; impPianifica(); }, { tid: 'imp-validita', int: true, ph: 'es. 30', al: 'Giorni di validità del prezzo' })),
      lab('Tempi di consegna', inTxt(I.consegna, function (v) { I.consegna = v; impPianifica(); }, { tid: 'imp-consegna', al: 'Tempi di consegna' })),
      lab('Modalità di pagamento', inTxt(I.pagamento, function (v) { I.pagamento = v; impPianifica(); }, { tid: 'imp-pagamento', al: 'Modalità di pagamento' }))])], 'imp-foglio'));
  k.push(card('Lavorazioni extra', 'Si pagano a pezzo: piega, saldatura, calandratura, sbavatura, verniciatura. Il prezzo lo scrivi nel preventivo; il pannello ricorda l\'ultimo che hai usato.', []));
  return k;
}
async function prendiVecchieImp() {
  var I = caricaImp(), O = I.officina;
  try {
    var r = await sb().from('officina_preventivi_impostazioni').select('dati').maybeSingle();
    if (r.error) throw r.error;
    var d = r.data && r.data.dati, it = d && d.intestazione;
    if (!it || !Object.keys(it).some(function (x) { return String(it[x] || '').trim(); })) { C.showError('Nelle vecchie impostazioni non c\'è niente da prendere.'); return; }
    var n = 0;
    [['nome', 'nome'], ['indirizzo', 'indirizzo'], ['piva', 'piva'], ['telefono', 'telefono'], ['email', 'email']].forEach(function (c) { if (!String(O[c[0]] || '').trim() && String(it[c[1]] || '').trim()) { O[c[0]] = String(it[c[1]]); n++; } });
    if (!String(I.validita || '') && M.num(d.validita) > 0) { I.validita = Math.floor(M.num(d.validita)); n++; }
    salvaImpSubito(); ridisegna();
    C.showSaved(n ? 'Preso ' + n + (n === 1 ? ' dato' : ' dati') + ' dalle vecchie impostazioni ✓' : 'Era già tutto scritto.');
  } catch (e) { C.showError('Non riesco a leggere le vecchie impostazioni. ' + (C.errText ? C.errText(e) : '')); }
}

/* ============ Collegamento con index.html ============ */
function init(ctx) {
  C = ctx; h = ctx.h; try { caricaIdx(); } catch (e) {}
  /* torna la rete (o si riapre la finestra): quello che era rimasto «da caricare» parte da solo */
  try {
    window.addEventListener('online', function () { sincronizza(); });
    document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'visible' && daCaricare()) sincronizza(); });
  } catch (e) {}
}
/* dal Disegno rapido / dal disegno: il pezzo va nel preventivo (materiale, spessore, quantità, ingombro e peso netto) */
function rigaDaDati(d) {
  var r = rigaVuota();
  r.nome = String(d.nome || '').trim(); r.materiale = M.trovaMateriale(d.materialeTesto); r.sp = d.spessore > 0 ? d.spessore : null;
  r.qta = d.qta >= 1 ? Math.floor(d.qta) : 1; r.L = d.L > 0 ? d.L : null; r.H = d.H > 0 ? d.H : null; r.areaNetta = d.areaNetta > 0 ? d.areaNetta : null; r.lungTaglio = d.lungTaglio > 0 ? d.lungTaglio : null;
  return r;
}
function daPezzo(A, opz) {
  var dati = datiDaAnalisi(A, opz || {}), r = rigaDaDati(dati);
  if (P.cur && P.tab === 'prev') { P.cur.righe.push(r); salvaPrevSubito(); P.mantieni = true; C.showSaved('Pezzo messo nel preventivo ' + P.cur.numero + ' ✓'); C.go('preventivi'); ridisegna(); return; }
  nuovoPrev(r);
}
function perimetro(pol) { var t = 0; for (var i = 0; i < pol.length; i++) { var a = pol[i], b = pol[(i + 1) % pol.length]; t += Math.hypot(b[0] - a[0], b[1] - a[1]); } return t; }
function areaPol(pol) { var a = 0; for (var i = 0, j = pol.length - 1; i < pol.length; j = i++) a += (pol[j][0] + pol[i][0]) * (pol[j][1] - pol[i][1]); return Math.abs(a / 2); }
function datiDaAnalisi(A, o) {
  var area = 0, per = 0;
  (A.pezzi || []).forEach(function (p) { if (p.esterno && p.esterno.pol) { area += areaPol(p.esterno.pol); per += perimetro(p.esterno.pol); } (p.fori || []).forEach(function (f) { if (f.pol) { area -= areaPol(f.pol); per += perimetro(f.pol); } }); });
  try { if (window.DIS && window.DIS.areaNetta) { var an = window.DIS.areaNetta(A); if (an > 0) area = an; } } catch (e) {}
  return { nome: o.nome || 'Pezzo', L: A.L ? Math.round(A.L * 100) / 100 : null, H: A.H ? Math.round(A.H * 100) / 100 : null, areaNetta: area > 0 ? Math.round(area * 10) / 10 : null, lungTaglio: per > 0 ? Math.round(per * 10) / 10 : null, spessore: o.spessore || null, materialeTesto: o.materiale || '', qta: o.qta || 1 };
}
function bottoneDisegno() {
  return h('div', { class: 'dd-box', testid: 'dis-box-preventivo' }, [
    h('h3', { class: 'dd-titolo', text: 'Preventivo' }),
    h('p', { class: 'dis-riga', text: 'Porta questo pezzo in un preventivo: materiale, spessore, quantità e misure.' }),
    h('button', { class: 'btn dis-grande', testid: 'dis-metti-preventivo', text: 'Metti nel preventivo', onclick: function () {
      var DS = C.getDS(); if (!DS || !DS.A) { C.showError('Prima apri un disegno.'); return; }
      if (C.fermaVecchio && C.fermaVecchio()) return;   /* misure cambiate dopo «Genera» */
      daPezzo(DS.A, { nome: DS.base || DS.nome || 'Pezzo', spessore: DS.sp, materiale: DS.materiale, qta: DS.pz || 1 });
    } })
  ]);
}
radice.PREV = { init: init, view: view, bottoneDisegno: bottoneDisegno, motore: M, stato: P, apri: apriPrev, nuovo: function () { nuovoPrev(); }, daPezzo: daPezzo };
radice.PREV_MOTORE = M;
if (typeof module !== 'undefined' && module.exports) module.exports = M;
})(typeof window !== 'undefined' ? window : globalThis);
