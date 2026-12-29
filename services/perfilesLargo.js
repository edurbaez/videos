const fs = require('fs');
const path = require('path');
const { cargarNicho } = require('./nichos');
const { leerPromptArchivo } = require('../utils/prompts');

const RAIZ = path.join(__dirname, '..');
const DIR_PROMPTS_LARGO = path.join(RAIZ, 'prompts', 'largo');
const DIR_PROMPTS_CURSO = path.join(RAIZ, 'prompts', 'curso');
const RUTA_NICHOS = path.join(RAIZ, 'nichos');
const RE_ID = /^[a-zA-Z0-9_-]{1,64}$/;

const ID_PERFIL_DEFECTO = 'idiomas';
const ARCHIVO_CONFIG_IDIOMAS = 'perfil.json';

/** Every on-screen card key a section `visual` may carry; each profile allows a subset. */
const TARJETAS_VALIDAS = ['puntosClave', 'ejemplos', 'tabla', 'quiz', 'frasesClave', 'cita', 'principio', 'pregunta'];
const FORMATOS = ['monologo', 'dialogo'];
const GENEROS = ['masculino', 'femenino'];
const TTS = ['google', 'openai'];
const RENDERS = ['remotion', 'ffmpeg'];

const PALABRAS_POR_MINUTO_DEFECTO = 140;
const MINUTOS_POR_SECCION_DEFECTO = 2;
const PAUSAS_DEFECTO = { parrafo: 0.45, frase: 0.8, pregunta: 1, suspenso: 1.4 };
// Below the 3 s silence that the QA reports
const PAUSA_MAX = 2.5;
const SEG_IMAGEN_MIN = 10;
const SEG_IMAGEN_MAX = 120;

// clave -> { archivo, carpeta de respaldo (null = obligatorio en el perfil) }
const PROMPTS_LARGO = {
  esquema:            { archivo: 'esquema.txt',             respaldo: null },
  seccion:            { archivo: 'seccion.txt',             respaldo: null },
  seccionReintento:   { archivo: 'seccion-reintento.txt',   respaldo: 'largo' },
  formatoMonologo:    { archivo: 'formato-monologo.txt',    respaldo: 'largo' },
  formatoDialogo:     { archivo: 'formato-dialogo.txt',     respaldo: 'largo' },
  directorEstilo:     { archivo: 'director-estilo.txt',     respaldo: 'largo' },
  directorEscenas:    { archivo: 'director-escenas.txt',    respaldo: 'largo' },
  directorPlan:       { archivo: 'director-plan.txt',       opcional: true },
  youtubeTitulo:      { archivo: 'youtube-titulo.txt',      respaldo: 'curso' },
  youtubeDescripcion: { archivo: 'youtube-descripcion.txt', respaldo: 'curso' },
  youtubeTags:        { archivo: 'youtube-tags.txt',        respaldo: 'curso' },
  youtubeMiniatura:   { archivo: 'youtube-miniatura.txt',   opcional: true },
};
// The built-in profile keeps its YouTube prompts where they always lived
const CARPETA_IDIOMAS = { youtubeTitulo: 'curso', youtubeDescripcion: 'curso', youtubeTags: 'curso' };

const cache = new Map(); // id -> { firma, perfil }

const entero = v => (Number.isInteger(v) ? v : (typeof v === 'string' && /^\d+$/.test(v) ? parseInt(v, 10) : NaN));
const acotar = (n, min, max) => Math.min(max, Math.max(min, n));
const cadena = (v, max) => (typeof v === 'string' ? v.slice(0, max) : '');
const esObjeto = v => !!v && typeof v === 'object' && !Array.isArray(v);

function maxMinutosEntorno() {
  const n = parseInt(process.env.LARGO_MAX_MINUTOS);
  return Number.isInteger(n) && n > 0 ? n : null;
}

function segundosImagenEntorno() {
  const n = parseInt(process.env.LARGO_SEGUNDOS_POR_IMAGEN);
  return acotar(Number.isNaN(n) ? 20 : n, SEG_IMAGEN_MIN, SEG_IMAGEN_MAX);
}

/** Folder and config file of a profile; validates the id before touching the FS. */
function ubicacion(id) {
  if (typeof id !== 'string' || !RE_ID.test(id)) throw new Error(`Perfil de video largo "${id}" inválido.`);
  if (id === ID_PERFIL_DEFECTO) return { dir: DIR_PROMPTS_LARGO, config: path.join(DIR_PROMPTS_LARGO, ARCHIVO_CONFIG_IDIOMAS) };
  const dir = path.join(RUTA_NICHOS, id, 'largo');
  if (!path.resolve(dir).startsWith(path.resolve(RUTA_NICHOS) + path.sep)) throw new Error(`Perfil de video largo "${id}" inválido.`);
  return { dir, config: path.join(dir, 'config.json') };
}

