const fs = require('fs');
const path = require('path');
const { AsyncLocalStorage } = require('async_hooks');
const { escribirJsonAtomico } = require('../utils/archivos');

// Public list prices in USD. Review them in the periodic API review (see CLAUDE.md):
// they drift and new models default to the `_desconocido` entries, flagged as estimated.
// chat: per 1M tokens · imagen: per image · tts: per 1M characters · whisper: per minute.
const PRECIOS_BASE = {
  chat: {
    'gpt-4o-mini': { entrada: 0.15, salida: 0.60 },
    'gpt-4o': { entrada: 2.50, salida: 10.00 },
    _desconocido: { entrada: 5.00, salida: 20.00 },
  },
  imagen: {
    'gpt-image-2': {
      '1024x1024': { low: 0.011, medium: 0.042, high: 0.167 },
      '1024x1536': { low: 0.016, medium: 0.063, high: 0.25 },
      '1536x1024': { low: 0.016, medium: 0.063, high: 0.25 },
    },
    'gpt-image-1-mini': {
      '1024x1024': { low: 0.005, medium: 0.011, high: 0.036 },
      '1024x1536': { low: 0.006, medium: 0.015, high: 0.052 },
      '1536x1024': { low: 0.006, medium: 0.015, high: 0.052 },
    },
    'gemini-2.5-flash-image': 0.039,
    'gemini-3.1-flash-image': 0.067, // 1K output, the API default size
    'imagen-3.0-generate-002': 0.04,
    _desconocido: 0.08,
  },
  tts: {
    'google-standard': 4,
    'google-wavenet': 16,
    'google-neural2': 16,
    'google-chirp3-hd': 30,
    'google-studio': 160,
    'tts-1': 15,
    'tts-1-hd': 30,
    'gpt-4o-mini-tts': 15,
    _desconocido: 30,
  },
  whisper: {
    'whisper-1': 0.006,
    _desconocido: 0.006,
  },
};

const ARCHIVO_DEFAULT = path.join(__dirname, '..', 'output', 'costes.json');
const DIAS_RETENIDOS = 60;
const TZ_DEFAULT = 'America/Mexico_City';
const MODOS = new Set(['observe', 'warn', 'cap']);

const contexto = new AsyncLocalStorage();

class ErrorPresupuesto extends Error {
  constructor(motivo, datos = {}) {
    super(`Presupuesto excedido: ${motivo}`);
    this.name = 'ErrorPresupuesto';
    this.code = 'PRESUPUESTO';
    this.motivo = motivo;
    Object.assign(this, datos);
  }
}

// ---------- prices ----------

const esObjeto = v => v && typeof v === 'object' && !Array.isArray(v);

function fusionar(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    out[k] = esObjeto(v) && esObjeto(base[k]) ? fusionar(base[k], v) : v;
  }
  return out;
}

let preciosCache = null;

function precios() {
  if (preciosCache) return preciosCache;
  preciosCache = PRECIOS_BASE;
  const ruta = process.env.COSTES_PRECIOS_JSON;
  if (ruta) {
    try {
      const extra = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
      if (!esObjeto(extra)) throw new Error('no es un objeto JSON');
      preciosCache = fusionar(PRECIOS_BASE, extra);
    } catch (err) {
      console.warn(`[costes] COSTES_PRECIOS_JSON ignorado (${err.message}); se usan los precios por defecto.`);
    }
  }
  return preciosCache;
}

function recargarPrecios() {
  preciosCache = null;
  return precios();
}

// Longest key that prefixes the model, so "gpt-4o-mini-2024-07-18" maps to gpt-4o-mini, not gpt-4o
function buscarModelo(tabla, modelo) {
  if (!tabla || !modelo) return null;
  if (tabla[modelo] !== undefined) return modelo;
  let mejor = null;
  for (const k of Object.keys(tabla)) {
    if (k !== '_desconocido' && modelo.startsWith(k) && (!mejor || k.length > mejor.length)) mejor = k;
  }
  return mejor;
}

const num = v => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : 0);

/**
 * USD for a usage record. unidades by servicio:
 *  chat { entrada, salida } tokens · imagen { imagenes, calidad, tamano } · tts { caracteres } · whisper { segundos }
 * @returns {{ usd: number, estimado: boolean }}
 */
