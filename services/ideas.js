const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { escribirJsonAtomico } = require('../utils/archivos');
const { IDIOMAS_CURSO, NIVELES } = require('../utils/constantes');

const RAIZ = path.join(__dirname, '..');
const RUTA_CSV    = path.join(RAIZ, 'ideas.csv');
const RUTA_ESTADO = path.join(RAIZ, 'ideas-estado.json');
const RUTA_CSV_LARGO    = path.join(RAIZ, 'ideas-largo.csv');
const RUTA_ESTADO_LARGO = path.join(RAIZ, 'ideas-largo-estado.json');

const MAX_IDEA = 300;
const PRIORIDAD_DEFAULT = 3;
const RE_ID = /^[a-zA-Z0-9_-]+$/;
const NICHO_LARGO_DEFAULT = 'idiomas';

/** Minimal RFC 4180 parser: quoted fields, escaped quotes ("") and newlines inside quotes. */
function parsearCsv(texto) {
  const filas = [];
  let fila = [], campo = '', comillas = false;
  for (let i = 0; i < texto.length; i++) {
    const c = texto[i];
    if (comillas) {
      if (c === '"' && texto[i + 1] === '"') { campo += '"'; i++; }
      else if (c === '"') comillas = false;
      else campo += c;
    } else if (c === '"') comillas = true;
    else if (c === ',') { fila.push(campo); campo = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && texto[i + 1] === '\n') i++;
      fila.push(campo); filas.push(fila); fila = []; campo = '';
    } else campo += c;
  }
  if (campo || fila.length) { fila.push(campo); filas.push(fila); }
  return filas.filter(f => f.some(v => v.trim()));
}

const hash = texto => crypto.createHash('sha1').update(texto).digest('hex').slice(0, 16);
const claveIdea = (nicho, ideaBase) => hash(`${nicho}|${ideaBase.toLowerCase()}`);
const limpiarTexto = v => (v || '').replace(/[\u0000-\u001F\u007F]+/g, ' ').trim().slice(0, MAX_IDEA);
const leerPrioridad = v => { const n = parseInt(v, 10); return Number.isInteger(n) && n > 0 ? n : PRIORIDAD_DEFAULT; };
const leerCanal = v => { const c = (v || '').trim(); return RE_ID.test(c) ? c : null; };

/**
 * Generic CSV reader: maps the header to column indexes and turns each row into an item
 * through `fila(get, orden)` (returning null skips the row).
 * `requeridas` may be a function of the header (for files with several accepted layouts).
 */
function leerCsv(rutaCsv, { requeridas: reqs, nombreArchivo, fila }) {
  if (!fs.existsSync(rutaCsv)) return [];
  const filas = parsearCsv(fs.readFileSync(rutaCsv, 'utf-8').replace(/^﻿/, ''));
  if (!filas.length) return [];

  const cabecera = filas[0].map(h => h.trim().toLowerCase());
  const requeridas = typeof reqs === 'function' ? reqs(cabecera) : reqs;
  if (requeridas.some(c => !cabecera.includes(c))) {
    throw new Error(`${nombreArchivo} debe tener las columnas ${requeridas.map(c => `"${c}"`).join(', ')}.`);
  }
  const items = [];
  filas.slice(1).forEach((f, orden) => {
    const get = nombre => { const i = cabecera.indexOf(nombre); return i >= 0 ? (f[i] || '') : ''; };
    const item = fila(get, orden);
    if (item) items.push(item);
  });
  return items;
}

/**
 * Reads ideas.csv (read-only; header: nicho,idea_base,prioridad[,canal]).
 * Invalid rows are skipped. Priority 1 = highest.
 * @returns {{ clave, nicho, idea_base, prioridad, canal, orden }[]}
 */
function leerIdeas(rutaCsv = RUTA_CSV) {
  return leerCsv(rutaCsv, {
    requeridas: ['nicho', 'idea_base'],
    nombreArchivo: 'ideas.csv',
    fila: (get, orden) => {
      const nicho = get('nicho').trim();
      const ideaBase = limpiarTexto(get('idea_base'));
      if (!RE_ID.test(nicho) || !ideaBase) return null;
      return { clave: claveIdea(nicho, ideaBase), nicho, idea_base: ideaBase, prioridad: leerPrioridad(get('prioridad')), canal: leerCanal(get('canal')), orden };
    },
  });
}

