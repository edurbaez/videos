const path = require('path');
const { normalizarToken } = require('./alineacion');

// Pure timeline builder for the Remotion long-video composition: every time is in seconds.

const FPS = 25;
const INTRO_SEG = 4.5;
// The motivation opening is a corner title over the first image: shorter, the hook is being spoken
const INTRO_POR_TEMA = { motivacion: 3.5 };
const CAPITULO_SEG = 3;
const SEPARACION_TARJETAS = 0.4;
const MAX_CHARS_FRASE = 78;
const MIN_CHARS_CORTE = 34;
const PAUSA_CORTE_FRASE = 1.2;
const COLA_FRASE = 0.6;
const COINCIDENCIA_EJEMPLO = 0.85;
const COINCIDENCIA_QUIZ = 0.6;
const FRACCION_TABLA_RESPALDO = 0.35;
const CALLOUT_MAX_SEG = 8;
const PRINCIPIO_SEG = 4.5;
const COINCIDENCIA_FRASE = 0.8;
const COINCIDENCIA_CITA = 0.7;
const COINCIDENCIA_PREGUNTA = 0.7;
const CITA_MIN_SEG = 4;
const FRACCION_PREGUNTA_RESPALDO = 0.8;

const ETIQUETAS = { ejemplo: 'Ejemplo', tabla: 'Tabla', puntos: 'Puntos clave', quiz: 'Pregunta', capitulo: 'Capítulo' };
const ETIQUETAS_EXTRA = { principio: 'Principio', cita: 'Cita', frase: '', pregunta: 'Para reflexionar' };
// Keys of `visual` rendered when no profile is given (language lessons)
const TARJETAS_IDIOMAS = ['puntosClave', 'ejemplos', 'tabla', 'quiz'];
const TARJETAS_NUEVAS = ['principio', 'cita', 'frasesClave', 'pregunta'];
// Full-screen / centered cards: callouts are hidden while they are on screen
const CENTRADAS = new Set(['principio', 'cita', 'frase', 'pregunta']);

/** Plain single-line text capped at `max` chars (rendered as React text nodes; this only bounds layout). */
function corto(valor, max) {
  const t = String(valor ?? '').replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max - 1).trimEnd() + '…' : t;
}

const r2 = v => Math.round(v * 100) / 100;
const tokens = texto => String(texto || '').split(/\s+/).map(normalizarToken).filter(Boolean);

/** Fraction of `objetivo` tokens present in `texto` (order-insensitive). */
function coincidencia(objetivo, texto) {
  const obj = tokens(objetivo);
  if (!obj.length) return 0;
  const disponibles = new Set(tokens(texto));
  return obj.filter(t => disponibles.has(t)).length / obj.length;
}

function limitesSecciones(capitulos, duracion, nSecciones) {
  const n = Math.max(nSecciones, capitulos.length, 1);
  return Array.from({ length: n }, (_, s) => ({
    inicio: capitulos[s]?.inicio ?? (s === 0 ? 0 : duracion),
    fin: capitulos[s + 1]?.inicio ?? duracion,
  }));
}

