/* Officina · controlli in stile iOS 27 (un solo componente per tutto il pannello).
   Sostituisce le finestre di sistema del browser con fogli del pannello:
   - scegli(select)        elenco a tendina  → foglio di scelta (telefono: sale dal basso; computer: finestrella sotto il campo)
   - calendario(input)     data (e ora)      → calendario con «Oggi», «Domani», «+7 giorni», «Cancella»; si legge gg/mm/aaaa, si salva aaaa-mm-gg
   - cercaCliente(input)   campo con elenco (datalist) → elenco pulito con ricerca, iniziali, testo cercato in evidenza, «+ Nuovo cliente»
   Il campo vero (select / input) RESTA nella pagina, nascosto alla vista ma sempre con il suo valore e i suoi eventi:
   il codice del pannello continua a leggere e scrivere `.value` e ad ascoltare `change` come prima. Quello che si vede è solo il controllo nuovo.
   CTL.osserva() guarda la pagina e trasforma da solo ogni select, data, ora e campo con elenco che compare (anche quelli futuri).
   Nessuna libreria, nessuna rete. Le parti senza pagina (formati, ricerca) sono funzioni pure in CTL.puro, provate a parte. */
(function () {
  'use strict';
  var MESI = ['Gennaio', 'Febbraio', 'Marzo', 'Aprile', 'Maggio', 'Giugno', 'Luglio', 'Agosto', 'Settembre', 'Ottobre', 'Novembre', 'Dicembre'];
  var GIORNI = ['L', 'M', 'M', 'G', 'V', 'S', 'D'];
  var GIORNI_LUNGHI = ['lunedì', 'martedì', 'mercoledì', 'giovedì', 'venerdì', 'sabato', 'domenica'];
  var NS = 'http://www.w3.org/2000/svg';
  var contatore = 0;

  /* ============ Parti pure (provate senza pagina) ============ */
  function due(n) { return (n < 10 ? '0' : '') + n; }
  function iso(y, m, d) { return y + '-' + due(m + 1) + '-' + due(d); }          /* m = 0..11 */
  function leggiIso(s) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || '').trim());
    if (!m) return null;
    var y = +m[1], mo = +m[2] - 1, d = +m[3], dt = new Date(y, mo, d);
    if (dt.getFullYear() !== y || dt.getMonth() !== mo || dt.getDate() !== d) return null;
    return { y: y, m: mo, d: d };
  }
  function formatoIt(s) { var p = leggiIso(s); return p ? due(p.d) + '/' + due(p.m + 1) + '/' + p.y : ''; }
  function daData(dt) { return iso(dt.getFullYear(), dt.getMonth(), dt.getDate()); }
  function piuGiorni(s, n) { var p = leggiIso(s); if (!p) return ''; return daData(new Date(p.y, p.m, p.d + n)); }
  function piuMesi(s, n) {                                                       /* il giorno si ferma all'ultimo del mese (31 gennaio + 1 mese = 28/29 febbraio) */
    var p = leggiIso(s); if (!p) return '';
    var t = p.m + n, y = p.y + Math.floor(t / 12), m = ((t % 12) + 12) % 12, ult = new Date(y, m + 1, 0).getDate();
    return iso(y, m, Math.min(p.d, ult));
  }
  function giornoSettimana(s) { var p = leggiIso(s); if (!p) return -1; return (new Date(p.y, p.m, p.d).getDay() + 6) % 7; }   /* 0 = lunedì */
  function oggiIso(adesso) { var n = adesso || new Date(); return iso(n.getFullYear(), n.getMonth(), n.getDate()); }
  /* le 42 caselle del mese (6 righe da 7, si parte dal lunedì) */
  function caselleMese(y, m) {
    var primo = iso(y, m, 1), via = piuGiorni(primo, -giornoSettimana(primo)), out = [];
    for (var i = 0; i < 42; i++) { var s = piuGiorni(via, i), p = leggiIso(s); out.push({ iso: s, d: p.d, fuori: p.m !== m }); }
    return out;
  }
  function leggiOra(s) { var m = /^(\d{1,2}):(\d{2})(?::\d{2})?$/.exec(String(s || '').trim()); if (!m || +m[1] > 23 || +m[2] > 59) return null; return { h: +m[1], m: +m[2] }; }
  function senzaAccenti(s) { return String(s == null ? '' : s).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase(); }
  function iniziali(nome) {
    var p = String(nome || '').replace(/[^A-Za-zÀ-ÿ0-9 ]/g, ' ').trim().split(/\s+/).filter(Boolean);
    if (!p.length) return '?';
    return (p[0].charAt(0) + (p.length > 1 ? p[1].charAt(0) : '')).toUpperCase();
  }
  /* dove si trova il testo cercato (senza badare ad accenti e maiuscole): [inizio, fine] oppure null */
  function trova(testo, cerca) {
    var c = senzaAccenti(cerca).trim(); if (!c) return null;
    var t = String(testo), i = senzaAccenti(t).indexOf(c);
    return i < 0 ? null : [i, i + c.length];
  }
  /* filtra e ordina: prima chi comincia con il testo, poi chi lo contiene */
  function filtra(voci, cerca, max) {
    var c = senzaAccenti(cerca).trim();
    if (!c) return voci.slice(0, max || voci.length);
    var ini = [], dentro = [];
    voci.forEach(function (v) { var i = senzaAccenti(v).indexOf(c); if (i === 0) ini.push(v); else if (i > 0) dentro.push(v); });
    return ini.concat(dentro).slice(0, max || 1e9);
  }
  function uguale(a, b) { return senzaAccenti(a).trim() === senzaAccenti(b).trim(); }

  /* ============ Mattoncini ============ */
  function el(tag, props, kids) {
    var e = document.createElement(tag);
    if (props) Object.keys(props).forEach(function (k) {
      var v = props[k]; if (v == null || v === false) return;
      if (k === 'class') e.className = v; else if (k === 'text') e.textContent = v;
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), v);
      else if (v === true) e.setAttribute(k, ''); else e.setAttribute(k, v);
    });
    [].concat(kids == null ? [] : kids).forEach(function (c) { if (c != null && c !== false) e.append(c); });
    return e;
  }
  function svg(d, px) {
    var s = document.createElementNS(NS, 'svg'); s.setAttribute('viewBox', '0 0 24 24'); s.setAttribute('width', px || 20); s.setAttribute('height', px || 20);
    s.setAttribute('fill', 'none'); s.setAttribute('stroke', 'currentColor'); s.setAttribute('stroke-width', '2'); s.setAttribute('stroke-linecap', 'round'); s.setAttribute('stroke-linejoin', 'round'); s.setAttribute('aria-hidden', 'true');
    var p = document.createElementNS(NS, 'path'); p.setAttribute('d', d); s.append(p); return s;
  }
  var D_CHEV = 'M7 10l5 5 5-5', D_SU = 'M15 6l-6 6 6 6', D_AVANTI = 'M9 6l6 6-6 6', D_SPUNTA = 'M5 12.5l4.5 4.5L19 7', D_CAL = 'M7 3v3M17 3v3M4 9h16M6 5h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2z', D_OROLOGIO = 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z', D_PIU = 'M12 5v14M5 12h14';
  function telefono() { return !!(window.matchMedia && window.matchMedia('(max-width: 819px)').matches); }
  function riduci() { return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches); }
  function nomeCampo(nat) {
    var a = nat.getAttribute('aria-label'); if (a) return a;
    if (nat.id) { var l = document.querySelector('label[for="' + nat.id.replace(/"/g, '') + '"]'); if (l && l.textContent.trim()) return l.textContent.trim(); }
    return '';
  }
  function annuncia(t) {
    var r = document.getElementById('sc-annuncio');
    if (!r) { r = el('div', { id: 'sc-annuncio', class: 'sc-solo-voce', role: 'status', 'aria-live': 'polite' }); document.body.append(r); }
    r.textContent = ''; setTimeout(function () { r.textContent = t; }, 30);
  }
  function evento(nat, tipo) { nat.dispatchEvent(new Event(tipo, { bubbles: true })); }

  /* ============ Strato aperto (uno solo alla volta) ============ */
  var strato = null;   /* { chiudi, trigger, el } */
  function chiudiStrato(ridaiFuoco) { if (strato) { var s = strato; strato = null; s.chiudi(!!ridaiFuoco); } }
  /* apre un foglio. modo 'foglio' (telefono: dal basso) oppure 'sotto' (computer: ancorato al campo).
     o: { trigger, titolo, corpo, classe, ancora, larghMin, modo, alTasto(ev) → true se gestito, alChiudere() } */
  function apriStrato(o) {
    chiudiStrato(false);
    var modo = o.modo || (telefono() ? 'foglio' : 'sotto');
    var id = 'sc-strato-' + (++contatore);
    var box = el('div', { class: 'sc-foglio ' + (o.classe || '') + (modo === 'foglio' ? ' sc-sheet' : ' sc-pop'), id: id, 'data-sc-modo': modo, 'data-testid': o.testid || 'sc-foglio' });
    if (o.ruolo) box.setAttribute('role', o.ruolo);
    if (o.titolo) box.setAttribute('aria-label', o.titolo);
    var velo = null;
    if (modo === 'foglio') {
      velo = el('div', { class: 'sc-velo', 'data-testid': 'sc-velo' });
      velo.addEventListener('pointerdown', function (ev) { if (ev.target === velo) { ev.preventDefault(); chiudiStrato(true); } });
      box.append(el('div', { class: 'sc-presa', 'aria-hidden': 'true' }));
      if (o.titolo) box.append(el('div', { class: 'sc-testa' }, [el('div', { class: 'sc-titolo', text: o.titolo }), el('button', { class: 'sc-chiudi', type: 'button', text: 'Chiudi', 'data-testid': 'sc-chiudi', onclick: function () { chiudiStrato(true); } })]));
    }
    box.append(o.corpo);
    var radice = velo || box;
    if (velo) velo.append(box);
    document.body.append(radice);
    if (o.trigger) o.trigger.setAttribute('aria-expanded', 'true');
    function pos() { if (modo === 'sotto') posiziona(box, o.ancora || o.trigger, o.larghMin); }
    pos();
    var onTasto = function (ev) {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation(); chiudiStrato(true); return; }
      if (o.alTasto && o.alTasto(ev)) { ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation(); return; }
      if (ev.key === 'Tab') {
        if (o.chiudiConTab) { chiudiStrato(false); return; }
        var f = [].slice.call(box.querySelectorAll('button:not([disabled]),input,[tabindex="0"]')).filter(function (x) { return x.offsetParent !== null || x === document.activeElement; });
        if (!f.length) return;
        var i = f.indexOf(document.activeElement);
        if (ev.shiftKey && (i <= 0)) { ev.preventDefault(); f[f.length - 1].focus(); }
        else if (!ev.shiftKey && (i === f.length - 1 || i < 0)) { ev.preventDefault(); f[0].focus(); }
      }
    };
    var onFuori = function (ev) {
      if (box.contains(ev.target) || (o.trigger && o.trigger.contains(ev.target))) return;
      if (modo === 'foglio') return;           /* sul telefono chiude il velo */
      chiudiStrato(false);
    };
    var onMuovi = function () { pos(); };
    window.addEventListener('keydown', onTasto, true);
    window.addEventListener('pointerdown', onFuori, true);
    window.addEventListener('resize', onMuovi);
    window.addEventListener('scroll', onMuovi, true);
    var visual = window.visualViewport; if (visual) visual.addEventListener('resize', onMuovi);
    var mio = {
      trigger: o.trigger, el: radice, box: box,
      chiudi: function (ridaiFuoco) {
        window.removeEventListener('keydown', onTasto, true); window.removeEventListener('pointerdown', onFuori, true);
        window.removeEventListener('resize', onMuovi); window.removeEventListener('scroll', onMuovi, true);
        if (visual) visual.removeEventListener('resize', onMuovi);
        radice.remove();
        if (o.trigger) { o.trigger.setAttribute('aria-expanded', 'false'); if (ridaiFuoco) { try { o.trigger.focus(); } catch (e) {} } }
        if (o.alChiudere) o.alChiudere();
      }
    };
    strato = mio;
    return mio;
  }
  function posiziona(box, ancora, larghMin) {
    var r = ancora.getBoundingClientRect(), vv = window.visualViewport, vw = vv ? vv.width : window.innerWidth, vh = vv ? vv.height : window.innerHeight;
    box.style.maxHeight = ''; box.style.left = '0px'; box.style.top = '0px';
    box.style.minWidth = Math.max(r.width, larghMin || 0) + 'px';
    var bw = box.offsetWidth, bh = box.offsetHeight, sotto = vh - r.bottom - 10, sopra = r.top - 10;
    var giu = bh <= sotto || sotto >= sopra, maxH = Math.min(bh, Math.max(180, giu ? sotto : sopra));
    box.style.maxHeight = maxH + 'px';
    box.setAttribute('data-sc-lato', giu ? 'sotto' : 'sopra');
    var top = giu ? r.bottom + 6 : r.top - 6 - Math.min(box.offsetHeight, maxH);
    var left = Math.max(8, Math.min(r.left, vw - bw - 8));
    box.style.top = Math.max(8, top) + 'px'; box.style.left = left + 'px';
  }

  /* ============ Controllo base: il bottone che si vede al posto del campo ============ */
  function creaTrigger(nat, icona) {
    var cls = (nat.className || '').split(/\s+/).filter(function (c) { return c && c !== 'sc-nativo'; });
    var testo = el('span', { class: 'sc-valore' });
    var t = el('button', { type: 'button', class: 'sc-trig ' + cls.join(' '), 'aria-haspopup': icona === 'cal' || icona === 'ora' ? 'dialog' : 'listbox', 'aria-expanded': 'false' }, [testo, svg(icona === 'cal' ? D_CAL : icona === 'ora' ? D_OROLOGIO : D_CHEV, icona ? 20 : 18)]);
    var tid = nat.getAttribute('data-testid'); if (tid) t.setAttribute('data-testid', tid + '-sc');
    t.setAttribute('data-sc-per', tid || nat.id || '');
    var nome = nomeCampo(nat); if (nome) t.setAttribute('aria-label', nome);
    nat.classList.add('sc-nativo'); nat.setAttribute('tabindex', '-1'); nat.setAttribute('aria-hidden', 'true');
    nat.insertAdjacentElement('afterend', t);
    nat.addEventListener('focus', function () { if (document.activeElement === nat) t.focus(); });
    try { nat.focus = function () { t.focus(); }; } catch (e) {}
    return { t: t, testo: testo };
  }
  function copiaStato(nat, t) { t.disabled = !!nat.disabled; t.hidden = nat.hidden || nat.style.display === 'none'; }
  /* quando il codice cambia `.value` a mano non parte nessun evento: ridisegno io l'etichetta */
  function agganciaValore(nat, aggiorna) {
    var desc = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(nat), 'value');
    if (desc && desc.set) Object.defineProperty(nat, 'value', { configurable: true, get: function () { return desc.get.call(nat); }, set: function (v) { desc.set.call(nat, v); aggiorna(); } });
    ['input', 'change'].forEach(function (e) { nat.addEventListener(e, aggiorna); });
  }

  /* ============ 1) scegli: select → foglio di scelta ============ */
  function vociSelect(sel) {
    var out = [];
    [].slice.call(sel.children).forEach(function (c) {
      if (c.tagName === 'OPTGROUP') { out.push({ gruppo: c.label }); [].slice.call(c.children).forEach(function (o) { out.push({ v: o.value, t: o.textContent, dis: o.disabled || c.disabled }); }); }
      else if (c.tagName === 'OPTION') out.push({ v: c.value, t: c.textContent, dis: c.disabled });
    });
    return out;
  }
  function scegli(sel) {
    if (!sel || sel._sc) return sel && sel._sc;
    var c = creaTrigger(sel, ''), t = c.t, titolo = nomeCampo(sel) || 'Scegli';
    function aggiorna() {
      var o = sel.options[sel.selectedIndex], vuoto = !o || o.value === '';
      c.testo.textContent = o ? o.textContent.trim() || 'Scegli…' : 'Scegli…';
      t.classList.toggle('sc-vuoto', vuoto);
      copiaStato(sel, t);
    }
    agganciaValore(sel, aggiorna);
    new MutationObserver(aggiorna).observe(sel, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['disabled', 'hidden', 'style', 'selected'] });
    aggiorna();
    function apri() {
      if (t.disabled) return;
      if (strato && strato.trigger === t) { chiudiStrato(true); return; }
      var voci = vociSelect(sel), vis = [], attivo = -1, cerca = '', lista = el('div', { class: 'sc-lista', role: 'listbox', tabindex: '-1', 'aria-label': titolo, 'data-testid': 'sc-lista' }), campoCerca = null;
      var corpo = el('div', { class: 'sc-corpo' });
      var conRicerca = voci.filter(function (x) { return !x.gruppo; }).length > 9;
      if (conRicerca) { campoCerca = el('input', { class: 'sc-cerca', type: 'search', placeholder: 'Cerca', 'aria-label': 'Cerca nella lista', autocomplete: 'off', 'data-testid': 'sc-cerca' }); corpo.append(el('div', { class: 'sc-cerca-riga' }, campoCerca)); }
      corpo.append(lista);
      var lid = 'sc-lb-' + (++contatore);
      function scrivi() {
        lista.textContent = ''; vis = [];
        var q = senzaAccenti(cerca).trim();
        voci.forEach(function (v) {
          if (v.gruppo != null) { if (!q) lista.append(el('div', { class: 'sc-gruppo', role: 'presentation', text: v.gruppo })); return; }
          if (q && senzaAccenti(v.t).indexOf(q) < 0) return;
          vis.push(v);
        });
        vis.forEach(function (v, i) {
          var sele = v.v === sel.value;
          var riga = el('div', { class: 'sc-voce' + (sele ? ' sc-scelta' : ''), role: 'option', id: lid + '-' + i, 'aria-selected': sele ? 'true' : 'false', 'data-valore': v.v, 'data-testid': 'sc-voce' }, [
            el('span', { class: 'sc-voce-testo', text: v.t.trim() || 'Scegli…' }), sele ? svg(D_SPUNTA, 22) : null]);
          if (v.dis) { riga.setAttribute('aria-disabled', 'true'); riga.classList.add('sc-spenta'); }
          riga.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });
          riga.addEventListener('click', function () { if (!v.dis) scelto(v); });
          riga.addEventListener('pointermove', function () { if (!v.dis && attivo !== i) imposta(i, false); });
          lista.append(riga);
        });
        if (!vis.length) lista.append(el('div', { class: 'sc-vuota', text: 'Niente trovato.' }));
        var iSel = vis.map(function (v) { return v.v; }).indexOf(sel.value);
        attivo = -1; imposta(iSel >= 0 ? iSel : primoAbilitato(0, 1), true);
      }
      function primoAbilitato(da, passo) { for (var i = da; i >= 0 && i < vis.length; i += passo) if (!vis[i].dis) return i; return -1; }
      function imposta(i, scorri) {
        if (attivo >= 0) { var v0 = document.getElementById(lid + '-' + attivo); if (v0) v0.classList.remove('sc-attiva'); }
        attivo = i;
        if (i >= 0) { var r = document.getElementById(lid + '-' + i); if (r) { r.classList.add('sc-attiva'); if (scorri) r.scrollIntoView({ block: 'nearest' }); lista.setAttribute('aria-activedescendant', r.id); if (campoCerca) campoCerca.setAttribute('aria-activedescendant', r.id); } }
        else { lista.removeAttribute('aria-activedescendant'); }
      }
      function scelto(v) {
        var cambia = sel.value !== v.v;
        chiudiStrato(true);
        if (cambia) { sel.value = v.v; evento(sel, 'input'); evento(sel, 'change'); }
        annuncia((titolo ? titolo + ': ' : '') + (v.t.trim() || 'nessuna scelta'));
      }
      var battuto = '', batT = null;
      function alTasto(ev) {
        var k = ev.key;
        if (k === 'ArrowDown') { var i = primoAbilitato(attivo + 1, 1); if (i >= 0) imposta(i, true); return true; }
        if (k === 'ArrowUp') { var j = primoAbilitato(attivo - 1, -1); if (j >= 0) imposta(j, true); return true; }
        if (k === 'Home') { imposta(primoAbilitato(0, 1), true); return true; }
        if (k === 'End') { imposta(primoAbilitato(vis.length - 1, -1), true); return true; }
        if (k === 'Enter') { if (attivo >= 0 && vis[attivo]) scelto(vis[attivo]); return true; }
        if (k === ' ' && !campoCerca) { if (attivo >= 0 && vis[attivo]) scelto(vis[attivo]); return true; }
        if (k.length === 1 && !campoCerca && !ev.ctrlKey && !ev.metaKey && !ev.altKey) {     /* scrivere la prima lettera salta alla voce */
          battuto += senzaAccenti(k); clearTimeout(batT); batT = setTimeout(function () { battuto = ''; }, 700);
          for (var n = 0; n < vis.length; n++) if (!vis[n].dis && senzaAccenti(vis[n].t).indexOf(battuto) === 0) { imposta(n, true); break; }
          return true;
        }
        return false;
      }
      var s = apriStrato({ trigger: t, titolo: titolo, corpo: corpo, classe: 'sc-scelta-foglio', ruolo: null, ancora: t, larghMin: 240, alTasto: alTasto, chiudiConTab: true, testid: 'sc-foglio' });
      lista.id = lid;
      if (campoCerca) { campoCerca.addEventListener('input', function () { cerca = campoCerca.value; scrivi(); }); }
      scrivi();
      if (campoCerca && !telefono()) campoCerca.focus(); else if (campoCerca) campoCerca.focus(); else lista.focus();
      posiziona && s && !s.box.classList.contains('sc-sheet') && posiziona(s.box, t, 240);
    }
    t.addEventListener('click', apri);
    t.addEventListener('keydown', function (ev) { if (ev.key === 'ArrowDown' || ev.key === 'ArrowUp') { ev.preventDefault(); apri(); } });
    sel._sc = { trigger: t, apri: apri, aggiorna: aggiorna };
    return sel._sc;
  }

  /* ============ 2) calendario: data (e ora) ============ */
  function calendario(inp) {
    if (!inp || inp._sc) return inp && inp._sc;
    var tipo = inp.type, soloOra = tipo === 'time', c = creaTrigger(inp, soloOra ? 'ora' : 'cal'), t = c.t;
    var titolo = nomeCampo(inp) || (soloOra ? 'Ora' : 'Data');
    var obblig = inp.hasAttribute('data-sc-obbligatorio') || inp.hasAttribute('required');
    function aggiorna() {
      var v = inp.value, txt = soloOra ? (leggiOra(v) ? due(leggiOra(v).h) + ':' + due(leggiOra(v).m) : '') : formatoIt(v);
      c.testo.textContent = txt || (soloOra ? 'hh:mm' : 'gg/mm/aaaa');
      t.classList.toggle('sc-vuoto', !txt);
      copiaStato(inp, t);
    }
    agganciaValore(inp, aggiorna);
    new MutationObserver(aggiorna).observe(inp, { attributes: true, attributeFilter: ['disabled', 'hidden', 'style', 'min', 'max'] });
    aggiorna();
    function metti(v) {
      var cambia = inp.value !== v;
      chiudiStrato(true);
      if (cambia) { inp.value = v; evento(inp, 'input'); evento(inp, 'change'); }
      annuncia(titolo + ': ' + (v ? (soloOra ? v : formatoIt(v)) : 'vuoto'));
    }
    function apriOra() {
      var cor = leggiOra(inp.value) || { h: 9, m: 0 }, ore = el('div', { class: 'sc-colonna', role: 'listbox', 'aria-label': 'Ore', 'data-testid': 'sc-ore' }), minuti = el('div', { class: 'sc-colonna', role: 'listbox', 'aria-label': 'Minuti', 'data-testid': 'sc-minuti' });
      var scelta = { h: cor.h, m: cor.m };
      function disegna() {
        ore.textContent = ''; minuti.textContent = '';
        for (var h = 0; h < 24; h++) (function (h) { ore.append(el('button', { type: 'button', class: 'sc-ora' + (scelta.h === h ? ' sc-scelta' : ''), role: 'option', 'aria-selected': scelta.h === h ? 'true' : 'false', text: due(h), 'data-testid': 'sc-ora-' + due(h), onclick: function () { scelta.h = h; disegna(); } })); })(h);
        var passi = []; for (var m = 0; m < 60; m += 5) passi.push(m); if (passi.indexOf(scelta.m) < 0) passi.push(scelta.m), passi.sort(function (a, b) { return a - b; });
        passi.forEach(function (m) { minuti.append(el('button', { type: 'button', class: 'sc-ora' + (scelta.m === m ? ' sc-scelta' : ''), role: 'option', 'aria-selected': scelta.m === m ? 'true' : 'false', text: due(m), 'data-testid': 'sc-min-' + due(m), onclick: function () { scelta.m = m; disegna(); } })); });
        var a = ore.querySelector('.sc-scelta'), b = minuti.querySelector('.sc-scelta'); if (a) a.scrollIntoView({ block: 'center' }); if (b) b.scrollIntoView({ block: 'center' });
      }
      var corpo = el('div', { class: 'sc-corpo sc-ora-corpo' }, [
        el('div', { class: 'sc-colonne' }, [ore, el('div', { class: 'sc-duepunti', text: ':' }), minuti]),
        el('div', { class: 'sc-scorciatoie' }, [
          el('button', { type: 'button', class: 'sc-chip sc-primo', text: 'Conferma ' , 'data-testid': 'sc-ora-ok', onclick: function () { metti(due(scelta.h) + ':' + due(scelta.m)); } }),
          obblig ? null : el('button', { type: 'button', class: 'sc-chip', text: 'Cancella', 'data-testid': 'sc-cancella', onclick: function () { metti(''); } })])
      ]);
      var ok = corpo.querySelector('.sc-primo'); ok.textContent = 'Conferma';
      apriStrato({ trigger: t, titolo: titolo, corpo: corpo, classe: 'sc-ora-foglio', ruolo: 'dialog', ancora: t, larghMin: 240, testid: 'sc-foglio' });
      disegna();
      var primo = ore.querySelector('.sc-scelta'); if (primo) primo.focus();
    }
    function apri() {
      if (t.disabled) return;
      if (strato && strato.trigger === t) { chiudiStrato(true); return; }
      if (soloOra) return apriOra();
      var oggi = oggiIso(), valore = leggiIso(inp.value) ? inp.value : '', min = leggiIso(inp.getAttribute('min')) ? inp.getAttribute('min') : '', max = leggiIso(inp.getAttribute('max')) ? inp.getAttribute('max') : '';
      var mostra = leggiIso(valore) ? valore : oggi, fuoco = mostra, y = leggiIso(mostra).y, m = leggiIso(mostra).m;
      var titoloMese = el('div', { class: 'sc-mese', 'aria-live': 'polite', 'data-testid': 'sc-mese' }), griglia = el('div', { class: 'sc-griglia', role: 'grid', 'aria-label': 'Giorni del mese', 'data-testid': 'sc-griglia' });
      function fuoriLimiti(s) { return (min && s < min) || (max && s > max); }
      function vaiMese(n) { var nuovo = piuMesi(iso(y, m, 1), n), p = leggiIso(nuovo); y = p.y; m = p.m; var f = leggiIso(fuoco); var ult = new Date(y, m + 1, 0).getDate(); fuoco = iso(y, m, Math.min(f.d, ult)); disegna(false); }
      function disegna(daiFuoco) {
        titoloMese.textContent = MESI[m] + ' ' + y;
        griglia.textContent = '';
        griglia.append(el('div', { class: 'sc-riga sc-giorni', role: 'row' }, GIORNI.map(function (g, i) { return el('div', { class: 'sc-giorno-nome', role: 'columnheader', 'aria-label': GIORNI_LUNGHI[i], text: g }); })));
        var cas = caselleMese(y, m);
        for (var r = 0; r < 6; r++) {
          griglia.append(el('div', { class: 'sc-riga', role: 'row' }, cas.slice(r * 7, r * 7 + 7).map(function (x) {
            var sele = x.iso === valore, dis = fuoriLimiti(x.iso);
            var b = el('button', { type: 'button', role: 'gridcell', class: 'sc-giorno' + (x.fuori ? ' sc-fuori' : '') + (x.iso === oggi ? ' sc-oggi' : '') + (sele ? ' sc-scelta' : ''),
              tabindex: x.iso === fuoco ? '0' : '-1', 'aria-selected': sele ? 'true' : 'false', 'aria-label': x.d + ' ' + MESI[leggiIso(x.iso).m].toLowerCase() + ' ' + leggiIso(x.iso).y + (x.iso === oggi ? ', oggi' : ''), text: String(x.d), 'data-data': x.iso, 'data-testid': 'sc-giorno' });
            if (x.iso === oggi) b.setAttribute('aria-current', 'date');
            if (dis) b.disabled = true;
            b.addEventListener('click', function () { metti(x.iso); });
            return b;
          })));
        }
        if (daiFuoco) { var f = griglia.querySelector('[tabindex="0"]'); if (f) f.focus(); }
      }
      function muoviFuoco(s) {
        if (!s) return; var p = leggiIso(s); fuoco = s; if (p.y !== y || p.m !== m) { y = p.y; m = p.m; }
        disegna(true);
      }
      function alTasto(ev) {
        if (!griglia.contains(document.activeElement)) return false;
        var k = ev.key, passi = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
        if (passi[k] != null) { muoviFuoco(piuGiorni(fuoco, passi[k])); return true; }
        if (k === 'Home') { muoviFuoco(piuGiorni(fuoco, -giornoSettimana(fuoco))); return true; }
        if (k === 'End') { muoviFuoco(piuGiorni(fuoco, 6 - giornoSettimana(fuoco))); return true; }
        if (k === 'PageUp') { muoviFuoco(piuMesi(fuoco, ev.shiftKey ? -12 : -1)); return true; }
        if (k === 'PageDown') { muoviFuoco(piuMesi(fuoco, ev.shiftKey ? 12 : 1)); return true; }
        if ((k === 'Enter' || k === ' ') && !fuoriLimiti(fuoco)) { metti(fuoco); return true; }
        return false;
      }
      var scorciatoia = function (testo, tid, v) { var b = el('button', { type: 'button', class: 'sc-chip', text: testo, 'data-testid': tid, onclick: function () { metti(v); } }); if (v && fuoriLimiti(v)) b.disabled = true; return b; };
      var corpo = el('div', { class: 'sc-corpo sc-cal-corpo' }, [
        el('div', { class: 'sc-cal-testa' }, [
          el('button', { type: 'button', class: 'sc-freccia', 'aria-label': 'Mese prima', 'data-testid': 'sc-mese-prima', onclick: function () { vaiMese(-1); } }, svg(D_SU, 22)),
          titoloMese,
          el('button', { type: 'button', class: 'sc-freccia', 'aria-label': 'Mese dopo', 'data-testid': 'sc-mese-dopo', onclick: function () { vaiMese(1); } }, svg(D_AVANTI, 22))]),
        griglia,
        el('div', { class: 'sc-scorciatoie' }, [
          scorciatoia('Oggi', 'sc-oggi', oggi), scorciatoia('Domani', 'sc-domani', piuGiorni(oggi, 1)), scorciatoia('+7 giorni', 'sc-piu7', piuGiorni(oggi, 7)),
          obblig ? null : el('button', { type: 'button', class: 'sc-chip sc-cancella', text: 'Cancella', 'data-testid': 'sc-cancella', onclick: function () { metti(''); } })])
      ]);
      apriStrato({ trigger: t, titolo: titolo, corpo: corpo, classe: 'sc-cal-foglio', ruolo: 'dialog', ancora: t, larghMin: 320, alTasto: alTasto, testid: 'sc-foglio' });
      disegna(true);
    }
    t.addEventListener('click', apri);
    t.addEventListener('keydown', function (ev) { if (ev.key === 'ArrowDown') { ev.preventDefault(); apri(); } });
    inp._sc = { trigger: t, apri: apri, aggiorna: aggiorna };
    return inp._sc;
  }

  /* ============ 3) cercaCliente: campo di testo con elenco (datalist) ============ */
  /* opz: { voci: [..] oppure () => [..], cliente: true → iniziali in cerchio e «+ Nuovo cliente», max: 8 } */
  function cercaCliente(inp, opz) {
    if (!inp || inp._sc) return inp && inp._sc;
    opz = opz || {};
    var listaId = inp.getAttribute('list') || inp.getAttribute('data-sc-lista') || '';
    if (inp.hasAttribute('list')) { inp.setAttribute('data-sc-lista', listaId); inp.removeAttribute('list'); }
    var cliente = opz.cliente != null ? opz.cliente : /clienti/.test(listaId);
    var MAX = opz.max || 8, id = 'sc-cb-' + (++contatore), attivo = -1, righe = [], mio = null, lista = null, zitto = false;
    inp.setAttribute('role', 'combobox'); inp.setAttribute('aria-autocomplete', 'list'); inp.setAttribute('aria-expanded', 'false'); inp.setAttribute('aria-controls', id); inp.setAttribute('autocomplete', 'off');
    function sorgenti() {
      if (typeof opz.voci === 'function') return opz.voci();
      if (opz.voci) return opz.voci;
      var d = listaId && document.getElementById(listaId);
      return d ? [].slice.call(d.querySelectorAll('option')).map(function (o) { return o.value; }).filter(Boolean) : [];
    }
    function chiudi() { if (mio) { var s = mio; mio = null; if (strato === s) strato = null; s.chiudi(false); } inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); attivo = -1; }
    function evidenzia(testo, q) {
      var p = trova(testo, q), f = document.createDocumentFragment();
      if (!p) { f.append(testo); return f; }
      f.append(testo.slice(0, p[0])); f.append(el('mark', { class: 'sc-evid', text: testo.slice(p[0], p[1]) })); f.append(testo.slice(p[1])); return f;
    }
    function tinta(nome) { var s = 0; for (var i = 0; i < nome.length; i++) s = (s * 31 + nome.charCodeAt(i)) % 4; return ['blu', 'verde', 'giallo', 'arancio'][s]; }
    function imposta(i, scorri) {
      if (attivo >= 0 && righe[attivo]) righe[attivo].el.classList.remove('sc-attiva');
      attivo = i;
      if (i >= 0 && righe[i]) { righe[i].el.classList.add('sc-attiva'); inp.setAttribute('aria-activedescendant', righe[i].el.id); if (scorri) righe[i].el.scrollIntoView({ block: 'nearest' }); } else inp.removeAttribute('aria-activedescendant');
    }
    function scelto(r) {
      var cambia = inp.value !== r.valore;
      chiudi(); inp.value = r.valore;
      if (cambia) { evento(inp, 'input'); evento(inp, 'change'); }
      annuncia(r.nuovo ? 'Nuovo cliente: ' + r.valore : r.valore);
    }
    function disegna() {
      var q = inp.value, tutte = sorgenti(), trovati = filtra(tutte, q, MAX), nuovoVoce = cliente && q.trim() && !tutte.some(function (v) { return uguale(v, q); });
      if (!trovati.length && !nuovoVoce) { chiudi(); return; }
      if (!mio) {
        lista = el('div', { class: 'sc-lista sc-lista-cb', role: 'listbox', id: id, 'aria-label': 'Suggerimenti', 'data-testid': 'sc-lista' });
        mio = apriStrato({ trigger: null, corpo: lista, classe: 'sc-cerca-foglio', ancora: inp, larghMin: 0, modo: 'sotto', testid: 'sc-foglio', alTasto: function () { return false; },
          alChiudere: function () { mio = null; attivo = -1; inp.setAttribute('aria-expanded', 'false'); } });   /* chiuso con Esc o toccando fuori: si può riaprire scrivendo */
        mio.trigger = inp;
        /* il campo di testo tiene il fuoco: i tasti li ascolta il campo (sotto), non lo strato */
      }
      lista.textContent = ''; righe = [];
      trovati.forEach(function (v, i) {
        var riga = el('div', { class: 'sc-voce sc-voce-cb', role: 'option', id: id + '-' + i, 'aria-selected': 'false', 'data-valore': v, 'data-testid': 'sc-suggerimento' }, [
          cliente ? el('span', { class: 'sc-iniziali sc-t-' + tinta(v), 'aria-hidden': 'true', text: iniziali(v) }) : null,
          el('span', { class: 'sc-voce-testo' }, evidenzia(v, q))]);
        riga.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });
        riga.addEventListener('click', function () { scelto({ valore: v }); });
        riga.addEventListener('pointermove', function () { var k = righe.map(function (x) { return x.el; }).indexOf(riga); if (k !== attivo) imposta(k, false); });
        righe.push({ el: riga, valore: v }); lista.append(riga);
      });
      if (nuovoVoce) {
        var nome = q.trim(), k = righe.length;
        var rn = el('div', { class: 'sc-voce sc-voce-cb sc-nuovo', role: 'option', id: id + '-' + k, 'aria-selected': 'false', 'data-testid': 'sc-nuovo-cliente' }, [
          el('span', { class: 'sc-iniziali sc-piu', 'aria-hidden': 'true' }, svg(D_PIU, 18)), el('span', { class: 'sc-voce-testo' }, ['Nuovo cliente: ', el('strong', { text: nome })])]);
        rn.addEventListener('pointerdown', function (ev) { ev.preventDefault(); });
        rn.addEventListener('click', function () { scelto({ valore: nome, nuovo: true }); });
        rn.addEventListener('pointermove', function () { if (attivo !== k) imposta(k, false); });
        righe.push({ el: rn, valore: nome, nuovo: true }); lista.append(rn);
      }
      inp.setAttribute('aria-expanded', 'true');
      if (attivo >= righe.length) attivo = -1;
      posiziona(mio.box, inp, 0); mio.box.style.minWidth = inp.getBoundingClientRect().width + 'px';
      imposta(-1, false);
    }
    inp.addEventListener('input', disegna);
    inp.addEventListener('focus', function () { if (!zitto && !inp.readOnly && !inp.disabled) disegna(); });
    inp.addEventListener('click', function () { if (!mio) disegna(); });
    inp.addEventListener('blur', function () { setTimeout(function () { if (document.activeElement !== inp) chiudi(); }, 120); });
    inp.addEventListener('keydown', function (ev) {
      var k = ev.key;
      if (!mio) { if (k === 'ArrowDown') { ev.preventDefault(); disegna(); if (righe.length) imposta(0, true); } return; }
      if (k === 'ArrowDown') { ev.preventDefault(); imposta(Math.min(righe.length - 1, attivo + 1), true); }
      else if (k === 'ArrowUp') { ev.preventDefault(); imposta(attivo <= 0 ? -1 : attivo - 1, true); }
      else if (k === 'Enter') { if (attivo >= 0 && righe[attivo]) { ev.preventDefault(); ev.stopPropagation(); scelto(righe[attivo]); } }
      else if (k === 'Escape') { ev.preventDefault(); ev.stopPropagation(); ev.stopImmediatePropagation(); chiudi(); }
      else if (k === 'Tab') chiudi();
    }, true);
    /* fuoco dato dal codice (errore nel modulo): l'elenco resta chiuso finché non si tocca o si scrive */
    inp._sc = { chiudi: chiudi, disegna: disegna, fuocoZitto: function () { chiudi(); zitto = true; inp.focus(); zitto = false; } };
    return inp._sc;
  }

  /* ============ Applicazione a tutta la pagina ============ */
  function auto(radice) {
    radice = radice || document;
    var cerca = function (sel) { var l = radice.querySelectorAll ? [].slice.call(radice.querySelectorAll(sel)) : []; if (radice.matches && radice.matches(sel)) l.unshift(radice); return l; };
    cerca('select').forEach(function (s) { if (!s.multiple && !s._sc) scegli(s); });
    cerca('input[type="date"],input[type="time"]').forEach(function (i) { if (!i._sc) calendario(i); });
    cerca('input[list]').forEach(function (i) { if (!i._sc) cercaCliente(i); });
  }
  var osservatore = null;
  function osserva() {
    if (osservatore) return;
    auto(document);
    osservatore = new MutationObserver(function (muta) {
      muta.forEach(function (m) {
        [].forEach.call(m.addedNodes, function (n) { if (n.nodeType === 1) auto(n); });
        [].forEach.call(m.removedNodes, function (n) {      /* se sparisce il campo vero, sparisce anche il suo controllo */
          if (n.nodeType !== 1) return;
          var l = [n].concat([].slice.call(n.querySelectorAll ? n.querySelectorAll('select,input') : []));
          l.forEach(function (x) { if (x._sc && x._sc.trigger && !document.contains(x)) { if (strato && strato.trigger === x._sc.trigger) chiudiStrato(false); x._sc.trigger.remove(); } if (x._sc && x._sc.chiudi && !document.contains(x)) x._sc.chiudi(); });
        });
      });
    });
    osservatore.observe(document.documentElement, { childList: true, subtree: true });
  }

  window.CTL = {
    scegli: scegli, calendario: calendario, cercaCliente: cercaCliente, auto: auto, osserva: osserva, chiudi: function () { chiudiStrato(false); },
    puro: { iso: iso, leggiIso: leggiIso, formatoIt: formatoIt, piuGiorni: piuGiorni, piuMesi: piuMesi, giornoSettimana: giornoSettimana, caselleMese: caselleMese, leggiOra: leggiOra, senzaAccenti: senzaAccenti, iniziali: iniziali, trova: trova, filtra: filtra, uguale: uguale, oggiIso: oggiIso }
  };
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', osserva); else osserva(); }
})();