// Legacy idiomas rows keep their original key so ideas-largo-estado.json stays valid
function claveIdeaLargo(nicho, idioma, nivel, tema) {
  const t = tema.toLowerCase();
  return nicho === NICHO_LARGO_DEFAULT
    ? hash(`largo|${idioma}|${nivel}|${t}`)
    : hash(`largo|${nicho}|${idioma || ''}|${nivel || ''}|${t}`);
}

/**
 * Reads ideas-largo.csv (read-only). Two layouts, chosen by the header:
 *   - with a "nicho" column: nicho,idioma,nivel,tema,prioridad[,canal] (idioma/nivel may be empty
 *     except for the idiomas niche; an empty nicho means idiomas)
 *   - legacy: idioma,nivel,tema,prioridad[,canal] (every row is idiomas)
 * Rows with an invalid niche, an unknown language/level or an empty topic are skipped.
 * @returns {{ clave, nicho, idioma, nivel, tema, prioridad, canal, orden }[]}
 */
function leerIdeasLargo(rutaCsv = RUTA_CSV_LARGO) {
  return leerCsv(rutaCsv, {
    requeridas: cabecera => (cabecera.includes('nicho') ? ['nicho', 'tema'] : ['idioma', 'nivel', 'tema']),
    nombreArchivo: 'ideas-largo.csv',
    fila: (get, orden) => {
      const nicho = get('nicho').trim().toLowerCase() || NICHO_LARGO_DEFAULT;
      const idioma = get('idioma').trim().toLowerCase();
      const nivel = get('nivel').trim().toUpperCase();
      const tema = limpiarTexto(get('tema'));
      if (!RE_ID.test(nicho) || nicho.length > 40 || !tema) return null;
      if ((idioma || nicho === NICHO_LARGO_DEFAULT) && !IDIOMAS_CURSO.includes(idioma)) return null;
      if ((nivel || nicho === NICHO_LARGO_DEFAULT) && !NIVELES.includes(nivel)) return null;
      return {
        clave: claveIdeaLargo(nicho, idioma, nivel, tema), nicho, idioma: idioma || null, nivel: nivel || null, tema,
        prioridad: leerPrioridad(get('prioridad')), canal: leerCanal(get('canal')), orden,
      };
    },
  });
}

function leerEstado(rutaEstado = RUTA_ESTADO) {
  try {
    const e = JSON.parse(fs.readFileSync(rutaEstado, 'utf-8'));
    return { usadas: e.usadas || {}, usoNicho: e.usoNicho || {}, ciclo: e.ciclo || 1 };
  } catch {
    return { usadas: {}, usoNicho: {}, ciclo: 1 };
  }
}

/**
 * Priority first; among equal priorities the group used longest ago wins (never-used first),
 * then CSV order. When every item has been used, the usage state is reset (new cycle).
 * `usoNicho` stores the last use per rotation group (niche for shorts, language-level for long videos).
 */
function elegir(items, rutaEstado, grupoDe, etiqueta) {
  if (!items.length) return null;
  const estado = leerEstado(rutaEstado);
  let libres = items.filter(i => !estado.usadas[i.clave]);
  if (!libres.length) {
    const claves = new Set(items.map(i => i.clave));
    for (const clave of Object.keys(estado.usadas)) if (claves.has(clave)) delete estado.usadas[clave];
    estado.ciclo++;
    escribirJsonAtomico(rutaEstado, estado);
    console.log(`[${etiqueta}] Todas las ideas usadas: se reinicia el ciclo (${estado.ciclo}).`);
    libres = items;
  }
  const uso = i => estado.usoNicho[grupoDe(i)] || '';
  libres.sort((a, b) => a.prioridad - b.prioridad || uso(a).localeCompare(uso(b)) || a.orden - b.orden);
  return libres[0];
}

function marcar(idea, grupo, rutaEstado, fecha) {
  const estado = leerEstado(rutaEstado);
  const iso = fecha.toISOString();
  estado.usadas[idea.clave] = iso;
  estado.usoNicho[grupo] = iso;
  escribirJsonAtomico(rutaEstado, estado);
}

