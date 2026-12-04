/* Officina · «Preventivi»: calcolo dei costi, preventivo per il cliente e dati per la fattura.
   Questo file ha DUE parti:
   1) il MOTORE DI CALCOLO (qui sotto): funzioni pure, tutto in centesimi interi, senza pagina e senza rete (si prova con Node);
   2) l'INTERFACCIA (più in basso): la pagina «Preventivi», che index.html collega con PREV.init(...).
   REGOLE: nessun prezzo è scritto qui dentro. Tariffe, costi orari e €/kg li scrive Antonio nelle impostazioni:
   dove manca una tariffa la voce lo dice («manca la tariffa») e il totale avvisa che è incompleto.
   Nessuna fattura vera, nessun XML, nessun invio allo SdI: solo i «dati per la fattura» da dare all'ufficio. */
(function (radice) {
'use strict';

/* ============ MOTORE DI CALCOLO ============ */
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
/* euro (numero) → centesimi interi */
M.cent = function (eur) {
  var n = M.num(eur);
  if (n == null) return 0;
  return Math.round(n * 100 + (n >= 0 ? 1e-7 : -1e-7));
};
/* centesimi → "1.234,56 €" (spazio che non va a capo prima del simbolo) */
M.euro = function (c) {
  c = Math.round(Number(c) || 0);
  var neg = c < 0; if (neg) c = -c;
  var i = Math.floor(c / 100), d = c % 100;
  var s = String(i).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return (neg ? '-' : '') + s + ',' + (d < 10 ? '0' : '') + d + ' €';
};
/* numero qualsiasi all'italiana, con al massimo "dec" decimali (senza zeri inutili) */
M.fmt = function (n, dec) {
  if (n == null || !isFinite(n)) return '';
  var s = Number(n).toFixed(dec == null ? 2 : dec);
  if (s.indexOf('.') !== -1) s = s.replace(/0+$/, '').replace(/\.$/, '');
  var p = s.split('.'), ip = p[0].replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return p.length > 1 ? ip + ',' + p[1] : ip;
};
M.arrotonda = function (c, modo) {
  if (modo === 'euro') return Math.round(c / 100) * 100;
  if (modo === 'cinque') return Math.round(c / 500) * 500;
  return c;
};
/* Divide "tot" centesimi in parti proporzionali ai pesi, senza perdere nemmeno un centesimo (resti più grandi) */
M.ripartisci = function (tot, pesi) {
  var n = pesi.length;
  if (!n) return [];
  var somma = 0; pesi.forEach(function (p) { somma += p; });
  if (!(somma > 0)) { pesi = pesi.map(function () { return 1; }); somma = n; }
  var q = [], resti = [], usati = 0;
  pesi.forEach(function (p, i) { var ex = tot * p / somma, f = Math.floor(ex + 1e-9); q.push(f); resti.push({ i: i, r: ex - f }); usati += f; });
  var mancano = tot - usati;
  resti.sort(function (a, b) { return b.r - a.r || a.i - b.i; });
  for (var k = 0; k < mancano && k < resti.length; k++) q[resti[k].i]++;
  return q;
};
M.tempoTesto = function (min) {
  if (min == null || !isFinite(min)) return '';
  var s = Math.round(min * 60), m = Math.floor(s / 60), r = s % 60;
  if (m >= 60) { var o = Math.floor(m / 60); return o + ' h ' + (m % 60) + ' min'; }
  return m + ' min' + (r ? ' ' + r + ' s' : '');
};

/* ---- Impostazioni di partenza: SOLO valori fisici noti e nomi. Nessun prezzo. ---- */
M.impDefault = function () {
  return {
    intestazione: { nome: '', indirizzo: '', piva: '', telefono: '', email: '' },
    iva: 22, validita: 30, condizioni: '', arrotondamento: 'nessuno', ricarico: null, sfrido: null,
    materiali: [
      { id: 'm-acciaio', nome: 'Acciaio / ferro', densita: 7.85, eurkg: null },
      { id: 'm-inox', nome: 'Acciaio inox', densita: 7.9, eurkg: null },
      { id: 'm-alluminio', nome: 'Alluminio', densita: 2.7, eurkg: null },
      { id: 'm-zincato', nome: 'Acciaio zincato', densita: 7.85, eurkg: null }
    ],
    laser: { modo: 'ora', euroOra: null, velocita: [], euroMetro: [], euroForo: null },
    euroPiega: null,
    figure: [
      { id: 'f-operaio', nome: 'Operaio', euroOra: null },
      { id: 'f-saldatore', nome: 'Saldatore', euroOra: null },
      { id: 'f-piegatore', nome: 'Piegatore', euroOra: null }
    ],
    fasi: [
      { id: 'fa-taglio', nome: 'Taglio', tipo: 'figura', figura: 'f-operaio', costo: null },
      { id: 'fa-piega', nome: 'Piega', tipo: 'figura', figura: 'f-piegatore', costo: null },
      { id: 'fa-saldatura', nome: 'Saldatura', tipo: 'figura', figura: 'f-saldatore', costo: null },
      { id: 'fa-molatura', nome: 'Molatura / sbavatura', tipo: 'figura', figura: 'f-operaio', costo: null },
      { id: 'fa-verniciatura', nome: 'Verniciatura', tipo: 'fisso', figura: '', costo: null },
      { id: 'fa-zincatura', nome: 'Zincatura', tipo: 'fisso', figura: '', costo: null },
      { id: 'fa-montaggio', nome: 'Montaggio', tipo: 'figura', figura: 'f-operaio', costo: null },
      { id: 'fa-trasporto', nome: 'Trasporto', tipo: 'fisso', figura: '', costo: null }
    ],
    difficolta: [
      { id: 'd-semplice', nome: 'Semplice', coef: 1 },
      { id: 'd-media', nome: 'Media', coef: 1.15 },
      { id: 'd-complessa', nome: 'Complessa', coef: 1.3 }
    ]
  };
};
/* Unisce ciò che arriva dal database con i valori di partenza (le chiavi che mancano si rimettono) */
M.impUnisci = function (salvate) {
  var d = M.impDefault();
  if (!salvate || typeof salvate !== 'object') return d;
  Object.keys(d).forEach(function (k) {
    if (salvate[k] === undefined || salvate[k] === null && (k !== 'ricarico' && k !== 'sfrido' && k !== 'euroPiega')) return;
    if (k === 'intestazione') d[k] = Object.assign(d[k], salvate[k]);
    else if (k === 'laser') d[k] = Object.assign(d[k], salvate[k]);
    else d[k] = salvate[k];
  });
  return d;
};

function trova(lista, id) { for (var i = 0; i < (lista || []).length; i++) if (lista[i].id === id) return lista[i]; return null; }
M.trova = trova;
function uguali(a, b) { return Math.abs(a - b) < 1e-6; }
function pos(v) { var n = M.num(v); return n != null && n > 0 ? n : null; }
function interoNN(v) { var n = M.num(v); return n != null && n > 0 ? Math.floor(n + 1e-9) : 0; }

/* Peso di un pezzo (kg): volume in mm³ / 1.000.000 = dm³, per la densità in kg/dm³.
   Esempio: inox 2 mm, 1000 × 500 mm = 1.000.000 mm³ = 1 dm³ → 7,9 kg. */
M.pesoKg = function (volMm3, densita) { return volMm3 / 1e6 * densita; };
/* Peso di una riga con la STESSA formula del pannello (04/12/2026): kg/m² del materiale (zinco della zincata, rilievo di
   bugnata e mandorlata) × area, poi la correzione scritta in Impostazioni. Senza il motore dei disegni: volume × densità. */
M.pesoRiga = function (volMm3, sp, mat) {
  var g = typeof window !== 'undefined' ? window : (typeof globalThis !== 'undefined' ? globalThis : {});
  var kg = M.pesoKg(volMm3, mat.densita);
  if (sp > 0 && g.DIS && g.DIS.pesoAlMq) { var mq = g.DIS.pesoAlMq(mat.nome, sp, mat.densita); if (mq > 0) kg = volMm3 / sp / 1e6 * mq; }
  var corr = typeof g.pesoCorrezione === 'function' ? Number(g.pesoCorrezione()) || 0 : 0;
  return kg * (1 + corr / 100);
};

/* Una riga pezzo. Tutto "per un pezzo", poi × quantità. */
M.calcolaRiga = function (r, imp) {
  var o = { manca: [], avvisi: [], pesoKg: null, pesoBase: 'ingombro', materiale_c: 0, laserMin: null, laser_c: 0, sfondN: 0, sfond_c: 0, pieghe_c: 0, unit_c: 0, tot_c: 0 };
  var qta = Math.max(1, interoNN(r.qta) || 1);
  o.qta = qta;
  var sp = pos(r.spessore), L = pos(r.L), H = pos(r.H), an = pos(r.areaNetta);
  var mat = trova(imp.materiali, r.materiale);
  var vol = 0;
  if (sp && L && H) vol = L * H * sp;
  if (r.basePeso === 'netto') {
    if (an && sp) { vol = an * sp; o.pesoBase = 'netto'; }
    else if (vol) o.avvisi.push('Peso netto: manca l\'area del pezzo, uso l\'ingombro.');
  }
  if (!vol) o.manca.push('scrivi spessore e misure per avere il peso');
  if (!mat) o.manca.push('scegli il materiale');
  else if (!(mat.densita > 0)) o.manca.push('manca la densità di ' + mat.nome + ': scrivila in Impostazioni');
  if (vol && mat && mat.densita > 0) {
    o.pesoKg = M.pesoRiga(vol, sp, mat);
    var sfrido = M.num(imp.sfrido) || 0;
    o.pesoConSfridoKg = o.pesoKg * (1 + sfrido / 100);
    var pr = M.num(mat.eurkg);
    if (pr == null) o.manca.push('manca il prezzo al kg di ' + mat.nome + ': scrivilo in Impostazioni');
    else o.materiale_c = Math.round(o.pesoConSfridoKg * pr * 100 + 1e-7);
  }
  /* laser */
  var metri = M.num(r.metri) || 0, fori = interoNN(r.fori), L2 = imp.laser || {};
  if (metri > 0) {
    if (L2.modo === 'metro') {
      var tr = null; (L2.euroMetro || []).forEach(function (x) { if (sp && uguali(M.num(x.spessore) || -1, sp)) tr = M.num(x.eur); });
      if (!sp) { /* già segnalato */ }
      else if (tr == null) o.manca.push('manca la tariffa €/metro per lo spessore ' + M.fmt(sp, 2) + ' mm: scrivila in Impostazioni');
      else o.laser_c = Math.round(metri * tr * 100 + 1e-7);
    } else {
      var eo = M.num(L2.euroOra), vel = null;
      if (mat && sp) (L2.velocita || []).forEach(function (x) { if (x.materiale === mat.id && uguali(M.num(x.spessore) || -1, sp)) vel = pos(x.mmin); });
      if (eo == null) o.manca.push('manca la tariffa €/ora del laser: scrivila in Impostazioni');
      if (mat && sp && vel == null) o.manca.push('manca la velocità di taglio per ' + mat.nome + ' ' + M.fmt(sp, 2) + ' mm: scrivila in Impostazioni');
      if (vel != null) {
        o.laserMin = metri / vel;
        if (eo != null) o.laser_c = Math.round(o.laserMin / 60 * eo * 100 + 1e-7);
      }
    }
  } else o.avvisi.push('Metri di taglio non scritti: il laser non è contato.');
  /* sfondamenti: ogni foro e il contorno esterno partono con uno sfondamento (si può correggere a mano) */
  var sfN = r.sfond !== null && r.sfond !== undefined && r.sfond !== '' && M.num(r.sfond) != null ? interoNN(r.sfond) : (metri > 0 || fori > 0 ? fori + 1 : 0);
  o.sfondN = sfN;
  if (sfN > 0) {
    var ef = M.num(L2.euroForo);
    if (ef == null) o.manca.push('manca il costo per sfondamento: scrivilo in Impostazioni (anche 0)');
    else o.sfond_c = Math.round(sfN * ef * 100 + 1e-7);
  }
  /* pieghe */
  var np = interoNN(r.pieghe); o.piegheN = np;
  if (np > 0) {
    var epi = M.num(imp.euroPiega);
    if (epi == null) o.manca.push('manca il costo della piega: scrivilo in Impostazioni');
    else o.pieghe_c = Math.round(np * epi * 100 + 1e-7);
  }
  o.unit_c = o.materiale_c + o.laser_c + o.sfond_c + o.pieghe_c;
  o.tot_c = o.unit_c * qta;
  return o;
};

/* Una fase del lavoro: ore × costo orario della figura, oppure quantità × costo fisso */
M.calcolaFase = function (f, imp) {
  var def = trova(imp.fasi, f.faseId), o = { manca: [], cost_c: 0, nome: def ? def.nome : '?', tipo: def ? def.tipo : '' };
  var q = M.num(f.qta); if (q == null || q < 0) q = 0;
  if (!def) { o.manca.push('questa fase non c\'è più in Impostazioni'); return o; }
  if (def.tipo === 'fisso') {
    var c = M.num(def.costo);
    if (c == null) o.manca.push('manca il costo di «' + def.nome + '»: scrivilo in Impostazioni');
    else o.cost_c = Math.round(q * c * 100 + 1e-7);
  } else {
    var fig = trova(imp.figure, f.figura || def.figura);
    if (!fig) o.manca.push('scegli chi fa «' + def.nome + '» (figura di lavoro)');
    else {
      o.figuraNome = fig.nome;
      var eo = M.num(fig.euroOra);
      if (eo == null) o.manca.push('manca il costo orario di ' + fig.nome + ': scrivilo in Impostazioni');
      else o.cost_c = Math.round(q * eo * 100 + 1e-7);
    }
  }
  return o;
};

/* Il preventivo intero. d = dati del preventivo (righe, fasi, extra, opzioni), imp = impostazioni. */
M.calcola = function (d, imp) {
  d = d || {}; imp = imp || M.impDefault();
  var out = { righe: [], fasi: [], extra: [], mancanti: [] };
  (d.righe || []).forEach(function (r, i) {
    var c = M.calcolaRiga(r, imp); c.nome = r.nome || ('Pezzo ' + (i + 1));
    out.righe.push(c);
    c.manca.forEach(function (m) { out.mancanti.push(c.nome + ': ' + m); });
  });
  (d.fasi || []).forEach(function (f) {
    var c = M.calcolaFase(f, imp); out.fasi.push(c);
    c.manca.forEach(function (m) { out.mancanti.push('Fase ' + c.nome + ': ' + m); });
  });
  (d.extra || []).forEach(function (e) {
    var c = { cost_c: 0, manca: [] };
    if (M.num(e.importo) != null) c.cost_c = M.cent(e.importo);
    else if (String(e.desc || '').trim()) c.manca.push('scrivi l\'importo');
    out.extra.push(c);
    c.manca.forEach(function (m) { out.mancanti.push('Voce «' + (e.desc || '') + '»: ' + m); });
  });
  var sum = function (a, k) { var t = 0; a.forEach(function (x) { t += x[k]; }); return t; };
  out.costoRighe = sum(out.righe, 'tot_c'); out.costoFasi = sum(out.fasi, 'cost_c'); out.costoExtra = sum(out.extra, 'cost_c');
  out.costo = out.costoRighe + out.costoFasi + out.costoExtra;
  /* peso di tutto il lavoro: ogni pezzo × la sua quantità (null se manca il peso di un pezzo) */
  out.pesoTotKg = out.righe.length && out.righe.every(function (c) { return c.pesoKg != null; }) ? out.righe.reduce(function (t, c) { return t + c.pesoKg * c.qta; }, 0) : null;
  out.pesoTotSfridoKg = out.pesoTotKg == null ? null : out.righe.reduce(function (t, c) { return t + (c.pesoConSfridoKg != null ? c.pesoConSfridoKg : c.pesoKg) * c.qta; }, 0);
  out.vuoto = !(d.righe || []).length && !(d.fasi || []).length && !(d.extra || []).length;
  /* difficoltà */
  var df = trova(imp.difficolta, d.difficolta), coef = df ? M.num(df.coef) : null;
  out.coef = coef != null && coef > 0 ? coef : 1;
  out.costoDiff = Math.round(out.costo * out.coef + 1e-7);
  /* ricarico: quello del preventivo, altrimenti quello delle impostazioni, altrimenti niente */
  var ric = M.num(d.ricarico); if (ric == null) ric = M.num(imp.ricarico); if (ric == null) ric = 0;
  out.ricaricoPerc = ric;
  out.conRicarico = Math.round(out.costoDiff * (1 + ric / 100) + 1e-7);
  /* sconto */
  var sp = M.num(d.scontoPerc) || 0, se = M.cent(d.scontoEuro);
  out.scontoPerc_c = sp > 0 ? Math.round(out.conRicarico * sp / 100 + 1e-7) : 0;
  out.scontoEuro_c = se > 0 ? se : 0;
  out.dopoSconto = Math.max(0, out.conRicarico - out.scontoPerc_c - out.scontoEuro_c);
  /* arrotondamento del prezzo senza IVA */
  out.arrot = d.arrot || imp.arrotondamento || 'nessuno';
  out.imponibile = M.arrotonda(out.dopoSconto, out.arrot);
  var al = M.num(d.aliquota); if (al == null) al = M.num(imp.iva); if (al == null) al = 22;
  out.aliquota = al;
  out.iva = Math.round(out.imponibile * al / 100 + 1e-7);
  out.totale = out.imponibile + out.iva;
  /* prezzi per riga (per il cliente): i costi interni di fasi e voci a corpo si dividono sui pezzi, il totale resta esatto */
  var voci = out.righe.map(function (c, i) { return { nome: c.nome, qta: c.qta, peso: c.tot_c, i: i }; });
  if (!voci.length && (out.imponibile > 0 || !out.vuoto)) voci = [{ nome: 'Lavorazione a corpo', qta: 1, peso: 1, corpo: true }];
  var pesi = voci.map(function (v) { return v.peso > 0 ? v.peso : 0; });
  if (!pesi.some(function (p) { return p > 0; })) pesi = voci.map(function (v) { return v.qta; });
  var imps = M.ripartisci(out.imponibile, pesi), ivas = M.ripartisci(out.iva, imps);
  out.voci = voci.map(function (v, k) {
    var tot = imps[k], totIva = tot + ivas[k];
    return { nome: v.nome, qta: v.qta, corpo: !!v.corpo, i: v.i, imp_c: tot, iva_c: ivas[k], conIva_c: totIva,
      unit_c: Math.round(tot / v.qta), unitConIva_c: Math.round(totIva / v.qta) };
  });
  out.conIva = !!d.conIva;
  out.mostra = out.conIva ? out.totale : out.imponibile;
  out.completo = out.mancanti.length === 0 && !out.vuoto;
  return out;
};

/* Consuntivo: previsto contro reale. cons = {materiale, laser, fasi:{id:ore}, extra:{id:euro}} (vuoto = come previsto). */
M.calcolaConsuntivo = function (d, imp, cons) {
  cons = cons || {}; cons.fasi = cons.fasi || {}; cons.extra = cons.extra || {};
  var c = M.calcola(d, imp), o = { voci: [], previsto: 0, reale: 0 };
  var mat = 0, las = 0;
  c.righe.forEach(function (r) { mat += r.materiale_c * r.qta; las += (r.laser_c + r.sfond_c + r.pieghe_c) * r.qta; });
  function dato(v) { var n = M.num(v); return n == null ? null : n; }
  var mr = dato(cons.materiale), lr = dato(cons.laser);
  o.voci.push({ chiave: 'materiale', nome: 'Materiale', prev_c: mat, reale_c: mr == null ? mat : M.cent(mr), inserito: mr != null });
  o.voci.push({ chiave: 'laser', nome: 'Laser, sfondamenti e pieghe', prev_c: las, reale_c: lr == null ? las : M.cent(lr), inserito: lr != null });
  (d.fasi || []).forEach(function (f, i) {
    var prev = c.fasi[i], ore = dato(cons.fasi[f.id]);
    var reale = ore == null ? prev.cost_c : M.calcolaFase({ faseId: f.faseId, figura: f.figura, qta: ore }, imp).cost_c;
    o.voci.push({ chiave: 'fase:' + f.id, nome: prev.nome + (prev.tipo === 'fisso' ? '' : ' (ore)'), prev_c: prev.cost_c, reale_c: reale, inserito: ore != null, orePrev: M.num(f.qta) || 0, oreReali: ore });
  });
  (d.extra || []).forEach(function (e, i) {
    var prev = c.extra[i], v = dato(cons.extra[e.id]);
    o.voci.push({ chiave: 'extra:' + e.id, nome: e.desc || 'Voce a corpo', prev_c: prev.cost_c, reale_c: v == null ? prev.cost_c : M.cent(v), inserito: v != null });
  });
  o.voci.forEach(function (v) { o.previsto += v.prev_c; o.reale += v.reale_c; v.diff_c = v.reale_c - v.prev_c; });
  o.ricavo = c.imponibile;
  o.marginePrev = o.ricavo - o.previsto;
  o.margine = o.ricavo - o.reale;
  o.marginePerc = o.ricavo > 0 ? o.margine / o.ricavo * 100 : null;
  o.marginePrevPerc = o.ricavo > 0 ? o.marginePrev / o.ricavo * 100 : null;
  o.scartoPerc = o.previsto > 0 ? (o.reale - o.previsto) / o.previsto * 100 : null;
  return o;
};

/* Testo del riepilogo (WhatsApp / copia). Prezzi nel modo scelto (con o senza IVA). */
M.dataIt = function (iso) { var p = String(iso || '').slice(0, 10).split('-'); return p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : ''; };
M.fineValidita = function (iso, giorni) {
  var p = String(iso || '').slice(0, 10).split('-').map(Number), g = M.num(giorni);
  if (p.length !== 3 || !p[0] || g == null || g <= 0) return '';
  var dt = new Date(Date.UTC(p[0], p[1] - 1, p[2] + Math.floor(g)));
  return dt.getUTCFullYear() + '-' + String(dt.getUTCMonth() + 1).padStart(2, '0') + '-' + String(dt.getUTCDate()).padStart(2, '0');
};
M.dettaglioRiga = function (r, imp) {
  var mat = trova(imp.materiali, r.materiale), p = [];
  if (mat) p.push(mat.nome);
  if (M.num(r.spessore)) p.push('sp. ' + M.fmt(M.num(r.spessore), 2) + ' mm');
  if (M.num(r.L) && M.num(r.H)) p.push(M.fmt(M.num(r.L), 1) + ' × ' + M.fmt(M.num(r.H), 1) + ' mm');
  return p.join(' · ');
};
M.riepilogoTesto = function (p, c, imp) {
  var t = [], int = imp.intestazione || {}, d = p.dati || {};
  if (int.nome) t.push(int.nome);
  t.push('Preventivo n. ' + p.numero + ' del ' + M.dataIt(p.data));
  if (p.cliente_nome) t.push('Cliente: ' + p.cliente_nome);
  if (p.titolo) t.push('Oggetto: ' + p.titolo);
  t.push('');
  c.voci.forEach(function (v) {
    var r = !v.corpo && v.i != null ? (d.righe || [])[v.i] : null;
    var det = r ? M.dettaglioRiga(r, imp) : '';
    var unit = c.conIva ? v.unitConIva_c : v.unit_c, tot = c.conIva ? v.conIva_c : v.imp_c;
    t.push('- ' + v.nome + (det ? ' (' + det + ')' : '') + ': ' + v.qta + ' × ' + M.euro(unit) + ' = ' + M.euro(tot));
  });
  t.push('');
  if (c.conIva) { t.push('Imponibile: ' + M.euro(c.imponibile)); t.push('IVA ' + M.fmt(c.aliquota, 2) + '%: ' + M.euro(c.iva)); t.push('TOTALE con IVA: ' + M.euro(c.totale)); }
  else t.push('TOTALE (IVA esclusa): ' + M.euro(c.imponibile));
  if (c.aliquota === 0 && String(d.notaIva0 || '').trim()) t.push(String(d.notaIva0).trim());
  var fine = M.fineValidita(p.data, imp.validita);
  if (fine) t.push('Offerta valida fino al ' + M.dataIt(fine));
  if (String(imp.condizioni || '').trim()) { t.push(''); t.push(String(imp.condizioni).trim()); }
  return t.join('\n');
};
/* Testo dei dati per la fattura (per l'ufficio / il commercialista) */
M.fatturaTesto = function (p, c, imp) {
  var t = [], d = p.dati || {};
  t.push('QUESTO NON È UNA FATTURA: la fattura la fa l\'ufficio.');
  t.push('Dati per la fattura · preventivo n. ' + p.numero + ' del ' + M.dataIt(p.data));
  t.push('Cliente: ' + (p.cliente_nome || ''));
  if (d.clienteIva) t.push('Partita IVA / codice fiscale: ' + d.clienteIva);
  if (d.clienteIndirizzo) t.push('Indirizzo: ' + d.clienteIndirizzo);
  if (p.titolo) t.push('Oggetto: ' + p.titolo);
  t.push('');
  c.voci.forEach(function (v) {
    t.push('- ' + v.nome + ' | quantità ' + v.qta + ' | prezzo unitario ' + M.euro(v.unit_c) + ' | totale ' + M.euro(v.imp_c));
  });
  t.push('');
  t.push('Imponibile: ' + M.euro(c.imponibile));
  t.push('Aliquota IVA proposta: ' + M.fmt(c.aliquota, 2) + '% (la conferma l\'ufficio)');
  t.push('IVA: ' + M.euro(c.iva));
  t.push('Totale: ' + M.euro(c.totale));
  if (c.aliquota === 0 && String(d.notaIva0 || '').trim()) t.push('Nota: ' + String(d.notaIva0).trim());
  if (String(imp.condizioni || '').trim()) t.push('Condizioni: ' + String(imp.condizioni).trim());
  return t.join('\n');
};

/* ---- Dati dal disegno (Disegni / Pezzo veloce): area netta, perimetro di taglio, fori ---- */
function perimetro(pol) {
  var t = 0;
  for (var i = 0; i < pol.length; i++) { var a = pol[i], b = pol[(i + 1) % pol.length]; t += Math.hypot(b[0] - a[0], b[1] - a[1]); }
  return t;
}
function areaPol(pol) {
  var a = 0;
  for (var i = 0, j = pol.length - 1; i < pol.length; j = i++) a += (pol[j][0] + pol[i][0]) * (pol[j][1] - pol[i][1]);
  return Math.abs(a / 2);
}
/* A = analisi del disegno ({L,H,pezzi:[{esterno:{pol},fori:[{pol}]}],pieghe:[]}) */
M.datiDaAnalisi = function (A, o) {
  o = o || {};
  var per = 0, area = 0, fori = 0;
  (A.pezzi || []).forEach(function (p) {
    if (p.esterno && p.esterno.pol) { per += perimetro(p.esterno.pol); area += areaPol(p.esterno.pol); }
    (p.fori || []).forEach(function (f) { if (f.pol) { per += perimetro(f.pol); area -= areaPol(f.pol); fori++; } });
  });
  /* area esatta (bordi curvi compresi) per il peso, se c'è il motore dei disegni */
  try { if (window.DIS && window.DIS.areaNetta) { var an = window.DIS.areaNetta(A); if (an > 0) area = an; } } catch (e) {}
  return {
    origine: o.origine || 'dxf', nome: o.nome || 'Pezzo', L: A.L ? Math.round(A.L * 100) / 100 : null, H: A.H ? Math.round(A.H * 100) / 100 : null,
    areaNetta: area > 0 ? Math.round(area * 10) / 10 : null, metri: per > 0 ? Math.round(per) / 1000 : null,
    fori: fori, pieghe: (A.pieghe || []).length, spessore: o.spessore || null, materialeTesto: o.materiale || '', qta: o.qta || 1
  };
};
/* Prova a capire a quale materiale delle impostazioni corrisponde il testo del disegno (se non è chiaro: nessuno) */
M.trovaMateriale = function (testo, imp) {
  var t = String(testo || '').toLowerCase().trim();
  if (!t) return '';
  var m = (imp.materiali || []).filter(function (x) { var n = x.nome.toLowerCase(); return n === t || n.indexOf(t) !== -1 || t.indexOf(n) !== -1; })[0];
  if (m) return m.id;
  var chiavi = [[/inox|aisi|304|316/, 'inox'], [/zinc/, 'zincato'], [/allum|alu|anticorodal/, 'alluminio'], [/ferro|acciaio|s235|s275|s355|fe\s*360|fe360/, 'acciaio']];
  for (var i = 0; i < chiavi.length; i++) if (chiavi[i][0].test(t)) { var k = (imp.materiali || []).filter(function (x) { var n = x.nome.toLowerCase(); return n.indexOf(chiavi[i][1]) !== -1 && (chiavi[i][1] !== 'acciaio' || !/inox|zinc/.test(n)); }); if (k.length === 1) return k[0].id; }
  return '';
};


/* ============ INTERFACCIA ============
   Si collega a index.html con PREV.init({...}) (le funzioni del pannello: h, icona, go, S, sb...). Gli elementi si costruiscono con h() e textContent, senza eval.
   I prezzi stanno solo nel database (tabelle officina_preventivi*): mai nella cache del service worker. */
if (typeof document === 'undefined') { radice.PREV_MOTORE = M; if (typeof module !== 'undefined' && module.exports) module.exports = M; return; }

var C = null;
var h = null;
var P = {
  tab: 'lista', imp: null, impEsiste: false, impErr: '', impCaricando: false, lista: null, listaErr: '', listaCaricando: false, filtro: 'tutti', cerca: '',
  cur: null, cons: null, storico: null, coda: [], root: null, viewers: [], salvaT: null, impT: null, consT: null, salvando: false, rifare: false,
  statoEl: null, impStatoEl: null, mostraFattura: false, aperturaErr: '', consErr: ''
};
function sb() { return C.getSb(); }
function nid() { return Math.random().toString(36).slice(2, 9) + Date.now().toString(36).slice(-3); }
function clone(o) { return JSON.parse(JSON.stringify(o)); }
function oggiIso() { var n = new Date(); return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-' + String(n.getDate()).padStart(2, '0'); }
async function utenteId() { var r = await sb().auth.getSession(); return r.data.session.user.id; }
function stessoNome(a, b) { return String(a || '').trim().toLowerCase() === String(b || '').trim().toLowerCase(); }
function clientiNomi() { return (C.S.clienti || []).map(function (c) { return c.nome; }).sort(function (a, b) { return a.localeCompare(b, 'it'); }); }
function numIn(v) { return v == null ? '' : String(v).replace('.', ','); }

var STATI = [['bozza', 'Bozza'], ['inviato', 'Inviato'], ['accettato', 'Accettato'], ['rifiutato', 'Rifiutato']];
var ALIQUOTE = [22, 10, 4, 0];
function nomeStato(s) { var x = STATI.filter(function (a) { return a[0] === s; })[0]; return x ? x[1] : s; }

/* ---- stile (iniettato qui: in index.html non si tocca il CSS) ---- */
var CSS = [
  '.pv{max-width:1100px;margin:0 auto;font-size:17px;text-align:left}',
  '.pv h2{font-size:22px;margin:0 0 6px}',
  '.pv h3{font-size:19px;margin:0 0 6px}',
  '.pv p{margin:0 0 8px}',
  '.pv-card{background:var(--card-solid,var(--card));border:1px solid var(--card-edge,var(--line));border-radius:18px;padding:16px 16px;margin:0 0 16px;min-width:0}',
  '.pv-aiuto{font-size:16px;color:var(--muted);margin:4px 0 0}',
  '.pv-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:10px 12px;margin:0 0 8px}',
  '.pv-grid.largo{grid-template-columns:repeat(auto-fit,minmax(240px,1fr))}',
  '.pv-f{display:block;min-width:0}',
  '.pv-et{display:block;font-weight:600;font-size:16px;margin:0 0 4px}',
  '.pv-f input,.pv-f select,.pv-f textarea{width:100%;min-height:48px;font-size:18px;padding:8px 12px;border:1px solid var(--line);border-radius:12px;background:var(--field);color:var(--text);box-sizing:border-box;font-family:inherit}',
  '.pv-f textarea{min-height:96px;resize:vertical}',
  '.pv-f input.pv-err{border-color:var(--red);border-width:2px}',
  '.pv-tabs{display:flex;gap:8px;flex-wrap:wrap;margin:0 0 14px}',
  '.pv-tabs .btn[aria-pressed="true"],.pv-chip[aria-pressed="true"]{background:var(--primary);color:var(--on-primary);border-color:var(--primary);font-weight:700}',
  '.pv-chip{min-height:48px;padding:0 16px;border:1px solid var(--line);border-radius:24px;background:var(--field);color:var(--text);font-size:17px;cursor:pointer;font-weight:600}',
  '.pv-chips{display:flex;gap:8px;flex-wrap:wrap;margin:6px 0 8px}',
  '.pv-riga-top{display:flex;gap:10px;align-items:flex-end;flex-wrap:wrap;margin:0 0 8px}',
  '.pv-riga-top .pv-f{flex:1 1 200px}',
  '.pv-iva{display:flex;gap:0;margin:0 0 10px;border:2px solid var(--primary);border-radius:14px;overflow:hidden}',
  '.pv-iva button{flex:1;min-height:60px;border:0;background:var(--field);color:var(--text);font-size:21px;font-weight:700;cursor:pointer}',
  '.pv-iva button[aria-pressed="true"]{background:var(--primary);color:var(--on-primary)}',
  '.pv-tot{font-size:32px;font-weight:800;margin:4px 0}',
  '.pv-sub{font-size:17px;color:var(--muted)}',
  '.pv-manca{color:var(--red-text);font-weight:700;font-size:16px;margin:2px 0}',
  '.pv-avv{background:var(--amber-bg);color:var(--amber);border-radius:12px;padding:10px 12px;font-weight:600;margin:0 0 10px}',
  '.pv-ok{background:var(--ok-bg);color:var(--ok);border-radius:12px;padding:10px 12px;font-weight:600;margin:0 0 10px}',
  '.pv-calcolo{background:var(--primary-soft);border-radius:12px;padding:10px 12px;margin:6px 0 0;font-size:16px}',
  '.pv-calcolo p{margin:0 0 3px}',
  '.pv-riga-lista.sel{justify-content:flex-start}.pv-riga-lista.sel.on{border-color:var(--danger,#c0392b);box-shadow:inset 0 0 0 1px var(--danger,#c0392b)}' +
  '.pv-spunta{flex:0 0 28px;width:28px;height:28px;border-radius:8px;border:2px solid var(--line,#c9ced8);display:inline-flex;align-items:center;justify-content:center;font-weight:800;font-size:18px}' +
  '.pv-riga-lista.sel.on .pv-spunta{background:var(--danger,#c0392b);border-color:var(--danger,#c0392b);color:#fff}.pv-elim-lista{margin:0 0 10px;padding-left:20px}.pv-selbar{flex-wrap:wrap}' +
  '.pv-riga-lista{display:flex;gap:10px;align-items:center;justify-content:space-between;width:100%;text-align:left;min-height:64px;padding:10px 14px;margin:0 0 8px;border:1px solid var(--line);border-radius:14px;background:var(--field);color:var(--text);cursor:pointer;font-size:17px}',
  '.pv-riga-lista b{font-size:18px}',
  '.pv-badge{display:inline-block;padding:2px 10px;border-radius:999px;font-size:15px;font-weight:700;background:var(--primary-soft);color:var(--primary-text)}',
  '.pv-badge.acc{background:var(--ok-bg);color:var(--ok)}.pv-badge.rif{background:var(--red-bg);color:var(--red-text)}.pv-badge.inc{background:var(--amber-bg);color:var(--amber)}',
  '.pv-azioni{display:flex;gap:8px;flex-wrap:wrap}',
  '.pv-azioni .btn{min-height:52px}',
  '.pv-tab{width:100%;border-collapse:collapse;font-size:16px}',
  '.pv-tab th,.pv-tab td{padding:6px 8px;border-bottom:1px solid var(--sep);text-align:left;vertical-align:top}',
  '.pv-tab td.d,.pv-tab th.d{text-align:right;white-space:nowrap}',
  '.pv-fattura{border:3px solid var(--red);border-radius:14px;padding:12px;margin:0 0 12px}',
  '.pv-fattura .pv-grande{font-size:22px;font-weight:800;color:var(--red-text);margin:0 0 6px}',
  '.pv-pre{white-space:pre-wrap;font-family:inherit;background:var(--field);border:1px solid var(--line);border-radius:12px;padding:10px 12px;font-size:16px;margin:0 0 10px}',
  '.pv details>summary{cursor:pointer;font-weight:700;font-size:18px;min-height:48px;display:flex;align-items:center}',
  '.pv-stato{font-size:16px;color:var(--muted)}',
  '.pv-x{min-height:48px;min-width:48px}',
  '@media (max-width:520px){.pv-grid{grid-template-columns:1fr 1fr}.pv-f:has(select){grid-column:1/-1}.pv-riga-top{display:block}.pv-riga-top .pv-f{margin:0 0 8px}.pv-grid.largo{grid-template-columns:1fr}.pv-tot{font-size:28px}}',
  /* stampa */
  '#prev-stampa{display:none}',
  '@media print{',
  '@page{size:A4;margin:14mm}',
  'body.prev-stampa-on>*:not(#prev-stampa){display:none !important}',
  'body.prev-stampa-on #prev-stampa{display:block !important;color:#000;background:#fff;font:11pt/1.4 Arial,Helvetica,sans-serif}',
  'html,body{background:#fff !important;background-image:none !important}',
  '#prev-stampa h1{font-size:20pt;margin:0 0 2mm;color:#000}',
  '#prev-stampa .ps-int{font-size:10.5pt;margin:0 0 6mm;padding:0 0 3mm;border-bottom:1.5pt solid #000}',
  '#prev-stampa .ps-int b{font-size:15pt;display:block}',
  '#prev-stampa .ps-riga{margin:0 0 1.5mm}',
  '#prev-stampa table{width:100%;border-collapse:collapse;margin:4mm 0}',
  '#prev-stampa th,#prev-stampa td{border:1pt solid #000;padding:2mm;text-align:left;vertical-align:top;color:#000;background:#fff}',
  '#prev-stampa th.d,#prev-stampa td.d{text-align:right;white-space:nowrap}',
  '#prev-stampa tr{break-inside:avoid}',
  '#prev-stampa .ps-tot td{font-weight:700}',
  '#prev-stampa .ps-nota{white-space:pre-wrap;margin:3mm 0}',
  '#prev-stampa .ps-avviso{border:3pt solid #000;padding:3mm;font-size:15pt;font-weight:700;text-align:center;margin:0 0 5mm}',
  '}'
].join('\n');
function iniettaStile() {
  if (document.getElementById('pv-css')) return;
  var s = document.createElement('style'); s.id = 'pv-css'; s.textContent = CSS; document.head.append(s);
}

/* ---- elementi base ---- */
function lab(et, ctrl, aiuto, cls) { return h('label', { class: 'pv-f' + (cls ? ' ' + cls : '') }, [h('span', { class: 'pv-et', text: et }), ctrl, aiuto ? h('span', { class: 'pv-aiuto', text: aiuto }) : null]); }
function inNum(v, on, o) {
  o = o || {};
  var i = h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', maxlength: '14', placeholder: o.ph || '', value: numIn(v), testid: o.tid || null, 'aria-label': o.al || null });
  i.addEventListener('input', function () {
    var n = M.num(i.value), txt = i.value.trim();
    i.classList.toggle('pv-err', !!txt && n == null);
    on(n, i.value);
  });
  return i;
}
function inTxt(v, on, o) {
  o = o || {};
  var i = h('input', { type: 'text', autocomplete: 'off', maxlength: String(o.max || 200), placeholder: o.ph || '', value: v || '', testid: o.tid || null, list: o.lista || null, 'aria-label': o.al || null });
  i.addEventListener('input', function () { on(i.value); });
  return i;
}
function inArea(v, on, o) {
  o = o || {};
  var i = h('textarea', { maxlength: String(o.max || 1000), placeholder: o.ph || '', testid: o.tid || null, 'aria-label': o.al || null });
  i.value = v || '';
  i.addEventListener('input', function () { on(i.value); });
  return i;
}
function inSel(opz, val, on, o) {
  o = o || {};
  var s = h('select', { testid: o.tid || null, 'aria-label': o.al || null });
  opz.forEach(function (x) { s.append(h('option', { value: x.v, text: x.t })); });
  s.value = val == null ? '' : String(val);
  if (s.value !== (val == null ? '' : String(val))) s.value = opz.length && opz[0].v === '' ? '' : s.value;
  s.addEventListener('change', function () { on(s.value); });
  return s;
}
function btn(testo, fn, cls, tid, extra) { return h('button', Object.assign({ class: 'btn' + (cls ? ' ' + cls : ''), text: testo, testid: tid || null, onclick: fn }, extra || {})); }
function card(titolo, aiuto, kids, tid) {
  return h('section', { class: 'pv-card', testid: tid || null }, [titolo ? h('h3', { text: titolo }) : null, aiuto ? h('p', { class: 'pv-aiuto', text: aiuto }) : null].concat(kids));
}
function conserva(fn) { var y = window.scrollY; fn(); try { window.scrollTo(0, y); } catch (e) {} }

/* ============ Caricamento e salvataggio: impostazioni ============ */
async function caricaImp() {
  if (P.imp || P.impCaricando) return;
  P.impCaricando = true;
  try {
    var r = await sb().from('officina_preventivi_impostazioni').select('dati').maybeSingle();
    if (r.error) throw r.error;
    P.impEsiste = !!r.data;
    P.imp = M.impUnisci(r.data ? r.data.dati : null);
    P.impErr = '';
  } catch (e) { P.impErr = C.errText(e); }
  P.impCaricando = false;
  ridisegna();
}
function impSalvaSubito() { clearTimeout(P.impT); P.impT = null; return salvaImp(); }
function impPianifica() {
  if (P.impStatoEl) P.impStatoEl.textContent = 'Modifiche non ancora salvate…';
  clearTimeout(P.impT); P.impT = setTimeout(salvaImp, 900);
}
async function salvaImp() {
  P.impT = null;
  if (!P.imp) return false;
  try {
    var uid = await utenteId();
    var r = await sb().from('officina_preventivi_impostazioni').upsert({ user_id: uid, dati: P.imp, aggiornato_il: new Date().toISOString() }, { onConflict: 'user_id' });
    if (r.error) throw r.error;
    P.impEsiste = true;
    if (P.impStatoEl) P.impStatoEl.textContent = 'Impostazioni salvate ✓';
    /* i preventivi in bozza usano le tariffe di adesso: rifaccio i conti */
    if (P.cur && P.cur.stato === 'bozza') { try { P.calc = M.calcola(P.cur.dati, P.imp); } catch (e) {} }
    return true;
  } catch (e) {
    if (P.impStatoEl) P.impStatoEl.textContent = 'Non salvato: ' + C.errText(e);
    C.showError('Le impostazioni non sono state salvate. ' + C.errText(e));
    return false;
  }
}

/* ============ Elenco ============ */
async function caricaLista() {
  if (P.listaCaricando) return;
  P.listaCaricando = true;
  try {
    var r = await sb().from('officina_preventivi').select('id,numero,anno,progressivo,data,stato,cliente_nome,titolo,imponibile_cent,iva_cent,totale_cent,completo,lavoro_id,con_iva:dati->>conIva')
      .order('anno', { ascending: false }).order('progressivo', { ascending: false }).limit(300);
    if (r.error) throw r.error;
    P.lista = r.data || []; P.listaErr = '';
    var c = await sb().from('officina_preventivi_consuntivi').select('id,preventivo_id,costo_previsto_cent,costo_reale_cent,ricavo_cent,margine_cent,chiuso_il').order('chiuso_il', { ascending: false }).limit(100);
    P.storico = c.error ? [] : (c.data || []);
  } catch (e) { P.listaErr = C.errText(e); P.lista = P.lista || []; }
  P.listaCaricando = false;
  ridisegna();
}
function datiVuoti() {
  var I = P.imp;
  return { righe: [], fasi: [], extra: [], conIva: false, aliquota: I.iva != null ? I.iva : 22, notaIva0: '', difficolta: I.difficolta[0] ? I.difficolta[0].id : '',
    ricarico: null, scontoPerc: null, scontoEuro: null, arrot: null, clienteIva: '', clienteIndirizzo: '', snap: null };
}
/* Crea un preventivo nuovo con il numero progressivo dell'anno (2026-001, 2026-002...) */
async function creaPrev(base) {
  var anno = new Date().getFullYear();
  base = base || {};
  for (var t = 0; t < 5; t++) {
    var q = await sb().from('officina_preventivi').select('progressivo').eq('anno', anno).order('progressivo', { ascending: false }).limit(1);
    if (q.error) throw q.error;
    var prog = (q.data && q.data[0] ? q.data[0].progressivo : 0) + 1;
    var riga = { anno: anno, progressivo: prog, data: oggiIso(), stato: 'bozza', cliente_id: base.cliente_id || null, cliente_nome: base.cliente_nome || null, titolo: base.titolo || null, dati: base.dati || datiVuoti() };
    var c = M.calcola(riga.dati, P.imp);
    riga.imponibile_cent = c.imponibile; riga.iva_cent = c.iva; riga.totale_cent = c.totale; riga.completo = c.completo;
    var ins = await sb().from('officina_preventivi').insert(riga).select('*').single();
    if (ins.error) { if (ins.error.code === '23505') continue; throw ins.error; }
    return ins.data;
  }
  throw new Error('numero occupato');
}
function normalizza(row) {
  var d = row.dati || {}, v = datiVuoti();
  Object.keys(v).forEach(function (k) { if (d[k] === undefined) d[k] = v[k]; });
  d.righe.forEach(function (r) { if (!r.id) r.id = nid(); });
  d.fasi.forEach(function (r) { if (!r.id) r.id = nid(); });
  d.extra.forEach(function (r) { if (!r.id) r.id = nid(); });
  row.dati = d;
  return row;
}
async function apriPrev(id) {
  P.aperturaErr = '';
  try {
    if (!P.imp) { await caricaImp(); if (!P.imp) throw new Error('imp'); }
    var r = await sb().from('officina_preventivi').select('*').eq('id', id).single();
    if (r.error) throw r.error;
    P.cur = normalizza(r.data); P.mostraFattura = false;
    var c = await sb().from('officina_preventivi_consuntivi').select('*').eq('preventivo_id', id).maybeSingle();
    P.cons = c && !c.error && c.data ? c.data : null;
    P.consBozza = P.cons ? clone(P.cons.dati || {}) : { materiale: null, laser: null, fasi: {}, extra: {}, note: '' };
    P.tab = 'prev';
    if (P.coda.length) { var n = P.coda.length; aggiungiCoda(); C.showSaved(n === 1 ? 'Pezzo messo nel preventivo ✓' : n + ' pezzi messi nel preventivo ✓'); }
    ridisegna(); window.scrollTo(0, 0);
  } catch (e) { P.aperturaErr = 'Non riesco ad aprire il preventivo. ' + C.errText(e); ridisegna(); }
}
function impEff(p) { return p.stato === 'bozza' || !p.dati.snap ? P.imp : p.dati.snap; }
function ricalcola() { P.calc = M.calcola(P.cur.dati, impEff(P.cur)); return P.calc; }

/* ---- salvataggio del preventivo (si salva da solo dopo un attimo) ---- */
function pianificaSalva() {
  if (P.statoEl) P.statoEl.textContent = 'Modifiche non ancora salvate…';
  clearTimeout(P.salvaT); P.salvaT = setTimeout(salvaPrev, 900);
}
async function salvaPrev(esplicito) {
  clearTimeout(P.salvaT); P.salvaT = null;
  var p = P.cur;
  if (!p) return false;
  if (P.salvando) { P.rifare = true; return false; }
  P.salvando = true;
  if (P.statoEl) P.statoEl.textContent = 'Salvo…';
  var ok = false;
  try {
    var c = M.calcola(p.dati, impEff(p));
    var riga = { data: p.data, stato: p.stato, cliente_id: p.cliente_id || null, cliente_nome: String(p.cliente_nome || '').slice(0, 200) || null, titolo: String(p.titolo || '').slice(0, 200) || null,
      lavoro_id: p.lavoro_id || null, dati: p.dati, imponibile_cent: c.imponibile, iva_cent: c.iva, totale_cent: c.totale, completo: c.completo, aggiornato_il: new Date().toISOString() };
    var r = await sb().from('officina_preventivi').update(riga).eq('id', p.id);
    if (r.error) throw r.error;
    ok = true;
    if (P.statoEl) P.statoEl.textContent = 'Salvato ✓';
    if (esplicito === true) C.showSaved();
    if (P.lista) { var x = P.lista.filter(function (y) { return y.id === p.id; })[0]; if (x) { x.stato = p.stato; x.data = p.data; x.cliente_nome = riga.cliente_nome; x.titolo = riga.titolo; x.imponibile_cent = c.imponibile; x.iva_cent = c.iva; x.totale_cent = c.totale; x.completo = c.completo; x.lavoro_id = riga.lavoro_id; x.con_iva = p.dati.conIva ? 'true' : 'false'; } }
  } catch (e) {
    if (P.statoEl) P.statoEl.textContent = 'Non salvato: ' + C.errText(e);
    C.showError('Il preventivo non è stato salvato. ' + C.errText(e));
  }
  P.salvando = false;
  if (P.rifare) { P.rifare = false; return salvaPrev(esplicito); }
  return ok;
}
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') { if (P.salvaT) salvaPrev(); if (P.impT) salvaImp(); if (P.consT) salvaCons(); } });
window.addEventListener('pagehide', function () { if (P.salvaT) salvaPrev(); if (P.impT) salvaImp(); if (P.consT) salvaCons(); });

/* ============ Pezzi che arrivano da Disegni ============ */
function rigaDaDati(x) {
  return { id: nid(), nome: x.nome || 'Pezzo', origine: x.origine || 'dxf', qta: x.qta || 1, materiale: x.materiale || '', spessore: x.spessore || null, L: x.L || null, H: x.H || null,
    areaNetta: x.areaNetta || null, metri: x.metri || null, fori: x.fori != null ? x.fori : 0, sfond: null, pieghe: x.pieghe || 0, basePeso: x.areaNetta ? 'netto' : 'ingombro' };
}
function aggiungiCoda() {
  if (!P.cur) return;
  P.coda.forEach(function (x) { P.cur.dati.righe.push(rigaDaDati(x)); });
  P.coda = [];
  pianificaSalva();
}
async function accoda(dati) {
  await caricaImp();
  if (!P.imp) { C.showError('Non riesco a leggere le impostazioni dei preventivi. Riprova.'); return; }
  dati.materiale = M.trovaMateriale(dati.materialeTesto, P.imp);
  P.coda.push(dati);
  if (P.cur && P.cur.stato === 'bozza') { aggiungiCoda(); P.tab = 'prev'; C.showSaved('Pezzo messo nel preventivo ' + P.cur.numero + ' ✓'); }
  else P.tab = 'lista';
  C.go('preventivi');
}
function bottoneDisegno() {
  return h('div', { class: 'dd-box', testid: 'dis-box-preventivo' }, [
    h('h3', { class: 'dd-titolo', text: 'Preventivo' }),
    h('p', { class: 'dis-riga', text: 'Porta questo pezzo in un preventivo: ingombro, area, metri di taglio, fori, pieghe, spessore e materiale.' }),
    h('button', { class: 'btn dis-grande', testid: 'dis-metti-preventivo', text: 'Metti nel preventivo', onclick: function () {
      var DS = C.getDS();
      if (!DS || !DS.A) { C.showError('Prima apri un disegno.'); return; }
      var dati = M.datiDaAnalisi(DS.A, { nome: DS.base || DS.nome || 'Pezzo', spessore: DS.sp, materiale: DS.materiale, qta: DS.pz || 1, origine: DS.pvOrigine ? 'pezzo' : 'dxf' });
      accoda(dati);
    } })
  ]);
}

/* ============ Disegno della pagina ============ */
function view() {
  iniettaStile();
  var root = h('div', { class: 'pv', testid: 'preventivi' });
  P.root = root;
  ridisegna();
  return root;
}
function ridisegna() {
  var root = P.root;
  if (!root) return;
  P.viewers = [];
  var kids = [];
  if (!P.imp) {
    if (P.impErr) kids.push(h('div', { class: 'pv-card' }, [h('p', { class: 'pv-manca', text: P.impErr }), btn('Riprova', function () { P.impErr = ''; caricaImp(); }, 'primary', 'prev-riprova')]));
    else { kids.push(h('p', { class: 'pv-aiuto', text: 'Un attimo, carico i preventivi…' })); caricaImp(); }
    root.replaceChildren.apply(root, kids); return;
  }
  if (P.tab === 'prev' && P.cur) kids = disEditor();
  else if (P.tab === 'imp') kids = disImp();
  else kids = disLista();
  root.replaceChildren.apply(root, kids);
}
function schede() {
  return h('div', { class: 'pv-tabs', role: 'group', 'aria-label': 'Preventivi' }, [
    h('button', { class: 'btn', text: 'Preventivi', testid: 'prev-tab-lista', 'aria-pressed': P.tab !== 'imp' ? 'true' : 'false', onclick: function () { P.tab = 'lista'; ridisegna(); } }),
    h('button', { class: 'btn', text: 'Impostazioni preventivi', testid: 'prev-tab-imp', 'aria-pressed': P.tab === 'imp' ? 'true' : 'false', onclick: function () { P.tab = 'imp'; ridisegna(); } })
  ]);
}
function vaiImp() { return btn('Vai alle Impostazioni', function () { if (P.cur) { clearTimeout(P.salvaT); salvaPrev(); } P.tab = 'imp'; ridisegna(); window.scrollTo(0, 0); }, 'piccolo', 'prev-vai-imp'); }

/* ---------- Elenco ---------- */
function disLista() {
  if (P.lista === null) caricaLista();
  var k = [h('h2', { text: 'Preventivi' }), h('p', { class: 'pv-aiuto', text: 'Calcola quanto costa un lavoro, fai il preventivo per il cliente e prepara i dati per l\'ufficio.' }), schede()];
  if (P.coda.length) {
    var bozze = (P.lista || []).filter(function (x) { return x.stato === 'bozza'; }).slice(0, 5);
    k.push(h('div', { class: 'pv-card', testid: 'prev-coda' }, [
      h('h3', { text: P.coda.length === 1 ? 'Hai 1 pezzo da mettere in un preventivo' : 'Hai ' + P.coda.length + ' pezzi da mettere in un preventivo' }),
      h('p', { class: 'pv-aiuto', text: 'Scegli dove metterlo: in un preventivo nuovo o in una bozza che hai già.' }),
      h('div', { class: 'pv-azioni' }, [btn('In un preventivo nuovo', function () { nuovoPrev(); }, 'primary', 'prev-coda-nuovo')].concat(bozze.map(function (b) {
        return btn('In ' + b.numero + (b.cliente_nome ? ' · ' + b.cliente_nome : ''), function () { apriPrev(b.id); }, '', 'prev-coda-in-' + b.numero);
      })))
    ]));
  }
  /* 04/12/2026: togliere comodamente i preventivi vecchi o di prova, più di uno alla volta */
  if (P.sel) {
    var nSel = P.sel.size;
    k.push(h('div', { class: 'pv-azioni pv-selbar', style: 'margin:0 0 14px', testid: 'prev-selbar' }, [
      btn(nSel ? 'Elimina i selezionati (' + nSel + ')' : 'Tocca i preventivi da eliminare', function () { if (nSel) eliminaSelezionati(); }, 'danger', 'prev-elimina-sel'),
      btn('Seleziona tutti quelli in lista', function () { visibili().forEach(function (x) { P.sel.add(x.id); }); ridisegna(); }, '', 'prev-sel-tutti'),
      btn('Annulla', function () { P.sel = null; ridisegna(); }, '', 'prev-sel-annulla')
    ]));
  } else k.push(h('div', { class: 'pv-azioni', style: 'margin:0 0 14px' }, [btn('+ Nuovo preventivo', function () { nuovoPrev(); }, 'primary', 'prev-nuovo'),
    (P.lista || []).length ? btn('Seleziona per eliminare', function () { P.sel = new Set(); ridisegna(); }, '', 'prev-seleziona') : null]));
  if (P.listaErr) k.push(h('p', { class: 'pv-manca', text: P.listaErr }));
  var lista = P.lista || [];
  var filtri = [['tutti', 'Tutti']].concat(STATI);
  k.push(h('div', { class: 'pv-chips', role: 'group', 'aria-label': 'Filtra per stato' }, filtri.map(function (f) {
    return h('button', { class: 'pv-chip', text: f[1], testid: 'prev-filtro-' + f[0], 'aria-pressed': P.filtro === f[0] ? 'true' : 'false', onclick: function () { P.filtro = f[0]; ridisegna(); } });
  })));
  var ricerca = h('input', { type: 'search', maxlength: '80', placeholder: 'Cerca per cliente, oggetto o numero', 'aria-label': 'Cerca un preventivo', value: P.cerca, testid: 'prev-cerca' });
  var boxLista = h('div', { testid: 'prev-elenco' });
  function disegnaElenco() {
    var v = visibili();
    boxLista.replaceChildren.apply(boxLista, v.length ? v.map(rigaElenco) : [h('p', { class: 'pv-aiuto', text: P.lista === null ? 'Un attimo…' : (lista.length ? 'Nessun preventivo con questo filtro.' : 'Non hai ancora nessun preventivo. Premi «+ Nuovo preventivo».') })]);
  }
  ricerca.addEventListener('input', function () { P.cerca = ricerca.value; disegnaElenco(); });
  k.push(h('div', { class: 'pv-f', style: 'margin:0 0 10px' }, ricerca));
  disegnaElenco();
  k.push(boxLista);
  k.push(storicoCard());
  return k;
}
function visibili() {
  var q = String(P.cerca || '').trim().toLowerCase();
  return (P.lista || []).filter(function (x) {
    if (P.filtro !== 'tutti' && x.stato !== P.filtro) return false;
    return !q || (String(x.cliente_nome || '') + ' ' + String(x.titolo || '') + ' ' + x.numero).toLowerCase().indexOf(q) !== -1;
  });
}
async function eliminaSelezionati() {
  var ids = Array.from(P.sel || []), scelti = (P.lista || []).filter(function (x) { return ids.indexOf(x.id) !== -1; });
  if (!scelti.length) return;
  var nomi = scelti.slice(0, 8).map(function (x) { return x.numero + (x.cliente_nome ? ' · ' + x.cliente_nome : ''); });
  if (scelti.length > 8) nomi.push('… e altri ' + (scelti.length - 8));
  var acc = scelti.filter(function (x) { return x.stato === 'accettato'; }).length;
  var si = await C.conferma({ titolo: scelti.length === 1 ? 'Eliminare 1 preventivo?' : 'Eliminare ' + scelti.length + ' preventivi?',
    corpo: h('div', null, [h('ul', { class: 'pv-elim-lista', testid: 'prev-elimina-elenco' }, nomi.map(function (t) { return h('li', { text: t }); })),
      acc ? h('p', { class: 'pv-manca', testid: 'prev-elimina-accettati', text: acc === 1 ? 'Attenzione: 1 di questi è accettato. Il lavoro già creato resta.' : 'Attenzione: ' + acc + ' di questi sono accettati. I lavori già creati restano.' }) : null,
      h('p', { text: 'Si cancellano per sempre, insieme ai loro consuntivi.' })]),
    no: 'No, torna indietro', si: scelti.length === 1 ? 'Sì, elimina' : 'Sì, elimina tutti e ' + scelti.length, attenzione: true });
  if (!si) return;
  try {
    var r = await sb().from('officina_preventivi').delete().in('id', scelti.map(function (x) { return x.id; }));
    if (r.error) throw r.error;
    P.sel = null; P.lista = null;
    C.showSaved(scelti.length === 1 ? 'Preventivo eliminato' : scelti.length + ' preventivi eliminati'); ridisegna(); window.scrollTo(0, 0);
  } catch (e) { C.showError('Non riesco a eliminarli. ' + C.errText(e)); }
}
function rigaElenco(x) {
  if (P.sel) {
    var dentro = P.sel.has(x.id);
    return h('button', { class: 'pv-riga-lista sel' + (dentro ? ' on' : ''), testid: 'prev-riga-' + x.numero, role: 'checkbox', 'aria-checked': dentro ? 'true' : 'false', onclick: function () { if (P.sel.has(x.id)) P.sel.delete(x.id); else P.sel.add(x.id); ridisegna(); } }, [
      h('span', { class: 'pv-spunta', 'aria-hidden': 'true', text: dentro ? '✓' : '' }),
      h('span', { style: 'flex:1' }, [h('b', { text: x.numero }), ' · ' + (x.cliente_nome || 'Senza cliente'), h('br'), h('span', { class: 'pv-sub', text: (x.titolo || 'Senza oggetto') + ' · ' + M.dataIt(x.data) + ' · ' + nomeStato(x.stato) })])
    ]);
  }
  var con = x.con_iva === 'true', imp = con ? x.totale_cent : x.imponibile_cent;
  var cl = x.stato === 'accettato' ? ' acc' : x.stato === 'rifiutato' ? ' rif' : '';
  return h('button', { class: 'pv-riga-lista', testid: 'prev-riga-' + x.numero, onclick: function () { apriPrev(x.id); } }, [
    h('span', null, [h('b', { text: x.numero }), ' · ' + (x.cliente_nome || 'Senza cliente'), h('br'), h('span', { class: 'pv-sub', text: (x.titolo || 'Senza oggetto') + ' · ' + M.dataIt(x.data) })]),
    h('span', { style: 'text-align:right' }, [h('span', { class: 'pv-badge' + cl, text: nomeStato(x.stato) }), x.completo ? null : h('span', { class: 'pv-badge inc', text: 'incompleto', style: 'margin-left:4px' }), h('br'), h('b', { text: M.euro(imp) }), h('br'), h('span', { class: 'pv-sub', text: con ? 'con IVA' : 'senza IVA' })])
  ]);
}
async function nuovoPrev() {
  try {
    var riga = await creaPrev();
    P.cur = normalizza(riga); P.cons = null; P.consBozza = { materiale: null, laser: null, fasi: {}, extra: {}, note: '' }; P.mostraFattura = false;
    if (P.coda.length) { aggiungiCoda(); }
    P.lista = null; P.tab = 'prev'; ridisegna(); window.scrollTo(0, 0);
  } catch (e) { C.showError('Non riesco a creare il preventivo. ' + C.errText(e)); }
}

/* ---------- Storico dei consuntivi ---------- */
function storicoCard() {
  var s = P.storico || [], lista = P.lista || [];
  var righe = s.map(function (c) { var p = lista.filter(function (x) { return x.id === c.preventivo_id; })[0]; return { c: c, p: p }; });
  var kids = [];
  if (!righe.length) kids.push(h('p', { class: 'pv-aiuto', text: 'Quando finisci un lavoro accettato, nel suo preventivo segni le ore e i costi veri. Qui vedrai quanto ci avevi preso, per fare preventivi più giusti.' }));
  else {
    var somma = 0, n = 0;
    righe.forEach(function (r) { if (r.c.costo_previsto_cent > 0) { somma += (r.c.costo_reale_cent - r.c.costo_previsto_cent) / r.c.costo_previsto_cent * 100; n++; } });
    if (n) {
      var media = somma / n;
      kids.push(h('p', { class: media > 1 ? 'pv-avv' : 'pv-ok', testid: 'storico-media', text: 'In media, su ' + n + (n === 1 ? ' lavoro' : ' lavori') + ', il costo vero è stato il ' + M.fmt(Math.abs(media), 1) + '% ' + (media >= 0 ? 'più alto' : 'più basso') + ' del previsto.' }));
    }
    kids.push(h('table', { class: 'pv-tab', testid: 'storico-tab' }, [
      h('thead', null, h('tr', null, [h('th', { text: 'Preventivo' }), h('th', { class: 'd', text: 'Previsto' }), h('th', { class: 'd', text: 'Vero' }), h('th', { class: 'd', text: 'Margine' })])),
      h('tbody', null, righe.map(function (r) {
        return h('tr', { testid: 'storico-riga' }, [h('td', { text: (r.p ? r.p.numero + ' · ' + (r.p.cliente_nome || '') : 'Preventivo cancellato') }), h('td', { class: 'd', text: M.euro(r.c.costo_previsto_cent) }), h('td', { class: 'd', text: M.euro(r.c.costo_reale_cent) }), h('td', { class: 'd', text: M.euro(r.c.margine_cent) })]);
      }))
    ]));
  }
  return card('Come sono andati i lavori (storico)', 'Costi previsti contro costi veri dei lavori finiti: serve a migliorare i preventivi.', kids, 'prev-storico');
}

/* ============ Impostazioni ============ */
function disImp() {
  var I = P.imp, k = [h('h2', { text: 'Impostazioni preventivi' }), h('p', { class: 'pv-aiuto', text: 'Si scrivono una volta sola e si possono cambiare quando vuoi. Qui non c\'è nessun prezzo già scritto: le tariffe le metti tu. Dove ne manca una, il preventivo ti avvisa.' }), schede()];
  P.impStatoEl = h('p', { class: 'pv-stato', role: 'status', testid: 'imp-stato', text: P.impEsiste ? 'Impostazioni salvate ✓' : 'Non ancora salvate: si salvano da sole quando scrivi.' });
  k.push(P.impStatoEl);
  function ch() { impPianifica(); }
  /* intestazione */
  var it = I.intestazione;
  k.push(card('Intestazione della carpenteria', 'Compare in cima al preventivo stampato. Scrivila tu: non c\'è niente di scritto in anticipo.', [
    h('div', { class: 'pv-grid largo' }, [
      lab('Nome della carpenteria', inTxt(it.nome, function (v) { it.nome = v; ch(); }, { tid: 'imp-nome', max: 120 })),
      lab('Indirizzo', inTxt(it.indirizzo, function (v) { it.indirizzo = v; ch(); }, { tid: 'imp-indirizzo', max: 200 })),
      lab('Partita IVA', inTxt(it.piva, function (v) { it.piva = v; ch(); }, { tid: 'imp-piva', max: 30 })),
      lab('Telefono', inTxt(it.telefono, function (v) { it.telefono = v; ch(); }, { tid: 'imp-telefono', max: 40 })),
      lab('Email', inTxt(it.email, function (v) { it.email = v; ch(); }, { tid: 'imp-email', max: 120 }))
    ])
  ], 'imp-int'));
  /* generali */
  k.push(card('IVA, validità e condizioni', 'Valori che ogni preventivo nuovo propone. Nel singolo preventivo si possono cambiare.', [
    h('div', { class: 'pv-grid' }, [
      lab('Aliquota IVA predefinita', inSel(ALIQUOTE.map(function (a) { return { v: String(a), t: a + '%' }; }), String(I.iva), function (v) { I.iva = Number(v); ch(); }, { tid: 'imp-iva' }), 'L\'aliquota giusta la conferma l\'ufficio.'),
      lab('Giorni di validità dell\'offerta', inNum(I.validita, function (n) { I.validita = n; ch(); }, { tid: 'imp-validita' }), 'Per quanti giorni l\'offerta resta valida.'),
      lab('Arrotondamento del prezzo', inSel([{ v: 'nessuno', t: 'Nessuno: prezzo esatto' }, { v: 'euro', t: 'All\'euro (107,40 → 107)' }, { v: 'cinque', t: 'Ai 5 euro (107,40 → 105 · 108 → 110)' }], I.arrotondamento, function (v) { I.arrotondamento = v; ch(); }, { tid: 'imp-arrot' }), 'Arrotonda il prezzo finale senza IVA.'),
      lab('Ricarico predefinito (%)', inNum(I.ricarico, function (n) { I.ricarico = n; ch(); }, { tid: 'imp-ricarico' }), 'Quanto aggiungi ai costi per guadagnarci. Vuoto = niente.'),
      lab('Sfrido della lamiera (%)', inNum(I.sfrido, function (n) { I.sfrido = n; ch(); }, { tid: 'imp-sfrido' }), 'Lamiera persa negli scarti: si aggiunge al peso. Vuoto = 0.')
    ]),
    lab('Condizioni di pagamento e consegna', inArea(I.condizioni, function (v) { I.condizioni = v; ch(); }, { tid: 'imp-condizioni', max: 1500 }), 'Compaiono in fondo al preventivo, come le scrivi tu.')
  ], 'imp-gen'));
  /* materiali */
  k.push(card('Materiali', 'La densità è in kg per dm³ (valori fisici noti). Il prezzo al kg lo scrivi tu: finché è vuoto il materiale non si può calcolare.', [
    h('div', { testid: 'imp-materiali' }, I.materiali.map(function (m, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Nome', inTxt(m.nome, function (v) { m.nome = v; ch(); }, { tid: 'imp-mat-nome-' + i, max: 60 })),
        lab('Densità (kg/dm³)', inNum(m.densita, function (n) { m.densita = n; ch(); }, { tid: 'imp-mat-dens-' + i })),
        lab('Prezzo (€/kg)', inNum(m.eurkg, function (n) { m.eurkg = n; ch(); }, { tid: 'imp-mat-eurkg-' + i, ph: 'da scrivere' })),
        btn('Togli', function () { I.materiali.splice(i, 1); ch(); conserva(ridisegna); }, 'pv-x', 'imp-mat-togli-' + i)
      ]);
    })),
    btn('+ Aggiungi un materiale', function () { I.materiali.push({ id: 'm-' + nid(), nome: '', densita: null, eurkg: null }); ch(); conserva(ridisegna); }, '', 'imp-mat-nuovo')
  ], 'imp-mat'));
  /* laser */
  var Lz = I.laser;
  var laserKids = [
    h('div', { class: 'pv-chips', role: 'group', 'aria-label': 'Come calcolare il taglio laser' }, [
      h('button', { class: 'pv-chip', text: 'A ore (tariffa e velocità)', testid: 'imp-laser-ora', 'aria-pressed': Lz.modo !== 'metro' ? 'true' : 'false', onclick: function () { Lz.modo = 'ora'; ch(); conserva(ridisegna); } }),
      h('button', { class: 'pv-chip', text: 'A metro (euro per metro)', testid: 'imp-laser-metro', 'aria-pressed': Lz.modo === 'metro' ? 'true' : 'false', onclick: function () { Lz.modo = 'metro'; ch(); conserva(ridisegna); } })
    ])
  ];
  if (Lz.modo === 'metro') {
    laserKids.push(h('p', { class: 'pv-aiuto', text: 'Per ogni spessore scrivi quanto vuoi per ogni metro di taglio.' }));
    laserKids.push(h('div', { testid: 'imp-euro-metro' }, Lz.euroMetro.map(function (x, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Spessore (mm)', inNum(x.spessore, function (n) { x.spessore = n; ch(); }, { tid: 'imp-em-sp-' + i })),
        lab('€ per metro', inNum(x.eur, function (n) { x.eur = n; ch(); }, { tid: 'imp-em-eur-' + i })),
        btn('Togli', function () { Lz.euroMetro.splice(i, 1); ch(); conserva(ridisegna); }, 'pv-x', 'imp-em-togli-' + i)
      ]);
    })));
    laserKids.push(btn('+ Aggiungi uno spessore', function () { Lz.euroMetro.push({ spessore: null, eur: null }); ch(); conserva(ridisegna); }, '', 'imp-em-nuovo'));
  } else {
    laserKids.push(h('div', { class: 'pv-grid' }, [lab('Tariffa del laser (€/ora)', inNum(Lz.euroOra, function (n) { Lz.euroOra = n; ch(); }, { tid: 'imp-laser-eurora', ph: 'da scrivere' }), 'Quanto costa un\'ora di laser acceso.')]));
    laserKids.push(h('p', { class: 'pv-aiuto', text: 'Velocità di taglio: per ogni materiale e spessore scrivi quanti metri al minuto fa il laser. Se la riga manca, il preventivo ti avvisa.' }));
    laserKids.push(h('div', { testid: 'imp-velocita' }, Lz.velocita.map(function (x, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Materiale', inSel([{ v: '', t: '— scegli —' }].concat(I.materiali.map(function (m) { return { v: m.id, t: m.nome || '(senza nome)' }; })), x.materiale, function (v) { x.materiale = v; ch(); }, { tid: 'imp-vel-mat-' + i })),
        lab('Spessore (mm)', inNum(x.spessore, function (n) { x.spessore = n; ch(); }, { tid: 'imp-vel-sp-' + i })),
        lab('Velocità (m/min)', inNum(x.mmin, function (n) { x.mmin = n; ch(); }, { tid: 'imp-vel-v-' + i })),
        btn('Togli', function () { Lz.velocita.splice(i, 1); ch(); conserva(ridisegna); }, 'pv-x', 'imp-vel-togli-' + i)
      ]);
    })));
    laserKids.push(btn('+ Aggiungi una velocità', function () { Lz.velocita.push({ materiale: '', spessore: null, mmin: null }); ch(); conserva(ridisegna); }, '', 'imp-vel-nuova'));
  }
  laserKids.push(h('div', { class: 'pv-grid', style: 'margin-top:12px' }, [
    lab('Costo per sfondamento (€)', inNum(Lz.euroForo, function (n) { Lz.euroForo = n; ch(); }, { tid: 'imp-laser-eurforo', ph: 'da scrivere' }), 'Ogni foro e ogni contorno parte con uno sfondamento. Se non lo fai pagare scrivi 0.'),
    lab('Costo di una piega (€)', inNum(I.euroPiega, function (n) { I.euroPiega = n; ch(); }, { tid: 'imp-eurpiega', ph: 'da scrivere' }), 'Quanto costa ogni piega.')
  ]));
  k.push(card('Laser e pieghe', 'Come calcolare il taglio: a ore (tariffa oraria e velocità di taglio) oppure a metro (euro per metro, per spessore).', laserKids, 'imp-laser'));
  /* figure */
  k.push(card('Figure di lavoro', 'Chi lavora e quanto costa all\'ora (il costo dell\'azienda per quella persona). Puoi cambiare i nomi.', [
    h('div', { testid: 'imp-figure' }, I.figure.map(function (f, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Nome', inTxt(f.nome, function (v) { f.nome = v; ch(); }, { tid: 'imp-fig-nome-' + i, max: 60 })),
        lab('Costo orario (€/ora)', inNum(f.euroOra, function (n) { f.euroOra = n; ch(); }, { tid: 'imp-fig-eur-' + i, ph: 'da scrivere' })),
        btn('Togli', function () { I.figure.splice(i, 1); ch(); conserva(ridisegna); }, 'pv-x', 'imp-fig-togli-' + i)
      ]);
    })),
    btn('+ Aggiungi una figura', function () { I.figure.push({ id: 'f-' + nid(), nome: '', euroOra: null }); ch(); conserva(ridisegna); }, '', 'imp-fig-nuova')
  ], 'imp-fig'));
  /* fasi */
  k.push(card('Fasi di lavoro', 'Le lavorazioni che puoi mettere in un preventivo. Ogni fase usa il costo orario di una figura, oppure un costo fisso.', [
    h('div', { testid: 'imp-fasi' }, I.fasi.map(function (f, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Nome', inTxt(f.nome, function (v) { f.nome = v; ch(); }, { tid: 'imp-fase-nome-' + i, max: 60 })),
        lab('Come si calcola', inSel([{ v: 'figura', t: 'Ore × costo orario' }, { v: 'fisso', t: 'Costo fisso' }], f.tipo, function (v) { f.tipo = v; ch(); conserva(ridisegna); }, { tid: 'imp-fase-tipo-' + i })),
        f.tipo === 'fisso'
          ? lab('Costo fisso (€)', inNum(f.costo, function (n) { f.costo = n; ch(); }, { tid: 'imp-fase-costo-' + i, ph: 'da scrivere' }), 'Per ogni volta (o a corpo).')
          : lab('Figura', inSel([{ v: '', t: '— scegli —' }].concat(I.figure.map(function (x) { return { v: x.id, t: x.nome || '(senza nome)' }; })), f.figura, function (v) { f.figura = v; ch(); }, { tid: 'imp-fase-fig-' + i })),
        btn('Togli', function () { I.fasi.splice(i, 1); ch(); conserva(ridisegna); }, 'pv-x', 'imp-fase-togli-' + i)
      ]);
    })),
    btn('+ Aggiungi una fase', function () { I.fasi.push({ id: 'fa-' + nid(), nome: '', tipo: 'figura', figura: '', costo: null }); ch(); conserva(ridisegna); }, '', 'imp-fase-nuova')
  ], 'imp-fasi-card'));
  /* difficoltà */
  k.push(card('Coefficienti di difficoltà', 'Moltiplicano i costi quando il lavoro è più difficile: 1,00 = nessuna maggiorazione, 1,15 = il 15% in più, 1,30 = il 30% in più.', [
    h('div', { testid: 'imp-diff' }, I.difficolta.map(function (d, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Nome', inTxt(d.nome, function (v) { d.nome = v; ch(); }, { tid: 'imp-diff-nome-' + i, max: 40 })),
        lab('Coefficiente', inNum(d.coef, function (n) { d.coef = n; ch(); }, { tid: 'imp-diff-coef-' + i })),
        btn('Togli', function () { if (I.difficolta.length > 1) { I.difficolta.splice(i, 1); ch(); conserva(ridisegna); } }, 'pv-x', 'imp-diff-togli-' + i)
      ]);
    })),
    btn('+ Aggiungi un livello', function () { I.difficolta.push({ id: 'd-' + nid(), nome: '', coef: 1 }); ch(); conserva(ridisegna); }, '', 'imp-diff-nuova')
  ], 'imp-diff-card'));
  k.push(h('div', { class: 'pv-azioni' }, [btn('Salva le impostazioni', async function () { var ok = await impSalvaSubito(); if (ok) C.showSaved(); }, 'primary', 'imp-salva')]));
  return k;
}