/** Caption phrases: split each sentence by length, punctuation and pauses; never past the next phrase. */
function construirFrases(segmentos) {
  const frases = [];
  for (const seg of segmentos) {
    // Stray punctuation tokens (a closing quote split off by the sentence splitter) join the neighbouring word
    const palabras = [];
    for (const p of seg.palabras || []) {
      const texto = String(p?.texto || '').trim();
      if (!texto) continue;
      if (!/[\p{L}\p{N}]/u.test(texto) && palabras.length) palabras[palabras.length - 1] = { ...palabras[palabras.length - 1], texto: palabras[palabras.length - 1].texto + texto };
      else if (/[\p{L}\p{N}]/u.test(texto)) palabras.push({ ...p, texto });
    }
    let actual = null;
    const cerrar = () => { if (actual?.palabras.length) frases.push(actual); actual = null; };
    palabras.forEach((p, k) => {
      const texto = corto(p.texto, 40);
      const chars = actual ? actual.palabras.reduce((a, w) => a + w.t.length + 1, 0) : 0;
      const prev = actual?.palabras[actual.palabras.length - 1];
      if (actual && (chars + texto.length > MAX_CHARS_FRASE
        || (chars >= MIN_CHARS_CORTE && /[,;:–—]$/.test(prev.t))
        || p.inicio - prev.f > PAUSA_CORTE_FRASE)) cerrar();
      if (!actual) actual = { seccion: seg.seccion, voz: seg.voz || null, palabras: [] };
      actual.palabras.push({ t: texto, i: r2(p.inicio), f: r2(Math.max(p.inicio, p.fin)) });
      if (k === palabras.length - 1) cerrar();
    });
    cerrar();
  }
  frases.forEach((f, i) => {
    f.inicio = f.palabras[0].i;
    const siguiente = frases[i + 1]?.palabras[0].i ?? Infinity;
    f.fin = r2(Math.min(f.palabras[f.palabras.length - 1].f + COLA_FRASE, siguiente));
  });
  return frases.map(({ inicio, fin, voz, palabras }) => ({ inicio, fin, voz, palabras }));
}

/**
 * Places an interval of `dur` seconds as close as possible to `preferido` without overlapping
 * `ocupados` (cards and title-card windows), starting within [desde, hasta] and ending before `limite`.
 * Shrinks down to `durMin` if needed. Returns { inicio, fin } or null.
 */
function ubicar(ocupados, { preferido, desde, hasta, dur, durMin = dur, limite = Infinity }) {
  const choca = (a, b) => ocupados.some(o => a < o.fin + SEPARACION_TARJETAS && b > o.inicio - SEPARACION_TARJETAS);
  for (let d = dur; d >= durMin - 1e-9; d -= 0.5) {
    const candidatos = [preferido];
    for (const o of ocupados) candidatos.push(o.fin + SEPARACION_TARJETAS, o.inicio - SEPARACION_TARJETAS - d);
    const validos = candidatos
      .filter(c => c >= desde - 1e-9 && c <= hasta + 1e-9 && c + d <= limite + 1e-9 && !choca(c, c + d))
      .sort((a, b) => Math.abs(a - preferido) - Math.abs(b - preferido));
    if (validos.length) return { inicio: r2(validos[0]), fin: r2(validos[0] + d) };
  }
  return null;
}

/** Segment (or segment + next, for examples split across sentences) best matching `objetivo` above `umbral`. */
function buscarSegmento(segs, objetivo, umbral, minTokens = 2) {
  if (tokens(objetivo).length < minTokens) return null;
  for (let k = 0; k < segs.length; k++) {
    if (coincidencia(objetivo, segs[k].texto) >= umbral) return { inicio: segs[k].inicio, fin: segs[k].fin };
    if (segs[k + 1] && coincidencia(objetivo, `${segs[k].texto} ${segs[k + 1].texto}`) >= umbral
      && coincidencia(objetivo, segs[k + 1].texto) < umbral) {
      return { inicio: segs[k].inicio, fin: segs[k + 1].fin };
    }
  }
  return null;
}

/** First moment the table is talked about: a title/header word plus some cell words, or many cell words. */
function momentoTabla(segs, tabla) {
  const cabecera = new Set(tokens(`${tabla.titulo} ${tabla.columnas.join(' ')}`).filter(t => t.length >= 3));
  const celdas = new Set(tokens(tabla.filas.flat().join(' ')).filter(t => t.length >= 3 && !cabecera.has(t)));
  for (const s of segs) {
    const presentes = new Set(tokens(s.texto));
    const enCabecera = [...cabecera].filter(t => presentes.has(t)).length;
    const enCeldas = [...celdas].filter(t => presentes.has(t)).length;
    if ((enCabecera >= 1 && enCabecera + enCeldas >= 3) || enCeldas >= 5) return s.inicio;
  }
  return null;
}

