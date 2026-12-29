/* ============================================================================
   VISTA3D — un solo 3D per tutto il pannello (Disegno rapido, disegno caricato, CAD 3D).
   Usa three.js gia' presente (r160). Niente immagini da scaricare: luce, ombra e trama del
   metallo le calcola il processore UNA volta, la scheda video fa una sola passata.

   VISTA3D.materiali(T, v, nome, livello)  -> {mat, lin}  materiali condivisi della vista v
   VISTA3D.pezzo(T, S, gruppo, m)          -> mette nel gruppo il solido S (S.prismi, S.maglie), in mm veri
   VISTA3D.rete(T, triangoli, gruppo, m)   -> lo stesso per un STL o STEP caricato (elenco piatto di punti, 9 numeri a triangolo)
   VISTA3D.ombra(T, v)                     -> ombra a terra (piano a parte, fuori dal gruppo: non entra in misure e STL)
   VISTA3D.inquadra(T, v)                  -> distanza giusta perche' il pezzo riempia il riquadro
   VISTA3D.risoluzione(v, largo, alto)     -> pixel da disegnare secondo il livello
   VISTA3D.livello({leggera, webgl})       -> 'pieno' | 'leggero' | '2d'
   VISTA3D.muovi(v, disegna)               -> durante giro e zoom: meno pixel, poi un solo disegno nitido
   VISTA3D.prepara(v)                      -> subito prima di ren.render (risoluzione, ritmo, prova del pieno)
   VISTA3D.valuta(v)                       -> la prova: {leggero, provaPieno, pieno}; parte da sola una volta per computer
   VISTA3D.libera(v)                       -> svuota la memoria della scheda video

   Regole: lo spessore non si gonfia mai; si disegna solo quando qualcosa cambia (lo decide chi chiama).
   ============================================================================ */
