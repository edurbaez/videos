const path = require('path');
const fs = require('fs');
const cron = require('node-cron');
const { v4: uuidv4 } = require('uuid');
const seg = require('./middleware/seguridad');
const { escribirJsonAtomico } = require('./utils/archivos');
const { ts } = require('./utils/log');
const { IDIOMAS_CURSO, NIVELES } = require('./utils/constantes');
const { cola } = require('./lib/cola');
const { estadoCuota } = require('./services/cuotaYoutube');
const { resolverOpcionesYoutube } = require('./lib/opcionesYoutube');
const { listarNichos, cargarNicho } = require('./services/nichos');
const ideas = require('./services/ideas');
const { NICHO_LARGO_DEFAULT } = ideas;
const tendencias = require('./services/tendencias');
const telegram = require('./services/telegram');
const { limpiarOutput, diasRetencion } = require('./services/retencion');
const pipelineShort = require('./pipelines/short');
const pipelineLargo = require('./pipelines/largo');
const costes = require('./services/costes');
const { validarPlataformas } = require('./utils/plataformas');

// Mutable so tests can point state, tasks and idea files to a temp dir
const rutas = {
  estado: path.join(__dirname, 'scheduler-estado.json'),
  tareas: path.join(__dirname, 'scheduler-tareas.json'),
  ideas: {},
  ideasLargo: {},
};
const CRON_RETENCION = '30 3 * * *';
// Lazy and replaceable so tests can mock services/perfilesLargo.js (which older backends do not have)
const dependencias = {
  listarPerfilesLargo: () => require('./services/perfilesLargo').listarPerfilesLargo(),
};
const RETRASO_RECUPERACION_MS = 60_000;
const MARGEN_PUBLICACION_MIN = 30;
const MAX_TAREAS = 50;

// The default task keeps the legacy top-level keys (ultimoIntento/ultimaEjecucion) in scheduler-estado.json
const ID_TAREA_DEFECTO = 'diario';
const RE_ID_TAREA = /^[a-z0-9][a-z0-9_-]{0,39}$/;
const RE_ID = /^[a-zA-Z0-9_-]+$/;
const RE_HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const TIPOS = ['short', 'largo'];
const PRIVACIDADES = ['public', 'unlisted', 'private'];
const ETIQUETA_PRIVACIDAD = { public: 'público', unlisted: 'no listado', private: 'privado' };

const config = () => ({
  habilitado: process.env.SCHEDULER_ENABLED === 'true',
  cron: process.env.SCHEDULER_CRON || '0 9 * * *',
  tz: process.env.SCHEDULER_TZ || 'America/Mexico_City',
});

/** SCHEDULER_PLATAFORMAS (comma list) validated like a request; throws a readable Error when invalid. */
function plataformasScheduler(valor = process.env.SCHEDULER_PLATAFORMAS) {
  const lista = String(valor || '').split(',').map(s => s.trim()).filter(Boolean);
  try {
    return validarPlataformas(lista);
  } catch (err) {
    throw new Error(`SCHEDULER_PLATAFORMAS inválido: ${err.message}`);
  }
}

let tareasCargadas = null; // { origen, tareas, errores }
const trabajos = new Map(); // id → node-cron task
const enCurso = new Set();

// ─── State ──────────────────────────────────────────────────────────────────

function leerEstado() {
  try { return JSON.parse(fs.readFileSync(rutas.estado, 'utf-8')); } catch { return {}; }
}

function estadoTarea(id, e = leerEstado()) {
  if (id === ID_TAREA_DEFECTO) return { ultimoIntento: e.ultimoIntento || null, ultimaEjecucion: e.ultimaEjecucion || null };
  const t = e.tareas?.[id] || {};
  return { ultimoIntento: t.ultimoIntento || null, ultimaEjecucion: t.ultimaEjecucion || null };
}

function guardarEstadoTarea(id, cambios) {
  const e = leerEstado();
  if (id === ID_TAREA_DEFECTO) Object.assign(e, cambios);
  else e.tareas = { ...(e.tareas || {}), [id]: { ...(e.tareas?.[id] || {}), ...cambios } };
  escribirJsonAtomico(rutas.estado, e);
}

// ─── Dates / time zones ─────────────────────────────────────────────────────

