/* Officina · «Dimmi il pezzo»: comando rapido scritto o dettato (dalla tastiera del telefono o dal microfono del browser).
   PARTE 1 (funzione pura, provata in node): CMD.interpreta(testo, opzioni) legge una frase in italiano e dice
   cosa ha capito (spec per PEZ), cosa ha ipotizzato (da confermare) e cosa NON ha capito. Non inventa valori:
   quello che non c'è resta vuoto e finisce in «Cosa manca».
   PARTE 2 (schermata): scrivi o detta → scheda di conferma (campo per campo, modificabile) → «Conferma» genera il pezzo.
   Nessuna libreria esterna, nessuna IA, nessuna rete: solo regole scritte qui. */
(function (root) {
  'use strict';
  var PEZ = root.PEZ || (typeof require !== 'undefined' ? require('./pezzi.js') : null);

  /* ============ Numeri scritti a parole (anche dettati male: «due cento») ============ */
  var UNI = { zero: 0, uno: 1, un: 1, una: 1, due: 2, tre: 3, quattro: 4, cinque: 5, sei: 6, sette: 7, otto: 8, nove: 9, dieci: 10, undici: 11, dodici: 12, tredici: 13, quattordici: 14, quindici: 15, sedici: 16, diciassette: 17, diciotto: 18, diciannove: 19 };
  var DEC = { venti: 20, vent: 20, trenta: 30, trent: 30, quaranta: 40, quarant: 40, cinquanta: 50, cinquant: 50, sessanta: 60, sessant: 60, settanta: 70, settant: 70, ottanta: 80, ottant: 80, novanta: 90, novant: 90 };
  var PARTI = {}; Object.keys(UNI).forEach(function (k) { if (k !== 'un' && k !== 'una' && k !== 'zero') PARTI[k] = UNI[k]; }); PARTI.uno = 1; Object.keys(DEC).forEach(function (k) { PARTI[k] = DEC[k]; }); PARTI.cento = 100; PARTI.mille = 1000; PARTI.mila = 1000; PARTI.un = 1;
  var CHIAVI = Object.keys(PARTI).sort(function (a, b) { return b.length - a.length; });
  function scomponi(w) {
    if (!w) return [];
    for (var i = 0; i < CHIAVI.length; i++) { var k = CHIAVI[i]; if (w.indexOf(k) === 0) { var r = scomponi(w.slice(k.length)); if (r) return [k].concat(r); } }
    return null;
  }
  function valoreParti(parti) {
    var cur = 0, tot = 0;
    parti.forEach(function (k) {
      var v = PARTI[k];
      if (k === 'cento') cur = (cur || 1) * 100;
      else if (k === 'mille') { tot += (cur || 1) * 1000; cur = 0; }
      else if (k === 'mila') { tot += (cur || 1) * 1000; cur = 0; }
      else cur += v;
    });
    return tot + cur;
  }
  /* una parola che è un numero (solo parole vere: «un», «una», «uno» da sole sono articoli e non si toccano) */
  function parolaNumero(w) {
    if (w === 'un' || w === 'una' || w === 'uno' || w === 'sei' && false) return null;
    if (!/^[a-z]+$/.test(w) || w.length < 3) return null;
    var p = scomponi(w); if (!p) return null;
    return valoreParti(p);
  }
  function fondibile(a, b) {
    if (a >= 1000 && a % 1000 === 0 && b < 1000) return true;
    if (a >= 100 && a < 1000 && a % 100 === 0 && b < 100) return true;
    if (a >= 20 && a < 100 && a % 10 === 0 && b < 10) return true;
    return false;
  }
  function paroleInCifre(t) {
    var tok = t.split(/(\s+)/), out = [], i = 0;
    while (i < tok.length) {
      var w = tok[i];
      var v = /^[a-z]+$/.test(w) ? parolaNumero(w) : null;
      if (v == null) { out.push(w); i++; continue; }
      var raw = w, j = i;
      /* «due cento», «venti due», «duecento cinquanta» */
      while (j + 2 < tok.length) {
        var w2 = tok[j + 2], v2 = /^[a-z]+$/.test(w2) ? parolaNumero(w2) : null;
        if (v2 == null || !/^\s+$/.test(tok[j + 1])) break;
        if (fondibile(v, v2)) { v += v2; j += 2; }
        else if (v < 10 && (v2 === 100 || v2 === 1000) && /^(cento|mila|mille)$/.test(w2)) { v *= v2; j += 2; }
        else break;
      }
      out.push(String(v)); i = j + 1;
    }
    return out.join('');
  }

  /* solo misure intere di almeno 2 cifre: «40-40» sì; «60-2» (tubo Ø60 sp 2) e «1,5-2» no */
  var RE_TRATTINO = /(^|[^\d.,])(\d{2,})\s*-\s*(\d{2,})(?![\d.,])/g;
  /* ============ Pulizia del testo ============ */
  function pulisci(t) {
    t = String(t == null ? '' : t).toLowerCase().replace(/[’`´]/g, '\'');
    t = t.replace(/[ø⌀∅]/g, ' diametro ').replace(/\bdiam\.?(?=\s|\d)/g, 'diametro').replace(/\bdia\b/g, 'diametro').replace(/\bmillimetri\b|\bmillimetro\b/g, 'mm');
    t = t.replace(/(\d)\s*mm\b/g, '$1 mm').replace(/(\d)([a-z])/g, '$1 $2').replace(/([a-z])(\d)/g, function (m, a, b) { return (a === 'r' || a === 'm' || a === 'd' || a === 'x') ? m : a + ' ' + b; });
    t = t.replace(/(\d)\s*(?:×|\*)\s*(\d)/g, '$1 per $2').replace(/(\d+(?:[.,]\d+)?)\s*x\s*(?=\d)/g, '$1 per ');
    t = t.replace(/\bx\b(?=\s*\d)/g, ' per ');
    /* «flangia 40-40», «piastra 200-150»: in officina il trattino tra due misure vuol dire «per» */
    t = t.replace(RE_TRATTINO, '$1$2 per $3');
    t = t.replace(/(\d)\s+virgola\s+(\d)/g, '$1,$2').replace(/(\d)\s+punto\s+(\d)/g, '$1.$2');
    t = t.replace(/[;:!?"]/g, ' ').replace(/,(?!\d)/g, ' ').replace(/(\d),(?=\s|$)/g, '$1 ').replace(/\.(?=\s|$)/g, ' ');
    t = paroleInCifre(t.replace(/\s+/g, ' ').trim());
    t = t.replace(/\bduecento\b/g, '200');
    return ' ' + t.replace(/\s+/g, ' ').trim() + ' ';
  }
  function num(s) { return s == null ? null : parseFloat(String(s).replace(',', '.')); }
  var N = '(\\d+(?:[.,]\\d+)?)';

  /* ============ Materiali ============ */
  var MATERIALI = [
    [/\b(?:inox|aisi\s*3\d\d|acciaio inox|acciaio inossidabile|3(?:04|16)l?)\b/, 'Inox'], [/\b(?:alluminio|alu|alluminio)\b/, 'Alluminio'], [/\b(?:zincat[oaie]|zincatura|zincato)\b/, 'Zincato'],
    [/\bbugnat[aoie]\b/, 'Bugnata'], [/\bmandorlat[aoie]\b/, 'Mandorlato'], [/\b(?:ferro|s\s?235(?:\s?jr)?|s\s?275|s\s?355|fe\s?360|fe\s?430|acciaio(?: al carbonio| nero)?|nero)\b/, 'Ferro']
  ];

  /* ============ Tipi di pezzo ============ */
  var TIPI = [
    ['quadrotondo', /\bquadro[\s-]?tondo\b/], ['staffaU', /\bstaff\w*\s+(?:a|ad)\s+u\b|\bstaff\w*\s+u\b|\bscatolat\w*\b|\bomega\b/], ['staffaL', /\bstaff\w*\s+(?:a|ad)\s+l\b|\bstaff\w*\s+l\b|\bangolare\b|\bsquadretta\b|\bstaffa\b/],
    ['cono', /\b(?:tronco\s+di\s+)?cono\b/], ['cilindro', /\btubo\b|\bcilindro\b|\bvirola\b|\bmantello\b/], ['tramoggia', /\btramoggia\b/], ['vassoio', /\bvassoio\b|\bvasca\b|\bcassetta\b|\bbacinella\b/],
    ['fazzoletto', /\bfazzoletto\b|\btriangolo\b|\btriangolare\b/], ['flangia', /\bflangia\b|\bflange\b/], ['disco', /\bdisco\b|\brondella\b|\bcerchio\b|\btondino\b/],
    ['asole', /\basol[ae]\b/], ['griglia', /\bgriglia\b/], ['striscia', /\bstriscia\b|\bspezzon[ei]\b|\bpiattina\b|\bnastro\b/], ['piastra', /\bpiastr\w*\b|\brettangol\w*\b|\blamier\w*\b|\bpiatto\b|\bbasetta\b|\bbase\b|\bquadro\b|\bformella\b/]
  ];

  var PAROLE_VUOTE = 'fammi faccio fare fai farmi farei vorrei voglio mi serve servono servirebbe occorre occorrono ho bisogno di da del della dello dei delle degli dell dal dalla dai dalle un uno una il lo la i gli le con e ed a ad in su per mm al alla ai alle nel nella nei sul sulla sui tra fra circa tipo misura misure misurano largo larga larghi lungo lunga lunghi alto alta alti pezzo pezzi pz poi anche cioè ovvero che sia sono è ok allora dunque grazie favore cortesia ancora ci questo questa quello quella no si sì solo solamente tutti tutte tutto ogni gli sopra sotto lato lati vedi guarda piccola piccolo grande normale come dove quanto qui anche già pure comunque insomma praticamente vabbè bene dai dammi disegna disegnami crea creami genera generami prepara preparami metti mettimi sviluppo ritaglia taglia tagliami lamiera da antò anto antonio ciao buongiorno buonasera salve capo mastro gentilmente serve servirebbero me ti ce ne'.split(' ');

  /* ============ L'interprete ============ */
  function interpreta(testoOriginale, opz) {
    opz = opz || {};
    var base = opz.raccordoBase != null ? opz.raccordoBase : 3;
    /* «… per Bridges» / «cliente Barilla Melfi» in fondo alla frase: è il cliente, serve per la cartella dove salvare (04/12/2026) */
    var clienteTrovato = null;
    (function () {
      var NO = /^(lato|lati|parte|foro|fori|pezzo|pezzi|ogni|il|la|lo|i|gli|le|un|una|uno|piegare|piega|pieghe|saldare|saldatura|laser|taglio|tagliare|misura|favore|oggi|domani|dopodomani|stasera|lunedi|lunedì|martedi|martedì|mercoledi|mercoledì|giovedi|giovedì|venerdi|venerdì|sabato|domenica|lunghezza|larghezza|altezza|largo|lungo|alto|sotto|sopra|metà|meta|tutto|tutti|piastra|piastre|flangia|flange|disco|dischi|staffa|staffe|esempio|ora|adesso|piacere|sempre|mm|cm|kg)$/i;
      var m = /(?:^|[\s,;])(?:per(?:\s+il\s+cliente)?|cliente)\s+([A-Za-zÀ-ÿ][\wÀ-ÿ'’.&-]*(?:\s+[A-Za-zÀ-ÿ][\wÀ-ÿ'’.&-]*){0,3})\s*[.!]?\s*$/.exec(String(testoOriginale || ''));
      if (!m) return;
      var parole = m[1].split(/\s+/);
      var NUM = /^(zero|un[oa]?|due|tre|quattro|cinque|sei|sette|otto|nove|dieci|undici|dodici|tredici|quattordici|quindici|sedici|diciassette|diciotto|diciannove|\w*venti?|\w*trenta|\w*quaranta|\w*cinquanta|\w*sessanta|\w*settanta|\w*ottanta|\w*novanta|\w*cento|mille|\w*mila|virgola|mezzo)$/i;
      var VOC = /^(spessore|sp|ferro|inox|acciaio|alluminio|zincato|zincata|bugnata|bugnato|mandorlato|mandorlata|corten|lamiera|diametro|raggio|asola|asole|quadro|quadri|centro|bordo|angolo|angoli|metri|millimetri)$/i;
      /* «200 per 150», «duecento per duecento»: dopo «per» c'è un numero, quindi sono misure (controllo sotto) */
      if (NO.test(parole[0]) || parole.some(function (w) { return /\d/.test(w) || NUM.test(w) || VOC.test(w); })) return;
      clienteTrovato = parole.map(function (w) { return w.charAt(0).toUpperCase() + w.slice(1); }).join(' ');
      testoOriginale = String(testoOriginale).slice(0, m.index) + ' ';
    })();
    var t = pulisci(testoOriginale), ipotesi = [], nonCapito = [], extra = [], tipoTrovato = null;
    var T = t;
    function togli(re, fn) { var m = re.exec(T); if (!m) return null; T = T.slice(0, m.index) + ' ' + T.slice(m.index + m[0].length); if (fn) fn(m); return m; }
    var q = null, sp = null, mat = '', raggio = null, raggioDetto = false;
    var trattino = String(testoOriginale || '').toLowerCase().match(/(?:^|[^\d.,])(\d{2,})\s*-\s*(\d{2,})(?![\d.,])/);
    if (trattino) ipotesi.push('Ho letto «' + trattino[1] + '-' + trattino[2] + '» come ' + trattino[1] + ' per ' + trattino[2] + ': controlla.');

    /* ---- quantità ---- */
    togli(new RegExp('\\b(?:quantit[aà]|qta|q\\.?t[aà]|numero pezzi|n\\.? pezzi|ne servono|ne voglio|ne faccio|ne occorrono|ne ho bisogno)\\s*(?:di|:|=)?\\s*' + N + '\\b(?!\\s*(?:mm|per|\\/))'), function (m) { q = num(m[1]); });
    if (q == null) togli(new RegExp('\\b' + N + '\\s*(?:pezzi|pezzo|pz|esemplari|copie|volte)\\b'), function (m) { q = num(m[1]); });
    if (q == null) togli(/\b(?:un|uno|una)\s+(?:solo\s+|singolo\s+)?pezzo\b/, function () { q = 1; });
    if (q == null) { var mq = new RegExp('(?<!per\\s)(?<![\\d.,])' + N + '\\s+(?=(?:rettangol\\w*|quadrat[io]|piastr[ae]|piastrine|flang[ei]|dischi|strisc[ie]|piattine|staffe|fazzoletti|lamiere|rondelle|basette|formelle)\\b)').exec(T);
      if (mq && num(mq[1]) >= 2 && num(mq[1]) <= 500 && Math.round(num(mq[1])) === num(mq[1])) { q = num(mq[1]); T = T.slice(0, mq.index) + ' ' + T.slice(mq.index + mq[0].length); } }

    /* ---- spessore ---- */
    var spTrovato = togli(new RegExp('\\b(?:spessore|spess|sp)\\s*(?:di|da|:|=)?\\s*' + N + '\\s*(?:\\/\\s*10\\b)?(?:\\s*mm)?'), function (m) { sp = /\/\s*10/.test(m[0]) ? num(m[1]) / 10 : num(m[1]); });
    if (!spTrovato) spTrovato = togli(new RegExp('\\b' + N + '\\s*mm\\s*(?:di\\s*)?spessore\\b'), function (m) { sp = num(m[1]); });
    if (!spTrovato) spTrovato = togli(new RegExp('\\b' + N + '\\s*\\/\\s*10\\b'), function (m) { sp = num(m[1]) / 10; });
    if (!spTrovato) spTrovato = togli(new RegExp('\\b(?:lamiera|piastra|piatto|acciaio|ferro|inox|alluminio)\\s+(?:da|di)\\s+' + N + '\\s*mm\\b'), function (m) { sp = num(m[1]); ipotesi.push('Ho letto «' + m[0].trim() + '» come spessore ' + PEZ.F(sp) + ' mm.'); });

    /* ---- materiale ---- */
    var materiali = [];
    MATERIALI.forEach(function (mm) { var m = mm[0].exec(T); if (m) { if (materiali.indexOf(mm[1]) < 0) materiali.push(mm[1]); T = T.replace(mm[0], ' '); } });
    if (materiali.length > 1) { extra.push({ id: 'mat', frase: 'Manca il materiale: ho sentito più materiali (' + materiali.join(', ').toLowerCase() + '), scegline uno' }); materiali = []; }
    mat = materiali[0] || '';

    /* ---- asole: «asole 40 per 10» (se ci sono due coppie di misure, la prima è la piastra e la seconda l'asola) ---- */
    var asolaMis = null, asolaN = null;
    if (/\basol[ae]\b/.test(T)) {
      var rePar = new RegExp('(?<![\\d.,])' + N + '\\s*(?:per|x)\\s*' + N, 'g'), par = [], mp;
      while ((mp = rePar.exec(T)) !== null) par.push({ txt: mp[0], a: num(mp[1]), b: num(mp[2]), idx: mp.index });
      var iAs = par.length >= 2 ? 1 : (par.length === 1 && /asol[ae]\s*(?:di|da|lunga|lunghe)?\s*$/.test(T.slice(Math.max(0, par[0].idx - 25), par[0].idx)) ? 0 : -1);
      if (iAs >= 0) { asolaMis = { lung: Math.max(par[iAs].a, par[iAs].b), larg: Math.min(par[iAs].a, par[iAs].b) }; T = T.replace(par[iAs].txt, ' '); }
      togli(new RegExp('(?<![\\d.,])' + N + '\\s+asol[ae]\\b(?:\\s*(?:di|da|lunga|lunghe))?'), function (m) { asolaN = num(m[1]); });
    }
    /* ---- tipo di pezzo ---- */
    var tipo = null;
    for (var i = 0; i < TIPI.length; i++) { var mt = TIPI[i][1].exec(T); if (mt) { tipo = TIPI[i][0]; if (tipo === 'staffaL' && /\bstaffa\b/.test(mt[0]) && !/\bl\b|angolare|squadretta/.test(mt[0])) { ipotesi.push('Hai detto solo «staffa»: la faccio a L (una piega a 90°). Se è a U, cambia il tipo.'); } T = T.replace(TIPI[i][1], ' '); break; } }
    TIPI.forEach(function (x) { T = T.replace(x[1], function () { return ' '; }); });
    tipoTrovato = tipo;

    /* ---- raccordo ---- */
    if (togli(/\b(?:spigoli|angoli|spigolo|angolo)\s+vivi\b|\bsenza\s+raccord\w*|\bnon\s+raccordat\w*|\bvivi\b/)) { raggio = 0; raggioDetto = true; }
    else {
      var mr = togli(new RegExp('\\b(?:raccord\\w*|arrotond\\w*|angoli\\s+(?:tondi|raccordati|arrotondati))\\s*(?:con|di|a|da)?\\s*(?:raggio|r)?\\s*' + N + '?(?:\\s*mm)?'), function (m) { raggioDetto = true; raggio = m[1] != null ? num(m[1]) : null; });
      if (!mr) togli(new RegExp('\\b(?:raggio|r)\\s*' + N + '(?!\\d)'), function (m) { raggioDetto = true; raggio = num(m[1]); });
      if (raggioDetto && raggio == null) raggio = base;
    }

    /* ---- flangia: foro centrale e circonferenza dei fori (prima dei fori, così non si confondono) ---- */
    var flInt = null, flDc = null;
    if (tipo === 'flangia' || tipo === 'disco') {
      togli(new RegExp('\\b(?:foro|diametro\\s+interno|interno|foro\\s+centrale)\\s*(?:centrale\\s*)?(?:di|da|diametro)?\\s*' + N + '(?:\\s*mm)?'), function (m) { flInt = num(m[1]); });
      togli(new RegExp('\\b(?:su|sulla|sul|circonferenza|interasse|cerchio|passo)\\s*(?:di|da|dei\\s+fori)?\\s*(?:diametro)?\\s*' + N + '(?:\\s*mm)?'), function (m) { flDc = num(m[1]); });
    }
    /* ---- fori: quanti, che diametro, dove ---- */
    var nFori = null, dFori = null, angoli = false, offX = null, offY = null, offDetto = false, mFilettatura = null;
    if (togli(/\b(?:agli|negli|ai|nei)\s+(?:quattro\s+|4\s+)?(?:angoli|spigoli)\b|\bin\s+ogni\s+angolo\b|\bai\s+quattro\s+angoli\b/)) angoli = true;
    var reFoDia = '(?:(?:da|di|del|dei|con|diametro|d|misura|sono)\\s*)*' + N + '(?:\\s*mm)?';
    var mf = togli(new RegExp('(?<!per\\s)\\b' + N + '\\s*(?:fori|foro|buchi|buco)\\s*(?:tond\\w+\\s*)?(?:' + reFoDia + ')?'), function (m) { nFori = num(m[1]); if (m[2] != null) dFori = num(m[2]); });
    if (!mf) togli(new RegExp('\\b(?:un|uno|una)\\s+(?:foro|buco)\\s*(?:tond\\w+\\s*)?(?:' + reFoDia + ')?'), function (m) { nFori = 1; if (m[1] != null) dFori = num(m[1]); });
    if (!mf && nFori == null) { var mf2 = togli(new RegExp('\\b(?:fori|foro|buchi|buco)\\s*(?:tond\\w+\\s*)?(?:' + reFoDia + ')?'), function (m) { if (m[1] != null) dFori = num(m[1]); nFori = nFori == null ? 0 : nFori; extra._soloFori = true; }); if (mf2) mf = mf2; }
    if (dFori == null) togli(new RegExp('\\bdiametro\\s+(?:dei\\s+|del\\s+|per\\s+i\\s+)?fori\\s*(?:di|da)?\\s*' + N), function (m) { dFori = num(m[1]); });
    var filett = /\bm\s?(\d{1,2})\b/.exec(T);
    if (filett) { mFilettatura = filett[1]; T = T.replace(/\bm\s?\d{1,2}\b/, ' '); }
    if (extra._soloFori) { delete extra._soloFori; }
    /* offset: «offset a 20 di larghezza e 15 di lunghezza», «a 20 dal bordo», «offset 20 e 15», «interasse dal bordo 20» */
    var reLato = '(?:(?:di|in|sul|sulla|sui|lato|dal|dalla|lungo|nel)\\s+)*(larghezza|lunghezza|altezza|x|y)';
    var reOff = '(?:gli\\s+|i\\s+|con\\s+|l\\s+)?(?:offset|offsett?|interasse\\s+dal\\s+bordo|distanza\\s+dal\\s+bordo|distanza|centro\\s+a|a)\\s*(?:di\\s*)?' + N + '(?:\\s*mm)?(?:\\s*dal\\s+bordo)?\\s*(?:' + reLato + ')?(?:\\s*(?:e|,|poi|ed)?\\s*(?:di\\s*)?' + N + '(?:\\s*mm)?\\s*(?:' + reLato + ')?)?(?:\\s+dal\\s+bordo)?';
    var mo = null;
    if (/\b(?:offset|offsett|interasse\s+dal\s+bordo|dal\s+bordo|dai\s+bordi|distanza\s+dal\s+bordo|dal\s+bordo)\b/.test(T) || (nFori != null && nFori > 0)) {
      var reAll = new RegExp('(?:\\b(?:offset|offsett|interasse\\s+dal\\s+bordo|distanza\\s+dal\\s+bordo)|\\b(?:a|centro\\s+a)(?=\\s+\\d+(?:[.,]\\d+)?\\s*(?:mm\\s*)?(?:di\\s+|in\\s+|sul\\s+|sulla\\s+|lato\\s+)?(?:larghezza|lunghezza|altezza|x|y|dal\\s+bordo|e\\s+\\d)))\\s*(?:(?:a|di|da|pari\\s+a)\\s+)?' + N + '(?:\\s*mm)?(?:\\s*dal\\s+bordo)?\\s*(?:' + reLato + ')?(?:\\s*(?:e|,|poi|ed)?\\s*(?:di\\s*)?' + N + '(?:\\s*mm)?\\s*(?:' + reLato + ')?)?(?:\\s*dal\\s+bordo)?');
      mo = togli(reAll, function (m) {
        var a = num(m[1]), la = m[2], b = m[3] != null ? num(m[3]) : null, lb = m[4];
        offDetto = true;
        function asse(l) { return l === 'larghezza' || l === 'x' ? 'x' : l ? 'y' : null; }
        var sa = asse(la), sb = asse(lb);
        if (b == null) { offX = a; offY = a; if (sa === 'x') { offY = null; } else if (sa === 'y') { offX = null; } else ipotesi.push('Hai detto un solo offset (' + PEZ.F(a) + '): lo uso uguale nei due sensi (larghezza e lunghezza).'); }
        else {
          if (sa && sb && sa !== sb) { if (sa === 'x') { offX = a; offY = b; } else { offY = a; offX = b; } }
          else if (sa && !sb) { if (sa === 'x') { offX = a; offY = b; } else { offY = a; offX = b; } }
          else if (!sa && sb) { if (sb === 'x') { offX = b; offY = a; } else { offY = b; offX = a; } }
          else { offX = a; offY = b; ipotesi.push('Offset ' + PEZ.F(a) + ' e ' + PEZ.F(b) + ': il primo lo metto sulla larghezza, il secondo sulla lunghezza.'); }
        }
      });
    }
    if (!mo) togli(new RegExp('\\b' + N + '\\s*(?:mm\\s*)?dal\\s+bordo\\b'), function (m) { offDetto = true; offX = num(m[1]); offY = offX; ipotesi.push('«' + PEZ.F(num(m[1])) + ' dal bordo»: lo uso uguale sulla larghezza e sulla lunghezza.'); });

    var asole = asolaMis ? { n: asolaN != null ? asolaN : 1, lung: asolaMis.lung, larg: asolaMis.larg } : null;
    /* ---- misure: «A per B», «lato», «diametro» ---- */
    var A = null, B = null, C = null, De = null, Di = null, dim = {}, cieca = false;
    if (togli(/\bcieca\b|\bsenza\s+foro\b|\bpiena\b|\bpieno\b/)) cieca = true;
    function lab(nome, re) { var m = togli(new RegExp('\\b' + re + '\\s*(?:di|da|è|:|=)?\\s*' + N + '(?:\\s*mm)?'), function (mm) { dim[nome] = num(mm[1]); }); return m; }
    lab('larghezza', '(?:larghezza|largo|larga)'); lab('lunghezza', '(?:lunghezza|lungo|lunga)'); lab('altezza', '(?:altezza|alto|alta)');
    var misureTipo = null;
    togli(/\b(?:intern[aeio]|dentro)\b/, function () { misureTipo = 'int'; }); togli(/\b(?:estern[aeio]|fuori)\b/, function () { misureTipo = misureTipo || 'est'; }); togli(/\bmedi[aeio]\b/, function () { misureTipo = misureTipo || 'med'; });
    var parolaQuadrato = /\bquadrat[oi]\b/.test(T);
    var quadrata = !!togli(/\b(?:quadrata|quadrato|quadrati|quadrate)\b/);
    var mdia = [];
    var reD = new RegExp('\\b(?:diametro|d)\\s*(?:esterno|est|maggiore)?\\s*(?:di|da|è|:|=)?\\s*' + N + '(?:\\s*mm)?', 'g'), md;
    var dText = T; while ((md = reD.exec(dText)) !== null) mdia.push({ txt: md[0], v: num(md[1]), idx: md.index });
    mdia.forEach(function (x) { T = T.replace(x.txt, ' '); });
    var reSu = new RegExp('\\b' + N + '\\s*(?:per|x)\\s*' + N + '(?:\\s*(?:per|x)\\s*' + N + ')?');
    var ms = reSu.exec(T);
    if (ms) { A = num(ms[1]); B = num(ms[2]); C = ms[3] != null ? num(ms[3]) : null; T = T.replace(ms[0], ' '); }
    var singoli = []; var reNum = new RegExp('\\b' + N + '\\b', 'g'), mn; var T2 = T;
    while ((mn = reNum.exec(T2)) !== null) singoli.push(num(mn[1]));

    /* ---- composizione per tipo ---- */
    var f = tipo, spec = { fam: null, sp: sp, mat: mat, qta: q, v: {}, ipotesi: ipotesi, mancaExtra: extra.slice ? extra.slice() : [] };
    spec.mancaExtra = Array.isArray(extra) ? extra.slice() : [];
    var v = spec.v;
    var nomeTipo = {};
    var usaTerzo = function () { if (C != null && sp == null) { sp = C; spec.sp = sp; ipotesi.push('Ho letto il terzo numero (' + PEZ.F(C) + ') come spessore.'); C = null; } };
    if (!f) {
      if (parolaQuadrato && (A != null || singoli.length)) { f = 'piastra'; }
      else if (nFori != null || offDetto || A != null || dim.larghezza != null || dim.lunghezza != null || quadrata) { f = 'piastra'; ipotesi.push('Non hai detto che pezzo è: ho pensato a una piastra. Controlla il tipo.'); }
      else if (mdia.length && De == null) { f = null; }
    }
    var flQuadra = false;
    if (f === 'flangia' && !mdia.length && ((A != null && B != null) || quadrata)) {
      f = 'piastra'; flQuadra = true;
      ipotesi.push('Flangia ' + (A != null && B != null ? PEZ.F(A) + ' per ' + PEZ.F(B) : 'quadrata') + ': l\'ho fatta quadra/rettangolare (una piastra). Se è tonda, scrivi «diametro».');
    }
    function misureRett() {
      var Lx = null, Hy = null;
      if (dim.larghezza != null || dim.lunghezza != null || dim.altezza != null) {
        Lx = dim.larghezza != null ? dim.larghezza : null; Hy = dim.lunghezza != null ? dim.lunghezza : dim.altezza != null ? dim.altezza : null;
        if (A != null && B != null) { if (Lx == null && Hy == null) { Lx = A; Hy = B; } }
      } else if (A != null && B != null) { Lx = A; Hy = B; usaTerzo(); }
      else if (quadrata) { var s1 = singoli.length ? singoli[0] : null; if (s1 != null) { Lx = s1; Hy = s1; singoli.shift(); } }
      else if (A != null && B == null) { Lx = A; }
      /* lato corto per primo: la larghezza (X) è il lato più corto, salvo che si dica altro con le parole */
      if (Lx != null && Hy != null && dim.larghezza == null && dim.lunghezza == null && dim.altezza == null && Lx > Hy + 1e-9) { var tmp = Lx; Lx = Hy; Hy = tmp; ipotesi.push('Misure scritte «' + PEZ.F(Hy) + ' per ' + PEZ.F(Lx) + '»: ho messo il lato corto per primo (larghezza ' + PEZ.F(Lx) + ', lunghezza ' + PEZ.F(Hy) + ').'); }
      else if (Lx != null && Hy != null && (dim.larghezza != null || dim.lunghezza != null) && Lx > Hy + 1e-9) ipotesi.push('La larghezza (' + PEZ.F(Lx) + ') è maggiore della lunghezza (' + PEZ.F(Hy) + '): confermi che sia giusto così?');
      return [Lx, Hy];
    }
    if (f === 'piastra' || f === 'striscia' || f === 'asole' || f === 'griglia' || f === 'base') {
      var mm2 = misureRett(); v.L = mm2[0]; v.H = mm2[1];
      if (spec.sp == null && sp != null) spec.sp = sp;
      v.raggio = raggioDetto ? raggio : base;
      if (f === 'asole') {
        v.asole = asole ? [{ lung: asole.lung, larg: asole.larg, x: null, y: null, ori: null }] : [{ lung: null, larg: null, x: null, y: null, ori: null }];
        spec.fam = 'asole';
        if (asole && asole.n > 1) spec.mancaExtra.push({ id: 'asole', frase: 'Manca dove vanno le ' + PEZ.F(asole.n, 0) + ' asole: ne ho preparata una, aggiungi le altre dopo' });
      } else if (f === 'striscia') { spec.fam = 'striscia'; }
      else if (f === 'griglia') { spec.fam = 'griglia'; v.d = dFori; v.righe = null; v.colonne = null; v.px = null; v.py = null; v.bx = null; v.by = null; }
      else {
        /* piastra con fori: 4 agli angoli (base) se non si dice altro */
        var conFori = nFori != null || offDetto || dFori != null || angoli || mFilettatura;
        if (conFori) {
          if (nFori == null || nFori === 0 || angoli) { if (nFori == null || nFori === 0) { if (!angoli) ipotesi.push('Quanti fori: non l\'hai detto. Di base metto 4 fori agli angoli: da confermare.'); } nFori = 4; }
          if (nFori === 4) { spec.fam = 'base'; v.d = dFori; v.ox = offX; v.oy = offY; v.Dcen = null; }
          else { spec.fam = 'piastra'; v.fori = []; for (var k = 0; k < nFori; k++) v.fori.push({ d: dFori, x: null, y: null }); spec.mancaExtra.push({ id: 'posFori', frase: 'Manca dove vanno i ' + PEZ.F(nFori, 0) + (nFori === 1 ? ' foro' : ' fori') + ' (posizione dei centri): con ' + PEZ.F(nFori, 0) + ' fori non li metto da solo agli angoli' }); if (offDetto) ipotesi.push('Offset detto, ma con ' + PEZ.F(nFori, 0) + ' fori non so dove vanno: non lo applico.'); }
        } else { spec.fam = 'piastra'; v.fori = []; }
        /* flangia quadra con foro centrale: «flangia 100 per 100 foro 40» */
        if (flQuadra && flInt != null && flInt > 0) {
          if (spec.fam === 'base') v.Dcen = flInt;
          else if (v.L && v.H) v.fori.push({ d: flInt, x: v.L / 2, y: v.H / 2 });
          else spec.mancaExtra.push({ id: 'posFori', frase: 'Manca la misura della flangia: il foro centrale Ø' + PEZ.F(flInt) + ' lo metto quando c\'è' });
        }
        if (flQuadra && flDc != null) ipotesi.push('«Su ' + PEZ.F(flDc) + '» vale per le flange tonde: in una flangia quadra dimmi la distanza dei fori dal bordo.');
      }
    } else if (f === 'flangia' || f === 'disco') {
      spec.fam = f;
      var diam = mdia.map(function (x) { return x.v; });
      if (f === 'flangia') {
        v.De = diam.length ? diam[0] : A != null && B == null ? A : singoli.length ? singoli.shift() : null;
        v.Di = cieca ? 0 : (flInt != null ? flInt : (diam.length > 1 ? diam[1] : null));
        v.N = nFori != null ? nFori : null; v.Df = dFori; v.Dc = flDc;
        v.gradi = null; v.rotModo = null; v.giro2 = 0;
        if (v.N > 0) { v.rotModo = 'mezzo'; ipotesi.push('Posizione del primo foro: non l\'hai detta. Di base metto i fori a cavallo dell\'asse: da confermare.'); }
        if (offDetto) ipotesi.push('«Offset» non vale per una flangia (i fori stanno su una circonferenza): l\'ho ignorato.');
      } else { v.De = diam.length ? diam[0] : A != null && B == null ? A : singoli.length ? singoli.shift() : null; v.Di = cieca ? 0 : flInt != null ? flInt : (diam.length > 1 ? diam[1] : null); }
    } else if (f === 'staffaL' || f === 'staffaU') {
      spec.fam = f; var U = f === 'staffaU';
      v.A = A; v.B = B; if (U) { v.C = C; if (C != null) C = null; } else usaTerzo();
      v.W = dim.larghezza != null ? dim.larghezza : dim.lunghezza != null ? dim.lunghezza : (singoli.length ? singoli.shift() : null);
      if (!U) v.ang = 90; v.fA = []; v.fB = []; if (U) v.fC = [];
      v.misure = misureTipo === 'int' || misureTipo === 'est' ? misureTipo : null;   /* non si dà per scontato: se non lo dici, lo chiedo */
      if (!U && /\b90\b/.test(T)) { }
      if (nFori) spec.mancaExtra.push({ id: 'foriStaffa', frase: 'Manca dove vanno i fori della staffa (lato, diametro e posizione): per ora la preparo senza fori' });
    } else if (f === 'cono') {
      spec.fam = 'cono'; v.D = mdia.length ? mdia[0].v : A; v.d = mdia.length > 1 ? mdia[1].v : B; v.h = dim.altezza != null ? dim.altezza : (singoli.length ? singoli.shift() : C); v.misure = misureTipo; v.parti = 1;
    } else if (f === 'cilindro') {
      spec.fam = 'cilindro'; v.D = mdia.length ? mdia[0].v : A; v.h = dim.altezza != null ? dim.altezza : dim.lunghezza != null ? dim.lunghezza : (B != null ? B : singoli.length ? singoli.shift() : null); v.misure = misureTipo;
      v.hTipo = 'min'; v.ang = null; v.estremi = 'uno'; v.giunz = 'corto'; v.parti = 1; v.modoDue = 'spicchio';
    } else if (f === 'quadrotondo') {
      spec.fam = 'quadrotondo'; v.A = A; v.B = B; v.D = mdia.length ? mdia[0].v : null; v.H = dim.altezza != null ? dim.altezza : null; v.misure = misureTipo; v.seg = 6; v.parti = 1; v.giunz = 'lungo';
    } else if (f === 'tramoggia') {
      spec.fam = 'tramoggia'; v.A = A; v.B = B; v.a = null; v.b = null; v.H = dim.altezza != null ? dim.altezza : null; v.misure = misureTipo; v.parti = 1; v.giunz = 'spigolo';
    } else if (f === 'fazzoletto') {
      spec.fam = 'fazzoletto'; v.A = A; v.B = B; v.S = null; v.d = dFori; v.x = offX; v.y = offY;
    } else if (f === 'vassoio') {
      spec.fam = 'vassoio'; v.L = A != null ? Math.max(A, B || 0) : null; v.W = A != null && B != null ? Math.min(A, B) : null; v.H = C != null ? C : dim.altezza != null ? dim.altezza : null;
      v.misure = misureTipo;
    }
    if (!spec.fam) { return { ok: false, spec: null, nonCapito: ['Non ho capito che pezzo vuoi fare (piastra, flangia, disco, staffa, vassoio, cono, tubo…)'], ipotesi: [], testoPulito: t.trim() }; }
    if (mFilettatura && (spec.fam === 'base' || spec.fam === 'piastra' || spec.fam === 'flangia' || spec.fam === 'asole' || spec.fam === 'griglia')) {
      /* M10 è la vite, non il foro: non lo do per scontato. Valori ISO: preforo per filettare (passo grosso) e foro passante medio (ISO 273) */
      var PREFORO = { 3: '2,5', 4: '3,3', 5: '4,2', 6: '5', 8: '6,8', 10: '8,5', 12: '10,2', 14: '12', 16: '14', 18: '15,5', 20: '17,5', 22: '19,5', 24: '21', 27: '24', 30: '26,5' };
      var PASSANTE = { 3: '3,4', 4: '4,5', 5: '5,5', 6: '6,6', 8: '9', 10: '11', 12: '13,5', 14: '15,5', 16: '17,5', 18: '20', 20: '22', 22: '24', 24: '26', 27: '30', 30: '33' };
      var mm = Number(mFilettatura), pf = PREFORO[mm], pa = PASSANTE[mm];
      var guida = pf ? ' Se va filettato il foro è Ø' + pf + ' (preforo per M' + mm + '); se la vite deve solo passare, di solito Ø' + pa + '.' : '';
      var dGia = spec.v && spec.v.d != null ? spec.v.d : null;
      spec.mancaExtra.push({ id: 'filetto', frase: (dGia != null ? 'Hai scritto Ø' + String(dGia).replace('.', ',') + ' e M' + mm + ': confermami il diametro del foro.' : 'Manca il diametro dei fori: M' + mm + ' è la vite, non il foro.') + guida + ' Dimmi quale.' });
    }
    /* spessore trovato dopo? */
    spec.sp = sp != null ? sp : spec.sp;
    /* ---- quello che resta e non ho capito ---- */
    var resto = T.replace(/[^a-z0-9àèéìòù'.,/ -]/g, ' ').split(/\s+/).filter(Boolean).filter(function (w) { return PAROLE_VUOTE.indexOf(w) < 0 && !/^[.,/-]+$/.test(w); });
    /* i numeri avanzati che ho consumato come «singoli» non sono errori */
    var numRimasti = singoli.map(function (x) { return PEZ.F(x); }), paroleRimaste = resto.filter(function (w) { return !/^\d/.test(w); });
    if (paroleRimaste.length) nonCapito.push('«' + paroleRimaste.join(' ') + '»');
    if (numRimasti.length) nonCapito.push('numeri senza un significato chiaro: ' + numRimasti.join(', '));
    if (clienteTrovato) spec.cliente = clienteTrovato;
    var out = { ok: true, spec: spec, nonCapito: nonCapito.map(function (x) { return 'Non ho capito: ' + x; }), ipotesi: ipotesi, testoPulito: t.trim() };
    return out;
  }


  /* ============ Interfaccia: «Dimmi il pezzo» ============
     Una finestra con la casella per scrivere (o dettare con la tastiera del telefono), poi la CARD DI CONFERMA: cosa ho capito
     campo per campo (si può correggere), cosa non ho capito, cosa manca e il revisore. Il pezzo si genera SOLO dopo «Conferma».
     Niente librerie, niente IA, niente rete: l'interprete è interpreta() qui sopra. Il microfono compare solo se il browser
     ha il riconoscimento vocale (SpeechRecognition). */
  var MAT_UI = ['Ferro', 'Inox', 'Alluminio', 'Zincato', 'Bugnata', 'Mandorlato'];
  var SPIG = [['vivo', 'Vivo', 0], ['r2', 'R2', 2], ['r3', 'R3', 3], ['r5', 'R5', 5]];
  var SCELTE = {
    misure: { et: 'Le misure sono', voci: [['int', 'Interne'], ['est', 'Esterne'], ['med', 'Medie']] },
    rotModo: { et: 'Posizione del primo foro', voci: [['0', 'A destra (0°)'], ['90', 'In alto (90°)'], ['mezzo', 'A cavallo dell\'asse']] }
  };
  var EXTRA = { Dcen: 'Foro al centro: diametro (facoltativo)', gradi: 'Gradi del primo foro (facoltativo)', S: 'Smusso (facoltativo)', Di: 'Diametro interno' };
  function numDa(x) { x = String(x == null ? '' : x).trim(); if (x === '') return null; if (!/^[+-]?(\d+([.,]\d*)?|[.,]\d+)$/.test(x)) return NaN; return parseFloat(x.replace(',', '.')); }
  function testoNum(x) { return (x == null || !isFinite(x)) ? '' : String(Math.round(x * 10000) / 10000).replace('.', ','); }
  function etichetta(frase) {
    var t = String(frase).replace(/^Manca\s+/i, '').replace(/^(?:(?:il|la|lo|le|i|gli)\s+|l')/i, '');
    return t.charAt(0).toUpperCase() + t.slice(1);
  }
  function nomeAuto(spec) {
    var f = PEZ.FAMIGLIE[spec.fam], v = spec.v || {}, base = f ? f.nome : 'Pezzo', dim = '';
    if (v.L > 0 && (v.H > 0 || v.W > 0)) dim = PEZ.F(v.L) + 'x' + PEZ.F(v.H > 0 ? v.H : v.W);
    else if (v.De > 0) dim = PEZ.F(v.De);
    else if (v.D > 0) dim = PEZ.F(v.D);
    else if (v.A > 0 && v.B > 0) dim = PEZ.F(v.A) + 'x' + PEZ.F(v.B);
    return (base.split(' con ')[0] + (dim ? ' ' + dim : '')).replace(/[\\/:*?"<>|]/g, '').trim();
  }
  function blocchi(rev) { return rev.manca.length + rev.errori.length; }

  function apri(host) {
    var h = host.h, prev = document.activeElement, st = { r: null, spec: null, altro: false, dubbi: [], spuntati: {} }, rec = null;
    var SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    var ta = h('textarea', { class: 'cmd-ta', rows: '3', testid: 'cmd-testo', autocomplete: 'off', spellcheck: 'false', 'aria-label': 'Descrivi il pezzo',
      placeholder: 'Per esempio: piastra 200 per 200 spessore 10 ferro, 4 fori da 14, offset 20 e 15, 3 pezzi' });
    var msgMic = h('p', { class: 'pv-aiuto', role: 'status', testid: 'cmd-mic-msg' });
    var area = h('div', { class: 'cmd-area', testid: 'cmd-card' });
    var mic = null;
    function chiudi() { if (rec) { try { rec.abort(); } catch (e) {} rec = null; } document.removeEventListener('keydown', onKey, true); ov.remove(); if (prev && prev.focus) { try { prev.focus(); } catch (e) {} } }
    function onKey(ev) { if (ev.key === 'Escape' && !document.querySelector('[data-testid="sc-foglio"]')) { ev.preventDefault(); chiudi(); } }
    function capisci() {
      var testo = ta.value;
      if (!String(testo).trim()) { st.r = null; st.spec = null; area.replaceChildren(h('p', { class: 'dis-box att', role: 'alert', testid: 'cmd-vuoto', text: 'Non hai scritto niente. Scrivi com\'è il pezzo, oppure detta con il microfono della tastiera.' })); return; }
      var r = interpreta(testo, { raccordoBase: host.raccordoBase ? host.raccordoBase() : 3 });
      st.r = r; st.spec = r.ok ? r.spec : null; st.altro = false;
      if (st.spec) st.spec.nome = st.nomeMesso = nomeAuto(st.spec);
      disegna();
    }
    /* ---- la card ---- */
    function inNum(get, set, aria, corto) {
      return h('input', { type: 'text', inputmode: 'decimal', autocomplete: 'off', class: 'pv-in' + (corto ? ' corto' : ''), 'aria-label': aria, value: testoNum(get()),
        oninput: function (ev) { var x = numDa(ev.target.value); set(x == null || isNaN(x) ? null : x); ev.target.classList.toggle('errore', isNaN(x)); aggiorna(); } });
    }
    function campoNum(id, frase, spec) {
      var v = spec.v;
      var i = inNum(function () { return v[id]; }, function (x) { v[id] = x; }, etichetta(frase));
      i.setAttribute('data-testid', 'cmd-f-' + id);
      return h('div', { class: 'pv-campo cmd-campo' }, [h('label', { class: 'pv-et', text: EXTRA[id] || etichetta(frase) }), h('div', { class: 'pv-riga-in' }, [i, h('span', { class: 'pv-un', text: 'mm' })])]);
    }
    function campoScelta(id, spec) {
      var cfg = SCELTE[id], voci = cfg.voci.filter(function (q) { return !(spec.fam === 'vassoio' && q[0] === 'med'); });
      var sel = h('select', { class: 'dis-sel pv-sel', testid: 'cmd-f-' + id, 'aria-label': cfg.et, onchange: function (ev) { spec.v[id] = ev.target.value || null; aggiorna(); } },
        [h('option', { value: '', text: 'Scegli…' })].concat(voci.map(function (q) { var o = h('option', { value: q[0], text: q[1] }); if (String(spec.v[id]) === q[0]) o.selected = true; return o; })));
      return h('div', { class: 'pv-campo cmd-campo' }, [h('label', { class: 'pv-et', text: cfg.et }), sel]);
    }
    function righeLista(rig, spec) {
      var arr = spec.v[rig.lista] || (spec.v[rig.lista] = []);
      if (!arr.length) return null;
      return h('div', { class: 'cmd-righe', testid: 'cmd-righe-' + rig.lista }, arr.map(function (riga, n) {
        return h('div', { class: 'cmd-riga' }, [h('p', { class: 'pv-et', text: (rig.nome.charAt(0).toUpperCase() + rig.nome.slice(1)) + ' ' + (n + 1) }),
          h('div', { class: 'pv-coppia tre cmd-riga-c' }, rig.colonne.filter(function (c) { return c[2] !== 'testo'; }).map(function (c) {
            var i = inNum(function () { return riga[c[0]]; }, function (x) { riga[c[0]] = x; }, rig.nome + ' ' + (n + 1) + ': ' + etichetta(c[1]), true);
            i.setAttribute('data-testid', 'cmd-r-' + rig.lista + '-' + n + '-' + c[0]);
            return h('div', { class: 'pv-campo' }, [h('label', { class: 'pv-et', text: etichetta(c[1]).split(' (')[0] }), i]);
          }))]);
      }));
    }
    function spigoli(spec) {
      var v = spec.v, n = v.raggio, sel = null;
      if (st.altro) sel = 'altro'; else if (n != null) { SPIG.forEach(function (q) { if (q[2] === n) sel = q[0]; }); if (!sel) sel = 'altro'; }
      var box = h('div', { class: 'pv-campo cmd-campo', testid: 'cmd-spigoli' });
      function fai() {
        var chips = SPIG.map(function (q) { return h('button', { type: 'button', class: 'btn piccolo dis-chip', testid: 'cmd-spigoli-' + q[0], 'aria-pressed': sel === q[0] ? 'true' : 'false', text: q[1], onclick: function () { st.altro = false; v.raggio = q[2]; sel = q[0]; fai(); aggiorna(); } }); });
        chips.push(h('button', { type: 'button', class: 'btn piccolo dis-chip', testid: 'cmd-spigoli-altro', 'aria-pressed': sel === 'altro' ? 'true' : 'false', text: 'Altro', onclick: function () { st.altro = true; sel = 'altro'; if (v.raggio === 0 || v.raggio === 2 || v.raggio === 3 || v.raggio === 5) v.raggio = null; fai(); aggiorna(); } }));
        var kids = [h('p', { class: 'pv-et', text: 'Spigoli' }), h('div', { class: 'dis-chips', role: 'group', 'aria-label': 'Spigoli degli angoli esterni' }, chips)];
        if (sel === 'altro') { var i = inNum(function () { return v.raggio; }, function (x) { v.raggio = x; }, 'Raggio degli spigoli in millimetri', true); i.setAttribute('data-testid', 'cmd-f-raggio'); kids.push(h('div', { class: 'pv-riga-in' }, [i, h('span', { class: 'pv-un', text: 'mm' })])); }
        box.replaceChildren.apply(box, kids);
      }
      fai();
      return box;
    }
    var boxCm = h('div', { class: 'pv-cm', testid: 'cmd-cm' });
    var btnConferma = h('button', { type: 'button', class: 'btn primary dis-grande blocco', testid: 'cmd-conferma', disabled: true, onclick: function () { confermaOra(); } }, 'Conferma e genera il pezzo');
    var testoOffset = h('p', { class: 'pv-aiuto cmd-offset', testid: 'cmd-offset-testo' });
    function aggiorna() {
      var spec = st.spec; if (!spec) return;
      /* il nome messo dal pannello segue le misure; quello scritto a mano no */
      if (st.nomeMesso && spec.nome === st.nomeMesso) {
        var nuovo = nomeAuto(spec), campo = area.querySelector('[data-testid="cmd-f-nome"]');
        if (nuovo !== spec.nome) { spec.nome = st.nomeMesso = nuovo; if (campo) campo.value = nuovo; }
      }
      var rev = PEZ.revisiona(spec), n = blocchi(rev);
      var riga = n ? null : PEZ.riassunto(spec);
      boxCm.replaceChildren(PEZ.riquadro(h, rev, { testid: 'cosa-manca' }),
        h('p', { class: 'pz-riassunto', testid: 'cmd-riassunto', text: riga ? 'Sto per fare: ' + riga : 'Appena i dati sono tutti, qui trovi la riga che riassume il pezzo.' }));
      /* dubbi della lettura del disegno: ognuno va spuntato a mano prima di generare (nessuno si dà per scontato) */
      var nDubbi = st.dubbi.filter(function (_, i) { return !st.spuntati[i]; }).length;
      btnConferma.disabled = n > 0 || nDubbi > 0;
      btnConferma.textContent = n > 0 ? 'Conferma e genera il pezzo' : nDubbi > 0 ? 'Spunta i ' + nDubbi + ' controlli qui sopra' : 'Conferma e genera il pezzo';
      if (spec.fam === 'base') testoOffset.textContent = 'Centro dei fori a ' + PEZ.F(spec.v.ox) + ' dal bordo (larghezza) e a ' + PEZ.F(spec.v.oy) + ' dal bordo (lunghezza)';
    }
    function disegna() {
      var r = st.r, kids = [];
      if (!r || !r.ok) {
        kids.push(h('div', { class: 'dis-box err', role: 'alert', testid: 'cmd-non-capito' }, [h('strong', { text: 'Non ho capito il pezzo.' })].concat((r ? r.nonCapito : []).map(function (x) { return h('span', { text: x }); }))));
        kids.push(h('p', { class: 'pv-aiuto', text: 'Scrivi che pezzo è (piastra, asole, flangia, disco, staffa, vassoio, cono, tubo…) e le misure. Non invento niente: quello che non dici resta in «Cosa manca».' }));
        area.replaceChildren.apply(area, kids); return;
      }
      var spec = st.spec, fam = PEZ.FAMIGLIE[spec.fam];
      kids.push(h('p', { class: 'cmd-titolo', testid: 'cmd-tipo', text: 'Ho capito: ' + fam.nome }));
      if (r.nonCapito.length) kids.push(h('div', { class: 'dis-box att', role: 'status', testid: 'cmd-non-capito' }, r.nonCapito.map(function (x) { return h('span', { text: x }); })));
      if (st.dubbi.length) kids.push(h('div', { class: 'cmd-dubbi dis-box att', testid: 'cmd-dubbi' }, [h('p', { class: 'pv-et', text: 'Dalla lettura del disegno: controlla e spunta' })].concat(st.dubbi.map(function (x, i) {
        var c = h('input', { type: 'checkbox', testid: 'cmd-dubbio-' + i, checked: st.spuntati[i] ? true : null, onchange: function (ev) { st.spuntati[i] = ev.target.checked; aggiorna(); } });
        return h('label', { class: 'dis-check cmd-dubbio' }, [c, h('span', { text: x })]);
      }))));
      if (r.ipotesi.length) kids.push(h('div', { class: 'cmd-ipotesi', testid: 'cmd-ipotesi' }, [h('p', { class: 'pv-et', text: 'Ho supposto (controlla)' }), h('ul', { class: 'pz-lista' }, r.ipotesi.map(function (x) { return h('li', { class: 'pz-voce', text: x }); }))]));
      /* campi: misure della famiglia */
      var campi = [], visti = {};
      fam.dati.forEach(function (rg) { visti[rg.id] = true; campi.push(SCELTE[rg.id] ? campoScelta(rg.id, spec) : campoNum(rg.id, rg.frase, spec)); });
      Object.keys(EXTRA).forEach(function (k) { if (!visti[k] && spec.v[k] != null && typeof spec.v[k] === 'number') { visti[k] = true; campi.push(campoNum(k, EXTRA[k], spec)); } });
      kids.push(h('div', { class: 'cmd-campi', testid: 'cmd-campi' }, campi));
      if (spec.fam === 'base') kids.push(testoOffset);
      (fam.righe || []).forEach(function (rig) { var l = righeLista(rig, spec); if (l) kids.push(l); });
      if (fam.raccordo) kids.push(spigoli(spec));
      /* comuni: spessore, materiale, quantità, nome */
      var iSp = inNum(function () { return spec.sp; }, function (x) { spec.sp = x; }, 'Spessore in millimetri', true); iSp.setAttribute('data-testid', 'cmd-f-sp');
      var iQ = inNum(function () { return spec.qta; }, function (x) { spec.qta = x; }, 'Quantità: quanti pezzi', true); iQ.setAttribute('data-testid', 'cmd-f-qta');
      var mats = MAT_UI.slice(); if (spec.mat && mats.indexOf(spec.mat) < 0) mats.unshift(spec.mat);
      var sMat = h('select', { class: 'dis-sel pv-sel', testid: 'cmd-f-mat', 'aria-label': 'Materiale', onchange: function (ev) { spec.mat = ev.target.value; aggiorna(); } },
        [h('option', { value: '', text: 'Scegli il materiale' })].concat(mats.map(function (m) { var o = h('option', { value: m, text: m }); if (m === spec.mat) o.selected = true; return o; })));
      var iNome = h('input', { type: 'text', autocomplete: 'off', class: 'pv-in largo', testid: 'cmd-f-nome', 'aria-label': 'Nome del pezzo', value: spec.nome || '', oninput: function (ev) { st.nomeMesso = null; spec.nome = ev.target.value; aggiorna(); } });
      kids.push(h('div', { class: 'cmd-campi' }, [
        h('div', { class: 'pv-campo cmd-campo' }, [h('label', { class: 'pv-et', text: 'Spessore' }), h('div', { class: 'pv-riga-in' }, [iSp, h('span', { class: 'pv-un', text: 'mm' })])]),
        h('div', { class: 'pv-campo cmd-campo' }, [h('label', { class: 'pv-et', text: 'Materiale' }), sMat]),
        h('div', { class: 'pv-campo cmd-campo' }, [h('label', { class: 'pv-et', text: 'Quantità (quanti pezzi)' }), iQ]),
        h('div', { class: 'pv-campo cmd-campo' }, [h('label', { class: 'pv-et', text: 'Nome del pezzo' }), iNome])
      ]));
      kids.push(boxCm, btnConferma);
      area.replaceChildren.apply(area, kids);
      aggiorna();
    }
    function confermaOra() {
      var spec = st.spec; if (!spec) return;
      var rev = PEZ.revisiona(spec); if (blocchi(rev)) { aggiorna(); return; }
      var nome = String(spec.nome || '').trim() || nomeAuto(spec);
      spec.nome = nome;
      chiudi();
      host.conferma(spec);
    }
    /* ---- microfono (solo se c'è) ---- */
    if (SR) {
      mic = h('button', { type: 'button', class: 'btn dis-grande cmd-mic', testid: 'cmd-mic', 'aria-pressed': 'false', 'aria-label': 'Parla: il microfono scrive quello che dici', onclick: function () {
        if (rec) { try { rec.stop(); } catch (e) {} return; }
        msgMic.textContent = '';
        try {
          rec = new SR(); rec.lang = 'it-IT'; rec.interimResults = false; rec.continuous = false;
          rec.onresult = function (ev) { var t = ''; for (var i = ev.resultIndex; i < ev.results.length; i++) t += ev.results[i][0].transcript + ' '; ta.value = (ta.value + ' ' + t).trim(); capisci(); };
          rec.onerror = function () { msgMic.textContent = 'Il microfono non è partito: scrivi, oppure usa il microfono della tastiera.'; };
          rec.onend = function () { mic.setAttribute('aria-pressed', 'false'); mic.textContent = 'Parla'; rec = null; };
          rec.start(); mic.setAttribute('aria-pressed', 'true'); mic.textContent = 'Sto ascoltando… (tocca per fermare)';
        } catch (e) { rec = null; msgMic.textContent = 'Il microfono non è partito: scrivi, oppure usa il microfono della tastiera.'; }
      } }, 'Parla');
    }
    var ov = h('div', { class: 'overlay cmd-ov', testid: 'cmd-overlay' }, h('div', { class: 'dialog vetro cmd-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Dimmi il pezzo' }, [
      h('h2', { text: 'Dimmi il pezzo' }),
      h('p', { class: 'pv-aiuto', text: 'Scrivi com\'è il pezzo, o detta con il microfono della tastiera. Prima ti faccio vedere cosa ho capito: il pezzo si fa solo dopo «Conferma».' }),
      ta,
      h('div', { class: 'cmd-azioni' }, [h('button', { type: 'button', class: 'btn primary dis-grande', testid: 'cmd-capisci', onclick: capisci }, 'Vedi cosa ho capito'), mic]),
      msgMic,
      area,
      h('button', { type: 'button', class: 'btn ghost', testid: 'cmd-annulla', onclick: chiudi }, 'Annulla')
    ]));
    ov.addEventListener('click', function (ev) { if (ev.target === ov) chiudi(); });
    ta.addEventListener('keydown', function (ev) { if (ev.key === 'Enter' && (ev.ctrlKey || ev.metaKey)) { ev.preventDefault(); capisci(); } });
    document.addEventListener('keydown', onKey, true);
    document.body.append(ov);
    /* aperta dalla lettura di un disegno: la card parte già compilata, con i dubbi da spuntare */
    if (host.precarica && host.precarica.r) {
      var pc = host.precarica;
      ta.value = pc.testo || '';
      st.r = pc.r; st.spec = pc.r.ok ? pc.r.spec : null; st.dubbi = (pc.dubbi || []).slice(0, 30); st.spuntati = {};
      st.nomeMesso = null; if (st.spec && !st.spec.nome) { st.spec.nome = pc.nome || nomeAuto(st.spec); if (!pc.nome) st.nomeMesso = st.spec.nome; }
      disegna();
    } else ta.focus();
    return { chiudi: chiudi, capisci: capisci };
  }

  var CMD = { interpreta: interpreta, pulisci: pulisci, paroleInCifre: paroleInCifre, apri: apri, nomeAuto: nomeAuto };
  root.CMD = CMD;
  if (typeof module !== 'undefined' && module.exports) module.exports = CMD;
})(typeof window !== 'undefined' ? window : globalThis);