function firma(id, ub) {
  const rutas = [ub.config, path.join(DIR_PROMPTS_LARGO, ARCHIVO_CONFIG_IDIOMAS)];
  for (const { archivo, respaldo } of Object.values(PROMPTS_LARGO)) {
    rutas.push(path.join(ub.dir, archivo));
    if (respaldo) rutas.push(path.join(respaldo === 'curso' ? DIR_PROMPTS_CURSO : DIR_PROMPTS_LARGO, archivo));
  }
  if (id !== ID_PERFIL_DEFECTO) rutas.push(path.join(RUTA_NICHOS, id, 'config.json'));
  return rutas.map(r => {
    try { const st = fs.statSync(r); return `${st.mtimeMs}:${st.size}`; } catch { return '-'; }
  }).join('|');
}

function leerJson(ruta, id) {
  try {
    const datos = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
    if (!esObjeto(datos)) throw new Error('no es un objeto');
    return datos;
  } catch (e) {
    throw new Error(`Configuración del perfil de video largo "${id}" inválida: ${e.message}`);
  }
}

function leerPrompts(id, dir) {
  const prompts = {};
  for (const [clave, { archivo, respaldo, opcional }] of Object.entries(PROMPTS_LARGO)) {
    if (id === ID_PERFIL_DEFECTO) {
      if (opcional) continue;
      prompts[clave] = leerPromptArchivo(CARPETA_IDIOMAS[clave] || 'largo', archivo);
      continue;
    }
    const ruta = path.join(dir, archivo);
    if (fs.existsSync(ruta)) prompts[clave] = fs.readFileSync(ruta, 'utf-8');
    else if (respaldo) prompts[clave] = leerPromptArchivo(respaldo, archivo);
    else if (!opcional) throw new Error(`El perfil de video largo "${id}" no tiene ${archivo}.`);
  }
  return prompts;
}

/** Per-format texts ({ monologo, dialogo }) falling back to the built-in profile's. */
function porFormato(valor, base = {}) {
  const v = esObjeto(valor) ? valor : {};
  return Object.fromEntries(FORMATOS.map(f => [f, cadena(v[f], 600) || base[f] || '']));
}

function normalizarTextos(raw, base = {}) {
  const t = esObjeto(raw) ? raw : {};
  const texto = clave => cadena(t[clave], 1200) || base[clave] || '';
  return {
    lineaPalabras: texto('lineaPalabras'),
    reglaInicio: texto('reglaInicio'),
    reglaContinuacion: texto('reglaContinuacion'),
    reglaFinal: texto('reglaFinal'),
    reglaIntermedia: texto('reglaIntermedia'),
    etiquetaUsados: texto('etiquetaUsados'),
    tipoFormato: porFormato(t.tipoFormato, base.tipoFormato),
    formatoArte: porFormato(t.formatoArte, base.formatoArte),
    personajes: porFormato(t.personajes, base.personajes),
    formatoNota: porFormato(t.formatoNota, base.formatoNota),
    promptRespaldo: texto('promptRespaldo'),
    escenaRespaldo: texto('escenaRespaldo'),
  };
}

/** Seconds of silence after each kind of paragraph (monologue); null = read straight through. */
function normalizarPausas(raw) {
  if (!esObjeto(raw)) return null;
  return Object.fromEntries(Object.entries(PAUSAS_DEFECTO).map(([clave, defecto]) => {
    const n = raw[clave];
    return [clave, typeof n === 'number' && Number.isFinite(n) ? acotar(n, 0, PAUSA_MAX) : defecto];
  }));
}