(function (radice) {
  'use strict';
  var PI = Math.PI;

  /* ---- metalli. faccia/taglio = colore (luce lineare); f0 = quanto specchia; satina = quanto la luce si stira lungo la grana;
          trama = quale disegno; mm = quanti millimetri copre una mattonella della trama (misura vera) ---- */
  var METALLI = {
    Ferro:      { faccia: [0.0105, 0.0113, 0.0126], f0: [0.037, 0.039, 0.042], taglio: [0.30, 0.31, 0.32], f0t: [0.30, 0.31, 0.32], satina: 0.05, trama: 'calamina', mm: 260, filo: [0.62, 0.65, 0.68], filoA: 0.75 },
    Inox:       { faccia: [0.052, 0.054, 0.056], f0: [0.45, 0.46, 0.468], taglio: [0.20, 0.20, 0.20], f0t: [0.36, 0.36, 0.36], satina: 0.42, trama: 'satinato', mm: 130, filo: [0.22, 0.24, 0.26], filoA: 0.55 },
    Alluminio:  { faccia: [0.26, 0.268, 0.276], f0: [0.50, 0.51, 0.52], taglio: [0.34, 0.35, 0.36], f0t: [0.40, 0.41, 0.42], satina: 0.16, trama: 'opaco', mm: 200, filo: [0.25, 0.27, 0.29], filoA: 0.5 },
    Zincato:    { faccia: [0.22, 0.235, 0.25], f0: [0.40, 0.42, 0.44], taglio: [0.20, 0.21, 0.22], f0t: [0.34, 0.35, 0.36], satina: 0.05, trama: 'fiori', mm: 160, filo: [0.2, 0.22, 0.24], filoA: 0.55 },
    Mandorlato: { faccia: [0.040, 0.044, 0.050], f0: [0.13, 0.14, 0.155], taglio: [0.30, 0.31, 0.32], f0t: [0.30, 0.31, 0.32], satina: 0.03, trama: 'mandorle', mm: 112, filo: [0.62, 0.65, 0.68], filoA: 0.7 },
    Bugnata:    { faccia: [0.040, 0.044, 0.050], f0: [0.13, 0.14, 0.155], taglio: [0.30, 0.31, 0.32], f0t: [0.30, 0.31, 0.32], satina: 0.03, trama: 'mandorle', mm: 112, filo: [0.62, 0.65, 0.68], filoA: 0.7 },
    Corten:     { faccia: [0.155, 0.058, 0.026], f0: [0.05, 0.04, 0.035], taglio: [0.30, 0.30, 0.30], f0t: [0.28, 0.28, 0.28], satina: 0.0, trama: 'calamina', mm: 200, filo: [0.55, 0.45, 0.4], filoA: 0.6 }
  };
  function metallo(nome) { return METALLI[nome] || METALLI.Ferro; }

  /* ---- numeri casuali sempre uguali e rumore che si ripete senza giunte ---- */
  function caso(x, y, s) { var n = (x * 374761393 + y * 668265263 + s * 1274126177) | 0; n = Math.imul(n ^ (n >>> 13), 1274126177); return ((n ^ (n >>> 16)) >>> 0) / 4294967295; }
  function rumore(u, v, px, py, s) {
    var x = u * px, y = v * py, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j; a = a * a * (3 - 2 * a); b = b * b * (3 - 2 * b);
    var i0 = i % px, i1 = (i + 1) % px, j0 = j % py, j1 = (j + 1) % py;
    return (caso(i0, j0, s) * (1 - a) + caso(i1, j0, s) * a) * (1 - b) + (caso(i0, j1, s) * (1 - a) + caso(i1, j1, s) * a) * b;
  }

  /* ---- trama: R,G = quanto si inclina la superficie, B = chiaro/scuro del colore, A = quanto specchia ---- */
  function dipingi(tipo, N) {
    /* 'taglio3', 'taglio6' = le stesse righe del laser ma piu' leggere (inox, alluminio). Si fa qui una volta sola: il disegno non rallenta */
    var piano = 1; if (/^taglio\d/.test(tipo)) { piano = +tipo.slice(6) / 10; tipo = 'taglio'; }
    var h = new Float32Array(N * N), al = new Float32Array(N * N), sp = new Float32Array(N * N), i, j, k, u, v, q, forza = 1;
    var fiori = null, G = 9;
    if (tipo === 'fiori') { fiori = []; for (i = 0; i < G * G; i++) fiori.push([(i % G + caso(i, 1, 5)) / G, (Math.floor(i / G) + caso(i, 2, 5)) / G, caso(i, 3, 5), caso(i, 4, 5)]); }
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) {
      k = j * N + i; u = i / N; v = j / N;
      if (tipo === 'calamina') {            /* pelle di laminazione: macchie larghe, aloni bruni e grana fine */
        q = rumore(u, v, 5, 4, 1) * 0.5 + rumore(u, v, 13, 9, 2) * 0.3 + rumore(u, v, 37, 29, 3) * 0.2;
        var righe = rumore(u, v, 6, 90, 4), g = caso(i, j, 6);
        al[k] = 0.80 + q * 0.42 + (righe - 0.5) * 0.10 + (g - 0.5) * 0.10; sp[k] = 0.55 + q * 0.6 + (righe - 0.5) * 0.18; h[k] = q * 2.2 + g * 0.22; forza = 0.30;
      } else if (tipo === 'satinato') {     /* graffi sottili tutti nello stesso verso */
        q = rumore(u, v, 2, 128, 1) * 0.42 + rumore(u, v, 5, N, 2) * 0.42 + rumore(u, v, 1, 110, 3) * 0.16;
        al[k] = 0.90 + q * 0.20; sp[k] = 0.80 + q * 0.40; h[k] = q; forza = 0.34;
      } else if (tipo === 'opaco') {
        q = rumore(u, v, 4, 200, 1) * 0.5 + rumore(u, v, 8, 6, 2) * 0.3 + caso(i, j, 3) * 0.2;
        al[k] = 0.93 + q * 0.14; sp[k] = 0.86 + q * 0.28; h[k] = q; forza = 0.18;
      } else if (tipo === 'fiori') {        /* zincatura: cristalli piatti, ognuno riflette a modo suo */
        var d1 = 9, d2 = 9, c = 0, f; for (f = 0; f < fiori.length; f++) { var dx = Math.abs(fiori[f][0] - u), dy = Math.abs(fiori[f][1] - v); if (dx > 0.5) dx = 1 - dx; if (dy > 0.5) dy = 1 - dy; var d = dx * dx + dy * dy; if (d < d1) { d2 = d1; d1 = d; c = f; } else if (d < d2) d2 = d; }
        q = fiori[c][2]; al[k] = 0.84 + q * 0.30 + (caso(i, j, 3) - 0.5) * 0.05; sp[k] = 0.62 + fiori[c][3] * 0.62; h[k] = 0; forza = 0.1;
      } else if (tipo === 'mandorle') {     /* 4 x 4 mandorle per mattonella, alternate a 45 gradi: passo 28 mm */
        var cx = u * 4, cy = v * 4, ci = Math.floor(cx), cj = Math.floor(cy), a = cx - ci - 0.5, b = cy - cj - 0.5, verso = (ci + cj) % 2 ? 1 : -1;
        var l = (a + b * verso) * 0.7071, t = (b * verso - a) * 0.7071, m = 1 - (l * l) / 0.150 - (t * t) / 0.0125; m = m > 0 ? Math.sqrt(m) : 0;
        q = rumore(u, v, 9, 9, 1); g = caso(i, j, 6); al[k] = 0.85 + q * 0.2 + m * 0.35 + (g - 0.5) * 0.08; sp[k] = 0.6 + q * 0.3 + m * 0.6; h[k] = m * 9 + g * 0.15; forza = 0.55;
      } else {                              /* 'taglio': righe verticali lasciate dal laser, piu' fitte in alto e storte in basso */
        var st = u + (1 - v) * (1 - v) * 0.012; q = rumore(st % 1, 0.5, 170, 1, 1) * 0.55 + rumore(st % 1, v, 64, 2, 2) * 0.45;
        al[k] = 0.66 + q * 0.46 + v * 0.16; sp[k] = 0.55 + q * 0.7; h[k] = q * 1.6; forza = 0.8;
      }
    }
    var out = new Uint8Array(N * N * 4);
    for (j = 0; j < N; j++) for (i = 0; i < N; i++) {
      k = j * N + i; var ox = h[k] - h[j * N + (i + 1) % N], oy = h[k] - h[((j + 1) % N) * N + i];
      if (tipo === 'taglio') oy = 0;
      if (tipo === 'satinato') ox = 0;
      out[k * 4] = 128 + Math.max(-1, Math.min(1, ox * forza)) * 127; out[k * 4 + 1] = 128 + Math.max(-1, Math.min(1, oy * forza)) * 127;
      out[k * 4 + 2] = Math.max(0, Math.min(255, al[k] * 170)); out[k * 4 + 3] = Math.max(0, Math.min(255, sp[k] * 170));
      if (piano < 1) { out[k * 4] = 128 + (out[k * 4] - 128) * piano; out[k * 4 + 2] = 165 + (out[k * 4 + 2] - 165) * piano; out[k * 4 + 3] = 153 + (out[k * 4 + 3] - 153) * piano; }
    }
    return out;
  }
  function tessuto(T, tipo, N, aniso) {
    var t = new T.DataTexture(dipingi(tipo, N), N, N, T.RGBAFormat, T.UnsignedByteType);
    t.wrapS = t.wrapT = T.RepeatWrapping; t.magFilter = T.LinearFilter; t.minFilter = T.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true; return t;
  }

  /* ---- studio fotografico: quanta luce arriva da ogni direzione. Tre pannelli morbidi, pareti grigie, pavimento chiaro ---- */
  var LAMPADE = [ /* giro, altezza, larghezza del pannello, forza */
    [-2.05, 0.95, 0.62, 2.3], [0.55, 0.62, 0.50, 1.35], [1.95, 0.50, 0.46, 1.15], [-0.55, 0.30, 0.30, 0.7]
  ];
  function studio(T) {
    var W = 128, H = 64, d = new Uint16Array(W * H * 4), i, j, a, conv = T.DataUtils.toHalfFloat;
    for (j = 0; j < H; j++) for (i = 0; i < W; i++) {
      var g = (i + 0.5) / W * 2 * PI - PI, e = (j + 0.5) / H * PI - PI / 2, x = Math.cos(e) * Math.cos(g), y = Math.cos(e) * Math.sin(g), z = Math.sin(e);
      var L = z > 0 ? 0.30 + 0.34 * z : 0.30 + 0.24 * Math.min(1, -z * 1.5);
      for (a = 0; a < LAMPADE.length; a++) { var P = LAMPADE[a], c = x * Math.cos(P[1]) * Math.cos(P[0]) + y * Math.cos(P[1]) * Math.sin(P[0]) + z * Math.sin(P[1]), an = Math.acos(Math.max(-1, Math.min(1, c))); L += P[3] * Math.exp(-Math.pow(an / P[2], 2.6)); }
      a = (j * W + i) * 4; d[a] = conv(L * 1.0); d[a + 1] = conv(L * 1.005); d[a + 2] = conv(L * 1.02); d[a + 3] = conv(1);
    }
    var t = new T.DataTexture(d, W, H, T.RGBAFormat, T.HalfFloatType);
    t.wrapS = T.RepeatWrapping; t.wrapT = T.ClampToEdgeWrapping; t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true; return t;
  }

  /* ---- il programma della scheda video: tre letture di immagine per punto (nove nel livello pieno) ---- */
  var VERT = [
    'attribute vec3 tangente; attribute vec2 info; uniform float mmFaccia; uniform vec2 terra; uniform mat3 stanza;',
    'varying vec3 vN; varying vec3 vT; varying vec3 vP; varying vec2 vUv; varying float vTipo; varying float vLuce;',
    'void main(){ vN = normal; vT = tangente; vP = position; vTipo = info.x; vUv = info.x < 0.5 ? uv / mmFaccia : vec2(uv.x / 60.0, uv.y);',
    /* luce diffusa: cielo, pannello principale, buio vicino a terra. Calcolata per vertice */
    ' vec3 n0 = stanza * normal; float k = max(0.0, dot(n0, vec3(-0.268, -0.516, 0.813)));',
    ' vLuce = (0.42 + 0.30 * n0.z + 0.72 * k) * info.y;',
    ' if (normal.z < 0.5 && stanza[2][2] > 0.999) vLuce *= mix(0.62, 1.0, smoothstep(0.0, terra.y, position.z - terra.x));',
    ' gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }'
  ].join('\n');
  var FRAG = [
    'uniform sampler2D trama; uniform sampler2D tramaT; uniform sampler2D luci; uniform mat3 stanza;',
    'uniform vec3 faccia; uniform vec3 f0; uniform vec3 taglio; uniform vec3 f0t; uniform float satina; uniform float rilievo;',
    'varying vec3 vN; varying vec3 vT; varying vec3 vP; varying vec2 vUv; varying float vTipo; varying float vLuce;',
    'vec3 studio(vec3 r0){ vec3 r = stanza * r0; return texture2D(luci, vec2(atan(r.y, r.x) * 0.15915494 + 0.5, asin(clamp(r.z, -1.0, 1.0)) * 0.31830989 + 0.5)).rgb; }',
    'void main(){',
    ' vec3 N = normalize(vN), Tg = normalize(vT), B = cross(N, Tg), V = normalize(cameraPosition - vP);',
    ' vec4 tf = texture2D(trama, vUv), tt = texture2D(tramaT, vUv); vec4 t = vTipo < 0.5 ? tf : tt;',
    ' float osc = mix(0.42, 1.0, clamp(stanza[2][2], 0.0, 1.0)); vec3 col = vTipo < 0.5 ? faccia : taglio * osc, F = vTipo < 0.5 ? f0 : f0t * osc;',
    ' vec2 q = (t.rg - 0.502) * 2.0; float ril = vTipo < 0.5 ? rilievo : 0.35;',
    ' vec3 M = normalize(N + (Tg * q.x + B * q.y) * ril); float st = vTipo < 0.5 ? satina : 0.12;',
    ' float nv = clamp(dot(N, V), 0.0, 1.0); vec3 s;',
    '#ifdef PIENO',
    /* la satinatura stira il riflesso di traverso alla grana: sette campioni */
    ' s = studio(reflect(-V, M)) * 0.24;',
    ' s += (studio(reflect(-V, normalize(M + B * st * 0.33))) + studio(reflect(-V, normalize(M - B * st * 0.33)))) * 0.19;',
    ' s += (studio(reflect(-V, normalize(M + B * st * 0.70))) + studio(reflect(-V, normalize(M - B * st * 0.70)))) * 0.12;',
    ' s += (studio(reflect(-V, normalize(M + B * st * 1.10))) + studio(reflect(-V, normalize(M - B * st * 1.10)))) * 0.07;',
    '#else',
    ' s = studio(reflect(-V, normalize(M + B * st * (t.b - 0.63) * 0.8)));',
    '#endif',
    ' vec3 Fr = F + (vec3(1.0) - F) * pow(1.0 - nv, 5.0) * 0.45;',
    ' vec3 c = col * (t.b * 1.5) * vLuce * 1.25 + s * Fr * (t.a * 1.5) * mix(0.55, 1.0, clamp(vLuce, 0.0, 1.0));',
    ' c = vec3(1.0) - exp(-c * 1.22);',
    ' c = pow(c, vec3(0.4545));',
    /* granellino invisibile: toglie le strisce nelle sfumature scure */
    ' c += (fract(sin(dot(gl_FragCoord.xy, vec2(12.9898, 78.233))) * 43758.5453) - 0.5) / 200.0;',
    ' gl_FragColor = vec4(c, 1.0); }'
  ].join('\n');

  function materiali(T, v, nome, livello) {
    nome = METALLI[nome] ? nome : 'Ferro';
    var R = v.v3d || (v.v3d = { trame: {} }), pieno = livello !== 'leggero', N = pieno ? 512 : 256, an = pieno ? 8 : 4;
    if (R.m && R.nome === nome && R.livello === livello) return R.m;
    if (R.livello && R.livello !== livello) { Object.keys(R.trame).forEach(function (k) { R.trame[k].dispose(); }); R.trame = {}; }
    if (R.m) { R.m.mat.dispose(); R.m.lin.dispose(); }
    var M = metallo(nome), max = v.ren && v.ren.capabilities ? v.ren.capabilities.getMaxAnisotropy() : 1;
    function tr(k) { return R.trame[k] || (R.trame[k] = tessuto(T, k, N, Math.min(k === 'satinato' && !pieno ? 1 : an, max))); }
    if (!R.luci) R.luci = studio(T);
    function vec(a) { return new T.Vector3(a[0], a[1], a[2]); }
    var mat = new T.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, defines: pieno ? { PIENO: 1 } : {}, polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1,
      uniforms: { trama: { value: tr(M.trama) }, tramaT: { value: tr(M.trama === 'satinato' ? 'taglio3' : M.trama === 'opaco' ? 'taglio6' : 'taglio') }, luci: { value: R.luci }, faccia: { value: vec(M.faccia) }, f0: { value: vec(M.f0) }, taglio: { value: vec(M.taglio) }, f0t: { value: vec(M.f0t) }, satina: { value: M.satina }, rilievo: { value: M.trama === 'mandorle' ? 0.9 : M.trama === 'satinato' ? 0.06 : 0.09 }, mmFaccia: { value: M.mm }, terra: { value: new T.Vector2(0, 1) }, stanza: { value: new T.Matrix3() } }
    });
    var lin = new T.LineBasicMaterial({ color: new T.Color(M.filo[0], M.filo[1], M.filo[2]), transparent: true, opacity: M.filoA, depthWrite: false });
    R.nome = nome; R.livello = livello; R.m = { mat: mat, lin: lin, vista: v, nome: nome, livello: livello };
    return R.m;
  }

  /* ---- contorno -> punti con la direzione vera (gli archi restano lisci anche con pochi lati) ---- */
  function anello(bs, errore) {
    var P = [];
    function metti(x, y, tx, ty, spig) { P.push([x, y, tx, ty, spig]); }
    function arco(c, r, a0, amp) {
      var passo = Math.max(0.055, Math.min(0.42, 2 * Math.acos(Math.max(-1, 1 - errore / Math.max(r, errore))))), n = Math.max(2, Math.ceil(Math.abs(amp) / passo)), s = amp > 0 ? 1 : -1;
      for (var i = 0; i <= n; i++) { var a = a0 + amp * i / n; metti(c[0] + r * Math.cos(a), c[1] + r * Math.sin(a), -Math.sin(a) * s, Math.cos(a) * s, i === 0 ? 1 : i === n ? 2 : 0); }
    }
    bs.forEach(function (e) {
      if (e.t === 'L') { var dx = e.b[0] - e.a[0], dy = e.b[1] - e.a[1], l = Math.hypot(dx, dy); if (l < 1e-6) return; metti(e.a[0], e.a[1], dx / l, dy / l, 1); metti(e.b[0], e.b[1], dx / l, dy / l, 2); }
      else if (e.t === 'C') arco(e.c, e.r, 0, (e.cw ? -2 : 2) * PI);
      else { var a0 = Math.atan2(e.p0[1] - e.c[1], e.p0[0] - e.c[0]), a1 = Math.atan2(e.p1[1] - e.c[1], e.p1[0] - e.c[0]), am = e.ccw ? a1 - a0 : a0 - a1; while (am <= 1e-9) am += 2 * PI; arco(e.c, e.r, a0, e.ccw ? am : -am); }
    });
    return P;
  }
  /* ingombro esatto: gli archi contano per il punto piu' sporgente vero, non per i lati con cui si disegnano */
  function estremi(bs) {
    var P = []; bs.forEach(function (e) {
      if (e.t === 'L') { P.push(e.a, e.b); return; } if (e.t !== 'C') P.push(e.p0, e.p1);
      var a0 = e.t === 'C' ? 0 : Math.atan2(e.p0[1] - e.c[1], e.p0[0] - e.c[0]), a1 = e.t === 'C' ? 0 : Math.atan2(e.p1[1] - e.c[1], e.p1[0] - e.c[0]);
      for (var k = 0; k < 4; k++) { var g = k * PI / 2, am, d; if (e.t !== 'C') { am = e.ccw ? a1 - a0 : a0 - a1; while (am <= 1e-9) am += 2 * PI; d = e.ccw ? g - a0 : a0 - g; while (d < 0) d += 2 * PI; while (d >= 2 * PI) d -= 2 * PI; if (d > am) continue; } P.push([e.c[0] + e.r * [1, 0, -1, 0][k], e.c[1] + e.r * [0, 1, 0, -1][k]]); }
    }); return P;
  }
  function areaDi(P) { var s = 0; for (var i = 0; i < P.length; i++) { var a = P[i], b = P[(i + 1) % P.length]; s += a[0] * b[1] - b[0] * a[1]; } return s / 2; }

  /* ---- solido -> una geometria sola per il metallo e una per gli spigoli ---- */
  function pezzo(T, S, gruppo, m) {
    var pos = [], nor = [], tan = [], uv = [], info = [], ind = [], lin = [], giunte = [], dim = 1;
    function vert(p, n, t, a, b, tipo, ao) { pos.push(p[0], p[1], p[2]); nor.push(n[0], n[1], n[2]); tan.push(t[0], t[1], t[2]); uv.push(a, b); info.push(tipo, ao); return pos.length / 3 - 1; }
    /* misura del pezzo: decide quanti lati servono agli archi (scarto sotto mezzo pixel) */
    var lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9]; function segna(p) { for (var k = 0; k < 3; k++) { if (p[k] < lo[k]) lo[k] = p[k]; if (p[k] > hi[k]) hi[k] = p[k]; } }
    (S.maglie || []).forEach(function (M) { M.V.forEach(segna); });
    (S.prismi || []).forEach(function (Q) { estremi(Q.anelli[0]).forEach(function (p) { [0, Q.h].forEach(function (z) { segna(base(Q, p[0], p[1], z)); }); }); });
    dim = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1;
    var errore = dim / (m.livello === 'leggero' ? 2600 : 5200);
    function base(Q, x, y, z) { return [Q.O[0] + Q.X[0] * x + Q.Y[0] * y + Q.Z[0] * z, Q.O[1] + Q.X[1] * x + Q.Y[1] * y + Q.Z[1] * z, Q.O[2] + Q.X[2] * x + Q.Y[2] * y + Q.Z[2] * z]; }
    function gira(Q, x, y) { return [Q.X[0] * x + Q.Y[0] * y, Q.X[1] * x + Q.Y[1] * y, Q.X[2] * x + Q.Y[2] * y]; }
    var nF = S.piegato && S.falde ? S.falde : (S.prismi || []).length;
    /* le righe dove la piega tocca la falda non sono spigoli veri: non si disegnano */
    (S.prismi || []).slice(nF).forEach(function (Q) { Q.anelli[0].forEach(function (e) { if (e.t === 'L') [e.a, e.b].forEach(function (p) { giunte.push([base(Q, p[0], p[1], 0), base(Q, p[0], p[1], Q.h)]); }); }); });
    function suGiunta(a, b) {
      return giunte.some(function (g) { var d = [g[1][0] - g[0][0], g[1][1] - g[0][1], g[1][2] - g[0][2]], l2 = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; if (l2 < 1e-9) return false;
        return [a, b].every(function (p) { var k = ((p[0] - g[0][0]) * d[0] + (p[1] - g[0][1]) * d[1] + (p[2] - g[0][2]) * d[2]) / l2; if (k < -0.02 || k > 1.02) return false; return Math.hypot(p[0] - g[0][0] - d[0] * k, p[1] - g[0][1] - d[1] * k, p[2] - g[0][2] - d[2] * k) < 0.05; }); });
    }
    function filo(a, b) { if (giunte.length && suGiunta(a, b)) return; lin.push(a[0], a[1], a[2], b[0], b[1], b[2]); }

    var pieghe = [];
    (S.prismi || []).forEach(function (Q, iq) {
      if (iq > nF) pieghe[pieghe.length - 1][1] = pos.length / 3; if (iq >= nF) pieghe.push([pos.length / 3, 0, Q.Z]);
      var piega = iq >= nF, anelli = Q.anelli.map(function (bs) { return anello(bs, errore); }).filter(function (P) { return P.length > 2; }); if (!anelli.length) return;
      var X = Q.X, Y = Q.Y, Z = Q.Z, dritto = (X[1] * Y[2] - X[2] * Y[1]) * Z[0] + (X[2] * Y[0] - X[0] * Y[2]) * Z[1] + (X[0] * Y[1] - X[1] * Y[0]) * Z[2] > 0;
      function tri(a, b, c) { if (dritto) ind.push(a, b, c); else ind.push(a, c, b); }
      var tipoP = piega ? 1 : 0, tipoL = piega ? 0 : 1, giu = [-Z[0], -Z[1], -Z[2]];
      /* le due facce */
      var giri = anelli.map(function (P) { var r = []; P.forEach(function (p) { var u = r[r.length - 1]; if (!u || Math.hypot(u.x - p[0], u.y - p[1]) > 1e-6) r.push(new T.Vector2(p[0], p[1])); }); if (r.length > 1 && r[0].distanceTo(r[r.length - 1]) < 1e-6) r.pop(); return r; });
      giri.forEach(function (r, i) { if (T.ShapeUtils.isClockWise(r) === (i === 0)) r.reverse(); });
      var tutti = [].concat.apply([], giri), tr = T.ShapeUtils.triangulateShape(giri[0], giri.slice(1)), su0 = pos.length / 3;
      tutti.forEach(function (p) { vert(base(Q, p.x, p.y, Q.h), Z, X, p.x, piega ? 0.5 : p.y, tipoP, 1); });
      var gi0 = pos.length / 3; tutti.forEach(function (p) { vert(base(Q, p.x, p.y, 0), giu, X, p.x, piega ? 0.5 : p.y, tipoP, 1); });
      tr.forEach(function (t) { var a = tutti[t[0]], b = tutti[t[1]], c = tutti[t[2]], s = (b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y); if (s < 0) t = [t[0], t[2], t[1]]; tri(su0 + t[0], su0 + t[1], su0 + t[2]); tri(gi0 + t[0], gi0 + t[2], gi0 + t[1]); });
      /* le pareti: bordo del taglio (o pelle della piega) */
      anelli.forEach(function (P, ia) {
        var verso = (areaDi(P) > 0 ? 1 : -1) * (ia === 0 ? 1 : -1), lung = 0, i, larg = 1e9, ao0 = 1, ao1 = 1;
        if (ia > 0) { var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; P.forEach(function (p) { x0 = Math.min(x0, p[0]); x1 = Math.max(x1, p[0]); y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }); larg = Math.min(x1 - x0, y1 - y0); ao1 = 1 / (1 + 0.35 * Q.h / larg); ao0 = 0.75 / (1 + 0.9 * Q.h / larg); }
        var prec = -1, primo = null, precP = null;
        for (i = 0; i < P.length; i++) {
          var p = P[i], q = P[(i + 1) % P.length], n = gira(Q, p[3] * verso, -p[2] * verso), t = gira(Q, p[2], p[3]), a = base(Q, p[0], p[1], 0), b = base(Q, p[0], p[1], Q.h);
          var va = vert(a, n, piega ? Z : t, piega ? 0 : lung, piega ? lung : 0, tipoL, ao0), vb = vert(b, n, piega ? Z : t, piega ? Q.h : lung, piega ? lung : 1, tipoL, ao1);
          if (p[4] !== 1 && prec >= 0) {   /* chiude la striscia con il punto prima */
            if (verso > 0) { tri(prec, va, vb); tri(prec, vb, prec + 1); } else { tri(prec, vb, va); tri(prec, prec + 1, vb); }
            if (!piega || p[4] === 0 || P.length > 4) { filo(precP[0], a); filo(precP[1], b); }
          }
          /* spigolo verticale solo dove il contorno fa davvero un angolo */
          if (p[4] === 2) { if (Math.abs(p[2] * q[2] + p[3] * q[3]) < 0.92 || p[2] * q[2] + p[3] * q[3] < 0) filo(a, b); }
          lung += Math.hypot(q[0] - p[0], q[1] - p[1]); prec = va; precP = [a, b]; if (!primo) primo = [a, b];
        }
      });
    });

    var nPieghe = pos.length / 3;

    /* sviluppi gia' chiusi (coni, tubi, tramogge): rete di facce. Facce vicine quasi in piano = superficie liscia */
    (S.maglie || []).forEach(function (M) {
      var F = M.F, V = M.V, N = [], per = {}, lati = {}, i;
      F.forEach(function (f, k) { var n = [0, 0, 0]; for (i = 0; i < f.length; i++) { var a = V[f[i]], b = V[f[(i + 1) % f.length]]; n[0] += (a[1] - b[1]) * (a[2] + b[2]); n[1] += (a[2] - b[2]) * (a[0] + b[0]); n[2] += (a[0] - b[0]) * (a[1] + b[1]); (per[f[i]] = per[f[i]] || []).push(k); var x = f[i], y = f[(i + 1) % f.length], c = x < y ? x + '_' + y : y + '_' + x; (lati[c] = lati[c] || []).push(k); } var l = Math.hypot(n[0], n[1], n[2]) || 1; N.push([n[0] / l, n[1] / l, n[2] / l]); });
      function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
      function vivo(x, y) { var L = lati[x < y ? x + '_' + y : y + '_' + x]; return L.length < 2 || dot(N[L[0]], N[L[1]]) < 0.82; }
      F.forEach(function (f, k) {
        var n = N[k], t = Math.abs(n[2]) > 0.9 ? [1, 0, 0] : [0, 0, 1], d = dot(t, n); t = [t[0] - n[0] * d, t[1] - n[1] * d, t[2] - n[2] * d]; d = Math.hypot(t[0], t[1], t[2]) || 1; t = [t[0] / d, t[1] / d, t[2] / d];
        var w = [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]];
        var bordo = f.length === 4 && ((vivo(f[0], f[1]) && vivo(f[2], f[3])) || (vivo(f[1], f[2]) && vivo(f[3], f[0])));
        if (bordo) { var l0 = vivo(f[0], f[1]) && vivo(f[2], f[3]) ? Math.hypot(V[f[1]][0] - V[f[2]][0], V[f[1]][1] - V[f[2]][1], V[f[1]][2] - V[f[2]][2]) : Math.hypot(V[f[0]][0] - V[f[1]][0], V[f[0]][1] - V[f[1]][1], V[f[0]][2] - V[f[1]][2]); bordo = l0 < dim * 0.06; }
        var id = f.map(function (j) { var s = [0, 0, 0]; per[j].forEach(function (z) { if (dot(N[z], n) > 0.82) { s[0] += N[z][0]; s[1] += N[z][1]; s[2] += N[z][2]; } }); var l = Math.hypot(s[0], s[1], s[2]) || 1; return vert(V[j], [s[0] / l, s[1] / l, s[2] / l], t, dot(V[j], t), bordo ? 0.6 : dot(V[j], w), bordo ? 1 : 0, 1); });
        for (i = 1; i + 1 < id.length; i++) ind.push(id[0], id[i], id[i + 1]);
      });
      Object.keys(lati).forEach(function (c) { var x = c.split('_'); if (vivo(+x[0], +x[1])) filo(V[+x[0]], V[+x[1]]); });
    });

    if (pieghe.length) pieghe[pieghe.length - 1][1] = nPieghe; stendi(m, pos, nor, tan, uv, info, ind, lo, hi, pieghe);
    var g = new T.BufferGeometry();
    g.setAttribute('position', new T.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new T.Float32BufferAttribute(nor, 3)); g.setAttribute('tangente', new T.Float32BufferAttribute(tan, 3));
    g.setAttribute('uv', new T.Float32BufferAttribute(uv, 2)); g.setAttribute('info', new T.Float32BufferAttribute(info, 2)); g.setIndex(ind);
    gruppo.add(new T.Mesh(g, m.mat));
    var gl = new T.BufferGeometry(); gl.setAttribute('position', new T.Float32BufferAttribute(lin, 3)); gruppo.add(new T.LineSegments(gl, m.lin));
    m.mat.uniforms.terra.value.set(lo[2], Math.max(1, (hi[2] - lo[2]) * 0.9)); grana(m, dim); m.mat.side = (S.maglie || []).length ? T.DoubleSide : T.FrontSide;
    m.vista.v3dBox = { lo: lo, hi: hi, dim: dim }; m.vista.v3dS = S; ombra(T, m.vista);
    return { triangoli: ind.length / 3 };
  }

  /* solo aspetto: la satinatura resta fine sui pezzi piccoli e quasi sparisce sui fogli grandi, come dal vero */
  function grana(m, dim) { var M = metallo(m.nome); m.mat.uniforms.mmFaccia.value = M.trama === 'satinato' ? Math.max(14, Math.min(280, dim * 0.24)) : M.mm; }

  /* ---- una grana sola per tutto il pezzo: le righe sono fette parallele del pezzo intero, quindi passano nella piega e da una faccia
          all'altra senza spezzarsi e con la stessa misura. K = l'asse che sta dentro a piu' facce possibile.
          pieghe = [primo vertice, ultimo, asse]: se la piega e' di traverso a K le righe le corrono lungo ---- */
  function stendi(m, pos, nor, tan, uv, info, ind, lo, hi, pieghe) {
    var tr = metallo(m.nome).trama; if (tr !== 'satinato' && tr !== 'opaco') return;
    var som = [0, 0, 0], tot = 0, n = ind.length / 3, FN = new Float32Array(n * 3), i, j, k, allunga = tr === 'satinato' ? 1 / 3 : 1;
    for (i = 0; i < n; i++) {
      var a = ind[i * 3] * 3, b = ind[i * 3 + 1] * 3, c = ind[i * 3 + 2] * 3, ux = pos[b] - pos[a], uy = pos[b + 1] - pos[a + 1], uz = pos[b + 2] - pos[a + 2], wx = pos[c] - pos[a], wy = pos[c + 1] - pos[a + 1], wz = pos[c + 2] - pos[a + 2], q = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx], l = Math.hypot(q[0], q[1], q[2]) || 1e-9;
      for (k = 0; k < 3; k++) { FN[i * 3 + k] = q[k] / l; if (info[a / 3 * 2] < 0.5) som[k] += q[k] * q[k] / l; } if (info[a / 3 * 2] < 0.5) tot += l;
    }
    function scegli(assi) { var min = Math.min.apply(null, assi.map(function (x) { return som[x]; })); return assi.filter(function (x) { return som[x] <= min + tot * 0.05; }).sort(function (x, y) { return hi[x] - lo[x] - hi[y] + lo[y] || y - x; })[0]; }
    var K = scegli([0, 1, 2]), K2 = scegli([0, 1, 2].filter(function (x) { return x !== K; })), K3 = 3 - K - K2;
    function metti(v, traverso) {
      var o = v * 3, A = traverso ? K2 : K, N = [nor[o], nor[o + 1], nor[o + 2]], e = [0, 0, 0]; e[A] = 1;
      var t = [e[1] * N[2] - e[2] * N[1], e[2] * N[0] - e[0] * N[2], e[0] * N[1] - e[1] * N[0]], d = Math.hypot(t[0], t[1], t[2]) || 1;
      tan[o] = t[0] / d; tan[o + 1] = t[1] / d; tan[o + 2] = t[2] / d; uv[v * 2] = (traverso ? pos[o + K3] : pos[o + K3] + pos[o + K2] * 0.6) * allunga; uv[v * 2 + 1] = pos[o + A];
    }
    var fatti = new Uint8Array(pos.length / 3);
    (pieghe || []).forEach(function (P) { for (var v = P[0]; v < P[1]; v++) { fatti[v] = 1; if (info[v * 2] > 0.5) continue; if (Math.abs(P[2][K]) > 0.3) metti(v, false); else uv[v * 2] = (pos[v * 3] * P[2][0] + pos[v * 3 + 1] * P[2][1] + pos[v * 3 + 2] * P[2][2]) * allunga; } });
    for (i = 0; i < n; i++) for (j = 0; j < 3; j++) { k = ind[i * 3 + j]; if (fatti[k] || info[k * 2] > 0.5) continue; fatti[k] = 1; metti(k, Math.abs(FN[i * 3 + K]) > 0.82); }
  }

  /* ---- modelli arrivati da fuori (STL, STEP): solo triangoli, senza dire cosa e' faccia e cosa e' taglio.
          Se il pezzo e' una lamiera piana si riconosce il verso dello spessore e il bordo prende il colore del taglio ---- */
  function rete(T, tri, gruppo, m) {
    var n3 = tri.length / 9 | 0, lo = [1e9, 1e9, 1e9], hi = [-1e9, -1e9, -1e9], i, j, k; for (i = 0; i < n3 * 9; i++) { k = i % 3; if (tri[i] < lo[k]) lo[k] = tri[i]; if (tri[i] > hi[k]) hi[k] = tri[i]; }
    var dim = Math.hypot(hi[0] - lo[0], hi[1] - lo[1], hi[2] - lo[2]) || 1, passo = dim / 2e5, liscia = n3 <= 60000, FN = new Float32Array(n3 * 3), somma = [0, 0, 0], V = new Map(), chiavi = [], lin = [];
    for (i = 0; i < n3; i++) {
      var o = i * 9, ux = tri[o + 3] - tri[o], uy = tri[o + 4] - tri[o + 1], uz = tri[o + 5] - tri[o + 2], wx = tri[o + 6] - tri[o], wy = tri[o + 7] - tri[o + 1], wz = tri[o + 8] - tri[o + 2], a = uy * wz - uz * wy, b = uz * wx - ux * wz, c = ux * wy - uy * wx, l = Math.hypot(a, b, c);
      somma[0] += Math.abs(a); somma[1] += Math.abs(b); somma[2] += Math.abs(c); l = l || 1; FN[i * 3] = a / l; FN[i * 3 + 1] = b / l; FN[i * 3 + 2] = c / l;
      if (liscia) for (j = 0; j < 3; j++) { var ch = Math.round((tri[o + j * 3] - lo[0]) / passo) + '_' + Math.round((tri[o + j * 3 + 1] - lo[1]) / passo) + '_' + Math.round((tri[o + j * 3 + 2] - lo[2]) / passo), q = V.get(ch); if (!q) V.set(ch, q = { n: V.size, f: [] }); q.f.push(i); chiavi.push(q); }
    }
    var asse = somma[0] > somma[1] && somma[0] > somma[2] ? 0 : somma[1] > somma[2] ? 1 : 2, piana = hi[asse] - lo[asse] < dim * 0.15;
    function vicine(x, y) { return FN[x * 3] * FN[y * 3] + FN[x * 3 + 1] * FN[y * 3 + 1] + FN[x * 3 + 2] * FN[y * 3 + 2]; }
    var pos = new Float32Array(n3 * 9), nor = new Float32Array(n3 * 9), tan = new Float32Array(n3 * 9), uv = new Float32Array(n3 * 6), info = new Float32Array(n3 * 6), ind = new Uint32Array(n3 * 3), lati = new Map();
    for (i = 0; i < n3; i++) {
      var N = [FN[i * 3], FN[i * 3 + 1], FN[i * 3 + 2]], tag = piana && Math.abs(N[asse]) < 0.3 ? 1 : 0, t = [0, 0, 0]; t[tag ? asse : asse === 0 ? 1 : 0] = 1; if (Math.abs(t[0] * N[0] + t[1] * N[1] + t[2] * N[2]) > 0.9) t = [0, 0, 1]; if (Math.abs(N[2]) > 0.9 && t[2]) t = [1, 0, 0];
      if (tag) t = [N[1] * t[2] - N[2] * t[1], N[2] * t[0] - N[0] * t[2], N[0] * t[1] - N[1] * t[0]]; else { var d = t[0] * N[0] + t[1] * N[1] + t[2] * N[2]; t = [t[0] - N[0] * d, t[1] - N[1] * d, t[2] - N[2] * d]; } d = Math.hypot(t[0], t[1], t[2]) || 1; t = [t[0] / d, t[1] / d, t[2] / d];
      var w = [N[1] * t[2] - N[2] * t[1], N[2] * t[0] - N[0] * t[2], N[0] * t[1] - N[1] * t[0]];
      for (j = 0; j < 3; j++) {
        k = i * 3 + j; var p = [tri[k * 3], tri[k * 3 + 1], tri[k * 3 + 2]], s = N; ind[k] = k;
        if (liscia) { s = [0, 0, 0]; chiavi[k].f.forEach(function (z) { if (vicine(z, i) > 0.82) { s[0] += FN[z * 3]; s[1] += FN[z * 3 + 1]; s[2] += FN[z * 3 + 2]; } }); var ln = Math.hypot(s[0], s[1], s[2]) || 1; s = [s[0] / ln, s[1] / ln, s[2] / ln];
          var x = chiavi[k].n, y = chiavi[i * 3 + (j + 1) % 3].n, cl = x < y ? x * 1e6 + y : y * 1e6 + x, L = lati.get(cl); if (!L) lati.set(cl, L = [k, i * 3 + (j + 1) % 3, i]); else L.push(i); }
        pos.set(p, k * 3); nor.set(s, k * 3); tan.set(t, k * 3); uv[k * 2] = p[0] * t[0] + p[1] * t[1] + p[2] * t[2]; uv[k * 2 + 1] = tag ? (p[asse] - lo[asse]) / Math.max(1e-6, hi[asse] - lo[asse]) : p[0] * w[0] + p[1] * w[1] + p[2] * w[2]; info[k * 2] = tag; info[k * 2 + 1] = 1;
      }
    }
    lati.forEach(function (L) { if (L.length !== 4 || vicine(L[2], L[3]) < 0.82) [L[0], L[1]].forEach(function (z) { lin.push(tri[z * 3], tri[z * 3 + 1], tri[z * 3 + 2]); }); });
    if (liscia && !piana) bordi();
    /* nei pezzi piegati il bordo e' una striscia larga quanto lo spessore: spessore = 2 x volume / superficie */
    function bordi() {
      var su = new Int32Array(n3), V6 = 0, A = 0, R = new Map(), z; for (z = 0; z < n3; z++) su[z] = z; function capo(x) { while (su[x] !== x) x = su[x] = su[su[x]]; return x; }
      lati.forEach(function (L) { if (L.length === 4 && vicine(L[2], L[3]) >= 0.82) su[capo(L[2])] = capo(L[3]); });
      function di(x) { x = capo(x); var r = R.get(x); if (!r) R.set(x, r = { a: 0, p: 0, l: 0, d: [1, 0, 0] }); return r; }
      for (z = 0; z < n3; z++) { var o = z * 9, ax = tri[o], ay = tri[o + 1], az = tri[o + 2], ux = tri[o + 3] - ax, uy = tri[o + 4] - ay, uz = tri[o + 5] - az, wx = tri[o + 6] - ax, wy = tri[o + 7] - ay, wz = tri[o + 8] - az, c = [uy * wz - uz * wy, uz * wx - ux * wz, ux * wy - uy * wx], ar = Math.hypot(c[0], c[1], c[2]) / 2; A += ar; V6 += (ax - lo[0]) * c[0] + (ay - lo[1]) * c[1] + (az - lo[2]) * c[2]; di(z).a += ar; }
      var sp = Math.abs(V6) / 3 / A; if (!(sp > 0) || sp > Math.sqrt(A) * 0.12) return;   /* non e' una lamiera */
      lati.forEach(function (L) { if (L.length === 4 && vicine(L[2], L[3]) >= 0.82) return; var d = [0, 1, 2].map(function (q) { return tri[L[1] * 3 + q] - tri[L[0] * 3 + q]; }), l = Math.hypot(d[0], d[1], d[2]); L.slice(2).forEach(function (q) { var r = di(q); r.p += l; if (l > r.l) { r.l = l; r.d = [d[0] / l, d[1] / l, d[2] / l]; } }); });
      for (z = 0; z < n3; z++) { var r = di(z); if (!r.p || 2 * r.a / r.p > sp * 1.6) continue; for (var q = z * 3; q < z * 3 + 3; q++) { info[q * 2] = 1; tan.set(r.d, q * 3); uv[q * 2] = pos[q * 3] * r.d[0] + pos[q * 3 + 1] * r.d[1] + pos[q * 3 + 2] * r.d[2]; uv[q * 2 + 1] = 0.5; } }
    }
    stendi(m, pos, nor, tan, uv, info, ind, lo, hi);
    var g = new T.BufferGeometry(); g.setAttribute('position', new T.BufferAttribute(pos, 3)); g.setAttribute('normal', new T.BufferAttribute(nor, 3)); g.setAttribute('tangente', new T.BufferAttribute(tan, 3)); g.setAttribute('uv', new T.BufferAttribute(uv, 2)); g.setAttribute('info', new T.BufferAttribute(info, 2)); g.setIndex(new T.BufferAttribute(ind, 1));
    gruppo.add(new T.Mesh(g, m.mat)); if (lin.length) { var gl = new T.BufferGeometry(); gl.setAttribute('position', new T.Float32BufferAttribute(lin, 3)); gruppo.add(new T.LineSegments(gl, m.lin)); }
    m.mat.uniforms.terra.value.set(lo[2], Math.max(1, (hi[2] - lo[2]) * 0.9)); grana(m, dim); m.mat.side = T.DoubleSide; m.vista.v3dBox = { lo: lo, hi: hi, dim: dim }; ombra(T, m.vista); return { triangoli: n3 };
  }

  /* ---- ombra a terra: la sagoma vera (fori compresi) sfocata dal processore, una volta per pezzo ---- */
  function sfoca(a, N, r) {
    var b = new Float32Array(N * N), giro, i, j, s; r = Math.max(1, Math.round(r));
    for (giro = 0; giro < 3; giro++) {
      for (j = 0; j < N; j++) { s = 0; for (i = -r; i <= r; i++) s += i >= 0 ? a[j * N + i] : 0; for (i = 0; i < N; i++) { b[j * N + i] = s / (2 * r + 1); s += (i + r + 1 < N ? a[j * N + i + r + 1] : 0) - (i - r >= 0 ? a[j * N + i - r] : 0); } }
      for (i = 0; i < N; i++) { s = 0; for (j = -r; j <= r; j++) s += j >= 0 ? b[j * N + i] : 0; for (j = 0; j < N; j++) { a[j * N + i] = s / (2 * r + 1); s += (j + r + 1 < N ? b[(j + r + 1) * N + i] : 0) - (j - r >= 0 ? b[(j - r) * N + i] : 0); } }
    }
    return a;
  }
  function ombra(T, v) {
    var R = v.v3d, B = v.v3dBox, mesh = v.gruppo && v.gruppo.children[0]; if (!R || !B || !mesh || !v.scena) return;
    if (R.ombra) { v.scena.remove(R.ombra); R.ombra.geometry.dispose(); R.ombra.material.map.dispose(); R.ombra.material.dispose(); R.ombra = null; }
    var N = 256, alt = B.hi[2] - B.lo[2], lato = Math.max(B.hi[0] - B.lo[0], B.hi[1] - B.lo[1]) * 1.5 + alt * 1.2, cx = (B.lo[0] + B.hi[0]) / 2, cy = (B.lo[1] + B.hi[1]) / 2, s = N / lato;
    var p = mesh.geometry.getAttribute('position'), ix = mesh.geometry.getIndex().array, soglia = B.lo[2] + Math.max(alt * 0.12, B.dim * 0.004);
    function sagoma(basso, sx, sy) {
      var c = document.createElement('canvas'); c.width = c.height = N; var g = c.getContext('2d', { willReadFrequently: true }), messi = 0; g.beginPath();
      for (var i = 0; i < ix.length; i += 3) {
        var a = ix[i], b = ix[i + 1], d = ix[i + 2]; if (basso && Math.min(p.getZ(a), p.getZ(b), p.getZ(d)) > soglia) continue;
        var X = [a, b, d].map(function (k) { var z = p.getZ(k) - B.lo[2]; return [(p.getX(k) + z * sx - cx) * s + N / 2, (p.getY(k) + z * sy - cy) * s + N / 2]; }), ar = (X[1][0] - X[0][0]) * (X[2][1] - X[0][1]) - (X[2][0] - X[0][0]) * (X[1][1] - X[0][1]); if (Math.abs(ar) < 1e-4) continue;
        if (ar < 0) X.reverse(); g.moveTo(X[0][0], X[0][1]); g.lineTo(X[1][0], X[1][1]); g.lineTo(X[2][0], X[2][1]); g.closePath();
        if (++messi % 200 === 0) { g.fill('nonzero'); g.beginPath(); }   /* a blocchi: un percorso solo con migliaia di triangoli blocca il computer per secondi */
      }
      g.fill('nonzero'); var o = g.getImageData(0, 0, N, N).data, f = new Float32Array(N * N); for (i = 0; i < f.length; i++) f[i] = o[i * 4 + 3] / 255; return f;
    }
    /* la luce principale viene da davanti a sinistra: l'ombra cade dietro a destra */
    var vicina = sfoca(sagoma(true, 0, 0), N, N * 0.006 + alt * s * 0.10), larga = sfoca(sagoma(false, 0.22, 0.42), N, N * 0.026 + alt * s * 0.16);
    var d = new Uint8Array(N * N * 4), i; for (i = 0; i < N * N; i++) { d[i * 4] = 18; d[i * 4 + 1] = 21; d[i * 4 + 2] = 25; d[i * 4 + 3] = Math.min(255, (1 - (1 - vicina[i] * 0.42) * (1 - larga[i] * 0.34)) * 255); }
    var t = new T.DataTexture(d, N, N, T.RGBAFormat, T.UnsignedByteType); t.magFilter = t.minFilter = T.LinearFilter; t.needsUpdate = true;
    var pl = new T.Mesh(new T.PlaneGeometry(lato, lato), new T.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, toneMapped: false }));
    pl.position.set(cx, cy, B.lo[2] - B.dim * 0.0015); pl.renderOrder = -1; pl.name = 'ombra'; R.ombra = pl; v.scena.add(pl);
  }

  /* ---- inquadratura: il pezzo riempie il riquadro, da qualunque lato ---- */
  var PARTENZA = { th: -PI / 2 - 0.52, ph: 0.98 };
  /* «Inclinata» del Disegno rapido: un po' piu' bassa della partenza, cosi' il bordo tagliato si vede bene */
  var INCLINATA = { th: -PI / 2 - 0.55, ph: 1.12 };
  /* da dove si guarda: r = destra dello schermo, u = alto, f = verso chi guarda. rol = quanto e' girata la testa (serve ai prospetti: l'alto del 2D resta in alto) */
  function base(v) {
    if (v.baseMoto) return v.baseMoto;
    var th = v.th, ph = v.ph, f = [Math.sin(ph) * Math.cos(th), Math.sin(ph) * Math.sin(th), Math.cos(ph)], r = [-Math.sin(th), Math.cos(th), 0], u = [f[1] * r[2] - f[2] * r[1], f[2] * r[0] - f[0] * r[2], f[0] * r[1] - f[1] * r[0]], c = Math.cos(v.rol || 0), s = Math.sin(v.rol || 0);
    return !v.rol ? { r: r, u: u, f: f } : { r: r.map(function (x, i) { return x * c + u[i] * s; }), u: u.map(function (x, i) { return x * c - r[i] * s; }), f: f };
  }
  /* mette la camera del Disegno rapido. fov piccolissimo da lontanissimo = senza prospettiva: le misure si vedono vere */
  function camera(v) {
    var b = base(v), a = v.stanza || (v.prospetto ? b : null), M = v.v3d && v.v3d.m, om = v.v3d && v.v3d.ombra;
    /* nei prospetti le lampade girano con chi guarda: retro e lati si vedono chiari come il fronte. Girando a mano restano ferme */
    if (M) { var z = M.mat.uniforms.stanza.value; if (a) z.set(a.r[0], a.r[1], a.r[2], a.u[0], a.u[1], a.u[2], a.f[0], a.f[1], a.f[2]); else z.identity(); }
    if (om) om.visible = !v.prospetto || (v.prospetto === 'fronte' && v.ph < 0.1);
    var c = v.centro, d = v.dist, R = v.raggio; v.cam.position.set(c.x + b.f[0] * d, c.y + b.f[1] * d, c.z + b.f[2] * d); v.cam.up.set(b.u[0], b.u[1], b.u[2]);
    v.cam.near = Math.max(R / 100, d - R * 4); v.cam.far = d + R * 8; v.cam.lookAt(c); v.cam.updateProjectionMatrix();
  }
  /* inquadratura detta in pixel: k = pixel per millimetro, (x, y) = dove sta il centro del pezzo nel riquadro */
  function leggiQuadro(v) { var w = v.box.clientWidth || 600, h = v.box.clientHeight || 400, o = v.cam.view, ty = Math.tan(v.cam.fov * PI / 360); return { k: h / (2 * v.dist * ty), x: w * (0.5 - (o && o.enabled ? o.offsetX / o.fullWidth : 0)), y: h * (0.5 - (o && o.enabled ? o.offsetY / o.fullHeight : 0)), fov: v.cam.fov }; }
  function mettiQuadro(v, q) { var w = v.box.clientWidth || 600, h = v.box.clientHeight || 400; v.cam.fov = q.fov; v.cam.aspect = w / h; v.dist = h / (2 * q.k * Math.tan(q.fov * PI / 360)); v.cam.setViewOffset(w, h, w / 2 - q.x, h / 2 - q.y, w, h); return v.dist; }
  function inquadra(T, v, margine) {
    var B = v.v3dBox; if (!B || !v.cam) return v.dist; var c = v.centro, fs = v.fisso && v.fisso(); if (fs) return mettiQuadro(v, fs);
    var bs = base(v), f = bs.f, r = bs.r, u = bs.u;
    v.cam.fov = v.fov || 26; var ty = Math.tan(v.cam.fov * PI / 360), tx = ty * (v.cam.aspect || 1.5), d = 0, m = typeof margine === 'number' ? margine : 1.16, sp = margine && margine.length ? margine : null, bw = v.box && v.box.clientWidth || 600, bh = v.box && v.box.clientHeight || 400;
    /* spazio lasciato alle quote, in pixel veri: sinistra, sopra, destra, sotto */
    var qx = sp ? 2 * Math.max(0.35, 1 - (sp[0] + sp[2]) / bw) : 2 / m, qy = sp ? 2 * Math.max(0.35, 1 - (sp[1] + sp[3]) / bh) : 2 / m, dx = sp ? (sp[0] - sp[2]) / bw : 0, dy = sp ? (sp[3] - sp[1]) / bh : 0;
    /* si misura sui punti veri del pezzo (un disco riempie il riquadro quanto una piastra); poi si centra sullo schermo, perche' la prospettiva lo sposta in basso */
    var ms = v.gruppo && v.gruppo.children[0], at = ms && ms.geometry && ms.geometry.getAttribute('position'), P = [], i, k;
    if (at && at.count) { k = Math.max(1, Math.floor(at.count / 1500)); for (i = 0; i < at.count; i += k) P.push([at.getX(i) - c.x, at.getY(i) - c.y, at.getZ(i) - c.z]); }
    else for (i = 0; i < 8; i++) P.push([(i & 1 ? B.hi : B.lo)[0] - c.x, (i & 2 ? B.hi : B.lo)[1] - c.y, (i & 4 ? B.hi : B.lo)[2] - c.z]);
    if (v.ingombro || v.q3 && !v.q3.tondo) for (i = 0; i < 8; i++) P.push([(i & 1 ? B.hi : B.lo)[0] - c.x, (i & 2 ? B.hi : B.lo)[1] - c.y, (i & 4 ? B.hi : B.lo)[2] - c.z]);
    if (v.q3 && v.q3.altre) v.q3.altre.forEach(function (k) { [k.a, k.b].forEach(function (p) { P.push([p[0] - c.x, p[1] - c.y, p[2] - c.z]); }); });
    P = P.map(function (p) { return [p[0] * r[0] + p[1] * r[1] + p[2] * r[2], p[0] * u[0] + p[1] * u[1] + p[2] * u[2], p[0] * f[0] + p[1] * f[1] + p[2] * f[2]]; });
    function limiti(dd) { var x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9; P.forEach(function (p) { var z = Math.max(1e-6, dd - p[2]), x = p[0] / z / tx, y = p[1] / z / ty; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }); return [x0, x1, y0, y1]; }
    var vicino = Math.max.apply(null, P.map(function (p) { return p[2]; })) + B.dim * 0.02, a0 = vicino, a1 = B.dim * 40 * Math.max(1, 0.23 / ty), L;
    for (i = 0; i < (v.fov ? 40 : 26); i++) { d = (a0 + a1) / 2; L = limiti(d); if (Math.max((L[1] - L[0]) / qx, (L[3] - L[2]) / qy) > 1) a0 = d; else a1 = d; }
    d = a1; L = limiti(d); var W = 1000 * (v.cam.aspect || 1.5);
    v.cam.setViewOffset(W, 1000, ((L[0] + L[1]) / 4 - dx / 2) * W, -((L[2] + L[3]) / 4 - dy / 2) * 1000, W, 1000);
    v.dist = d; return d;
  }

  /* ---- livelli ---- */
  /* si parte SEMPRE dal leggero. Il pieno si accende solo se una prova vera su questo computer lo regge (valuta), e il risultato resta in memoria */
  var K = 'officina_3d_prova', provato = false;
  function leggi() { try { return JSON.parse(radice.localStorage.getItem(K) || '{}'); } catch (e) { return {}; } }
  function scrivi(o) { try { radice.localStorage.setItem(K, JSON.stringify(o)); } catch (e) {} }
  function scelta() { return radice.document.documentElement.getAttribute('data-leggera') === 'on'; }
  function livello(o) { o = o || {}; if (o.webgl === false) return '2d'; return !o.leggera && leggi().pieno === true ? 'pieno' : 'leggero'; }
  function risoluzione(v, w, h, liv) { var r = liv === 'leggero' ? 1 : Math.min(2, radice.devicePixelRatio || 1), tetto = liv === 'leggero' ? 1.5e6 : 5e6; return w * h * r * r > tetto ? Math.sqrt(tetto / (w * h)) : r; }
  /* pixel mentre si gira: nei riquadri grandi se ne disegnano meno, da fermi si torna nitidi */
  function risoluzioneGiro(w, h, liv, r) { var g = Math.max(0.55, Math.sqrt((liv === 'leggero' ? 2e5 : 1.2e6) / (w * h))); return g < r * 0.9 ? g : r; }
  /* chi gira o ingrandisce chiama questa al posto del disegno: alla fine del movimento parte UN disegno nitido, poi piu' niente */
  function muovi(v, disegna) {
    v.v3dGira = true; clearTimeout(v.v3dFine);
    v.v3dFine = setTimeout(function () { v.v3dGira = false; v.v3dPrec = 0; if (v.v3dBasso) disegna(); }, 130);
    disegna();
  }
  /* da chiamare subito prima di ogni ren.render: mette la risoluzione giusta e tiene d'occhio il ritmo */
  function prepara(v) {
    if (!v || !v.ren || !v.T || !v.v3d) return;
    var z = v.v3dZ || (v.v3dZ = new v.T.Vector2()), liv = v.v3d.livello || 'leggero'; v.ren.getSize(z); if (!z.x || !z.y) return;
    var t = performance.now();
    if (v.v3dGira) { if (v.v3dPrec && t - v.v3dPrec < 400) { if (misuraGiro(v, t - v.v3dPrec) && liv === 'pieno') { cambia(v, 'leggero'); scrivi({ chi: chi(v), pieno: false }); liv = 'leggero'; v.v3dMs = []; } } v.v3dPrec = t; }
    var r = risoluzione(v, z.x, z.y, liv), g = v.v3dGira ? risoluzioneGiro(z.x, z.y, liv, r) : r; v.v3dBasso = g < r;
    if (Math.abs(v.ren.getPixelRatio() - g) > 0.001) v.ren.setPixelRatio(g);
    if (!provato && !scelta() && !v.v3dGira) { provato = true; (radice.requestIdleCallback || function (f) { setTimeout(f, 300); })(function () { valuta(v); }, { timeout: 2000 }); }
  }
  function misuraGiro(v, ms) { var a = v.v3dMs || (v.v3dMs = []); a.push(ms); if (a.length < 12) return false; if (a.length > 24) a.shift(); return a.slice().sort(function (x, y) { return x - y; })[a.length >> 1] > 34; }
  function chi(v) { var g = v.ren.getContext(), e = g.getExtension('WEBGL_debug_renderer_info'), z = v.v3dZ; return (e ? g.getParameter(e.UNMASKED_RENDERER_WEBGL) : '') + '|' + (radice.devicePixelRatio || 1); }
  /* stesso pezzo, altro livello: cambia solo il materiale */
  function cambia(v, liv) {
    var R = v.v3d, a = R.m; if (!a || R.livello === liv) return; var terra = a.mat.uniforms.terra.value.clone(), mm = a.mat.uniforms.mmFaccia.value, lato = a.mat.side, vecchi = [a.mat, a.lin], m = materiali(v.T, v, R.nome, liv);
    m.mat.uniforms.terra.value.copy(terra); m.mat.uniforms.mmFaccia.value = mm; m.mat.side = lato; v.mats = m;
    v.gruppo.children.forEach(function (o) { if (o.material === vecchi[0]) o.material = m.mat; else if (o.material === vecchi[1]) o.material = m.lin; }); v.box.setAttribute('data-v3', liv);
  }
  /* tempo vero di un fotogramma: leggere un punto costringe la scheda video a finire. Ci si ferma appena e' chiaro che non ce la fa */
  function cronometra(v, basta) {
    var g = v.ren.getContext(), px = new Uint8Array(4), a = [], i, t; for (i = 0; i < 6; i++) { t = performance.now(); v.ren.render(v.scena, v.cam); g.readPixels(0, 0, 1, 1, g.RGBA, g.UNSIGNED_BYTE, px); if (i) a.push(performance.now() - t); if (i && a[a.length - 1] > basta * 3) break; }
    return a.sort(function (x, y) { return x - y; })[a.length >> 1];
  }
  function valuta(v) {
    if (!v.v3d || !v.v3d.m || !v.ren || v.vivo === false || v.v3dGira || (v.modo && v.modo !== '3d') || !v.gruppo.children.length || scelta()) { provato = false; return null; }
    var io = chi(v), m = leggi(), E = { chi: io, pieno: false }; if (m.chi === io && m.pieno !== undefined) return m;   /* gia' provato su questo computer */
    if (v.v3d.livello === 'pieno') cambia(v, 'leggero'); prepara(v); E.leggero = +cronometra(v, 5).toFixed(1);
    if (E.leggero <= 5) { cambia(v, 'pieno'); prepara(v); E.provaPieno = +cronometra(v, 14).toFixed(1); E.pieno = E.provaPieno <= 14; if (!E.pieno) { cambia(v, 'leggero'); prepara(v); } }
    v.ren.render(v.scena, v.cam); scrivi(E); return E;
  }
  function libera(v) {
    if (v) { clearTimeout(v.v3dFine); v.v3dGira = false; }
    var R = v && v.v3d; if (!R) return; Object.keys(R.trame).forEach(function (k) { R.trame[k].dispose(); }); if (R.luci) R.luci.dispose(); if (R.m) { R.m.mat.dispose(); R.m.lin.dispose(); }
    if (R.ombra) { R.ombra.geometry.dispose(); R.ombra.material.map.dispose(); R.ombra.material.dispose(); if (v.scena) v.scena.remove(R.ombra); } v.v3d = null;
  }

  /* ---- quote sopra il 3D: stessi tipi e stessi colori del 2D. Ingombro nero in basso, sui due lati verso chi guarda;
          spessore quotato davvero tra le due facce; fori in verde, con il numero fuori dal pezzo ---- */
  var STILE = '.v3q{position:absolute;inset:0;width:100%;height:100%;pointer-events:none;overflow:visible;font-family:var(--font,Inter,sans-serif);--i:#14181D;--f:#0A7350;--b:#ECEEF0}'
    + '[data-tema="dark"] .v3q,.v3-scuro .v3q{--i:#F2F3F5;--f:#5FD0A3;--b:#3B4147}'
    + '.v3q line,.v3q polyline{fill:none;stroke:var(--i);stroke-width:1.8}.v3q .ri{stroke-width:1;opacity:.5}.v3q polygon{fill:var(--i)}.v3q text{fill:var(--i);font-weight:700;font-size:18px;paint-order:stroke;stroke:var(--b);stroke-width:5px;stroke-linejoin:round}'
    + '.v3q .fo line,.v3q .fo polyline{stroke:var(--f);stroke-width:1.6}.v3q .fo polygon{fill:var(--f)}.v3q .fo text{fill:var(--f);font-weight:600;font-size:16px}'
    + '.v3q .fi line{stroke-width:3}.v3q .no{font-size:14px;font-weight:500;stroke-width:4px}.v3q .de rect{fill:none;stroke:var(--i);stroke-width:1.8}.v3q.v3-tutti text{font-size:15px;font-weight:600}.v3q.v3-tutti .no{font-size:14px;font-weight:500}';
  /* ---- pezzi di disegno usati dai prospetti e da «Tutti». Solo numeri nostri, niente testo scritto dall'utente ---- */
  function nn(x) { return x.toFixed(1); }
  function lin(a, b, c) { return '<line' + (c ? ' class="' + c + '"' : '') + ' x1="' + nn(a[0]) + '" y1="' + nn(a[1]) + '" x2="' + nn(b[0]) + '" y2="' + nn(b[1]) + '"/>'; }
  function pun(p, d, l) { l = l || 10; var m = [-d[1] * l * 0.27, d[0] * l * 0.27], q = [p[0] - d[0] * l, p[1] - d[1] * l]; return '<polygon points="' + nn(p[0]) + ',' + nn(p[1]) + ' ' + nn(q[0] + m[0]) + ',' + nn(q[1] + m[1]) + ' ' + nn(q[0] - m[0]) + ',' + nn(q[1] - m[1]) + '"/>'; }
  function scr(t, x, y, anc, su, cl) { return '<text' + (cl ? ' class="' + cl + '"' : '') + ' x="' + nn(x) + '" y="' + nn(y) + '" text-anchor="' + (anc || 'middle') + '" dominant-baseline="central"' + (su ? ' transform="rotate(-90 ' + nn(x) + ' ' + nn(y) + ')"' : '') + '>' + String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</text>'; }
  /* misura di un riquadro: su = in altezza (a sinistra), se no in larghezza (sotto). Se e' stretta le frecce stanno fuori e il numero di fianco */
  function misura(b, su, t, o) {
    o = o || 24; var a0 = su ? b[1] : b[0], a1 = su ? b[3] : b[2], l = a1 - a0, stretta = l < String(t).length * 9 + 26, v = su ? b[0] - o : b[3] + o, bordo = su ? b[0] : b[3], g = su ? -1 : 1;
    function P(u, z) { return su ? [z, u] : [u, z]; } function D(x) { return su ? [0, x] : [x, 0]; }
    var s = '<g>' + lin(P(a0, bordo + g * 4), P(a0, v + g * 6), 'ri') + lin(P(a1, bordo + g * 4), P(a1, v + g * 6), 'ri');
    if (!stretta) return s + lin(P(a0, v), P(a1, v)) + pun(P(a0, v), D(-1)) + pun(P(a1, v), D(1)) + (su ? scr(t, v - 13, (a0 + a1) / 2, 'middle', true) : scr(t, (a0 + a1) / 2, v + 14)) + '</g>';
    s += lin(P(a0 - 22, v), P(a0, v)) + lin(P(a1 + 22, v), P(a1, v)) + pun(P(a0, v), D(1), 9) + pun(P(a1, v), D(-1), 9) + (l > 4 ? lin(P(a0, v), P(a1, v)) : '');
    return s + (su ? scr(t, v, a0 - 32) : scr(t, a1 + 28, v, 'start')) + '</g>';
  }
  /* lamiera vista di taglio e piu' sottile di 4 pixel: si ripassa in scuro, se no non si vede */
  function filo(b) { var su = b[3] - b[1] > b[2] - b[0], x = (b[0] + b[2]) / 2, y = (b[1] + b[3]) / 2; return '<g class="fi">' + (su ? lin([x, b[1]], [x, b[3]]) : lin([b[0], y], [b[2], y])) + '</g>'; }
  /* misure speciali di cono, tubo, tramoggia e quadro-tondo viste dritte: tutte fuori dal pezzo, ognuna una volta sola.
     pr = dal pezzo allo schermo, b = ingombro sullo schermo, fatte = testi gia' scritti */
  function speciali(altre, pr, b, o, fatte, aSinistra) {
    aSinistra = aSinistra && altre.filter(function (k) { return Math.abs(k.a[2] - k.b[2]) > 1 && k.a[0] === k.b[0] && k.a[1] === k.b[1]; }).length === 1;
    var s = '', latoU = aSinistra ? -1 : 1, dentroU = -1, giri = { '1': 0, '-1': 0 }, piani = { '1': 0, '-1': 0 };
    altre.forEach(function (k) {
      if (fatte[k.testo]) return; var a = k.a, e = k.b, A = pr(a), D = pr(e), l = Math.hypot(A[0] - D[0], A[1] - D[1]);
      if (l < 3 && k.testo.charAt(0) === 'Ø') { var c = [(a[0] + e[0]) / 2, (a[1] + e[1]) / 2], R = Math.hypot(a[0] - c[0], a[1] - c[1]), z = (a[2] + e[2]) / 2; a = [c[0], c[1] - R, z]; e = [c[0], c[1] + R, z]; A = pr(a); D = pr(e); l = Math.hypot(A[0] - D[0], A[1] - D[1]); }
      if (l < 12) return; fatte[k.testo] = 1; var E = pr([a[0] + k.dir[0] * 1000, a[1] + k.dir[1] * 1000, a[2] + k.dir[2] * 1000]), ex = E[0] - pr(a)[0], ey = E[1] - pr(a)[1], g, v, t0, t1, orizz = Math.abs(A[0] - D[0]) >= Math.abs(A[1] - D[1]);
      if (orizz) {
        if (A[0] > D[0]) { t0 = A; A = D; D = t0; }
        if (Math.abs(ey) > 5) { g = ey < 0 ? -1 : 1; if (piani[g] && !piani[-g]) g = -g; v = (g < 0 ? b[1] - o : b[3] + o) + g * 30 * piani[g]++; }
        else if (A[1] > b[3] - 8 || A[1] < b[1] + 8) { g = A[1] > b[3] - 8 ? 1 : -1; v = (g < 0 ? b[1] - o : b[3] + o) + g * 30 * piani[g]++; }
        else { g = dentroU; v = (A[1] + D[1]) / 2 + g * o; dentroU = -dentroU; }
        s += '<g>' + lin([A[0], A[1] + g * 4], [A[0], v + g * 6], 'ri') + lin([D[0], D[1] + g * 4], [D[0], v + g * 6], 'ri') + lin([A[0], v], [D[0], v]) + pun([A[0], v], [-1, 0], Math.min(10, l / 3)) + pun([D[0], v], [1, 0], Math.min(10, l / 3)) + scr(k.testo, (A[0] + D[0]) / 2, v + g * 13) + '</g>';
      } else {
        if (A[1] > D[1]) { t1 = A; A = D; D = t1; }
        g = Math.abs(ex) > 5 && !aSinistra ? (ex < 0 ? -1 : 1) : latoU; if (giri[g] && !giri[-g]) g = -g; v = (g < 0 ? b[0] - o : b[2] + o) + g * 34 * giri[g]++;
        s += '<g>' + lin([A[0] + g * 4, A[1]], [v + g * 6, A[1]], 'ri') + lin([D[0] + g * 4, D[1]], [v + g * 6, D[1]], 'ri') + lin([v, A[1]], [v, D[1]]) + pun([v, A[1]], [0, -1], Math.min(10, l / 3)) + pun([v, D[1]], [0, 1], Math.min(10, l / 3)) + scr(k.testo, v + g * 13, (A[1] + D[1]) / 2, 'middle', true) + '</g>';
      }
    });
    return s;
  }
  /* lamiera cosi' sottile che di lato e' una riga: si mostra a parte un pezzetto di bordo ingrandito, e lo si scrive */
  function dettaglio(x, y, sp, spT, volte, sdraiato) {
    var t = 24, l = 58, bx = sdraiato ? [x + 26, y + 14, x + 26 + l, y + 14 + t] : [x + 40, y + 2, x + 40 + t, y + 2 + l * 0.8], s = '<g class="de"><rect x="' + nn(bx[0]) + '" y="' + nn(bx[1]) + '" width="' + nn(bx[2] - bx[0]) + '" height="' + nn(bx[3] - bx[1]) + '"/>', i, w = bx[2] - bx[0], h = bx[3] - bx[1];
    for (i = 8; i < w + h; i += 9) s += lin([bx[0] + Math.min(i, w), bx[1] + Math.max(0, i - w)], [bx[0] + Math.max(0, i - h), bx[1] + Math.min(i, h)], 'ri');
    var a = sdraiato ? bx[1] : bx[0], b = sdraiato ? bx[3] : bx[2], z = sdraiato ? bx[2] + 14 : bx[1] + h / 2; function P(u) { return sdraiato ? [z, u] : [u, z]; }
    s += sdraiato ? lin([bx[2] + 3, a], [z + 5, a], 'ri') + lin([bx[2] + 3, b], [z + 5, b], 'ri') + lin(P(a), P(b)) + pun(P(a), [0, -1], 8) + pun(P(b), [0, 1], 8) + scr('sp. ' + spT, z + 10, (a + b) / 2, 'start') : lin([a - 20, z], [a, z]) + lin([b + 20, z], [b, z]) + pun([a, z], [1, 0], 8) + pun([b, z], [-1, 0], 8) + scr('sp. ' + spT, b + 26, z, 'start');
    return s + scr('bordo ingrandito ' + (volte < 10 ? volte.toFixed(1).replace('.', ',').replace(',0', '') : Math.round(volte)) + ' volte', x + 172, y + 70, 'end', false, 'no') + '</g>';
  }
  function quote(v, q, visibili) {
    var st = v.strato; if (!st || st.parentNode !== v.box) {
      if (!document.getElementById('v3q-stile')) { var e = document.createElement('style'); e.id = 'v3q-stile'; e.textContent = STILE; document.head.append(e); }
      st = v.strato = document.createElementNS('http://www.w3.org/2000/svg', 'svg'); st.setAttribute('class', 'v3q'); st.setAttribute('aria-hidden', 'true'); st.setAttribute('data-testid', 'pv-quote-strato'); v.box.append(st);
    }
    var B = v.v3dBox, w = v.box.clientWidth, h = v.box.clientHeight; if (visibili === false || !B || !w || !h) { st.innerHTML = ''; return 0; }
    st.setAttribute('viewBox', '0 0 ' + w + ' ' + h); v.cam.updateMatrixWorld(); v.cam.updateProjectionMatrix();
    var tmp = v.centro.clone(), out = [], n = 0, posti = [], lo = B.lo, hi = B.hi, C = v.cam.position, alto = C.z >= (lo[2] + hi[2]) / 2 - (hi[2] - lo[2]) * 0.01 - 1e-6, z = alto ? lo[2] : hi[2], zs = alto ? hi[2] : lo[2];
    function pr(p) { tmp.set(p[0], p[1], p[2]).project(v.cam); return [(tmp.x + 1) / 2 * w, (1 - tmp.y) / 2 * h]; }
    function f1(x) { return x.toFixed(1); } function un(a) { var l = Math.hypot(a[0], a[1]) || 1; return [a[0] / l, a[1] / l]; } function dist(a, b) { return Math.hypot(a[0] - b[0], a[1] - b[1]); }
    function linea(a, b, c) { return '<line' + (c ? ' class="' + c + '"' : '') + ' x1="' + f1(a[0]) + '" y1="' + f1(a[1]) + '" x2="' + f1(b[0]) + '" y2="' + f1(b[1]) + '"/>'; }
    function punta(p, d, l) { l = l || 11; var m = [-d[1] * l * 0.27, d[0] * l * 0.27], q = [p[0] - d[0] * l, p[1] - d[1] * l]; return '<polygon points="' + [p, [q[0] + m[0], q[1] + m[1]], [q[0] - m[0], q[1] - m[1]]].map(function (k) { return f1(k[0]) + ',' + f1(k[1]); }).join(' ') + '"/>'; }
    function scritta(t, x, y, ang, anc) { return '<text x="' + f1(x) + '" y="' + f1(y) + '" text-anchor="' + (anc || 'middle') + '" dominant-baseline="central"' + (ang ? ' transform="rotate(' + f1(ang) + ' ' + f1(x) + ' ' + f1(y) + ')"' : '') + '>' + String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;') + '</text>'; }
    var cs = pr([(lo[0] + hi[0]) / 2, (lo[1] + hi[1]) / 2, (lo[2] + hi[2]) / 2]);
    var sag = []; for (var i = 0; i < 8; i++) sag.push(pr([(i & 1 ? hi : lo)[0], (i & 2 ? hi : lo)[1], (i & 4 ? hi : lo)[2]]));
    if (q.tondo) { sag = []; for (i = 0; i < 40; i++) { var g = i / 40 * 2 * PI; [lo[2], hi[2]].forEach(function (zz) { sag.push(pr([q.tondo[0] + q.tondo[2] * Math.cos(g), q.tondo[1] + q.tondo[2] * Math.sin(g), zz])); }); } }
    if (v.prospetto && !q.tondo && !q.altre) { var gp = v.gruppo.children[0] && v.gruppo.children[0].geometry.getAttribute('position'); if (v.gruppo.children.length <= 2 && gp && gp.count < 6000) { sag = []; for (i = 0; i < gp.count; i++) sag.push(pr([gp.getX(i), gp.getY(i), gp.getZ(i)])); } }   /* forma vera, non l'ingombro: i richiami usano anche gli angoli vuoti */
    var guscio = (function (P) { P = P.slice().sort(function (a, b) { return a[0] - b[0] || a[1] - b[1]; }); function mezzo(L) { var r = []; L.forEach(function (p) { while (r.length > 1 && (r[r.length - 1][0] - r[r.length - 2][0]) * (p[1] - r[r.length - 2][1]) - (r[r.length - 1][1] - r[r.length - 2][1]) * (p[0] - r[r.length - 2][0]) <= 0) r.pop(); r.push(p); }); r.pop(); return r; } return mezzo(P).concat(mezzo(P.reverse())); })(sag);
    function dentro(p, m) { for (var i = 0; i < guscio.length; i++) { var a = guscio[i], b = guscio[(i + 1) % guscio.length]; if (((b[0] - a[0]) * (p[1] - a[1]) - (b[1] - a[1]) * (p[0] - a[0])) / (dist(a, b) || 1) < -m) return false; } return true; }
    function occupa(b) { posti.push(b); } function libero(b) { return b[0] > 3 && b[1] > 3 && b[2] < w - 3 && b[3] < h - 3 && !posti.some(function (k) { return b[0] < k[2] && b[2] > k[0] && b[1] < k[3] && b[3] > k[1]; }); }
    (q.evita || []).forEach(occupa);
    /* il punto del pezzo piu' a destra sullo schermo (punto vero del contorno, non lo spigolo dell'ingombro) */
    function destra() { var at = v.gruppo.children[0].geometry.getAttribute('position'), k = Math.max(1, Math.floor(at.count / 4000)), m = -1e9, r = [hi[0], lo[1]]; for (var i = 0; i < at.count; i += k) { var X = at.getX(i), Y = at.getY(i), x = pr([X, Y, lo[2]])[0]; if (x > m) { m = x; r = [X, Y]; } } return r; }
    /* quota lineare: a,b sul pezzo; fu = verso fuori sullo schermo */
    function lineare(a, b, t, fu, o) {
      var A = pr(a), D = pr(b), l = dist(A, D); if (l < 26) return; var d = un([D[0] - A[0], D[1] - A[1]]), nn = [-d[1], d[0]]; if (!fu) { fu = nn; if ((A[0] + D[0]) / 2 * nn[0] + (A[1] + D[1]) / 2 * nn[1] < cs[0] * nn[0] + cs[1] * nn[1]) fu = [-nn[0], -nn[1]]; }
      o = o || 26; var a2 = [A[0] + fu[0] * o, A[1] + fu[1] * o], b2 = [D[0] + fu[0] * o, D[1] + fu[1] * o], ang = Math.atan2(d[1], d[0]) * 180 / PI; if (ang > 89.5) ang -= 180; if (ang < -90.5) ang += 180;   /* il numero in piedi si legge dal basso in alto, come nel 2D */
      var s = '<g>' + linea([A[0] + fu[0] * 4, A[1] + fu[1] * 4], [a2[0] + fu[0] * 6, a2[1] + fu[1] * 6], 'ri') + linea([D[0] + fu[0] * 4, D[1] + fu[1] * 4], [b2[0] + fu[0] * 6, b2[1] + fu[1] * 6], 'ri') + linea(a2, b2) + punta(a2, [-d[0], -d[1]]) + punta(b2, d);
      var x = (a2[0] + b2[0]) / 2 + fu[0] * 14, y = (a2[1] + b2[1]) / 2 + fu[1] * 14, r = String(t).length * 5.4; s += scritta(t, x, y, ang) + '</g>'; var ca = Math.abs(Math.cos(ang * PI / 180)), sa = Math.abs(Math.sin(ang * PI / 180));
      occupa([x - r * ca - 10, y - r * sa - 10, x + r * ca + 10, y + r * sa + 10]); for (var k = 0; k <= 8; k++) { var px = a2[0] + (b2[0] - a2[0]) * k / 8, py = a2[1] + (b2[1] - a2[1]) * k / 8; occupa([px - 7, py - 7, px + 7, py + 7]); } out.push(s); n++;
    }
    /* dei due lati uguali si quota quello piu' in basso sullo schermo; se sono alla pari, quello a sinistra (come nel 2D) */
    function scegliLato(a, b, k) { var A = pr(a), D = pr(b); return A[1] > D[1] + 4 ? a[k] : D[1] > A[1] + 4 ? b[k] : A[0] <= D[0] ? a[k] : b[k]; }
    var mx = (lo[0] + hi[0]) / 2, my = (lo[1] + hi[1]) / 2, latoY = scegliLato([mx, lo[1], z], [mx, hi[1], z], 1), latoX = scegliLato([lo[0], my, z], [hi[0], my, z], 0), des = [-Math.sin(v.th), Math.cos(v.th)];
    if (q.nota) { out.push(scr(q.nota, 14, 22, 'start')); occupa([4, 8, 80, 36]); }
    if (q.altre && v.prospetto) { var b4 = [1e9, 1e9, -1e9, -1e9]; sag.forEach(function (k) { b4 = [Math.min(b4[0], k[0]), Math.min(b4[1], k[1]), Math.max(b4[2], k[0]), Math.max(b4[3], k[1])]; }); var gia = {}; out.push(speciali(q.altre, pr, b4, 26, gia)); st.innerHTML = out.join(''); return Object.keys(gia).length; }
    /* prospetti di lato, di sopra e di sotto: due misure sole, quelle che si vedono da li', lette sui due assi dello schermo */
    if (q.lati && v.prospetto && Math.abs(Math.cos(v.ph)) < 0.02) {
      var bb = base(v), ax = function (d) { var a = d.map(Math.abs); return a[0] > 0.9 ? 0 : a[1] > 0.9 ? 1 : 2; }, x0 = 1e9, x1 = -1e9, y0 = 1e9, y1 = -1e9, or = ax(bb.r), ve = ax(bb.u); sag.forEach(function (k) { x0 = Math.min(x0, k[0]); x1 = Math.max(x1, k[0]); y0 = Math.min(y0, k[1]); y1 = Math.max(y1, k[1]); });
      if (Math.min(x1 - x0, y1 - y0) < 4) out.push(filo([x0, y0, x1, y1]));
      out.push(misura([x0, y0, x1, y1], false, q.lati[or]) + misura([x0, y0, x1, y1], true, q.lati[ve])); n += 2;
      var sot = or === 2 ? x1 - x0 : ve === 2 ? y1 - y0 : 99; if (q.sp && sot < 4) out.push(dettaglio(w - 176, h - 96, q.sp, q.spT, 24 / sot, ve === 2));
      st.innerHTML = out.join(''); return n;
    }
    if (q.tondo) {   /* diametro: linea sotto il pezzo, riportata dai due punti piu' larghi */
      var R = q.tondo[2], da = [q.tondo[0] - des[0] * R, q.tondo[1] - des[1] * R, z], db = [q.tondo[0] + des[0] * R, q.tondo[1] + des[1] * R, z], giu = Math.max.apply(null, sag.map(function (k) { return k[1]; }));
      lineare(da, db, q.L, [0, 1], giu - Math.max(pr(da)[1], pr(db)[1]) + 24);
    }
    else if (q.L) { lineare([lo[0], latoY, z], [hi[0], latoY, z], q.L); lineare([latoX, lo[1], z], [latoX, hi[1], z], q.H); if (q.A) { var lx = latoX === lo[0] ? hi[0] : lo[0]; lineare([lx, latoY, lo[2]], [lx, latoY, hi[2]], q.A); } }
    (q.altre || []).forEach(function (k) { lineare(k.a, k.b, k.testo); });
    /* spessore: due linee dalle due facce, frecce da fuori. Mai ingrandito: se e' un filo, si vede un filo */
    if (q.sp) {
      var lato = q.tondo ? [q.tondo[0] + des[0] * q.tondo[2], q.tondo[1] + des[1] * q.tondo[2]]  : destra(), s0 = pr([lato[0], lato[1], q.z0 != null ? q.z0 : lo[2]]), s1 = pr([lato[0], lato[1], (q.z0 != null ? q.z0 : lo[2]) + q.sp]);
      if (v.prospetto) {   /* di fronte e da dietro: richiamo dall'angolo in alto a destra, fuori dal pezzo */
        var ge = v.gruppo.children[0].geometry.getAttribute('position'), sa9 = Math.max(1, Math.floor(ge.count / 4000)), me = -1e9, pe = s0; for (i = 0; i < ge.count; i += sa9) { var pp = pr([ge.getX(i), ge.getY(i), ge.getZ(i)]), va = pp[0] - pp[1]; if (va > me + 0.01) { me = va; pe = pp; } }
        var ts = 'sp. ' + q.spT, ls = ts.length * 8.4, ye = Math.max(16, pe[1] - 24), ve9 = pe[0] + 22 + ls < w - 4 ? 1 : -1;
        if (ve9 < 0 && pe[1] > Math.min.apply(null, sag.map(function (k) { return k[1]; })) + 30) { out.push(scr(ts, w - 14, 22, 'end')); occupa([w - 20 - ls, 8, w, 36]); }   /* a destra non c'e' posto e a sinistra coprirebbe il pezzo: in alto, senza freccia */
        else out.push('<g>' + lin(pe, [pe[0] + ve9 * 10, ye]) + lin([pe[0] + ve9 * 10, ye], [pe[0] + ve9 * 18, ye]) + '<circle cx="' + nn(pe[0]) + '" cy="' + nn(pe[1]) + '" r="3" style="fill:var(--i)"/>' + scr(ts, pe[0] + ve9 * 22, ye, ve9 > 0 ? 'start' : 'end') + '</g>'); occupa([Math.min(pe[0], pe[0] + ve9 * (24 + ls)), ye - 12, Math.max(pe[0], pe[0] + ve9 * (24 + ls)), pe[1]]); n++;
      } else if (dist(s0, s1) <= 4) {   /* troppo sottile per vedere le due facce: un richiamo sul bordo, senza ingrandirlo */
        var vv = s0[0] >= cs[0] ? 1 : -1, tt = 'sp. ' + q.spT, l1 = tt.length * 9.2, xx = s0[0] + vv * 22; if (xx + vv * (l1 + 8) > w - 4 || xx + vv * (l1 + 8) < 4) vv = -vv;
        var y9 = s0[1] - 24; out.push('<g><polyline points="' + [[s0[0], s0[1]], [s0[0] + vv * 12, y9], [s0[0] + vv * 20, y9]].map(function (k) { return f1(k[0]) + ',' + f1(k[1]); }).join(' ') + '"/><circle cx="' + f1(s0[0]) + '" cy="' + f1(s0[1]) + '" r="3" style="fill:var(--i)"/>' + scritta(tt, s0[0] + vv * 24, y9, 0, vv > 0 ? 'start' : 'end') + '</g>'); occupa([Math.min(s0[0], s0[0] + vv * (24 + l1)), y9 - 12, Math.max(s0[0], s0[0] + vv * (24 + l1)), s0[1] + 4]); n++;
      } else {
        var v0 = Math.abs(s0[1] - s1[1]) > Math.abs(s0[0] - s1[0]) ? [0, s0[1] > s1[1] ? 1 : -1] : un([s0[0] - s1[0], s0[1] - s1[1]]), fu = [s0[0] >= cs[0] ? 1 : -1, 0], o1 = 8, o2 = 34, o = 25, T0 = [s0[0] + fu[0] * o, s0[1]], T1 = [s1[0] + fu[0] * o, s1[1]];
        var testo = 'sp. ' + q.spT, lt = testo.length * 9.2, fuori = s0[0] + fu[0] * (o2 + lt + 8) > 4 && s0[0] + fu[0] * (o2 + lt + 8) < w - 4, tx = fuori ? s0[0] + fu[0] * (o2 + 6) : s0[0] + fu[0] * o, ty = fuori ? (s0[1] + s1[1]) / 2 : s1[1] - 38;
        out.push('<g>' + linea([s0[0] + fu[0] * o1, s0[1]], [s0[0] + fu[0] * o2, s0[1]], 'ri') + linea([s1[0] + fu[0] * o1, s1[1]], [s1[0] + fu[0] * o2, s1[1]], 'ri') + linea([T0[0] + v0[0] * 22, T0[1] + v0[1] * 22], T0) + linea([T1[0] - v0[0] * 22, T1[1] - v0[1] * 22], T1) + punta(T0, [-v0[0], -v0[1]], 9) + punta(T1, v0, 9) + scritta(testo, tx, ty, 0, fuori ? (fu[0] > 0 ? 'start' : 'end') : 'middle') + '</g>');
        occupa([Math.min(s0[0], tx + (fu[0] > 0 ? lt : -lt)), Math.min(T1[1] - 24, ty - 12), Math.max(s0[0], tx + (fu[0] > 0 ? lt : -lt)), Math.max(T0[1] + 24, ty + 12)]); n++;
      }
    }
    (Math.abs(Math.cos(v.ph)) < 0.12 ? [] : q.fori || []).forEach(function (F) {   /* di taglio i fori non si vedono: niente richiami */
      var best = null, L = String(F.testo).length * 8.6 + 4, scelti = F.fori.length > 60 ? F.fori.filter(function (_, k) { return k % Math.ceil(F.fori.length / 60) === 0; }) : F.fori;
      scelti.forEach(function (c) { var p = pr([c[0], c[1], c[2] != null ? c[2] : zs]); [[0.6, -0.8], [-0.6, -0.8], [0.28, -0.96], [-0.28, -0.96], [0.9, -0.44], [-0.9, -0.44], [0.8, 0.6], [-0.8, 0.6]].forEach(function (d, k) {
        var t = 14; while (t < 900 && dentro([p[0] + d[0] * t, p[1] + d[1] * t], 0)) t += 4; for (var extra = 22; extra < 80; extra += 14) { var e = [p[0] + d[0] * (t + extra), p[1] + d[1] * (t + extra)], taglia = v.fx && [0.3, 0.6, 0.9].some(function (f) { var x = p[0] + d[0] * (t + extra * f), y = p[1] + d[1] * (t + extra * f); return posti.some(function (k) { return x > k[0] && x < k[2] && y > k[1] && y < k[3]; }); }), sx = d[0] > 0 ? 1 : -1, b = [Math.min(e[0], e[0] + sx * (14 + L)) - 2, e[1] - 12, Math.max(e[0], e[0] + sx * (14 + L)) + 2, e[1] + 12], costo = t + extra + k * 6 + (taglia ? 400 : 0); if ((best && costo >= best.c) || !libero(b) || dentro([(b[0] + b[2]) / 2, e[1]], -12)) continue; best = { c: costo, p: p, d: d, e: e, sx: sx, b: b, q: c }; break; }
      }); });
      if (!best) return;
      /* la freccia tocca il bordo vero del foro */
      var o = best.p, t0 = 0; for (i = 0; i < 48; i++) { var g = i / 48 * 2 * PI, k = pr([best.q[0] + F.r * Math.cos(g), best.q[1] + F.r * Math.sin(g), best.q[2] != null ? best.q[2] : zs]), al = (k[0] - o[0]) * best.d[0] + (k[1] - o[1]) * best.d[1], tr = Math.abs((k[0] - o[0]) * best.d[1] - (k[1] - o[1]) * best.d[0]); if (al > 0 && tr < Math.max(1.2, dist(k, o) * 0.12)) t0 = Math.max(t0, al); }
      var pt = [o[0] + best.d[0] * t0, o[1] + best.d[1] * t0], fi = [best.e[0] + best.sx * 12, best.e[1]];
      out.push('<g class="fo"><polyline points="' + [pt, best.e, fi].map(function (k) { return f1(k[0]) + ',' + f1(k[1]); }).join(' ') + '"/>' + punta(pt, [-best.d[0], -best.d[1]], 9) + scritta(F.testo, fi[0] + best.sx * 4, fi[1], 0, best.sx > 0 ? 'start' : 'end') + '</g>'); occupa(best.b); n++;
    });
    st.innerHTML = out.join(''); return n;
  }
  radice.VISTA3D = { METALLI: METALLI, PARTENZA: PARTENZA, INCLINATA: INCLINATA, SPAZIO: [66, 46, 98, 60], materiali: materiali, pezzo: pezzo, rete: rete, ombra: ombra, inquadra: inquadra, livello: livello, risoluzione: risoluzione, misuraGiro: misuraGiro, muovi: muovi, prepara: prepara, valuta: valuta, cambia: cambia, libera: libera, quote: quote, base: base, camera: camera, leggiQuadro: leggiQuadro, mettiQuadro: mettiQuadro, misura: misura, speciali: speciali, filo: filo, dettaglio: dettaglio, scritta: scr, riga: lin };
})(typeof window !== 'undefined' ? window : this);