function resumirCon(leer, rutaCsv, rutaEstado) {
  try {
    const items = leer(rutaCsv);
    const estado = leerEstado(rutaEstado);
    return { total: items.length, usadas: items.filter(i => estado.usadas[i.clave]).length, ciclo: estado.ciclo };
  } catch (e) {
    return { error: e.message };
  }
}

// Idiomas keeps the legacy language-level groups so the stored rotation order is preserved
const grupoLargo = i => ((i.nicho || NICHO_LARGO_DEFAULT) === NICHO_LARGO_DEFAULT ? `${i.idioma}-${i.nivel}` : `nicho:${i.nicho}`);
const filtroLargo = ({ nicho, idioma, nivel }) => i =>
  (!nicho || i.nicho === nicho) && (!idioma || i.idioma === idioma) && (!nivel || i.nivel === nivel);

/**
 * Picks the unused idea with the highest priority, rotating niches.
 * @param {{ rutaCsv?, rutaEstado?, nichosValidos?: Set<string> }} [opciones]
 *   nichosValidos - if given, ideas of other niches are ignored
 * @returns {object|null} the idea, or null if the CSV has no valid ideas
 */
function seleccionarIdea({ rutaCsv = RUTA_CSV, rutaEstado = RUTA_ESTADO, nichosValidos } = {}) {
  const items = leerIdeas(rutaCsv).filter(i => !nichosValidos || nichosValidos.has(i.nicho));
  return elegir(items, rutaEstado, i => i.nicho, 'ideas');
}

/** Records an idea as used (only call after the pipeline succeeded). */
function marcarUsada(idea, { rutaEstado = RUTA_ESTADO, fecha = new Date() } = {}) {
  marcar(idea, idea.nicho, rutaEstado, fecha);
}

function resumen({ rutaCsv = RUTA_CSV, rutaEstado = RUTA_ESTADO } = {}) {
  return resumirCon(leerIdeas, rutaCsv, rutaEstado);
}

/**
 * Same selection logic over ideas-largo.csv, rotating language-level pairs (idiomas) or niches.
 * @param {{ rutaCsv?, rutaEstado?, nicho?, idioma?, nivel? }} [opciones] - nicho/idioma/nivel filter the rows when given.
 *   The cycle resets per filtered subset, so tasks with different filters do not reset each other's ideas.
 */
function seleccionarIdeaLargo({ rutaCsv = RUTA_CSV_LARGO, rutaEstado = RUTA_ESTADO_LARGO, nicho, idioma, nivel } = {}) {
  const items = leerIdeasLargo(rutaCsv).filter(filtroLargo({ nicho, idioma, nivel }));
  return elegir(items, rutaEstado, grupoLargo, 'ideas-largo');
}

function marcarUsadaLargo(idea, { rutaEstado = RUTA_ESTADO_LARGO, fecha = new Date() } = {}) {
  marcar(idea, grupoLargo(idea), rutaEstado, fecha);
}

/** Totals over ideas-largo.csv (optionally one niche), plus a per-niche breakdown. */
function resumenLargo({ rutaCsv = RUTA_CSV_LARGO, rutaEstado = RUTA_ESTADO_LARGO, nicho } = {}) {
  try {
    const items = leerIdeasLargo(rutaCsv).filter(filtroLargo({ nicho }));
    const estado = leerEstado(rutaEstado);
    const porNicho = {};
    let usadas = 0;
    for (const i of items) {
      const n = (porNicho[i.nicho] ||= { total: 0, usadas: 0 });
      n.total++;
      if (estado.usadas[i.clave]) { n.usadas++; usadas++; }
    }
    return { total: items.length, usadas, ciclo: estado.ciclo, porNicho };
  } catch (e) {
    return { error: e.message };
  }
}

module.exports = {
  leerIdeas, seleccionarIdea, marcarUsada, resumen, parsearCsv,
  leerIdeasLargo, seleccionarIdeaLargo, marcarUsadaLargo, resumenLargo, NICHO_LARGO_DEFAULT,
};