/* ============ Preventivo aperto ============ */
function dinamico(fn, tag, cls, tid) {
  var el = h(tag || 'div', { class: cls || null, testid: tid || null });
  var v = { el: el, fn: fn }; P.viewers.push(v);
  el.replaceChildren.apply(el, [].concat(fn()).filter(function (x) { return x != null; }));
  return el;
}
function agg() {
  ricalcola();
  P.viewers.forEach(function (v) { v.el.replaceChildren.apply(v.el, [].concat(v.fn()).filter(function (x) { return x != null; })); });
  pianificaSalva();
}
function mancaTariffa(lista) {
  /* ogni voce mancante: «manca la tariffa: scrivila in Impostazioni» + il dettaglio */
  if (!lista.length) return [];
  return lista.map(function (m) {
    var isTariffa = /^manca/.test(m);
    return h('p', { class: 'pv-manca', testid: 'prev-manca' }, [(isTariffa ? '⚠ Manca la tariffa: scrivila in Impostazioni. ' : '⚠ ') + (isTariffa ? '(' + m.replace(/: scriv.*$/, '').replace(/^manca /, '') + ')' : m.charAt(0).toUpperCase() + m.slice(1))]);
  });
}
function disEditor() {
  var p = P.cur, d = p.dati, I = P.imp, k = [];
  ricalcola();
  k.push(h('div', { class: 'pv-azioni', style: 'margin:0 0 10px' }, [btn('← Tutti i preventivi', async function () { clearTimeout(P.salvaT); await salvaPrev(); P.cur = null; P.tab = 'lista'; P.lista = null; ridisegna(); window.scrollTo(0, 0); }, '', 'prev-indietro')]));
  P.statoEl = h('p', { class: 'pv-stato', role: 'status', testid: 'prev-salvato', text: 'Salvato ✓' });
  k.push(h('h2', { testid: 'prev-titolo', text: 'Preventivo ' + p.numero }));
  k.push(P.statoEl);
  if (!(I.intestazione.nome || '').trim()) k.push(h('div', { class: 'pv-avv', testid: 'prev-manca-intest' }, ['Manca l\'intestazione della carpenteria: scrivila in Impostazioni (compare in cima al preventivo stampato). ', vaiImp()]));

  /* prezzo e IVA */
  var iva = card('Prezzo per il cliente', 'Tocca «Con IVA» o «Senza IVA»: cambia tutti i prezzi che vedi, nel foglio stampato e nel messaggio.', [
    h('div', { class: 'pv-iva', role: 'group', 'aria-label': 'Prezzi con o senza IVA' }, [
      h('button', { text: 'Senza IVA', testid: 'prev-senza-iva', 'aria-pressed': d.conIva ? 'false' : 'true', onclick: function () { impostaIva(false); } }),
      h('button', { text: 'Con IVA', testid: 'prev-con-iva', 'aria-pressed': d.conIva ? 'true' : 'false', onclick: function () { impostaIva(true); } })
    ]),
    dinamico(function () {
      var c = P.calc, out = [];
      out.push(h('p', { class: 'pv-tot', testid: 'prev-totale-grande', text: M.euro(c.mostra) + (c.conIva ? ' con IVA' : ' senza IVA') }));
      out.push(h('p', { class: 'pv-sub', testid: 'prev-totale-dettaglio', text: c.conIva ? 'Imponibile ' + M.euro(c.imponibile) + ' · IVA ' + M.fmt(c.aliquota, 2) + '%: ' + M.euro(c.iva) + ' · Totale con IVA ' + M.euro(c.totale) : 'Prezzo IVA esclusa: nel foglio e nel messaggio il cliente vede «IVA esclusa». L\'IVA si aggiunge in fattura.' }));
      if (c.vuoto) out.push(h('p', { class: 'pv-avv', text: 'Il preventivo è vuoto: aggiungi un pezzo, una fase o una voce a corpo.' }));
      else if (!c.completo) out.push(h('div', { class: 'pv-avv', testid: 'prev-incompleto' }, [h('p', { text: 'Attenzione: il totale è INCOMPLETO. Mancano ' + c.mancanti.length + (c.mancanti.length === 1 ? ' tariffa o dato' : ' tariffe o dati') + ' (sono contati come 0 €).' }), vaiImp()]));
      else out.push(h('p', { class: 'pv-ok', testid: 'prev-completo', text: 'Tutte le tariffe ci sono: il totale è completo.' }));
      return out;
    }),
    /* con «Senza IVA» l'aliquota non serve: non si vede (resta salvata per quando si passa a «Con IVA») */
    (function () { var g = h('div', { class: 'pv-grid', style: 'margin-top:10px', testid: 'prev-aliquota-box', hidden: d.conIva ? null : true }, [
      lab('Aliquota IVA', inSel(ALIQUOTE.map(function (a) { return { v: String(a), t: a + '%' }; }), String(d.aliquota), function (v) { d.aliquota = Number(v); agg(); mostraNotaIva(); }, { tid: 'prev-aliquota' }), 'L\'aliquota giusta la conferma l\'ufficio.')
    ]); P.aliqBox = g; return g; })(),
    (function () { var b = h('div', { testid: 'prev-nota-iva-box' }); P.notaBox = b; mostraNotaIva(); return b; })()
  ], 'prev-prezzo');
  k.push(iva);

  /* testata */
  var dl = h('datalist', { id: 'pv-clienti' }, clientiNomi().map(function (n) { return h('option', { value: n }); }));
  k.push(card('Il preventivo', 'Numero, data, cliente e di cosa si tratta.', [
    dl,
    h('div', { class: 'pv-grid largo' }, [
      lab('Numero', h('input', { type: 'text', value: p.numero, readonly: true, testid: 'prev-numero', 'aria-label': 'Numero del preventivo' }), 'Lo dà il pannello: un numero per ogni preventivo dell\'anno.'),
      lab('Data', h('input', { type: 'date', value: p.data, testid: 'prev-data', 'data-sc-obbligatorio': '1', onchange: function (ev) { if (ev.target.value) { p.data = ev.target.value; pianificaSalva(); } } })),
      lab('Cliente', inTxt(p.cliente_nome || '', function (v) { p.cliente_nome = v; var c = (C.S.clienti || []).filter(function (x) { return stessoNome(x.nome, v); })[0]; p.cliente_id = c ? c.id : null; aggiornaContatti(); pianificaSalva(); }, { tid: 'prev-cliente', lista: 'pv-clienti', max: 200 }), 'Scegli dall\'elenco dei tuoi clienti oppure scrivi un nome nuovo.'),
      lab('Oggetto (di cosa si tratta)', inTxt(p.titolo || '', function (v) { p.titolo = v; pianificaSalva(); }, { tid: 'prev-oggetto', max: 200 }), 'Per esempio: «Staffe per cancello».')
    ]),
    h('div', { class: 'pv-chips', role: 'group', 'aria-label': 'Stato del preventivo' }, STATI.map(function (s) {
      return h('button', { class: 'pv-chip', text: s[1], testid: 'prev-stato-' + s[0], 'aria-pressed': p.stato === s[0] ? 'true' : 'false', onclick: function () { cambiaStato(s[0]); } });
    })),
    h('p', { class: 'pv-aiuto', text: 'Quando lo segni «Inviato» (o altro) le tariffe di oggi restano fissate: se cambi le impostazioni il preventivo non cambia. In «Bozza» usa sempre le tariffe di adesso.' }),
    h('details', null, [h('summary', { text: 'Dati del cliente per l\'ufficio (facoltativi)' }), h('div', { class: 'pv-grid largo' }, [
      lab('Partita IVA o codice fiscale', inTxt(d.clienteIva, function (v) { d.clienteIva = v; pianificaSalva(); }, { tid: 'prev-cliente-iva', max: 40 }), 'Serve solo nei «Dati per la fattura».'),
      lab('Indirizzo del cliente', inTxt(d.clienteIndirizzo, function (v) { d.clienteIndirizzo = v; pianificaSalva(); }, { tid: 'prev-cliente-ind', max: 200 }))
    ])])
  ], 'prev-testata'));

  /* pezzi */
  k.push(card('Pezzi', 'Ogni pezzo: peso, materiale, laser, sfondamenti e pieghe. Per portare un pezzo dal disegno apri «Disegni» e premi «Metti nel preventivo».', [
    h('div', { testid: 'prev-righe' }, d.righe.map(function (r, i) { return cardRiga(r, i); })),
    dinamico(function () {
      var c = P.calc; if (!c || !c.righe || !c.righe.length) return [];
      var n = c.righe.reduce(function (t, x) { return t + x.qta; }, 0);
      return [h('p', { class: 'pv-peso-tot', testid: 'prev-peso-totale', 'data-kg': c.pesoTotKg == null ? '' : String(Math.round(c.pesoTotKg * 1000) / 1000), style: 'font-weight:700',
        text: c.pesoTotKg == null ? 'Peso di tutto il lavoro: manca il peso di qualche pezzo (vedi sotto ogni pezzo).' : 'Peso di tutto il lavoro: ' + M.fmt(c.pesoTotKg, 2) + ' kg (' + n + (n === 1 ? ' pezzo' : ' pezzi') + ')' + (c.pesoTotSfridoKg && Math.abs(c.pesoTotSfridoKg - c.pesoTotKg) > 1e-9 ? ' · con sfrido ' + M.fmt(c.pesoTotSfridoKg, 2) + ' kg' : '') })];
    }),
    btn('+ Pezzo a mano', function () { d.righe.push(rigaDaDati({ nome: 'Pezzo ' + (d.righe.length + 1), origine: 'manuale', fori: 0, pieghe: 0 })); agg(); conserva(ridisegna); }, '', 'prev-nuovo-pezzo')
  ], 'prev-pezzi'));

  /* fasi */
  k.push(card('Fasi del lavoro', 'Il lavoro delle persone: ore × costo orario della figura. Tocca una fase per aggiungerla.', [
    h('div', { testid: 'prev-fasi' }, d.fasi.map(function (f, i) { return cardFase(f, i); })),
    h('div', { class: 'pv-chips', testid: 'prev-aggiungi-fasi' }, I.fasi.map(function (f) {
      return h('button', { class: 'pv-chip', text: '+ ' + (f.nome || '(senza nome)'), testid: 'prev-aggiungi-fase-' + f.id, onclick: function () { d.fasi.push({ id: nid(), faseId: f.id, figura: f.figura || '', qta: null }); agg(); conserva(ridisegna); } });
    }))
  ], 'prev-fasi-card'));

  /* extra */
  k.push(card('Voci a corpo', 'Costi che non sono lavoro tuo: acquisti, trattamenti esterni, trasporto. Scrivi cosa è e quanto ti costa.', [
    h('div', { testid: 'prev-extra' }, d.extra.map(function (e, i) {
      return h('div', { class: 'pv-riga-top' }, [
        lab('Cosa è', inTxt(e.desc, function (v) { e.desc = v; agg(); }, { tid: 'prev-extra-desc-' + i, max: 120 })),
        lab('Costo (€)', inNum(e.importo, function (n) { e.importo = n; agg(); }, { tid: 'prev-extra-imp-' + i })),
        btn('Togli', function () { d.extra.splice(i, 1); agg(); conserva(ridisegna); }, 'pv-x', 'prev-extra-togli-' + i)
      ]);
    })),
    btn('+ Voce a corpo', function () { d.extra.push({ id: nid(), desc: '', importo: null }); agg(); conserva(ridisegna); }, '', 'prev-extra-nuova')
  ], 'prev-extra-card'));

  /* regolazioni */
  var semp = C.semplice();
  var reg = h('details', { class: 'pv-card', testid: 'prev-regolazioni' }, [
    h('summary', { text: 'Difficoltà, ricarico, sconto e arrotondamento' }),
    h('div', { class: 'pv-grid' }, [
      lab('Difficoltà del lavoro', inSel(I.difficolta.map(function (x) { return { v: x.id, t: x.nome + ' (× ' + M.fmt(M.num(x.coef) || 1, 2) + ')' }; }), d.difficolta, function (v) { d.difficolta = v; agg(); }, { tid: 'prev-difficolta' }), 'Se è più difficile, i costi si moltiplicano (vedi i coefficienti in Impostazioni).'),
      lab('Ricarico (%)', inNum(d.ricarico, function (n) { d.ricarico = n; agg(); }, { tid: 'prev-ricarico', ph: I.ricarico != null ? numIn(I.ricarico) : '0' }), 'Quanto aggiungi ai costi per guadagnarci. Vuoto = quello delle Impostazioni.'),
      lab('Sconto (%)', inNum(d.scontoPerc, function (n) { d.scontoPerc = n; agg(); }, { tid: 'prev-sconto-perc' }), 'Sconto in percentuale sul prezzo.'),
      lab('Sconto (€)', inNum(d.scontoEuro, function (n) { d.scontoEuro = n; agg(); }, { tid: 'prev-sconto-euro' }), 'Sconto in euro, tolto dopo la percentuale.'),
      lab('Arrotondamento', inSel([{ v: '', t: 'Come nelle Impostazioni' }, { v: 'nessuno', t: 'Nessuno: prezzo esatto' }, { v: 'euro', t: 'All\'euro (107,40 → 107)' }, { v: 'cinque', t: 'Ai 5 euro (107,40 → 105 · 108 → 110)' }], d.arrot || '', function (v) { d.arrot = v || null; agg(); }, { tid: 'prev-arrot' }), 'Arrotonda il prezzo senza IVA.')
    ])
  ]);
  if (!semp) reg.open = true;
  k.push(reg);

  /* conti */
  k.push(card('Come si arriva al prezzo', 'Costi veri → difficoltà → ricarico → sconto → arrotondamento → IVA. Tutto in centesimi, senza errori di arrotondamento.', [
    dinamico(function () {
      var c = P.calc, rows = [];
      function r(t, v, tid, forte) { rows.push(h('tr', { testid: tid || null }, [h('td', { text: t, style: forte ? 'font-weight:800' : '' }), h('td', { class: 'd', text: M.euro(v), style: forte ? 'font-weight:800' : '' })])); }
      r('Pezzi (materiale, laser, pieghe)', c.costoRighe, 'conto-pezzi'); r('Fasi del lavoro', c.costoFasi, 'conto-fasi'); r('Voci a corpo', c.costoExtra, 'conto-extra');
      r('Costo totale', c.costo, 'conto-costo', true);
      if (c.coef !== 1) r('Con difficoltà × ' + M.fmt(c.coef, 2), c.costoDiff, 'conto-diff');
      if (c.ricaricoPerc) r('Con ricarico del ' + M.fmt(c.ricaricoPerc, 2) + '%', c.conRicarico, 'conto-ricarico');
      if (c.scontoPerc_c) r('Sconto in percentuale', -c.scontoPerc_c, 'conto-sconto-perc');
      if (c.scontoEuro_c) r('Sconto in euro', -c.scontoEuro_c, 'conto-sconto-euro');
      if (c.imponibile !== c.dopoSconto) r('Arrotondamento ' + (c.arrot === 'cinque' ? 'ai 5 euro' : 'all\'euro') + ' (' + M.euro(c.dopoSconto) + ' → ' + M.euro(c.imponibile) + ')', c.imponibile - c.dopoSconto, 'conto-arrot');
      r('Imponibile (prezzo senza IVA)', c.imponibile, 'conto-imponibile', true);
      if (c.conIva) { r('IVA ' + M.fmt(c.aliquota, 2) + '%', c.iva, 'conto-iva'); r('Totale con IVA', c.totale, 'conto-totale', true); }
      rows.push(h('tr', null, [h('td', { text: 'Il tuo guadagno sul costo' }), h('td', { class: 'd', text: M.euro(c.imponibile - c.costo), testid: 'conto-guadagno' })]));
      return [h('table', { class: 'pv-tab' }, h('tbody', null, rows)), h('p', { class: 'pv-aiuto', text: 'Nel foglio per il cliente i costi interni (fasi e voci a corpo) sono divisi sui pezzi: il cliente non vede le tue tariffe.' })];
    }),
    dinamico(function () {
      var c = P.calc, t = [h('h3', { text: 'Prezzi sul foglio del cliente', style: 'margin-top:10px' })];
      t.push(h('table', { class: 'pv-tab', testid: 'prev-voci' }, [
        h('thead', null, h('tr', null, [h('th', { text: 'Voce' }), h('th', { class: 'd', text: 'Q.tà' }), h('th', { class: 'd', text: 'Prezzo unit.' }), h('th', { class: 'd', text: 'Importo' })])),
        h('tbody', null, c.voci.map(function (v) { return h('tr', { testid: 'prev-voce' }, [h('td', { text: v.nome }), h('td', { class: 'd', text: String(v.qta) }), h('td', { class: 'd', text: M.euro(c.conIva ? v.unitConIva_c : v.unit_c) }), h('td', { class: 'd', text: M.euro(c.conIva ? v.conIva_c : v.imp_c) })]); }))
      ]));
      return t;
    })
  ], 'prev-conti'));

  /* azioni */
  var az = [
    btn('Stampa / salva PDF', function () { stampa('preventivo'); }, 'primary', 'prev-stampa'),
    btn('Manda su WhatsApp', function () { whatsapp(null); }, '', 'prev-wa'),
    btn('Copia il riepilogo', function () { copia(M.riepilogoTesto(p, ricalcola(), impEff(p)), 'Riepilogo copiato ✓'); }, '', 'prev-copia'),
    btn('Dati per la fattura', function () { P.mostraFattura = !P.mostraFattura; conserva(ridisegna); }, '', 'prev-fattura'),
    btn('Duplica', duplica, '', 'prev-duplica')
  ];
  if (p.lavoro_id) az.push(btn('Apri il lavoro', function () { C.go('scheda', { lavoroId: p.lavoro_id }); }, '', 'prev-apri-lavoro'));
  else az.push(btn('Crea il lavoro', creaLavoro, p.stato === 'accettato' ? 'primary' : '', 'prev-crea-lavoro', { disabled: p.stato !== 'accettato' }));
  az.push(btn('Elimina', eliminaPrev, 'danger', 'prev-elimina'));
  P.contattiBox = h('div', { class: 'pv-azioni', style: 'margin-top:8px', testid: 'prev-wa-contatti' });
  aggiornaContatti();
  k.push(card('Cosa vuoi fare', p.stato === 'accettato' ? 'Il cliente ha accettato: puoi creare il lavoro.' : '«Crea il lavoro» si accende quando segni il preventivo «Accettato».', [h('div', { class: 'pv-azioni' }, az), P.contattiBox], 'prev-azioni'));
  if (P.mostraFattura) k.push(cardFattura());
  if (p.stato === 'accettato' || P.cons) k.push(cardConsuntivo());
  return k;
}
/* i contatti del cliente (con numero di telefono) a cui mandare il preventivo su WhatsApp */
function aggiornaContatti() {
  var p = P.cur, box = P.contattiBox; if (!p || !box) return;
  var v = (C.S.contatti || []).filter(function (c) { return p.cliente_id && c.cliente_id === p.cliente_id && c.telefono; }).slice(0, 4);
  box.replaceChildren.apply(box, v.map(function (c) { return btn('WhatsApp a ' + c.nome, function () { whatsapp(c.telefono); }, '', 'prev-wa-contatto'); }));
}
function mostraNotaIva() {
  var d = P.cur.dati, b = P.notaBox; if (!b) return;
  if (d.conIva && Number(d.aliquota) === 0) {
    b.replaceChildren(lab('Nota per IVA 0% (la scrivi tu)', inArea(d.notaIva0, function (v) { d.notaIva0 = v; pianificaSalva(); }, { tid: 'prev-nota-iva', max: 400 }), 'Scrivi la frase che ti dà l\'ufficio. Compare sul preventivo. Il pannello non dà consigli fiscali.'));
  } else b.replaceChildren();
}
function impostaIva(con) {
  var d = P.cur.dati; d.conIva = con;
  if (P.aliqBox) P.aliqBox.hidden = !con;
  mostraNotaIva();
  document.querySelectorAll('[data-testid=prev-senza-iva]').forEach(function (b) { b.setAttribute('aria-pressed', con ? 'false' : 'true'); });
  document.querySelectorAll('[data-testid=prev-con-iva]').forEach(function (b) { b.setAttribute('aria-pressed', con ? 'true' : 'false'); });
  agg();
}
async function cambiaStato(s) {
  var p = P.cur; if (p.stato === s) return;
  if (s === 'bozza' && p.stato !== 'bozza') {
    var si = await C.conferma({ titolo: 'Tornare in bozza?', corpo: h('p', { text: 'In bozza il preventivo usa di nuovo le tariffe di adesso: i prezzi possono cambiare.' }), no: 'No, lascia com\'è', si: 'Sì, torna in bozza' });
    if (!si) return;
    p.dati.snap = null;
  } else if (p.stato === 'bozza') {
    p.dati.snap = clone(P.imp);   /* da adesso le tariffe restano quelle di oggi */
  }
  p.stato = s;
  await salvaPrev();
  conserva(ridisegna);
}
async function duplica() {
  var p = P.cur;
  try {
    await salvaPrev();
    var dati = clone(p.dati); dati.snap = null;
    dati.righe.forEach(function (r) { r.id = nid(); }); dati.fasi.forEach(function (r) { r.id = nid(); }); dati.extra.forEach(function (r) { r.id = nid(); });
    var riga = await creaPrev({ cliente_id: p.cliente_id, cliente_nome: p.cliente_nome, titolo: p.titolo, dati: dati });
    P.cur = normalizza(riga); P.cons = null; P.consBozza = { materiale: null, laser: null, fasi: {}, extra: {}, note: '' }; P.lista = null; P.mostraFattura = false;
    C.showSaved('Duplicato: ora sei nel ' + riga.numero + ' ✓');
    ridisegna(); window.scrollTo(0, 0);
  } catch (e) { C.showError('Non riesco a duplicare. ' + C.errText(e)); }
}
async function eliminaPrev() {
  var p = P.cur;
  var si = await C.conferma({ titolo: 'Eliminare il preventivo ' + p.numero + '?', corpo: h('p', { text: 'Si cancella per sempre, insieme al suo consuntivo. Il lavoro già creato resta.' }), no: 'No, torna indietro', si: 'Sì, elimina', attenzione: true });
  if (!si) return;
  try {
    clearTimeout(P.salvaT); P.salvaT = null;
    var r = await sb().from('officina_preventivi').delete().eq('id', p.id);
    if (r.error) throw r.error;
    P.cur = null; P.tab = 'lista'; P.lista = null; P.cons = null;
    C.showSaved('Preventivo eliminato'); ridisegna(); window.scrollTo(0, 0);
  } catch (e) { C.showError('Non riesco a eliminarlo. ' + C.errText(e)); }
}
async function creaLavoro() {
  var p = P.cur, I = impEff(p);
  if (p.stato !== 'accettato' || p.lavoro_id) return;
  if (!(p.cliente_nome || '').trim()) { C.showError('Scrivi prima il nome del cliente.'); return; }
  try {
    await salvaPrev();
    var cli = (C.S.clienti || []).filter(function (x) { return stessoNome(x.nome, p.cliente_nome); })[0];
    var dati = { cliente: p.cliente_nome.trim().slice(0, 200), titolo: (p.titolo || ('Preventivo ' + p.numero)).slice(0, 200), scadenza: null, cartella: cli && cli.cartella ? cli.cartella : null, tipo: 'lavoro', fasi: C.FASI_DEFAULT.slice(), fasi_fatte: [] };
    var r = await sb().from('officina_lavori').insert(dati).select('id').single();
    if (r.error) throw r.error;
    var id = r.data.id;
    var pezzi = p.dati.righe.map(function (x) {
      var mat = M.trova(I.materiali, x.materiale), sp = M.num(x.spessore);
      return { lavoro_id: id, quantita: Math.max(1, Math.floor(M.num(x.qta) || 1)), descrizione: String(x.nome || 'Pezzo').slice(0, 200), materiale: mat ? mat.nome : null, spessore: sp && sp > 0 ? sp : null,
        misure: M.num(x.L) && M.num(x.H) ? M.fmt(M.num(x.L), 1) + ' × ' + M.fmt(M.num(x.H), 1) + ' mm' : null, note: null };
    });
    if (pezzi.length) { var rp = await sb().from('officina_pezzi').insert(pezzi); if (rp.error) throw rp.error; }
    p.lavoro_id = id;
    await salvaPrev();
    try { await C.loadAll(); } catch (e) {}
    C.showSaved('Lavoro creato ✓');
    ridisegna();
  } catch (e) { C.showError('Non riesco a creare il lavoro. ' + C.errText(e)); }
}