/** YYYY-MM-DD of a date in the given time zone. */
const diaEn = (fecha, tz) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(fecha);

function partesEn(ms, tz) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms)).map(x => [x.type, x.value]));
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second };
}

/** Offset (ms) of the zone at a UTC instant: local wall clock minus UTC. */
function desfaseMs(ms, tz) {
  const base = Math.floor(ms / 1000) * 1000;
  const p = partesEn(base, tz);
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - base;
}

/**
 * UTC ms of a local wall-clock time in `tz`. Ambiguous times (DST fall-back) take the first occurrence;
 * non-existent times (DST spring-forward gap) take the instant right after the gap.
 */
function localAUtc(y, m, d, h, mi, tz) {
  const supuesto = Date.UTC(y, m - 1, d, h, mi);
  const DIA = 86_400_000;
  const candidatos = [...new Set([supuesto - DIA, supuesto, supuesto + DIA].map(t => desfaseMs(t, tz)))].map(o => supuesto - o);
  const exactos = candidatos.filter(t => { const p = partesEn(t, tz); return p.d === d && p.h === h && p.mi === mi; });
  return exactos.length ? Math.min(...exactos) : Math.max(...candidatos);
}

/**
 * Next occurrence of any of the given HH:MM times in `tz` that is at least `margenMin` minutes after `ahora`.
 * @param {string|string[]} horas
 * @returns {string|null} ISO UTC, or null if no valid time was given
 */
function calcularPublicacion(horas, tz, ahora = new Date(), margenMin = MARGEN_PUBLICACION_MIN) {
  const lista = (Array.isArray(horas) ? horas : [horas]).filter(h => typeof h === 'string' && RE_HORA.test(h));
  if (!lista.length) return null;
  const limite = ahora.getTime() + margenMin * 60_000;
  const hoy = partesEn(ahora.getTime(), tz);
  let mejor = Infinity;
  for (const hora of lista) {
    const [h, mi] = hora.split(':').map(Number);
    for (let k = 0; k <= 3; k++) {
      const dia = new Date(Date.UTC(hoy.y, hoy.m - 1, hoy.d + k));
      const t = localAUtc(dia.getUTCFullYear(), dia.getUTCMonth() + 1, dia.getUTCDate(), h, mi, tz);
      if (t >= limite) { mejor = Math.min(mejor, t); break; }
    }
  }
  return Number.isFinite(mejor) ? new Date(mejor).toISOString() : null;
}