/** Section words with times, punctuation-only tokens dropped: [{ texto, norm, inicio, fin }]. */
function palabrasSeccion(segs) {
  const res = [];
  for (const g of segs) {
    for (const p of g.palabras || []) {
      const norm = normalizarToken(p?.texto ?? '');
      if (norm && Number.isFinite(p.inicio)) res.push({ texto: String(p.texto).trim(), norm, inicio: p.inicio, fin: Math.max(p.inicio, Number(p.fin) || p.inicio) });
    }
  }
  return res;
}

/**
 * Locates a phrase spoken (almost) literally among the section words: in-order fuzzy match allowing
 * a couple of extra or missing words. Returns { inicio, fin, palabras: [{ t, i, f }] } where
 * `palabras` are the phrase's own words (display text) timed with the matched spoken words, or null.
 */
function localizarFrase(palabras, texto, umbral, minTokens = 2) {
  const objetivo = String(texto || '').split(/\s+/).map(t => ({ t, norm: normalizarToken(t) })).filter(w => w.norm);
  const n = objetivo.length;
  if (n < minTokens || !palabras.length) return null;
  const SALTO = 2;
  let mejor = null;
  for (let i = 0; i < palabras.length; i++) {
    if (palabras[i].norm !== objetivo[0].norm && palabras[i].norm !== objetivo[1]?.norm) continue;
    const asignadas = new Array(n).fill(-1);
    let k = i;
    let aciertos = 0;
    for (let j = 0; j < n && k < palabras.length; j++) {
      for (let x = k; x <= Math.min(palabras.length - 1, k + SALTO); x++) {
        if (palabras[x].norm === objetivo[j].norm) { asignadas[j] = x; k = x + 1; aciertos++; break; }
      }
    }
    const puntaje = aciertos / n;
    if (puntaje >= umbral && (!mejor || puntaje > mejor.puntaje)) mejor = { puntaje, asignadas };
    if (puntaje === 1) break;
  }
  if (!mejor) return null;
  const { asignadas } = mejor;
  // Unmatched phrase words borrow the timing of their nearest matched neighbours
  const res = objetivo.map((w, j) => {
    if (asignadas[j] >= 0) return { t: corto(w.t, 40), i: palabras[asignadas[j]].inicio, f: palabras[asignadas[j]].fin };
    const prev = asignadas.slice(0, j).reverse().find(x => x >= 0);
    const sig = asignadas.slice(j + 1).find(x => x >= 0);
    const tiempo = prev !== undefined ? palabras[prev].fin : palabras[sig].inicio;
    return { t: corto(w.t, 40), i: tiempo, f: tiempo };
  });
  for (let j = 1; j < res.length; j++) if (res[j].i < res[j - 1].i) res[j].i = res[j].f = res[j - 1].f;
  const palabrasRes = res.map(w => ({ t: w.t, i: r2(w.i), f: r2(Math.max(w.i, w.f)) }));
  return { inicio: palabrasRes[0].i, fin: palabrasRes[palabrasRes.length - 1].f, palabras: palabrasRes };
}