function calcularCoste({ servicio, modelo, unidades = {} }) {
  const tabla = precios()[servicio];
  if (!tabla) return { usd: 0, estimado: true };
  const clave = buscarModelo(tabla, modelo);
  const precio = clave ? tabla[clave] : tabla._desconocido;
  let estimado = !clave || !!unidades.estimado;
  let usd = 0;

  if (servicio === 'chat') {
    usd = (num(unidades.entrada) * num(precio?.entrada) + num(unidades.salida) * num(precio?.salida)) / 1e6;
  } else if (servicio === 'imagen') {
    let porImagen = precio;
    if (esObjeto(precio)) {
      const tamano = precio[unidades.tamano] || precio['1024x1536'] || Object.values(precio)[0];
      porImagen = esObjeto(tamano) ? tamano[unidades.calidad] ?? tamano.medium : tamano;
      if (!precio[unidades.tamano] || !esObjeto(tamano) || tamano[unidades.calidad] === undefined) estimado = true;
    }
    usd = num(unidades.imagenes ?? 1) * num(porImagen);
  } else if (servicio === 'tts') {
    usd = num(unidades.caracteres) * num(precio) / 1e6;
  } else if (servicio === 'whisper') {
    usd = num(unidades.segundos) / 60 * num(precio);
  }
  return { usd: Math.round(usd * 1e6) / 1e6, estimado };
}

// ---------- daily persistence ----------

let archivoOverride = null;
let diario = null;
let diarioRuta = null;

// Under `node --test` nothing is written unless a file is set explicitly, so mocked runs never touch output/
function rutaArchivo() {
  if (archivoOverride) return archivoOverride;
  if (process.env.COSTES_ARCHIVO) return process.env.COSTES_ARCHIVO;
  return process.env.NODE_TEST_CONTEXT ? null : ARCHIVO_DEFAULT;
}

function configurarArchivoCostes(ruta) {
  archivoOverride = ruta || null;
  diario = null;
  diarioRuta = null;
}

function fechaLocal(fecha = new Date()) {
  const opciones = { year: 'numeric', month: '2-digit', day: '2-digit' };
  try {
    return new Intl.DateTimeFormat('en-CA', { ...opciones, timeZone: process.env.SCHEDULER_TZ || TZ_DEFAULT }).format(fecha);
  } catch {
    return new Intl.DateTimeFormat('en-CA', { ...opciones, timeZone: TZ_DEFAULT }).format(fecha);
  }
}

function cargarDiario() {
  const ruta = rutaArchivo();
  if (diario && diarioRuta === ruta) return diario;
  diarioRuta = ruta;
  diario = { dias: {} };
  if (!ruta) return diario;
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
    if (esObjeto(datos?.dias)) diario = { dias: datos.dias };
  } catch (err) {
    if (err.code !== 'ENOENT') console.warn(`[costes] No se pudo leer ${ruta}: ${err.message}`);
  }
  return diario;
}

function acumularDia(partida) {
  const d = cargarDiario();
  const dia = fechaLocal();
  const entrada = d.dias[dia] || (d.dias[dia] = { totalUsd: 0, porServicio: {} });
  entrada.totalUsd = Math.round((num(entrada.totalUsd) + partida.usd) * 1e6) / 1e6;
  entrada.porServicio[partida.servicio] = Math.round((num(entrada.porServicio[partida.servicio]) + partida.usd) * 1e6) / 1e6;

  const dias = Object.keys(d.dias).sort();
  for (const viejo of dias.slice(0, Math.max(0, dias.length - DIAS_RETENIDOS))) delete d.dias[viejo];

  if (!diarioRuta) return;
  try {
    fs.mkdirSync(path.dirname(diarioRuta), { recursive: true });
    escribirJsonAtomico(diarioRuta, d);
  } catch (err) {
    console.warn(`[costes] No se pudo guardar ${diarioRuta}: ${err.message}`);
  }
}

/** USD spent today (local date in SCHEDULER_TZ). */
function gastoDelDia(fecha) {
  try {
    return num(cargarDiario().dias[fecha || fechaLocal()]?.totalUsd);
  } catch {
    return 0;
  }
}