const formatearLocal = (iso, tz) => new Intl.DateTimeFormat('es-MX', { timeZone: tz, dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

// ─── Tasks ──────────────────────────────────────────────────────────────────

function tareaDefecto(cronExpr) {
  return { id: ID_TAREA_DEFECTO, tipo: 'short', cron: cronExpr, activo: true, canal: null, privacidad: null, publicarA: null, nichos: null, largo: null };
}

/** Profile used when services/perfilesLargo.js is missing or fails: today's language lessons. */
function perfilIdiomas(limites = pipelineLargo.LIMITES) {
  return {
    id: NICHO_LARGO_DEFAULT, nombre: 'Idiomas', requiereIdioma: true,
    minutos: { min: limites.minMinutos, max: limites.maxMinutos, default: Math.min(limites.maxMinutos, Math.max(limites.minMinutos, 10)) },
    formatos: ['monologo', 'dialogo'],
    defaults: { formato: 'monologo', genero: 'masculino', segundosPorImagen: limites.segundosPorImagen, tts: 'google' },
  };
}

const esPerfilValido = p => p && typeof p.id === 'string' && RE_ID.test(p.id)
  && Number.isInteger(p.minutos?.min) && Number.isInteger(p.minutos?.max) && Number.isInteger(p.minutos?.default)
  && Array.isArray(p.formatos) && p.formatos.length && p.defaults && typeof p.defaults === 'object';

/**
 * Long-video profiles for task validation. The module is required lazily because it may not exist
 * (older backend); any failure falls back to the idiomas profile only.
 */
function perfilesLargoDisponibles(limites = pipelineLargo.LIMITES, cargar = dependencias.listarPerfilesLargo) {
  try {
    const lista = cargar();
    const validos = Array.isArray(lista) ? lista.filter(esPerfilValido) : [];
    if (validos.length) return validos;
  } catch (err) {
    if (err?.code !== 'MODULE_NOT_FOUND') console.error(`[scheduler] No se pudieron cargar los perfiles de video largo: ${err.message}`);
  }
  return [perfilIdiomas(limites)];
}

/**
 * Validates and normalizes one task definition. Throws Error with a readable reason.
 * @param {object} t
 * @param {{ nichosValidos: Set<string>, limitesLargo?: { minMinutos, maxMinutos }, perfilesLargo?: object[] }} ctx
 *   perfilesLargo defaults to the idiomas profile built from limitesLargo
 */
function validarTarea(t, { nichosValidos, limitesLargo, perfilesLargo = [perfilIdiomas(limitesLargo)] }) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) throw new Error('no es un objeto');
  if (typeof t.id !== 'string' || !RE_ID_TAREA.test(t.id)) throw new Error('"id" debe ser un slug (a-z, 0-9, - y _, máx. 40)');
  if (!TIPOS.includes(t.tipo)) throw new Error(`"tipo" debe ser ${TIPOS.join(' | ')}`);
  if (typeof t.cron !== 'string' || !cron.validate(t.cron)) throw new Error('"cron" inválido');
  if (t.activo !== undefined && typeof t.activo !== 'boolean') throw new Error('"activo" debe ser booleano');
  if (t.canal != null && (typeof t.canal !== 'string' || !RE_ID.test(t.canal))) throw new Error('"canal" inválido');
  if (t.privacidad != null && !PRIVACIDADES.includes(t.privacidad)) throw new Error(`"privacidad" debe ser ${PRIVACIDADES.join(' | ')}`);
  if (t.publicarA != null && (typeof t.publicarA !== 'string' || !RE_HORA.test(t.publicarA))) throw new Error('"publicarA" debe ser HH:MM (00:00–23:59)');

  const tarea = {
    id: t.id, tipo: t.tipo, cron: t.cron, activo: t.activo !== false,
    canal: t.canal || null, privacidad: t.privacidad || null, publicarA: t.publicarA || null, nichos: null, largo: null,
  };

  if (t.tipo === 'short' && t.nichos != null) {
    if (!Array.isArray(t.nichos) || !t.nichos.length || t.nichos.some(n => typeof n !== 'string' || !RE_ID.test(n))) {
      throw new Error('"nichos" debe ser una lista no vacía de ids');
    }
    const desconocidos = t.nichos.filter(n => !nichosValidos.has(n));
    if (desconocidos.length) throw new Error(`nichos desconocidos: ${desconocidos.join(', ')}`);
    tarea.nichos = [...new Set(t.nichos)];
  }

  if (t.tipo === 'largo') {
    const l = t.largo;
    if (!l || typeof l !== 'object' || Array.isArray(l)) throw new Error('"largo" es obligatorio en tareas de tipo largo');
    const nicho = l.nicho ?? NICHO_LARGO_DEFAULT;
    if (typeof nicho !== 'string' || !RE_ID.test(nicho)) throw new Error('"largo.nicho" inválido');
    const perfil = perfilesLargo.find(p => p.id === nicho);
    if (!perfil) throw new Error(`"largo.nicho" debe ser ${perfilesLargo.map(p => p.id).join(' | ')}`);

    let idioma = null, nivel = null;
    if (perfil.requiereIdioma) {
      if (!IDIOMAS_CURSO.includes(l.idioma)) throw new Error(`"largo.idioma" debe ser ${IDIOMAS_CURSO.join(' | ')}`);
      if (!NIVELES.includes(l.nivel)) throw new Error(`"largo.nivel" debe ser ${NIVELES.join(' | ')}`);
      idioma = l.idioma;
      nivel = l.nivel;
    }
    const { min, max } = perfil.minutos;
    const minutos = l.minutos ?? perfil.minutos.default;
    if (!Number.isInteger(minutos) || minutos < min || minutos > max) {
      throw new Error(`"largo.minutos" debe ser un entero entre ${min} y ${max} (perfil ${nicho})`);
    }
    const formato = l.formato ?? perfil.defaults.formato;
    if (!perfil.formatos.includes(formato)) throw new Error(`"largo.formato" debe ser ${perfil.formatos.join(' | ')}`);
    if (l.genero != null && !['masculino', 'femenino'].includes(l.genero)) throw new Error('"largo.genero" debe ser masculino | femenino');
    if (l.tts != null && !['google', 'openai'].includes(l.tts)) throw new Error('"largo.tts" debe ser google | openai');
    tarea.largo = {
      nicho, idioma, nivel, minutos, formato,
      genero: l.genero || perfil.defaults.genero || 'masculino',
      tts: l.tts || perfil.defaults.tts || 'google',
    };
  }
  return tarea;
}