/** Cards of the motivational profile, placed before the classic ones (priority: cita > frase > pregunta). */
function tarjetasMotivacion(visual, permitidas, lim, segs, poner) {
  const palabras = palabrasSeccion(segs);
  if (permitidas.has('cita') && visual.cita?.texto) {
    const m = localizarFrase(palabras, visual.cita.texto, COINCIDENCIA_CITA, 3);
    if (m) {
      const tramo = m.fin - m.inicio;
      const dur = Math.max(CITA_MIN_SEG, tramo + 2);
      poner({ tipo: 'cita', texto: corto(visual.cita.texto, 220), autor: visual.cita.autor ? corto(visual.cita.autor, 60) : null },
        { preferido: m.inicio - 0.2, desde: m.inicio - 0.6, hasta: m.inicio + 1, dur, durMin: Math.min(dur, CITA_MIN_SEG) });
    }
  }
  if (permitidas.has('frasesClave')) {
    for (const frase of (visual.frasesClave || []).slice(0, 3)) {
      const m = localizarFrase(palabras, frase, COINCIDENCIA_FRASE, 2);
      if (!m) continue;
      const tramo = m.fin - m.inicio;
      // Must start before the first word and last until the final word is said (kinetic sync)
      poner({ tipo: 'frase', texto: corto(frase, 100), palabras: m.palabras },
        { preferido: m.inicio - 0.25, desde: m.inicio - 0.6, hasta: m.inicio - 0.05, dur: Math.max(2.5, tramo + 1.5), durMin: tramo + 0.5 });
    }
  }
  if (permitidas.has('pregunta') && visual.pregunta) {
    const texto = corto(visual.pregunta, 160);
    const m = localizarFrase(palabras, visual.pregunta, COINCIDENCIA_PREGUNTA, 3);
    if (m) {
      const dur = Math.min(9, Math.max(5, m.fin - m.inicio + 3));
      // `dicha`: while it is spoken the captions would only repeat the card
      poner({ tipo: 'pregunta', texto, dicha: { inicio: m.inicio, fin: r2(m.fin + COLA_FRASE) } }, { preferido: m.inicio - 0.2, desde: m.inicio - 0.6, hasta: m.inicio + 1.5, dur, durMin: 4 });
    } else {
      const desde = lim.inicio + (lim.fin - lim.inicio) * FRACCION_PREGUNTA_RESPALDO;
      poner({ tipo: 'pregunta', texto }, { preferido: desde, desde, hasta: lim.fin, dur: 6, durMin: 4 });
    }
  }
}

function tarjetasSeccion(s, visual, lim, segs, ocupados, titulo, permitidas) {
  const tarjetas = [];
  const poner = (tarjeta, opciones) => {
    const lugar = ubicar(ocupados, { limite: lim.fin - 0.3, ...opciones });
    if (!lugar) return null;
    const t = { ...tarjeta, seccion: s, ...lugar };
    ocupados.push(lugar);
    ocupados.sort((a, b) => a.inicio - b.inicio);
    tarjetas.push(t);
    return t;
  };

  tarjetasMotivacion(visual, permitidas, lim, segs, poner);

  // Spoken-anchored cards first (they only make sense when the line is heard), then the flexible ones.
  if (permitidas.has('quiz') && visual.quiz) {
    const m = buscarSegmento(segs, visual.quiz.pregunta, COINCIDENCIA_QUIZ, 3);
    if (m) {
      const t = poner({
        tipo: 'quiz', pregunta: corto(visual.quiz.pregunta, 140),
        opciones: visual.quiz.opciones.slice(0, 4).map(o => corto(o, 80)), correcta: visual.quiz.correcta,
      }, { preferido: m.inicio - 0.2, desde: m.inicio - 0.6, hasta: m.inicio + 1.5, dur: 10, durMin: 7 });
      if (t) t.revelar = r2(Math.min(t.fin - 2.5, Math.max(m.fin + 4, t.inicio + 4.5)));
    }
  }
  for (const ej of (permitidas.has('ejemplos') && visual.ejemplos) || []) {
    const m = buscarSegmento(segs, ej.texto, COINCIDENCIA_EJEMPLO);
    if (!m) continue;
    const dur = Math.min(9, Math.max(5.5, m.fin - m.inicio + 3.5));
    poner({ tipo: 'ejemplo', texto: corto(ej.texto, 140), traduccion: ej.traduccion ? corto(ej.traduccion, 140) : null },
      { preferido: m.inicio - 0.2, desde: m.inicio - 0.5, hasta: m.inicio + 1.5, dur, durMin: 4 });
  }
  if (permitidas.has('tabla') && visual.tabla) {
    const tabla = visual.tabla;
    const momento = momentoTabla(segs, tabla) ?? (lim.inicio + (lim.fin - lim.inicio) * FRACCION_TABLA_RESPALDO);
    const dur = Math.min(15, Math.max(10, 6 + 1.2 * tabla.filas.length));
    poner({
      tipo: 'tabla', titulo: corto(tabla.titulo, 60),
      columnas: tabla.columnas.slice(0, 5).map(c => corto(c, 30)),
      filas: tabla.filas.slice(0, 8).map(f => f.slice(0, 5).map(c => corto(c, 40))),
    }, { preferido: momento, desde: lim.inicio, hasta: lim.fin, dur, durMin: 8 });
  }
  if (permitidas.has('puntosClave') && visual.puntosClave?.length) {
    const puntos = visual.puntosClave.slice(0, 4).map(p => corto(p, 80));
    const dur = Math.min(12, Math.max(8, 5 + 1.5 * puntos.length));
    const preferido = lim.fin - 0.5 - dur;
    poner({ tipo: 'puntos', titulo: corto(titulo, 70), puntos },
      { preferido, desde: Math.max(lim.inicio, lim.inicio + (lim.fin - lim.inicio) * 0.5), hasta: preferido, dur, durMin: 6 });
  }
  return tarjetas;
}

