/* Officina · «Leggi il disegno»: dalle foto (schizzi, fogli di commessa, disegni stampati) ai pezzi da confermare.
   Il pannello manda le foto (ridotte) alla Edge Function officina-leggi-disegno, che le fa leggere all'IA.
   Ogni pezzo letto diventa la stessa scheda di «Dimmi il pezzo», già compilata: ogni dubbio va spuntato a mano,
   il revisore controlla i dati e il DXF viene riletto prima del download. Niente si genera senza conferma.
   PARTE 1 (pura, provata in node): pezzoInSpec, statoPezzo. PARTE 2: l'interfaccia. */
(function (root) {
  'use strict';

  /* ============ PARTE 1: dalla risposta dell'IA alla scheda ============ */
  /* p = un pezzo della risposta; opz.raccordoBase = raccordo di base. Ritorna { r, dubbi, testo } per CMD.apri(precarica). */
  function pezzoInSpec(p, opz) {
    var CMD = root.CMD, PEZ = root.PEZ;
    var testo = String(p && p.frase || '').trim();
    var r = CMD.interpreta(testo, { raccordoBase: opz && opz.raccordoBase != null ? opz.raccordoBase : 3 });
    var dubbi = [];
    (p.domande || []).forEach(function (d) { dubbi.push(d); });
    (p.misure || []).forEach(function (m) { if (m.certezza !== 'letta') dubbi.push('Letta male: ' + m.cosa + ' = ' + m.valore + (m.nota ? ' (' + m.nota + ')' : '') + '. È giusta?'); });
    if (r.ok && r.spec) {
      var fam = PEZ.FAMIGLIE[r.spec.fam], ids = {};
      (fam && fam.dati || []).forEach(function (d) { ids[d.id] = true; });
      (p.campi || []).forEach(function (c) {
        if (!ids[c.id] || typeof c.valore !== 'number' || !isFinite(c.valore)) return;
        if (c.id === 'misure') return;
        if (r.spec.v[c.id] == null) {
          r.spec.v[c.id] = c.valore;
          if (c.certezza !== 'letta') dubbi.push('Letta male: ' + c.id + ' = ' + PEZ.F(c.valore) + '. È giusta?');
        } else if (Math.abs(r.spec.v[c.id] - c.valore) > 1e-6) {
          dubbi.push('Nel disegno ' + c.id + ' sembra ' + PEZ.F(c.valore) + ', nella frase è ' + PEZ.F(r.spec.v[c.id]) + ': quale è giusta?');
        }
      });
      if (p.nome) r.spec.nome = String(p.nome).replace(/[\\/:*?"<>|]/g, '').trim().slice(0, 60);
    }
    /* doppioni via */
    var visti = {}; dubbi = dubbi.filter(function (x) { var k = x.toLowerCase(); if (visti[k]) return false; visti[k] = 1; return true; });
    return { r: r, dubbi: dubbi, testo: testo };
  }
  /* 'completo' = si può fare subito; 'controlla' = dati tutti ma dubbi da spuntare; 'manca' = mancano dati; 'non_capito' */
  function statoPezzo(x) {
    if (!x.r || !x.r.ok || !x.r.spec) return { stato: 'non_capito', n: 0 };
    var rev = root.PEZ.revisiona(x.r.spec), n = rev.manca.length + rev.errori.length;
    if (n) return { stato: 'manca', n: n, rev: rev };
    if (x.dubbi.length || x.r.nonCapito.length) return { stato: 'controlla', n: x.dubbi.length + x.r.nonCapito.length, rev: rev };
    return { stato: 'completo', n: 0, rev: rev };
  }

  /* ============ PARTE 2: interfaccia ============ */
  var D = null;   /* dipendenze dal pannello: h, icona, getSb, riduci, conferma, raccordoBase, showError */
  var ERRORI = {
    non_attiva: 'La lettura automatica delle foto è spenta: servirebbe l\'IA a pagamento, che non abbiamo attivato. Manda la foto ad Alessandro (la trasforma lui in DXF) oppure scrivi le misure con «Dimmi il pezzo».',
    limite: 'Oggi hai finito le letture (massimo 40 al giorno). Riprova domani o scrivi le misure a mano.',
    ia_occupata: 'L\'IA è occupata in questo momento. Riprova tra un minuto.',
    tempo: 'La lettura ci ha messo troppo. Riprova, magari con una foto più vicina.',
    immagine_non_valida: 'Questa foto non si riesce a mandare. Prova con un\'altra foto (JPG o PNG).',
    non_ammesso: 'Questo accesso non può usare la lettura dei disegni.',
    accesso: 'L\'accesso è scaduto: esci e rientra con il codice.'
  };
  function aBase64(blob) {
    return new Promise(function (ok, ko) {
      var fr = new FileReader();
      fr.onload = function () { var s = String(fr.result || ''); ok(s.slice(s.indexOf(',') + 1)); };
      fr.onerror = function () { ko(fr.error || new Error('lettura')); };
      fr.readAsDataURL(blob);
    });
  }
  async function chiama(blobs, nota) {
    var sb = D.getSb(); if (!sb) throw { codice: 'accesso' };
    var imm = [];
    for (var i = 0; i < blobs.length; i++) {
      var b = await D.riduci(blobs[i], { lato: 1600 });
      imm.push({ tipo: 'image/jpeg', dati: await aBase64(b) });
    }
    var r = await sb.functions.invoke('officina-leggi-disegno', { body: { immagini: imm, nota: nota || '' } });
    if (r.error) {
      var cod = 'errore';
      try { var res = r.error.context; if (res && res.json) { var j = await res.json(); cod = (j && j.errore) || cod; } } catch (e) {}
      if (/Failed to fetch|NetworkError|network/i.test(String(r.error.message || ''))) cod = 'rete';
      throw { codice: cod };
    }
    return r.data;
  }

  function apri(blobs, opz) {
    if (!D) return;
    var h = D.h; opz = opz || {};
    blobs = (blobs || []).filter(Boolean).slice(0, 4);
    var urls = blobs.map(function (b) { try { return URL.createObjectURL(b); } catch (e) { return ''; } });
    var prev = document.activeElement, corpo = h('div', { class: 'lett-corpo', testid: 'lett-corpo' }), occupato = false;
    function chiudi() { urls.forEach(function (u) { try { URL.revokeObjectURL(u); } catch (e) {} }); document.removeEventListener('keydown', onKey, true); ov.remove(); if (prev && prev.focus) { try { prev.focus(); } catch (e) {} } }
    function onKey(ev) { if (ev.key === 'Escape' && !occupato) { ev.preventDefault(); chiudi(); } }
    var notaIn = h('textarea', { class: 'cmd-ta', rows: '2', testid: 'lett-nota', maxlength: '600', placeholder: 'Facoltativo: cosa vuole il cliente, cosa va tagliato (per esempio «ci interessa solo il fondo della vasca»)', 'aria-label': 'Nota per la lettura', value: opz.nota || '' });
    function miniature() {
      return h('div', { class: 'lett-mini' }, urls.map(function (u, i) { var im = h('img', { alt: 'Foto ' + (i + 1), src: u }); return h('figure', { class: 'lett-fig' }, [im, h('figcaption', { text: 'Foto ' + (i + 1) })]); }));
    }
    function inizio() {
      corpo.replaceChildren(
        miniature(),
        h('p', { class: 'pv-aiuto', text: blobs.length > 1 ? 'Mando le ' + blobs.length + ' foto insieme: se sono pezzi diversi li tengo separati, se non è chiaro te lo chiedo.' : 'Leggo il disegno e ti dico cosa ho capito, pezzo per pezzo.' }),
        notaIn,
        h('ul', { class: 'pz-lista lett-regole' }, [
          h('li', { class: 'pz-voce', text: 'Non invento misure: quelle che non leggo bene te le chiedo.' }),
          h('li', { class: 'pz-voce', text: 'Interno o esterno, diametro o filetto: se il disegno non lo dice, te lo chiedo.' }),
          h('li', { class: 'pz-voce', text: 'Ogni lettura costa circa 2-3 centesimi.' })
        ]),
        h('button', { class: 'btn primary dis-grande blocco', testid: 'lett-vai', onclick: leggi }, [D.icona('lente', 24), 'Leggi il disegno'])
      );
    }
    async function leggi() {
      occupato = true;
      corpo.replaceChildren(miniature(), h('p', { class: 'dis-box', role: 'status', testid: 'lett-attesa', text: 'Leggo il disegno… di solito ci vogliono 10-40 secondi.' }));
      try {
        var dati = await chiama(blobs, notaIn.value.trim());
        occupato = false; risultato(dati);
      } catch (e) {
        occupato = false;
        var cod = e && e.codice || 'errore';
        corpo.replaceChildren(miniature(), h('p', { class: 'dis-box err', role: 'alert', testid: 'lett-errore', 'data-codice': cod, text: ERRORI[cod] || (cod === 'rete' ? 'Non c\'è connessione. Riprova quando torna internet.' : 'La lettura non è riuscita. Riprova, o scrivi le misure con «Dimmi il pezzo».') }),
          h('div', { class: 'ct-azioni' }, [cod !== 'non_attiva' && cod !== 'limite' ? h('button', { class: 'btn primary', testid: 'lett-riprova', text: 'Riprova', onclick: leggi }) : null, h('button', { class: 'btn', text: 'Chiudi', onclick: chiudi })]));
      }
    }
    function etichettaStato(st) {
      if (st.stato === 'completo') return h('span', { class: 'lett-badge ok', testid: 'lett-stato', 'data-stato': 'completo', text: 'Completo: si può fare' });
      if (st.stato === 'controlla') return h('span', { class: 'lett-badge att', testid: 'lett-stato', 'data-stato': 'controlla', text: 'Da controllare: ' + st.n + (st.n === 1 ? ' cosa' : ' cose') });
      if (st.stato === 'manca') return h('span', { class: 'lett-badge ko', testid: 'lett-stato', 'data-stato': 'manca', text: 'Mancano ' + st.n + (st.n === 1 ? ' dato' : ' dati') });
      return h('span', { class: 'lett-badge ko', testid: 'lett-stato', 'data-stato': 'non_capito', text: 'Da scrivere a mano' });
    }
    function schedaPezzo(p, i) {
      var x = pezzoInSpec(p, { raccordoBase: D.raccordoBase ? D.raccordoBase() : 3 }), st = statoPezzo(x);
      var nomeF = x.r.ok && x.r.spec ? (root.PEZ.FAMIGLIE[x.r.spec.fam] || {}).nome : '';
      var misure = h('ul', { class: 'lett-misure' }, (p.misure || []).map(function (m) {
        return h('li', { class: 'lett-m', 'data-certezza': m.certezza }, [h('span', { text: m.cosa + ': ' }), h('strong', { text: m.valore }),
          h('span', { class: 'lett-cert ' + (m.certezza === 'letta' ? 'ok' : 'att'), text: m.certezza === 'letta' ? 'letta bene' : 'da confermare' }), m.nota ? h('span', { class: 'muted', text: ' ' + m.nota }) : null]);
      }));
      var azioni = [];
      function apriScheda() { chiudi(); root.CMD.apri({ h: D.h, raccordoBase: D.raccordoBase, conferma: D.conferma, precarica: { r: x.r, dubbi: x.dubbi, testo: x.testo, nome: p.nome } }); }
      if (st.stato === 'completo') azioni.push(h('button', { class: 'btn primary dis-grande', testid: 'lett-fai', onclick: apriScheda }, [D.icona('disegno', 22), 'Fallo: disegno, 3D e DXF']));
      else if (st.stato === 'non_capito') azioni.push(h('button', { class: 'btn dis-grande', testid: 'lett-scrivi', onclick: apriScheda }, 'Scrivilo con «Dimmi il pezzo»'));
      else azioni.push(h('button', { class: 'btn primary dis-grande', testid: 'lett-controlla', onclick: apriScheda }, 'Controlla e completa'));
      return h('article', { class: 'lett-pezzo', testid: 'lett-pezzo', 'data-stato': st.stato }, [
        h('div', { class: 'lett-testa' }, [h('h3', { text: (p.nome || nomeF || 'Pezzo ' + (i + 1)) + (p.foto && p.foto.length && blobs.length > 1 ? ' · foto ' + p.foto.join(', ') : '') }), etichettaStato(st)]),
        nomeF ? h('p', { class: 'dis-riga', text: 'Forma: ' + nomeF + (x.testo ? ' · «' + x.testo + '»' : '') }) : h('p', { class: 'dis-riga', text: x.testo ? '«' + x.testo + '»' : '' }),
        (p.misure || []).length ? misure : null,
        x.dubbi.length ? h('div', { class: 'cmd-ipotesi', testid: 'lett-dubbi' }, [h('p', { class: 'pv-et', text: 'Da confermare prima di tagliare' }), h('ul', { class: 'pz-lista' }, x.dubbi.map(function (d) { return h('li', { class: 'pz-voce', text: d }); }))]) : null,
        st.rev && st.rev.manca.length ? h('div', { class: 'dis-box err', testid: 'lett-manca' }, [h('strong', { text: 'Manca: ' })].concat(st.rev.manca.map(function (m, k) { return h('span', { text: (k ? ', ' : '') + String(m.frase || m).replace(/^Manca\s+/, '') }); }))) : null,
        h('div', { class: 'ct-azioni' }, azioni)
      ]);
    }
    function risultato(d) {
      var kids = [miniature()];
      if (!d || !d.leggibile) {
        kids.push(h('p', { class: 'dis-box err', role: 'alert', testid: 'lett-illeggibile', text: (d && d.avvisi && d.avvisi[0]) || 'Non riesco a leggere un disegno in queste foto.' }));
        kids.push(h('p', { class: 'pv-aiuto', text: 'Prova con una foto più vicina, dritta e con più luce, oppure scrivi le misure con «Dimmi il pezzo».' }));
        corpo.replaceChildren.apply(corpo, kids); return;
      }
      var f = d.foglio || {}, info = [f.titolo, f.cliente ? 'cliente ' + f.cliente : '', f.commessa ? 'commessa ' + f.commessa : '', f.materiale].filter(Boolean).join(' · ');
      if (info) kids.push(h('p', { class: 'dis-riga', testid: 'lett-foglio', text: 'Sul foglio: ' + info }));
      (d.stesso_pezzo || []).forEach(function (g) {
        kids.push(h('p', { class: 'dis-box' + (g.sicuro ? '' : ' att'), testid: 'lett-stesso', text: (g.sicuro ? 'Le foto ' + g.foto.join(' e ') + ' sono lo stesso pezzo' : 'Le foto ' + g.foto.join(' e ') + ' sembrano lo stesso pezzo: controlla') + (g.perche ? ' (' + g.perche + ').' : '.') }));
      });
      var pz = d.pezzi || [];
      kids.push(h('h3', { class: 'sez-titolo', testid: 'lett-conta', text: pz.length === 1 ? 'Ho trovato 1 pezzo' : 'Ho trovato ' + pz.length + ' pezzi' }));
      pz.forEach(function (p, i) { kids.push(schedaPezzo(p, i)); });
      (d.non_coperti || []).forEach(function (n) {
        kids.push(h('article', { class: 'lett-pezzo', testid: 'lett-non-coperto', 'data-stato': 'non_coperto' }, [
          h('div', { class: 'lett-testa' }, [h('h3', { text: n.nome || 'Pezzo particolare' }), h('span', { class: 'lett-badge att', text: 'Forma che il pannello non fa ancora' })]),
          n.descrizione ? h('p', { class: 'dis-riga', text: n.descrizione }) : null,
          n.parti && n.parti.length ? h('div', null, [h('p', { class: 'pv-et', text: 'Parti da tagliare al laser' }), h('ul', { class: 'pz-lista' }, n.parti.map(function (x) { return h('li', { class: 'pz-voce', text: x }); }))]) : null,
          h('p', { class: 'pv-aiuto', text: 'Le parti con una forma che conosco le trovi sopra, una per una, da confermare.' })
        ]));
      });
      (d.avvisi || []).forEach(function (a) { kids.push(h('p', { class: 'dis-box att', testid: 'lett-avviso', text: a })); });
      kids.push(h('div', { class: 'lett-certificato', testid: 'lett-certificato' }, [
        h('p', { class: 'pv-et', text: 'Come controllo ogni pezzo prima del taglio' }),
        h('ol', { class: 'pz-lista' }, [
          h('li', { class: 'pz-voce', text: 'Ogni misura letta male o mancante te la chiedo: va spuntata o scritta da te.' }),
          h('li', { class: 'pz-voce', text: 'Il revisore controlla che le misure tornino tra loro (fori dentro il pezzo, pieghe possibili…).' }),
          h('li', { class: 'pz-voce', text: 'Il DXF viene riletto e confrontato con le misure: se qualcosa non torna, non si scarica.' })
        ]),
        h('p', { class: 'dis-riga', text: 'La lettura la fa l\'IA: le misure finali le decidi tu.' + (d.uso && d.uso.restano != null ? ' Letture rimaste oggi: ' + d.uso.restano + '.' : '') })
      ]));
      corpo.replaceChildren.apply(corpo, kids);
    }
    var ov = h('div', { class: 'overlay cmd-ov lett-ov', testid: 'lett-overlay' }, h('div', { class: 'dialog cmd-dialog lett-dialog', role: 'dialog', 'aria-modal': 'true', 'aria-label': 'Leggi il disegno' }, [
      h('div', { class: 'lett-titolo' }, [h('h2', { text: 'Leggi il disegno' }), h('button', { class: 'btn piccolo', testid: 'lett-chiudi', text: 'Chiudi', onclick: function () { if (!occupato) chiudi(); } })]),
      corpo
    ]));
    document.addEventListener('keydown', onKey, true);
    document.body.append(ov);
    if (!blobs.length) corpo.replaceChildren(h('p', { class: 'dis-box err', text: 'Non c\'è nessuna foto da leggere.' }));
    else if (opz.subito) leggi(); else inizio();
  }

  root.LETT = { init: function (dip) { D = dip; }, apri: apri, pezzoInSpec: pezzoInSpec, statoPezzo: statoPezzo, ERRORI: ERRORI };
})(typeof window !== 'undefined' ? window : globalThis);