/**
 * Loads scheduler-tareas.json. Without the file, the single legacy task (SCHEDULER_CRON short) is used.
 * Invalid tasks are skipped and reported in `errores`; an unreadable file yields no tasks.
 * @returns {{ origen: 'archivo'|'defecto', tareas: object[], errores: string[] }}
 */
function cargarTareas({ ruta = rutas.tareas, cronDefecto = config().cron, nichosValidos, limitesLargo = pipelineLargo.LIMITES, perfilesLargo } = {}) {
  if (!fs.existsSync(ruta)) return { origen: 'defecto', tareas: [tareaDefecto(cronDefecto)], errores: [] };

  let datos;
  try {
    datos = JSON.parse(fs.readFileSync(ruta, 'utf-8').replace(/^﻿/, ''));
  } catch (err) {
    return { origen: 'archivo', tareas: [], errores: [`scheduler-tareas.json no es JSON válido: ${err.message}`] };
  }
  const lista = Array.isArray(datos) ? datos : datos?.tareas;
  if (!Array.isArray(lista)) return { origen: 'archivo', tareas: [], errores: ['scheduler-tareas.json debe ser una lista o { "tareas": [...] }'] };

  const nichos = nichosValidos || new Set(listarNichos().map(n => n.id));
  const perfiles = perfilesLargo || (lista.some(t => t?.tipo === 'largo') ? perfilesLargoDisponibles(limitesLargo) : []);
  const tareas = [];
  const errores = [];
  lista.forEach((t, i) => {
    const nombre = typeof t?.id === 'string' ? `"${t.id.slice(0, 40)}"` : `#${i + 1}`;
    if (tareas.length >= MAX_TAREAS) { errores.push(`Tarea ${nombre}: se supera el máximo de ${MAX_TAREAS} tareas`); return; }
    try {
      const tarea = validarTarea(t, { nichosValidos: nichos, limitesLargo, perfilesLargo: perfiles });
      if (tareas.some(x => x.id === tarea.id)) throw new Error('id duplicado');
      tareas.push(tarea);
    } catch (err) {
      errores.push(`Tarea ${nombre}: ${err.message}`);
    }
  });
  return { origen: 'archivo', tareas, errores };
}

function obtenerTareas() {
  if (!tareasCargadas) {
    try { tareasCargadas = cargarTareas(); } catch (err) { tareasCargadas = { origen: 'archivo', tareas: [], errores: [err.message] }; }
  }
  return tareasCargadas;
}

const listarTareas = () => obtenerTareas().tareas;

// ─── Runs ───────────────────────────────────────────────────────────────────

async function avisar(texto) {
  try { await telegram.enviarTexto(texto); } catch (err) { console.error(`[${ts()}] Scheduler: aviso a Telegram falló: ${err.message}`); }
}

function horariosNicho(nichoConfig) {
  const y = nichoConfig?.youtube || {};
  return [y.publicarA, ...(Array.isArray(y.horarios) ? y.horarios : [])].filter(h => typeof h === 'string' && RE_HORA.test(h));
}

/**
 * Upload options for an automated run. No channel → no upload; an unknown/unauthorized channel
 * or an invalid date → no upload plus a warning. Privacy: task value, else 'public' when scheduled, else 'unlisted'.
 */
