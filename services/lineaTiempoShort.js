const { estimarPalabras } = require('./alineacion');
const { obtenerPlataforma } = require('../utils/plataformas');

// Pure timeline builder for the animated short (remotion/Short.jsx). Every time is in seconds.

const FPS_DEFAULT = 25;
const MIN_ESCENA_SEG = 1.4;
const MAX_CHARS_FRASE = 20;
const MAX_PALABRAS_FRASE = 4;
const PAUSA_CORTE = 0.45;
const COLA_FRASE = 0.35;
const RE_SIGNOS = /^[^\p{L}\p{N}¿¡]+|[,;:.…"»”“)\]]+$/gu;

const r3 = v => Math.round(v * 1000) / 1000;

/** Sentence and word times spread by text length: used when Whisper is unavailable or not reliable. */
function estimarSincronia(oraciones, duracion) {
  const total = oraciones.reduce((a, o) => a + o.length, 0) || 1;
  let t = 0;
  return oraciones.map(o => {
    const inicio = t;
    t += duracion * o.length / total;
    return { inicio, fin: t, palabras: estimarPalabras(o, inicio, t) };
  });
}

/** Subtitle phrases of a few words, cut at punctuation and pauses. */
function construirFrasesShort(oraciones) {
  const frases = [];
  for (const o of oraciones) {
    let actual = [];
    const cerrar = () => { if (actual.length) frases.push(actual); actual = []; };
    (o.palabras || []).forEach((p, k, todas) => {
      const texto = String(p.texto).replace(RE_SIGNOS, '');
      if (!texto) return;
      const largo = actual.reduce((a, x) => a + x.t.length + 1, 0) + texto.length;
      if (actual.length && (largo > MAX_CHARS_FRASE || actual.length >= MAX_PALABRAS_FRASE || p.inicio - actual[actual.length - 1].f > PAUSA_CORTE)) cerrar();
      actual.push({ t: texto, i: r3(p.inicio), f: r3(p.fin) });
      if (/[,;:.!?…]["»”]?$/.test(p.texto) || k === todas.length - 1) cerrar();
    });
    cerrar();
  }
  return frases.map((palabras, k) => {
    const fin = palabras[palabras.length - 1].f + COLA_FRASE;
    const siguiente = frases[k + 1]?.[0].i ?? Infinity;
    return { inicio: palabras[0].i, fin: r3(Math.min(fin, siguiente)), palabras };
  });
}

/**
 * Props of the 'Short' composition.
 * @param {object} o
 * @param {object[]} o.escenas - director plan: [{ desde (1-based sentence), personaje, vestuario, accion, expresion, fondo, texto, icono, habla, plano }]
 * @param {{ inicio, fin, palabras }[]} o.oraciones - timed sentences
 * @param {number} o.duracion - audio length
 */
function construirLineaTiempoShort({ escenas, oraciones, duracion, plataforma }) {
  const p = obtenerPlataforma(plataforma);
  const fps = p.fps || FPS_DEFAULT;
  const tiempos = [];
  escenas.forEach((e, i) => {
    const inicio = i === 0 ? 0 : oraciones[e.desde - 1]?.inicio;
    if (!Number.isFinite(inicio) || inicio >= duracion) return;
    const { desde, ...resto } = e;
    if (tiempos.length && duracion - inicio < MIN_ESCENA_SEG) return;
    const ultima = tiempos[tiempos.length - 1];
    // A scene too short to read is the one dropped: its neighbour takes over that time
    if (ultima && inicio - ultima.inicio < MIN_ESCENA_SEG) tiempos.pop();
    tiempos.push({ ...resto, inicio: tiempos.length ? r3(inicio) : 0 });
  });
  return {
    fps, ancho: p.ancho, alto: p.alto,
    duracionFrames: Math.max(1, Math.ceil(duracion * fps)),
    zona: { ...p.safeZone },
    escenas: tiempos.map((e, i) => ({ ...e, fin: tiempos[i + 1]?.inicio ?? r3(duracion) })),
    frases: construirFrasesShort(oraciones),
  };
}

module.exports = { construirLineaTiempoShort, construirFrasesShort, estimarSincronia };