/** Copy of the persisted per-day totals ({ 'YYYY-MM-DD': { totalUsd, porServicio } }). */
function historialDiario() {
  return JSON.parse(JSON.stringify(cargarDiario().dias));
}

// ---------- per-job context ----------

/** Runs fn with its own cost context; costs recorded anywhere below it accumulate there. */
function ejecutarConCostes(trabajo, fn) {
  const store = { id: trabajo?.id ?? null, tipo: trabajo?.tipo ?? null, inicio: new Date().toISOString(), totalUsd: 0, partidas: [] };
  return contexto.run(store, () => {
    const r = fn();
    // A request still in flight after the job settles must not write over the state of a resumed run
    const soltar = () => { store.alRegistrar = null; };
    if (typeof r?.then === 'function') r.then(soltar, soltar);
    else soltar();
    return r;
  });
}

/** Calls fn after every cost recorded in the current job, until the job settles. No-op outside a job. */
function alRegistrarCoste(fn) {
  const store = contexto.getStore();
  if (store) store.alRegistrar = fn;
}

/**
 * Records actual usage. Never throws: a failure here must not break the pipeline.
 * @returns {object|null} the recorded partida
 */
function registrarCoste({ servicio, modelo, unidades = {}, detalle } = {}) {
  if (!servicio) return null;
  try {
    const { usd, estimado } = calcularCoste({ servicio, modelo, unidades });
    const partida = { servicio, modelo: modelo || null, unidades, usd, estimado, detalle: detalle || null, fecha: new Date().toISOString() };
    const store = contexto.getStore();
    if (store) {
      store.partidas.push(partida);
      store.totalUsd = Math.round((store.totalUsd + usd) * 1e6) / 1e6;
    }
    acumularDia(partida);
    if (store?.alRegistrar) {
      try {
        store.alRegistrar(partida);
      } catch (err) {
        console.warn(`[costes] No se pudo guardar el gasto del trabajo ${store.id}: ${err.message}`);
      }
    }
    return partida;
  } catch (err) {
    console.warn(`[costes] No se pudo registrar el coste (${servicio}/${modelo}): ${err.message}`);
    return null;
  }
}

/** Costs of the current job context, or null outside one. */
function costesActuales() {
  const store = contexto.getStore();
  if (!store) return null;
  const porServicio = {};
  for (const p of store.partidas) porServicio[p.servicio] = Math.round(((porServicio[p.servicio] || 0) + p.usd) * 1e6) / 1e6;
  return {
    id: store.id, tipo: store.tipo, inicio: store.inicio,
    totalUsd: store.totalUsd,
    estimado: store.partidas.some(p => p.estimado),
    porServicio,
    partidas: store.partidas.map(p => ({ ...p })),
  };
}

// ---------- budget ----------

function leerTope(nombre, porDefecto) {
  const v = parseFloat(process.env[nombre]);
  return Number.isFinite(v) && v >= 0 ? v : porDefecto;
}

function configPresupuesto() {
  const modo = (process.env.COSTES_MODO || 'observe').toLowerCase();
  return {
    modo: MODOS.has(modo) ? modo : 'observe',
    topeDiario: leerTope('COSTES_TOPE_DIARIO_USD', 10),
    topeTrabajo: leerTope('COSTES_TOPE_TRABAJO_USD', 2),
  };
}

/**
 * Checks whether spending estimadoUsd more fits the daily and per-job caps.
 * observe: always ok · warn: ok with motivo · cap: ok:false when a cap would be exceeded.
 */
function verificarPresupuesto({ estimadoUsd = 0 } = {}) {
  const { modo, topeDiario, topeTrabajo } = configPresupuesto();
  const estimado = num(estimadoUsd);
  const gastoDia = gastoDelDia();
  const gastoTrabajo = contexto.getStore()?.totalUsd || 0;

  let motivo = null;
  if (gastoDia + estimado > topeDiario) {
    motivo = `tope diario de $${topeDiario.toFixed(2)} (gastado hoy $${gastoDia.toFixed(2)} + estimado $${estimado.toFixed(2)})`;
  } else if (gastoTrabajo + estimado > topeTrabajo) {
    motivo = `tope por trabajo de $${topeTrabajo.toFixed(2)} (trabajo $${gastoTrabajo.toFixed(2)} + estimado $${estimado.toFixed(2)})`;
  }
  if (motivo && modo === 'warn') console.warn(`[costes] Aviso: ${motivo}`);

  return { ok: !(motivo && modo === 'cap'), motivo, modo, gastoDia, gastoTrabajo, tope: topeDiario, topeTrabajo };
}