function opcionesYoutube({ canal, privacidad, horarios = [], tz, modo, ahora = new Date() }) {
  if (!canal) return { opciones: resolverOpcionesYoutube({}, modo), aviso: null };
  const publicarYoutubeEn = horarios.length ? calcularPublicacion(horarios, tz, ahora) : null;
  const privacidadYoutube = privacidad || (publicarYoutubeEn ? 'public' : 'unlisted');
  try {
    return { opciones: resolverOpcionesYoutube({ subirYoutube: true, canalYoutube: canal, privacidadYoutube, publicarYoutubeEn }, modo), aviso: null };
  } catch (err) {
    return { opciones: resolverOpcionesYoutube({}, modo), aviso: `YouTube: ${err.message} Se genera sin subir.` };
  }
}

/** Full pipeline params through pipelines/largo.js (profile defaults and limits live there). */
function construirParamsLargo({ id = 'largo-' + uuidv4(), idea, largo, youtube }) {
  if (typeof pipelineLargo.construirParams !== 'function') {
    throw new Error('pipelines/largo.js no exporta construirParams(): actualiza el backend de videos largos.');
  }
  return pipelineLargo.construirParams({
    id,
    nicho: largo.nicho,
    tema: seg.sanitizarTema(idea.tema),
    ...(largo.idioma ? { idioma: idea.idioma, nivel: idea.nivel } : {}),
    minutos: largo.minutos,
    formato: largo.formato,
    genero: largo.genero,
    tts: largo.tts,
    modo: 'video',
    palabras: '',
    apiImagen: 'google',
    modeloImagen: seg.MODELO_IMAGEN_GOOGLE_DEFAULT,
    youtube,
  });
}

const emisorLog = id => (evento, datos) => {
  if (evento === 'en_cola') console.log(`[${ts()}] Scheduler [${id}]: en cola, posición ${datos.posicion}`);
};

async function prepararShort(tarea, tz) {
  const todos = listarNichos().map(n => n.id);
  const nichosValidos = new Set(tarea.nichos ? todos.filter(n => tarea.nichos.includes(n)) : todos);
  const idea = ideas.seleccionarIdea({ ...rutas.ideas, nichosValidos });
  if (!idea) return { sinIdeas: 'ideas.csv' };

  const nichoConfig = cargarNicho(idea.nicho);
  const contexto = await tendencias.obtenerTendencia(idea.idea_base, nichoConfig);
  const horarios = tarea.publicarA ? [tarea.publicarA] : horariosNicho(nichoConfig);
  const { opciones: youtube, aviso } = opcionesYoutube({
    canal: idea.canal || tarea.canal || nichoConfig.youtube?.canal || null, privacidad: tarea.privacidad, horarios, tz,
  });
  const id = uuidv4();
  const params = pipelineShort.construirParams({
    id, tema: idea.idea_base, nicho: idea.nicho, nichoConfig, contexto: contexto || null, youtube,
    plataformas: plataformasScheduler(), ideaScheduler: { clave: idea.clave, nicho: idea.nicho },
  });
  return {
    id, idea, youtube, aviso,
    estimadoUsd: typeof pipelineShort.estimarCoste === 'function' ? pipelineShort.estimarCoste(params) : 0,
    titulo: nichoConfig.nombre,
    texto: idea.idea_base,
    log: `nicho=${idea.nicho} idea="${idea.idea_base}" tendencia=${contexto ? `"${contexto}"` : 'no'}`,
    datos: { nicho: idea.nicho, tema: idea.idea_base, contexto },
    ejecutar: emit => pipelineShort.ejecutar(params, emit),
    marcar: () => ideas.marcarUsada(idea, rutas.ideas),
  };
}

async function prepararLargo(tarea, tz) {
  const { nicho, idioma, nivel } = tarea.largo;
  const idea = ideas.seleccionarIdeaLargo({ ...rutas.ideasLargo, nicho, idioma: idioma || undefined, nivel: nivel || undefined });
  if (!idea) return { sinIdeas: `ideas-largo.csv (nicho ${nicho})` };

  const { opciones: youtube, aviso } = opcionesYoutube({
    canal: idea.canal || tarea.canal || null, privacidad: tarea.privacidad, horarios: tarea.publicarA ? [tarea.publicarA] : [], tz, modo: 'video',
  });
  const params = construirParamsLargo({ idea, largo: tarea.largo, youtube });
  const etiquetaIdioma = idioma ? `${idea.idioma.toUpperCase()} ${idea.nivel}` : nicho;
  return {
    id: params.id, idea, youtube, aviso,
    titulo: `${etiquetaIdioma}, ${params.minutos} min`,
    texto: idea.tema,
    log: `nicho=${nicho}${idioma ? ` idioma=${idea.idioma} nivel=${idea.nivel}` : ''} tema="${idea.tema}" minutos=${params.minutos}`,
    datos: { nicho, ...(idioma ? { idioma: idea.idioma, nivel: idea.nivel } : {}), tema: idea.tema },
    ejecutar: emit => pipelineLargo.ejecutar(params, emit),
    marcar: () => ideas.marcarUsadaLargo(idea, rutas.ideasLargo),
  };
}