/* ---- riga pezzo ---- */
function cardRiga(r, i) {
  var d = P.cur.dati, I = P.imp;
  var matOpz = [{ v: '', t: '— scegli il materiale —' }].concat(I.materiali.map(function (m) { return { v: m.id, t: m.nome || '(senza nome)' }; }));
  return h('div', { class: 'pv-card', style: 'background:transparent', testid: 'prev-riga' }, [
    h('div', { class: 'pv-riga-top' }, [
      lab('Nome del pezzo', inTxt(r.nome, function (v) { r.nome = v; agg(); }, { tid: 'riga-nome-' + i, max: 120 }), r.origine === 'dxf' ? 'Preso dal disegno.' : r.origine === 'pezzo' ? 'Preso dal Pezzo veloce.' : null),
      lab('Quanti pezzi', inNum(r.qta, function (n) { r.qta = n; agg(); }, { tid: 'riga-qta-' + i }), null, 'pv-corto'),
      btn('Togli il pezzo', function () { d.righe.splice(i, 1); agg(); conserva(ridisegna); }, 'pv-x', 'riga-togli-' + i)
    ]),
    h('div', { class: 'pv-grid' }, [
      lab('Materiale', inSel(matOpz, r.materiale, function (v) { r.materiale = v; agg(); }, { tid: 'riga-mat-' + i })),
      lab('Spessore (mm)', inNum(r.spessore, function (n) { r.spessore = n; agg(); }, { tid: 'riga-sp-' + i })),
      lab('Lunghezza (mm)', inNum(r.L, function (n) { r.L = n; agg(); }, { tid: 'riga-L-' + i }), 'Ingombro.'),
      lab('Altezza (mm)', inNum(r.H, function (n) { r.H = n; agg(); }, { tid: 'riga-H-' + i }), 'Ingombro.'),
      lab('Metri di taglio', inNum(r.metri, function (n) { r.metri = n; agg(); }, { tid: 'riga-metri-' + i }), 'Contorno + fori, in metri.'),
      lab('Fori', inNum(r.fori, function (n) { r.fori = n; agg(); }, { tid: 'riga-fori-' + i })),
      lab('Sfondamenti', inNum(r.sfond, function (n) { r.sfond = n; agg(); }, { tid: 'riga-sfond-' + i, ph: 'fori + 1' }), 'Vuoto = fori + 1 (il contorno).'),
      lab('Pieghe', inNum(r.pieghe, function (n) { r.pieghe = n; agg(); }, { tid: 'riga-pieghe-' + i })),
      lab('Area senza fori (mm²)', inNum(r.areaNetta, function (n) { r.areaNetta = n; agg(); }, { tid: 'riga-area-' + i }), 'Facoltativa: serve per il peso netto.'),
      lab('Peso: calcolo su', inSel([{ v: 'ingombro', t: 'Ingombro (rettangolo)' }, { v: 'netto', t: 'Netto (senza fori)' }], r.basePeso || 'ingombro', function (v) { r.basePeso = v; agg(); }, { tid: 'riga-base-' + i }), 'La lamiera si compra a rettangolo: l\'ingombro è più prudente.')
    ]),
    dinamico(function () {
      var c = P.calc.righe[i]; if (!c) return [];
      var o = [h('div', { class: 'pv-calcolo', testid: 'riga-calcolo-' + i }, [
        h('p', { text: 'Peso di un pezzo: ' + (c.pesoKg != null ? M.fmt(c.pesoKg, 3) + ' kg' + (c.pesoConSfridoKg && c.pesoConSfridoKg !== c.pesoKg ? ' (con sfrido ' + M.fmt(c.pesoConSfridoKg, 3) + ' kg)' : '') + (c.pesoBase === 'netto' ? ' · netto' : ' · a ingombro') : '—') }),
        h('p', { text: 'Materiale: ' + M.euro(c.materiale_c) }),
        h('p', { text: 'Laser: ' + (c.laserMin != null ? M.tempoTesto(c.laserMin) + ' · ' : '') + M.euro(c.laser_c) }),
        h('p', { text: 'Sfondamenti: ' + c.sfondN + ' · ' + M.euro(c.sfond_c) }),
        h('p', { text: 'Pieghe: ' + (c.piegheN || 0) + ' · ' + M.euro(c.pieghe_c) }),
        h('p', { style: 'font-weight:700', testid: 'riga-totale-' + i, text: 'Un pezzo costa ' + M.euro(c.unit_c) + ' · per ' + c.qta + ' = ' + M.euro(c.tot_c) })
      ])];
      return o.concat(mancaTariffa(c.manca), c.avvisi.map(function (a) { return h('p', { class: 'pv-aiuto', text: a }); }));
    })
  ]);
}
function cardFase(f, i) {
  var d = P.cur.dati, I = P.imp, def = M.trova(I.fasi, f.faseId);
  var kids = [lab('Fase', inSel(I.fasi.map(function (x) { return { v: x.id, t: x.nome || '(senza nome)' }; }), f.faseId, function (v) { f.faseId = v; var nd = M.trova(I.fasi, v); f.figura = nd ? nd.figura : ''; agg(); conserva(ridisegna); }, { tid: 'fase-sel-' + i }))];
  if (def && def.tipo !== 'fisso') kids.push(lab('Chi la fa', inSel([{ v: '', t: '— scegli —' }].concat(I.figure.map(function (x) { return { v: x.id, t: x.nome || '(senza nome)' }; })), f.figura, function (v) { f.figura = v; agg(); }, { tid: 'fase-fig-' + i })));
  kids.push(lab(def && def.tipo === 'fisso' ? 'Quante volte' : 'Ore', inNum(f.qta, function (n) { f.qta = n; agg(); }, { tid: 'fase-qta-' + i }), def && def.tipo === 'fisso' ? null : 'Anche mezze ore: 1,5.'));
  kids.push(btn('Togli', function () { d.fasi.splice(i, 1); agg(); conserva(ridisegna); }, 'pv-x', 'fase-togli-' + i));
  return h('div', { class: 'pv-card', style: 'background:transparent', testid: 'prev-fase' }, [
    h('div', { class: 'pv-riga-top' }, kids),
    dinamico(function () { var c = P.calc.fasi[i]; if (!c) return []; return [h('p', { style: 'font-weight:700', testid: 'fase-costo-' + i, text: 'Costo: ' + M.euro(c.cost_c) })].concat(mancaTariffa(c.manca)); })
  ]);
}