/**
 * Props for the Remotion `Largo` composition.
 *
 * @param {object} p
 * @param {string}   p.titulo
 * @param {object[]} p.secciones  - [{ titulo, visual }] from guionLargo (visual already sanitized)
 * @param {object[]} p.capitulos  - [{ titulo, inicio }]
 * @param {object[]} p.segmentos  - [{ seccion, voz, texto, inicio, fin, palabras: [{ texto, inicio, fin }] }]
 * @param {object[]} p.escenas    - [{ inicio, fin, imagen, textoPantalla }]
 * @param {number}   p.duracion   - audio duration (s)
 * @param {object}  [p.perfil]    - { id, tarjetas: keys of `visual` to render }; omitted = language lesson
 */
function construirLineaTiempo({ titulo, secciones = [], capitulos = [], segmentos = [], escenas = [], duracion, perfil, fps = FPS, ancho = 1920, alto = 1080 }) {
  const dur = Math.max(0.1, duracion);
  const lims = limitesSecciones(capitulos, dur, secciones.length);
  const permitidas = new Set(Array.isArray(perfil?.tarjetas) ? perfil.tarjetas : TARJETAS_IDIOMAS);
  const tema = typeof perfil?.id === 'string' && /^[a-z0-9_-]{1,40}$/.test(perfil.id) ? perfil.id : 'idiomas';

  const caps = lims.map((l, s) => ({ n: s + 1, titulo: corto(secciones[s]?.titulo ?? capitulos[s]?.titulo ?? '', 70), inicio: r2(l.inicio) }));
  const intro = { inicio: 0, fin: r2(Math.min(INTRO_POR_TEMA[tema] ?? INTRO_SEG, dur)) };

  // "Principle N" title cards replace the generic chapter card of their section (section 0: right after the intro)
  const principios = [];
  if (permitidas.has('principio')) {
    lims.forEach((lim, s) => {
      const p = secciones[s]?.visual?.principio;
      if (!p?.titulo) return;
      const inicio = s === 0 ? intro.fin : lim.inicio;
      const fin = Math.min(inicio + PRINCIPIO_SEG, lim.fin - 0.3, dur);
      if (fin - inicio < 2.5) return;
      const numero = Number.isInteger(p.numero) && p.numero > 0 && p.numero < 1000 ? p.numero : s + 1;
      principios.push({ tipo: 'principio', seccion: s, numero, titulo: corto(p.titulo, 70), inicio: r2(inicio), fin: r2(fin) });
      if (s > 0) caps[s].oculto = true;
    });
  }
  const conPrincipio = new Set(principios.map(p => p.seccion));
  const titulos = [intro, ...caps.slice(1).filter((c, k) => !conPrincipio.has(k + 1)).map(c => ({ inicio: c.inicio, fin: r2(Math.min(dur, c.inicio + CAPITULO_SEG)) }))];
  titulos.push(...principios.map(p => ({ inicio: p.inicio, fin: p.fin })));
  titulos.sort((a, b) => a.inicio - b.inicio);

  const ocupados = titulos.map(t => ({ ...t }));
  const tarjetas = [...principios];
  lims.forEach((lim, s) => {
    const visual = secciones[s]?.visual;
    if (!visual) return;
    const segs = segmentos.filter(g => g.seccion === s);
    tarjetas.push(...tarjetasSeccion(s, visual, lim, segs, ocupados, caps[s].titulo, permitidas));
  });
  tarjetas.sort((a, b) => a.inicio - b.inicio);
  const centradas = tarjetas.filter(t => CENTRADAS.has(t.tipo));

  const callouts = [];
  escenas.forEach(e => {
    const texto = corto(e.textoPantalla, 60);
    if (!texto) return;
    let inicio = e.inicio + 0.5;
    for (const t of titulos) if (inicio < t.fin && e.fin > t.inicio && inicio >= t.inicio - 0.5) inicio = t.fin + 0.3;
    let fin = Math.min(e.fin - 0.3, inicio + CALLOUT_MAX_SEG, titulos.find(t => t.inicio > inicio)?.inicio ?? Infinity);
    // The scene's key phrase is often the quiz answer: never show it while a quiz is on screen
    const quiz = tarjetas.find(t => t.tipo === 'quiz' && t.inicio < fin && t.fin > inicio);
    if (quiz) fin = Math.min(fin, quiz.inicio - 0.3);
    // Centered cards (quote, key phrase, question) take the whole frame
    for (const c of centradas) {
      if (c.inicio <= inicio && c.fin > inicio) inicio = c.fin + 0.3;
      if (c.inicio > inicio && c.inicio < fin) fin = c.inicio - 0.3;
    }
    if (fin - inicio < 2) return;
    // An example card already shows the same sentence in big type
    const repetida = tarjetas.some(t => t.tipo === 'ejemplo' && t.inicio < fin && t.fin > inicio && coincidencia(texto, t.texto) >= COINCIDENCIA_EJEMPLO);
    if (!repetida) callouts.push({ inicio: r2(inicio), fin: r2(fin), texto });
  });

  const ocultarSubtitulos = tarjetas.filter(t => t.tipo === 'frase' || t.tipo === 'cita' || t.dicha)
    .map(({ inicio, fin, dicha }) => (dicha ? { inicio: Math.min(inicio, dicha.inicio), fin: Math.min(fin, dicha.fin) } : { inicio, fin }));
  const nuevas = TARJETAS_NUEVAS.some(k => permitidas.has(k));

  return {
    fps, ancho, alto, tema,
    duracion: r2(dur),
    duracionFrames: Math.max(1, Math.ceil(dur * fps)),
    titulo: corto(titulo, 100),
    etiquetas: nuevas ? { ...ETIQUETAS, ...ETIQUETAS_EXTRA } : ETIQUETAS,
    dialogo: segmentos.some(s => s.voz),
    intro,
    capitulos: caps,
    escenas: escenas.map((e, i) => ({
      inicio: r2(i === 0 ? 0 : e.inicio), fin: r2(i === escenas.length - 1 ? dur : e.fin),
      archivo: e.imagen ? path.basename(e.imagen) : null, mov: i,
    })),
    frases: construirFrases(segmentos),
    callouts,
    tarjetas,
    // Only present when a key phrase, quote or spoken question is on screen (kinetic text replaces the captions there)
    ...(ocultarSubtitulos.length ? { ocultarSubtitulos } : {}),
  };
}

module.exports = { construirLineaTiempo, construirFrases, ubicar, coincidencia, momentoTabla, buscarSegmento, localizarFrase, palabrasSeccion, corto };