/**
 * One automated run of a task: pick idea → pipeline (through the global queue) → mark idea used.
 * The idea is only marked as used if the pipeline succeeds; failures are reported to Telegram.
 * @returns {Promise<{ ok: boolean, motivo?: string, id?: string }>}
 */
async function ejecutarTarea(tarea, origen = 'cron') {
  if (enCurso.has(tarea.id)) return { ok: false, motivo: `La tarea "${tarea.id}" ya tiene una ejecución en curso.` };
  enCurso.add(tarea.id);
  const { tz } = config();
  const inicio = new Date();
  const base = { tarea: tarea.id, tipo: tarea.tipo };
  const etiqueta = `${tarea.tipo} · tarea ${tarea.id}`;

  let prep = null;
  try {
    guardarEstadoTarea(tarea.id, { ultimoIntento: { fecha: inicio.toISOString(), dia: diaEn(inicio, tz), origen } });
    prep = tarea.tipo === 'largo' ? await prepararLargo(tarea, tz) : await prepararShort(tarea, tz);
    if (prep.sinIdeas) {
      await avisar(`⚠️ Scheduler (${etiqueta}): no hay ideas válidas en ${prep.sinIdeas}; no se generó el video.`);
      guardarEstadoTarea(tarea.id, { ultimaEjecucion: { ...base, fecha: new Date().toISOString(), ok: false, error: 'Sin ideas' } });
      return { ok: false, motivo: `Sin ideas válidas en ${prep.sinIdeas}.` };
    }

    const { id, youtube, aviso } = prep;
    if (aviso) console.warn(`[${ts()}] Scheduler: ${aviso}`);

    const presupuesto = costes.verificarPresupuesto({ estimadoUsd: prep.estimadoUsd || 0 });
    if (!presupuesto.ok) {
      console.warn(`[${ts()}] Scheduler: tarea ${tarea.id} omitida por presupuesto: ${presupuesto.motivo}`);
      guardarEstadoTarea(tarea.id, { ultimaEjecucion: { ...base, fecha: new Date().toISOString(), ok: false, id, ...prep.datos, error: `Presupuesto: ${presupuesto.motivo}` } });
      await avisar(`⚠️ Scheduler (${etiqueta}): video automático omitido por presupuesto (${presupuesto.motivo}).\nIdea: ${prep.texto}\nLa idea no se marcó como usada.`);
      return { ok: false, motivo: `Presupuesto excedido: ${presupuesto.motivo}`, id };
    }
    console.log(`\n[${ts()}] === SCHEDULER (${origen}) tarea=${tarea.id} tipo=${tarea.tipo} id=${id} ${prep.log} youtube=${youtube.canalYoutube || 'no'}${youtube.publicarYoutubeEn ? ` publicar=${youtube.publicarYoutubeEn}` : ''} ===`);

    const resultado = await prep.ejecutar(emisorLog(id));

    prep.marcar();
    const youtubeUrl = resultado?.youtubeUrl || null;
    guardarEstadoTarea(tarea.id, { ultimaEjecucion: { ...base, fecha: new Date().toISOString(), ok: true, id, ...prep.datos, youtubeUrl, publicarYoutubeEn: youtube.publicarYoutubeEn } });
    await avisar([
      `✅ Video automático generado (${etiqueta} · ${prep.titulo})`,
      `Idea: ${prep.texto}`,
      youtubeUrl ? `YouTube (${ETIQUETA_PRIVACIDAD[youtube.privacidadYoutube] || youtube.privacidadYoutube}): ${youtubeUrl}` : 'Sin subida a YouTube.',
      youtubeUrl && youtube.publicarYoutubeEn ? `Publicación programada: ${formatearLocal(youtube.publicarYoutubeEn, tz)} (${tz})` : '',
      aviso || '',
    ].filter(Boolean).join('\n'));
    return { ok: true, id };
  } catch (err) {
    const mensaje = err?.message || String(err);
    console.error(`[${ts()}] Scheduler ERROR (tarea ${tarea.id}):`, mensaje);
    try {
      guardarEstadoTarea(tarea.id, { ultimaEjecucion: { ...base, fecha: new Date().toISOString(), ok: false, id: prep?.id || null, ...(prep?.datos || {}), error: mensaje } });
    } catch (errEstado) {
      console.error(`[${ts()}] Scheduler: no se pudo guardar el estado: ${errEstado.message}`);
    }
    const titulo = err?.code === 'QA_VIDEO' ? 'el QA bloqueó el video automático (no se publicó)'
      : err?.code === 'PRESUPUESTO' ? 'video automático detenido por presupuesto' : 'falló el video automático';
    await avisar(`⚠️ Scheduler (${etiqueta}): ${titulo}${prep?.texto ? ` (${prep.texto})` : ''}.\nError: ${mensaje.slice(0, 500)}\nLa idea no se marcó como usada.`);
    return { ok: false, motivo: mensaje, id: prep?.id };
  } finally {
    enCurso.delete(tarea.id);
  }
}