/* ============ Stampa, WhatsApp, copia ============ */
function copia(testo, msg) {
  function ok() { C.showSaved(msg || 'Copiato ✓'); }
  function vecchio() {
    var t = document.createElement('textarea'); t.value = testo; t.setAttribute('readonly', ''); t.style.position = 'fixed'; t.style.opacity = '0'; document.body.append(t); t.select();
    var fatto = false; try { fatto = document.execCommand('copy'); } catch (e) {} t.remove();
    if (fatto) ok(); else C.showError('Non riesco a copiare. Seleziona il testo e copialo a mano.');
  }
  if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(testo).then(ok, vecchio); else vecchio();
}
function whatsapp(numero) {
  var p = P.cur, c = ricalcola(), t = M.riepilogoTesto(p, c, impEff(p));
  var url = 'https://wa.me/' + (numero ? String(numero).replace(/\D/g, '') : '') + '?text=' + encodeURIComponent(t);
  P.ultimoWa = url;
  window.open(url, '_blank', 'noopener');
}
function docStampa(p, c, I, tipo) {
  var int = I.intestazione || {}, d = p.dati || {}, el = h('div', { id: 'prev-stampa', 'aria-hidden': 'true' });
  var intest = h('div', { class: 'ps-int' }, [int.nome ? h('b', { text: int.nome }) : null, int.indirizzo ? h('span', { text: int.indirizzo }) : null, int.indirizzo ? h('br') : null,
    int.piva ? h('span', { text: 'P.IVA ' + int.piva + (int.telefono || int.email ? ' · ' : '') }) : null, int.telefono ? h('span', { text: 'Tel. ' + int.telefono + (int.email ? ' · ' : '') }) : null, int.email ? h('span', { text: int.email }) : null]);
  el.append(intest);
  if (tipo === 'fattura') {
    el.append(h('p', { class: 'ps-avviso', text: 'QUESTO NON È UNA FATTURA: la fattura la fa l\'ufficio.' }));
    el.append(h('h1', { text: 'Dati per la fattura · preventivo n. ' + p.numero }));
  } else el.append(h('h1', { text: 'Preventivo n. ' + p.numero + ' del ' + M.dataIt(p.data) }));
  if (p.cliente_nome) el.append(h('p', { class: 'ps-riga', text: 'Cliente: ' + p.cliente_nome }));
  if (tipo === 'fattura' && d.clienteIva) el.append(h('p', { class: 'ps-riga', text: 'Partita IVA / codice fiscale: ' + d.clienteIva }));
  if (tipo === 'fattura' && d.clienteIndirizzo) el.append(h('p', { class: 'ps-riga', text: 'Indirizzo: ' + d.clienteIndirizzo }));
  if (p.titolo) el.append(h('p', { class: 'ps-riga', text: 'Oggetto: ' + p.titolo }));
  var con = tipo === 'fattura' ? false : c.conIva;
  var righe = c.voci.map(function (v) {
    var r = !v.corpo && v.i != null ? (d.righe || [])[v.i] : null, det = r ? M.dettaglioRiga(r, I) : '';
    return h('tr', null, [h('td', null, [h('b', { text: v.nome }), det ? h('br') : null, det ? h('span', { text: det }) : null]), h('td', { class: 'd', text: String(v.qta) }), h('td', { class: 'd', text: M.euro(con ? v.unitConIva_c : v.unit_c) }), h('td', { class: 'd', text: M.euro(con ? v.conIva_c : v.imp_c) })]);
  });
  el.append(h('table', null, [h('thead', null, h('tr', null, [h('th', { text: 'Descrizione' }), h('th', { class: 'd', text: 'Q.tà' }), h('th', { class: 'd', text: tipo === 'fattura' ? 'Prezzo unitario (imponibile)' : 'Prezzo unitario' }), h('th', { class: 'd', text: tipo === 'fattura' ? 'Imponibile' : 'Importo' })])), h('tbody', null, righe)]));
  var tot = [];
  if (con || tipo === 'fattura') {
    tot.push(h('tr', null, [h('td', { text: 'Imponibile' }), h('td', { class: 'd', text: M.euro(c.imponibile) })]));
    tot.push(h('tr', null, [h('td', { text: 'IVA ' + M.fmt(c.aliquota, 2) + '%' + (tipo === 'fattura' ? ' (proposta: la conferma l\'ufficio)' : '') }), h('td', { class: 'd', text: M.euro(c.iva) })]));
    tot.push(h('tr', { class: 'ps-tot' }, [h('td', { text: tipo === 'fattura' ? 'Totale' : 'TOTALE IVA inclusa' }), h('td', { class: 'd', text: M.euro(c.totale) })]));
  } else tot.push(h('tr', { class: 'ps-tot' }, [h('td', { text: 'TOTALE (IVA esclusa)' }), h('td', { class: 'd', text: M.euro(c.imponibile) })]));
  el.append(h('table', { style: 'width:70mm;margin-left:auto' }, h('tbody', null, tot)));
  if (c.aliquota === 0 && String(d.notaIva0 || '').trim()) el.append(h('p', { class: 'ps-nota', text: String(d.notaIva0).trim() }));
  var fine = M.fineValidita(p.data, I.validita);
  if (tipo !== 'fattura' && fine) el.append(h('p', { class: 'ps-riga', text: 'Offerta valida fino al ' + M.dataIt(fine) + ' (' + M.fmt(M.num(I.validita), 0) + ' giorni).' }));
  if (String(I.condizioni || '').trim()) el.append(h('p', { class: 'ps-nota', text: String(I.condizioni).trim() }));
  return el;
}
function stampa(tipo) {
  var p = P.cur, c = ricalcola(), I = impEff(p);
  var vecchio = document.getElementById('prev-stampa'); if (vecchio) vecchio.remove();
  var el = docStampa(p, c, I, tipo || 'preventivo');
  document.body.append(el);
  document.body.classList.add('prev-stampa-on');
  var titolo = document.title; document.title = (tipo === 'fattura' ? 'Dati fattura ' : 'Preventivo ') + p.numero;
  function dopo() { window.removeEventListener('afterprint', dopo); document.body.classList.remove('prev-stampa-on'); document.title = titolo; var e = document.getElementById('prev-stampa'); if (e) e.remove(); }
  window.addEventListener('afterprint', dopo);
  setTimeout(function () { try { window.print(); } catch (e) { dopo(); } if (!('onafterprint' in window)) setTimeout(dopo, 1000); }, 50);
}
function cardFattura() {
  var p = P.cur, c = ricalcola(), I = impEff(p), t = M.fatturaTesto(p, c, I);
  return h('section', { class: 'pv-card', testid: 'prev-fattura-box' }, [
    h('div', { class: 'pv-fattura' }, [h('p', { class: 'pv-grande', testid: 'prev-non-fattura', text: 'Questo NON è una fattura: la fattura la fa l\'ufficio.' }), h('p', { text: 'Sono solo i dati da dare all\'ufficio o al commercialista. Il pannello non fa fatture e non le manda a nessuno.' })]),
    h('pre', { class: 'pv-pre', testid: 'prev-fattura-testo', text: t }),
    h('div', { class: 'pv-azioni' }, [btn('Copia i dati', function () { copia(t, 'Dati copiati ✓'); }, 'primary', 'prev-fattura-copia'), btn('Stampa i dati', function () { stampa('fattura'); }, '', 'prev-fattura-stampa'), btn('Chiudi', function () { P.mostraFattura = false; conserva(ridisegna); }, '', 'prev-fattura-chiudi')])
  ]);
}