/** Validates and fills a raw profile config (untrusted file content) with safe defaults. */
function normalizarConfig(raw, id, { textosBase, nicho } = {}) {
  const m = esObjeto(raw.minutos) ? raw.minutos : {};
  const tope = maxMinutosEntorno();
  const min = entero(m.min) >= 1 ? entero(m.min) : 3;
  let max = entero(m.max) >= 1 ? entero(m.max) : (tope || 30);
  if (tope) max = Math.min(max, tope);
  if (min > max) throw new Error(`Perfil de video largo "${id}": minutos.min (${min}) mayor que minutos.max (${max}).`);
  const minutos = { min, max, default: acotar(entero(m.default) >= 1 ? entero(m.default) : 10, min, max) };

  const formatos = [...new Set((Array.isArray(raw.formatos) ? raw.formatos : []).filter(f => FORMATOS.includes(f)))];
  if (!formatos.length) formatos.push('monologo');

  const d = esObjeto(raw.defaults) ? raw.defaults : {};
  const seg = entero(d.segundosPorImagen);
  const defaults = {
    formato: formatos.includes(d.formato) ? d.formato : formatos[0],
    genero: GENEROS.includes(d.genero) ? d.genero : 'masculino',
    segundosPorImagen: Number.isNaN(seg) ? segundosImagenEntorno() : acotar(seg, SEG_IMAGEN_MIN, SEG_IMAGEN_MAX),
    tts: TTS.includes(d.tts) ? d.tts : 'google',
  };

  const ppm = entero(raw.palabrasPorMinuto);
  const mps = Number(raw.minutosPorSeccion);
  const s = esObjeto(raw.secciones) ? raw.secciones : {};
  const secMin = entero(s.min) >= 2 ? entero(s.min) : 3;
  const secMax = entero(s.max) >= secMin ? entero(s.max) : null;
  const requiereIdioma = id === ID_PERFIL_DEFECTO || raw.requiereIdioma === true;
  const categoria = [raw.youtube?.categoria, nicho?.youtube?.categoria, '27'].map(String).find(c => /^\d{1,3}$/.test(c));

  return {
    id,
    nombre: cadena(raw.nombre, 80) || nicho?.nombre || id,
    descripcion: cadena(raw.descripcion, 300),
    requiereIdioma,
    idioma: requiereIdioma ? null : (nicho?.idioma || 'es'),
    nombreNicho: nicho?.nombre || cadena(raw.nombre, 80) || id,
    minutos,
    formatos,
    defaults,
    palabrasPorMinuto: ppm >= 60 && ppm <= 250 ? ppm : PALABRAS_POR_MINUTO_DEFECTO,
    minutosPorSeccion: Number.isFinite(mps) && mps >= 0.5 && mps <= 10 ? mps : MINUTOS_POR_SECCION_DEFECTO,
    secciones: { min: secMin, max: secMax },
    tono: cadena(raw.tono, 300),
    ttsInstrucciones: cadena(raw.ttsInstrucciones, 1000) || null,
    pausas: normalizarPausas(raw.pausas),
    tarjetas: [...new Set((Array.isArray(raw.tarjetas) ? raw.tarjetas : []).filter(t => TARJETAS_VALIDAS.includes(t)))],
    render: RENDERS.includes(raw.render) ? raw.render : null,
    musica: raw.musica !== false,
    memoria: raw.memoria === true,
    youtube: { categoria },
    textos: normalizarTextos(raw.textos, textosBase),
  };
}

function leerPerfil(id, ub) {
  if (!fs.existsSync(ub.config)) throw new Error(`Perfil de video largo "${id}" no encontrado.`);
  const raw = leerJson(ub.config, id);
  let textosBase;
  let nicho = null;
  if (id !== ID_PERFIL_DEFECTO) {
    textosBase = normalizarTextos(leerJson(path.join(DIR_PROMPTS_LARGO, ARCHIVO_CONFIG_IDIOMAS), ID_PERFIL_DEFECTO).textos);
    nicho = cargarNicho(id);
  }
  return { ...normalizarConfig(raw, id, { textosBase, nicho }), prompts: leerPrompts(id, ub.dir) };
}

/**
 * Full long-video profile: normalized config + prompt templates. 'idiomas' is built-in
 * (prompts/largo/perfil.json); any niche with nichos/<id>/largo/config.json is another profile.
 * Cached by mtime/size of every file it reads; returns a copy.
 * Throws for invalid ids, missing profiles or invalid configs.
 */
function cargarPerfilLargo(id = ID_PERFIL_DEFECTO) {
  const ub = ubicacion(id);
  const f = firma(id, ub);
  let entrada = cache.get(id);
  if (!entrada || entrada.firma !== f) {
    entrada = { firma: f, perfil: leerPerfil(id, ub) };
    cache.set(id, entrada);
  }
  return structuredClone(entrada.perfil);
}

const resumen = p => ({
  id: p.id, nombre: p.nombre, descripcion: p.descripcion, requiereIdioma: p.requiereIdioma, idioma: p.idioma,
  minutos: p.minutos, formatos: p.formatos, defaults: p.defaults,
});

/** Available profiles: 'idiomas' first, then every niche with a valid largo/ folder. */
function listarPerfilesLargo() {
  const perfiles = [resumen(cargarPerfilLargo(ID_PERFIL_DEFECTO))];
  let dirs = [];
  try { dirs = fs.readdirSync(RUTA_NICHOS, { withFileTypes: true }); } catch {}
  for (const d of dirs) {
    if (!d.isDirectory() || !RE_ID.test(d.name) || d.name === ID_PERFIL_DEFECTO) continue;
    if (!fs.existsSync(path.join(RUTA_NICHOS, d.name, 'largo', 'config.json'))) continue;
    try {
      perfiles.push(resumen(cargarPerfilLargo(d.name)));
    } catch (err) {
      console.warn(`[perfilesLargo] perfil "${d.name}" ignorado: ${err.message}`);
    }
  }
  return perfiles;
}

module.exports = {
  listarPerfilesLargo, cargarPerfilLargo, normalizarConfig,
  ID_PERFIL_DEFECTO, TARJETAS_VALIDAS, PROMPTS_LARGO, PALABRAS_POR_MINUTO_DEFECTO, MINUTOS_POR_SECCION_DEFECTO,
  SEG_IMAGEN_MIN, SEG_IMAGEN_MAX,
};