/** Runs a task by id (default: the first configured task). Kept compatible with ejecutarAhora(origen). */
async function ejecutarAhora(origen = 'cron', idTarea) {
  const tareas = listarTareas();
  const tarea = idTarea ? tareas.find(t => t.id === idTarea) : tareas[0];
  if (!tarea) return { ok: false, motivo: idTarea ? `Tarea "${idTarea}" no encontrada.` : 'No hay tareas configuradas.' };
  return ejecutarTarea(tarea, origen);
}

/**
 * Per scheduled task: if today's slot already passed (the next run is not today) and nothing was attempted
 * today, runs once. Failed attempts are not retried automatically, so a crash loop never multiplies costs.
 */
function recuperarPerdida() {
  const { tz } = config();
  const hoy = diaEn(new Date(), tz);
  const e = leerEstado();
  for (const tarea of listarTareas()) {
    const siguiente = trabajos.get(tarea.id)?.getNextRun();
    if (!siguiente || diaEn(siguiente, tz) === hoy) continue;
    if (estadoTarea(tarea.id, e).ultimoIntento?.dia === hoy) continue;
    console.log(`[${ts()}] Scheduler: ejecución de hoy (${hoy}) de la tarea "${tarea.id}" perdida, se recupera ahora.`);
    ejecutarTarea(tarea, 'recuperacion').catch(() => {});
  }
}

function ejecutarRetencion() {
  const dias = diasRetencion();
  if (!dias) return;
  const idsActivos = new Set([...cola.idsActivos(), ...pipelineShort.idsEnPausa()]);
  const r = limpiarOutput({ dias, idsActivos });
  console.log(`[${ts()}] Retención: ${r.borrados} elemento(s) de más de ${dias} días borrados (${(r.bytes / 1e6).toFixed(1)} MB), ${r.errores} error(es).`);
}