/* ============ Consuntivo: a lavoro finito ============ */
function consPianifica() { clearTimeout(P.consT); P.consT = setTimeout(salvaCons, 900); if (P.consEl) P.consEl.textContent = 'Modifiche non ancora salvate…'; }
async function salvaCons(esplicito) {
  clearTimeout(P.consT); P.consT = null;
  var p = P.cur; if (!p) return false;
  try {
    var o = M.calcolaConsuntivo(p.dati, impEff(p), P.consBozza);
    var riga = { preventivo_id: p.id, dati: P.consBozza, costo_previsto_cent: o.previsto, costo_reale_cent: o.reale, ricavo_cent: o.ricavo, margine_cent: o.margine, chiuso_il: new Date().toISOString() };
    var r;
    if (P.cons) r = await sb().from('officina_preventivi_consuntivi').update(riga).eq('id', P.cons.id).select('*').single();
    else r = await sb().from('officina_preventivi_consuntivi').insert(riga).select('*').single();
    if (r.error) throw r.error;
    P.cons = r.data;
    if (P.consEl) P.consEl.textContent = 'Consuntivo salvato ✓';
    if (esplicito === true) C.showSaved();
    P.storico = null; caricaStoricoSilenzioso();
    return true;
  } catch (e) { if (P.consEl) P.consEl.textContent = 'Non salvato: ' + C.errText(e); C.showError('Il consuntivo non è stato salvato. ' + C.errText(e)); return false; }
}
async function caricaStoricoSilenzioso() {
  try { var c = await sb().from('officina_preventivi_consuntivi').select('id,preventivo_id,costo_previsto_cent,costo_reale_cent,ricavo_cent,margine_cent,chiuso_il').order('chiuso_il', { ascending: false }).limit(100); P.storico = c.error ? [] : (c.data || []); } catch (e) { P.storico = []; }
}
function cardConsuntivo() {
  var p = P.cur, cb = P.consBozza;
  P.consEl = h('p', { class: 'pv-stato', role: 'status', testid: 'cons-stato', text: P.cons ? 'Consuntivo salvato ✓' : 'Non ancora salvato.' });
  var campi = [
    h('div', { class: 'pv-grid' }, [
      lab('Materiale: costo vero (€)', inNum(cb.materiale, function (n) { cb.materiale = n; consPianifica(); aggCons(); }, { tid: 'cons-materiale' }), 'Quanto hai speso davvero di lamiera. Vuoto = come previsto.'),
      lab('Laser e pieghe: costo vero (€)', inNum(cb.laser, function (n) { cb.laser = n; consPianifica(); aggCons(); }, { tid: 'cons-laser' }), 'Vuoto = come previsto.')
    ])
  ];
  p.dati.fasi.forEach(function (f, i) {
    var def = M.trova(impEff(p).fasi, f.faseId);
    campi.push(lab((def ? def.nome : 'Fase') + (def && def.tipo === 'fisso' ? ': volte vere' : ': ore vere') + ' (previste ' + numIn(f.qta || 0) + ')', inNum(cb.fasi[f.id], function (n) { cb.fasi[f.id] = n; consPianifica(); aggCons(); }, { tid: 'cons-fase-' + i }), null, 'pv-f'));
  });
  p.dati.extra.forEach(function (e, i) {
    campi.push(lab('«' + (e.desc || 'Voce a corpo') + '»: costo vero (€)', inNum(cb.extra[e.id], function (n) { cb.extra[e.id] = n; consPianifica(); aggCons(); }, { tid: 'cons-extra-' + i }), null, 'pv-f'));
  });
  var res = h('div', { testid: 'cons-risultato' });
  function aggCons() {
    var o = M.calcolaConsuntivo(p.dati, impEff(p), cb), righe = o.voci.map(function (v) {
      return h('tr', null, [h('td', { text: v.nome }), h('td', { class: 'd', text: M.euro(v.prev_c) }), h('td', { class: 'd', text: M.euro(v.reale_c) }), h('td', { class: 'd', text: (v.diff_c > 0 ? '+' : '') + M.euro(v.diff_c) })]);
    });
    res.replaceChildren(
      h('table', { class: 'pv-tab' }, [h('thead', null, h('tr', null, [h('th', { text: 'Voce' }), h('th', { class: 'd', text: 'Previsto' }), h('th', { class: 'd', text: 'Vero' }), h('th', { class: 'd', text: 'Differenza' })])), h('tbody', null, righe)]),
      h('p', { style: 'margin-top:8px' }, [h('b', { text: 'Costo previsto ' }), M.euro(o.previsto), ' · ', h('b', { text: 'costo vero ' }), h('span', { testid: 'cons-reale', text: M.euro(o.reale) })]),
      h('p', { class: o.margine >= 0 ? 'pv-ok' : 'pv-avv', testid: 'cons-margine' }, 'Hai incassato (senza IVA) ' + M.euro(o.ricavo) + '. Margine vero: ' + M.euro(o.margine) + (o.marginePerc != null ? ' (' + M.fmt(o.marginePerc, 1) + '%)' : '') + ' · previsto: ' + M.euro(o.marginePrev) + (o.marginePrevPerc != null ? ' (' + M.fmt(o.marginePrevPerc, 1) + '%)' : '') + '.')
    );
  }
  aggCons();
  return card('Consuntivo: com\'è andata davvero', 'A lavoro finito scrivi le ore e i costi veri. Vedi il previsto contro il vero e il margine vero. Le caselle vuote contano come previsto.', [P.consEl].concat(campi, [res, h('div', { class: 'pv-azioni' }, [btn('Salva il consuntivo', function () { salvaCons(true); }, 'primary', 'cons-salva')])]), 'prev-consuntivo');
}

/* ============ Collegamento con index.html ============ */
function init(ctx) { C = ctx; h = ctx.h; }
/* dal Disegno rapido: il pezzo dell'anteprima va nel preventivo (ingombro, area, metri di taglio, fori, pieghe, spessore, materiale, quantità) */
function daPezzo(A, opz) { accoda(M.datiDaAnalisi(A, opz || {})); }
radice.PREV = { init: init, view: view, bottoneDisegno: bottoneDisegno, motore: M, stato: P, apri: apriPrev, nuovo: nuovoPrev, daPezzo: daPezzo };
radice.PREV_MOTORE = M;
if (typeof module !== 'undefined' && module.exports) module.exports = M;
})(typeof window !== 'undefined' ? window : globalThis);