/** Same as verificarPresupuesto but throws ErrorPresupuesto when not ok. */
function asegurarPresupuesto(opciones) {
  const r = verificarPresupuesto(opciones);
  if (!r.ok) throw new ErrorPresupuesto(r.motivo, r);
  return r;
}

// ---------- estimates ----------

const CARACTERES_POR_PALABRA = 6;
const PALABRAS_POR_SEGUNDO = 2.5;

/**
 * Rough cost of a short before running it.
 * @returns {{ totalUsd: number, desglose: { servicio, modelo, usd }[] }}
 */
function estimarShort({ cantidadImagenes = 5, modeloImagen, apiImagen = 'openai', tts = 'google', palabras = 150, quality = 'medium', animado = false } = {}) {
  const n = animado ? 0 : Math.max(0, Math.round(num(cantidadImagenes)));
  const p = num(palabras) || 150;
  const google = apiImagen === 'google';
  const modelo = modeloImagen || (google ? 'gemini-2.5-flash-image' : 'gpt-image-2');

  const items = [
    // draft + improvement of the script
    { servicio: 'chat', modelo: 'gpt-4o', unidades: { entrada: 4000, salida: Math.ceil(p * 4) } },
    // caption, storyboard / visual prompts, YouTube metadata
    { servicio: 'chat', modelo: 'gpt-4o-mini', unidades: { entrada: 3000 + 1500 * n, salida: 600 + 250 * n } },
    animado
      // scene director
      ? { servicio: 'chat', modelo: 'gpt-4o', unidades: { entrada: 1500 + p * 2, salida: 700 } }
      : { servicio: 'imagen', modelo, unidades: { imagenes: n, calidad: quality, tamano: '1024x1536' } },
    { servicio: 'tts', modelo: tts === 'openai' ? 'tts-1' : 'google-neural2', unidades: { caracteres: p * CARACTERES_POR_PALABRA } },
    { servicio: 'whisper', modelo: 'whisper-1', unidades: { segundos: p / PALABRAS_POR_SEGUNDO } },
  ];
  const desglose = items.map(i => ({ servicio: i.servicio, modelo: i.modelo, usd: calcularCoste(i).usd }));
  const totalUsd = Math.round(desglose.reduce((a, d) => a + d.usd, 0) * 1e4) / 1e4;
  return { totalUsd, desglose };
}

// ---------- helpers for instrumented services ----------

/** Google TTS price key from a voice name (es-US-Neural2-A, de-DE-Chirp3-HD-Achird...). */
function modeloTtsGoogle(nombreVoz = '') {
  if (/Chirp3?-HD/i.test(nombreVoz)) return 'google-chirp3-hd';
  if (/Neural2/i.test(nombreVoz)) return 'google-neural2';
  if (/Wavenet/i.test(nombreVoz)) return 'google-wavenet';
  if (/Studio/i.test(nombreVoz)) return 'google-studio';
  if (/Standard/i.test(nombreVoz)) return 'google-standard';
  return 'google-desconocido';
}

/** Rough audio length from the file size (MP3 ~128 kbps) when the duration is unknown. */
function segundosPorTamano(rutaAudio, kbps = 128) {
  try {
    return fs.statSync(rutaAudio).size * 8 / (kbps * 1000);
  } catch {
    return 0;
  }
}

module.exports = {
  PRECIOS_BASE,
  ErrorPresupuesto,
  precios, recargarPrecios, calcularCoste,
  ejecutarConCostes, registrarCoste, alRegistrarCoste, costesActuales,
  gastoDelDia, historialDiario, fechaLocal, configurarArchivoCostes,
  verificarPresupuesto, asegurarPresupuesto, configPresupuesto,
  estimarShort,
  modeloTtsGoogle, segundosPorTamano,
};