/** Starts the automated tasks (only with SCHEDULER_ENABLED=true) and the output retention job. */
function iniciar() {
  const { habilitado, cron: expr, tz } = config();
  let tzValida = true;
  try { diaEn(new Date(), tz); } catch { tzValida = false; }

  if (diasRetencion()) {
    cron.schedule(CRON_RETENCION, ejecutarRetencion, { timezone: tzValida ? tz : 'UTC', name: 'retencion-output' });
    setTimeout(ejecutarRetencion, RETRASO_RECUPERACION_MS).unref();
    console.log(`[scheduler] Retención de output/ activa: ${diasRetencion()} días.`);
  }

  if (!habilitado) return;
  if (!tzValida) {
    console.error(`[scheduler] SCHEDULER_TZ inválida ("${tz}"); scheduler desactivado.`);
    return;
  }

  tareasCargadas = null;
  const { origen, tareas, errores } = obtenerTareas();
  if (origen === 'defecto' && !cron.validate(expr)) {
    console.error(`[scheduler] SCHEDULER_CRON inválido ("${expr}"); scheduler desactivado.`);
    return;
  }
  if (errores.length) {
    for (const e of errores) console.error(`[scheduler] ${e} (se ignora)`);
    avisar(`⚠️ Scheduler: ${errores.length} tarea(s) inválida(s) en scheduler-tareas.json se ignoran:\n${errores.join('\n').slice(0, 1500)}`);
  }
  if (origen === 'archivo') console.log(`[scheduler] ${tareas.length} tarea(s) cargada(s) de scheduler-tareas.json (SCHEDULER_CRON no se usa).`);

  for (const tarea of tareas.filter(t => t.activo)) {
    const nombre = tarea.id === ID_TAREA_DEFECTO ? 'video-diario' : `tarea-${tarea.id}`;
    const trabajo = cron.schedule(tarea.cron, () => { ejecutarTarea(tarea, 'cron').catch(() => {}); }, { timezone: tz, name: nombre });
    trabajos.set(tarea.id, trabajo);
    console.log(`[scheduler] Activo ${tarea.id} (${tarea.tipo}): "${tarea.cron}" (${tz}). Próxima ejecución: ${trabajo.getNextRun()?.toISOString()}`);
  }
  if (trabajos.size) setTimeout(recuperarPerdida, RETRASO_RECUPERACION_MS).unref();
}

function estado() {
  const { habilitado, tz } = config();
  const e = leerEstado();
  const { origen, tareas, errores } = obtenerTareas();
  const defecto = tareas[0];
  const proxima = id => trabajos.get(id)?.getNextRun()?.toISOString() || null;
  return {
    habilitado,
    activo: trabajos.size > 0,
    cron: defecto?.cron || config().cron,
    tz,
    proximaEjecucion: defecto ? proxima(defecto.id) : null,
    enCurso: enCurso.size > 0,
    ultimoIntento: e.ultimoIntento || null,
    ultimaEjecucion: e.ultimaEjecucion || null,
    tareasOrigen: origen,
    erroresTareas: errores,
    tareas: tareas.map(t => ({
      ...t,
      programada: trabajos.has(t.id),
      proximaEjecucion: proxima(t.id),
      enCurso: enCurso.has(t.id),
      ...estadoTarea(t.id, e),
    })),
    cola: cola.estado(),
    ideas: ideas.resumen(rutas.ideas),
    ideasLargo: ideas.resumenLargo(rutas.ideasLargo),
    retencionDias: diasRetencion(),
    cuotaYoutube: estadoCuota(),
    costes: estadoCostes(),
  };
}

function estadoCostes() {
  const { modo, topeDiario, topeTrabajo } = costes.configPresupuesto();
  let gastoDelDia = null;
  try { gastoDelDia = costes.gastoDelDia(); } catch {}
  return { modo, gastoDelDia, topeDiarioUsd: topeDiario, topeTrabajoUsd: topeTrabajo };
}

/** A scheduled short that failed and was later finished through POST /reanudar/:id still marks its idea. */
function marcarIdeaReanudada(resultado, { params, reanudado } = {}) {
  if (!reanudado || !params?.ideaScheduler) return false;
  ideas.marcarUsada(params.ideaScheduler, rutas.ideas);
  console.log(`[${ts()}] Scheduler: idea del short ${params.id} marcada como usada tras reanudarlo.`);
  return true;
}
if (typeof pipelineShort.alFinalizar === 'function') pipelineShort.alFinalizar(marcarIdeaReanudada);

const tareaEnCurso = id => enCurso.has(id);

/** Test-only: forget loaded tasks and scheduled jobs. */
function _reiniciar() {
  for (const t of trabajos.values()) t.stop?.();
  trabajos.clear();
  tareasCargadas = null;
}

module.exports = {
  iniciar, ejecutarAhora, ejecutarTarea, estado, recuperarPerdida, diaEn,
  listarTareas, tareaEnCurso, cargarTareas, validarTarea, calcularPublicacion, opcionesYoutube, construirParamsLargo,
  perfilesLargoDisponibles, plataformasScheduler, marcarIdeaReanudada,
  rutas, dependencias, _reiniciar, ID_TAREA_DEFECTO,
};
