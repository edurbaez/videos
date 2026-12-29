const fs = require('fs');
const path = require('path');
const { escribirJsonAtomico } = require('../utils/archivos');
const { ts } = require('../utils/log');

const MAX_VIDEOS = 10;
const MAX_EJEMPLOS = 12;
const MAX_FRASES = 80;
const MAX_PALABRAS_FRASE = 6;
const MIN_APARICIONES_NOMBRE = 2;

// Outside output/ on purpose: the retention job must not erase it. Read at call time so tests can redirect it.
const rutaMemoria = () => process.env.MEMORIA_GUIONES_ARCHIVO || path.join(__dirname, '..', 'memoria-guiones.json');

const linea = (v, max) => String(v ?? '').replace(/[\u0000-\u001F\u007F]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const lista = v => (Array.isArray(v) ? v : []);
const unicos = v => [...new Set(v)];
const oraciones = texto => texto.split(/(?<=[.!?…])\s+|\n+/).map(o => o.trim()).filter(Boolean);
const normalizar = t => t.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/**
 * Proper names that recur in a Spanish script: capitalized words seen at least twice away from a sentence start.
 * `esquema` (the outline beats, in English) rescues names that only open sentences: a word capitalized in both
 * languages and never lowercase in the script is a name.
 */
function extraerNombres(texto, esquema = '') {
  const cuenta = new Map();
  for (const oracion of oraciones(texto)) {
    // A word right after an opening sign, quote or colon is capitalized for other reasons
    for (const m of oracion.matchAll(/(?<=[\p{L}\p{N},;]\s)\p{Lu}\p{Ll}{2,}/gu)) cuenta.set(m[0], (cuenta.get(m[0]) || 0) + 1);
  }
  const palabras = texto.match(/\p{L}+/gu) || [];
  const enTexto = new Set(palabras);
  for (const nombre of new Set(esquema.match(/(?<!\p{L})\p{Lu}\p{Ll}{2,}(?!\p{L})/gu) || [])) {
    if (!enTexto.has(nombre.toLowerCase())) cuenta.set(nombre, palabras.filter(p => p === nombre).length);
  }
  return [...cuenta].filter(([, n]) => n >= MIN_APARICIONES_NOMBRE).sort((a, b) => b[1] - a[1]).map(([nombre]) => nombre).slice(0, 12);
}

function leerArchivo() {
  try {
    const datos = JSON.parse(fs.readFileSync(rutaMemoria(), 'utf-8'));
    return datos && typeof datos === 'object' && !Array.isArray(datos) ? datos : {};
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`[${ts()}] Memoria de guiones ilegible, se empieza de cero: ${err.message}`);
    return {};
  }
}

/** Stores what a script used (idempotent by id, last MAX_VIDEOS per niche). */
function recordarGuion({ id, nicho, fecha, guion }) {
  const texto = guion.secciones.map(s => s.texto).join('\n\n');
  const entrada = {
    id,
    fecha: fecha || new Date().toISOString(),
    titulo: linea(guion.titulo, 120),
    nombres: extraerNombres(texto, guion.secciones.map(s => s.contenido || '').join('\n')),
    principios: guion.secciones.map(s => linea(s.visual?.principio?.titulo, 60)).filter(Boolean),
    ejemplos: repartir(guion.secciones.map(s => lista(s.ejemplos).map(e => linea(e, 120)).filter(Boolean)), MAX_EJEMPLOS),
    frases: unicos(oraciones(texto).map(normalizar).filter(o => { const n = o.split(' ').length; return n >= 2 && n <= MAX_PALABRAS_FRASE; })).slice(0, MAX_FRASES),
  };
  const datos = leerArchivo();
  datos[nicho] = [...lista(datos[nicho]).filter(v => v.id !== id), entrada].slice(-MAX_VIDEOS);
  escribirJsonAtomico(rutaMemoria(), datos);
  return entrada;
}

/** Round-robin pick so every section is represented within the cap. */
function repartir(grupos, max) {
  const r = [];
  for (let i = 0; r.length < max && grupos.some(g => i < g.length); i++) {
    for (const g of grupos) if (i < g.length && r.length < max) r.push(g[i]);
  }
  return r;
}

/**
 * What earlier videos of the niche already used; null when there is nothing to avoid.
 * Names the user asks for (topic, requested ideas) are never off limits.
 * @returns {{ videos: object[], nombres: string[], frases: string[] } | null}
 */
function leerMemoria(nicho, { excluirId, pedido = '' } = {}) {
  const videos = lista(leerArchivo()[nicho]).filter(v => v && v.id !== excluirId);
  if (!videos.length) return null;
  const pedidas = new Set(normalizar(pedido).split(' '));
  const cuenta = new Map();
  for (const v of videos) for (const f of unicos(lista(v.frases))) cuenta.set(f, (cuenta.get(f) || 0) + 1);
  return {
    videos,
    nombres: unicos(videos.flatMap(v => lista(v.nombres))).filter(n => !pedidas.has(normalizar(n))),
    frases: [...cuenta].filter(([, n]) => n >= 2).sort((a, b) => b[1] - a[1]).map(([f]) => f).slice(0, 20),
  };
}

const citar = items => items.map(i => `"${i}"`).join(' | ');

function bloqueComun(memoria) {
  return (memoria.nombres.length ? `- Names already used (do not use any of them again, not even for a different person): ${memoria.nombres.join(', ')}\n` : '')
    + (memoria.frases.length ? `- Worn-out lines, repeated in several videos (do not use them or close variants): ${citar(memoria.frases)}\n` : '');
}

/** {{memoria}} of the outline prompt. */
function bloqueEsquema(memoria) {
  if (!memoria) return '';
  const videos = memoria.videos.map(v => `- "${v.titulo}"`
    + (lista(v.principios).length ? `\n  principles: ${citar(v.principios)}` : '')
    + (lista(v.ejemplos).length ? `\n  stories and examples: ${citar(v.ejemplos)}` : '')).join('\n');
  return `\nPrevious videos of this channel. The audience has already seen them, so this one must feel new: different people, jobs, places and objects, a different kind of thread story, principles worded and approached differently, and a different final action.\n${videos}\n${bloqueComun(memoria)}`;
}

/** {{memoria}} of the section prompt: only what the outline cannot prevent. */
function bloqueSeccion(memoria) {
  const comun = memoria ? bloqueComun(memoria) : '';
  return comun && `\nAlready used in previous videos of this channel:\n${comun}`;
}

/** Remembered names that show up again in a text. */
function nombresRepetidos(memoria, texto) {
  if (!memoria) return [];
  const palabras = new Set(texto.match(/\p{L}+/gu) || []);
  return memoria.nombres.filter(n => palabras.has(n));
}

module.exports = { recordarGuion, leerMemoria, bloqueEsquema, bloqueSeccion, nombresRepetidos, extraerNombres };
