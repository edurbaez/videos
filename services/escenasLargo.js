const fs = require('fs');
const path = require('path');

const { chat } = require('./guionLargo');
const { LANG_NAMES, MS_ENTRE_IMAGENES } = require('../utils/constantes');
const { ejecutarConLimite, crearLimitadorTiempo, esperar } = require('../utils/concurrencia');
const { llamarOpenAIImagen, llamarGoogleImagen } = require('./imagenes');
const { renderPrompt } = require('../utils/prompts');
const { cargarPerfilLargo } = require('./perfilesLargo');
const { recortarBandas } = require('./bandasNegras');
const { planificarVideo, describirPlano, promptDePlano, esProhibido } = require('./planVisual');

const ESCENAS_POR_LOTE = 12;
const CONCURRENCIA_LOTES = 3;
// Spacing throttles the rate; concurrency only caps in-flight requests (each takes 15–40 s).
const CONCURRENCIA_IMAGENES = 4;
const INTENTOS_IMAGEN = 5;
const BACKOFF_BASE_MS = 15000;
const BACKOFF_MAX_MS = 90000;
const PAUSA_RESCATE_MS = 60000;
const MAX_CHARS_TEXTO = 60;
const MAX_CHARS_GUION = 40000;
// Por debajo de esta fracción del objetivo, la última escena de una sección se funde con la anterior
const FRACCION_MINIMA = 0.4;
const VENTANA_TEXTO_REPETIDO = 3;
const MAX_REPARTO = 4;

const FORMATOS = {
  horizontal: { composicion: 'Horizontal 16:9 composition.', google: '16:9', openai: '1536x1024', ancho: 1920, alto: 1080, fuente: 64, margenV: 70, margenH: 160 },
  vertical:   { composicion: 'Vertical 9:16 composition.',   google: '9:16', openai: '1024x1536', ancho: 1080, alto: 1920, fuente: 72, margenV: 260, margenH: 80 },
};
const formatoDe = orientacion => FORMATOS[orientacion] || FORMATOS.horizontal;

// Callers without a profile (course videos, old jobs) keep the built-in language profile
const perfilDe = perfil => perfil || cargarPerfilLargo();
const claveFormato = formato => (formato === 'dialogo' ? 'dialogo' : 'monologo');

/**
 * Agrupa la línea de tiempo por oraciones en escenas de ~segundosObjetivo sin cruzar secciones.
 * Las escenas resultantes cubren el audio completo sin huecos.
 */
function agruparEscenas(segmentos, segundosObjetivo, duracionTotal) {
  const escenas = [];
  let actual = null;
  for (const seg of segmentos) {
    const cerrar = !actual
      || seg.seccion !== actual.seccion
      || (seg.fin - actual.inicio > segundosObjetivo && seg.inicio - actual.inicio >= segundosObjetivo * 0.5);
    if (cerrar) {
      actual = { seccion: seg.seccion, inicio: seg.inicio, fin: seg.fin, segmentos: [] };
      escenas.push(actual);
    }
    actual.segmentos.push(seg);
    actual.fin = seg.fin;
  }

  for (let i = escenas.length - 1; i > 0; i--) {
    const e = escenas[i];
    const prev = escenas[i - 1];
    const esUltimaDeSeccion = !escenas[i + 1] || escenas[i + 1].seccion !== e.seccion;
    if (esUltimaDeSeccion && prev.seccion === e.seccion && e.fin - e.inicio < segundosObjetivo * FRACCION_MINIMA) {
      prev.segmentos.push(...e.segmentos);
      prev.fin = e.fin;
      escenas.splice(i, 1);
    }
  }

  return escenas.map((e, i) => ({
    n: i + 1,
    seccion: e.seccion,
    inicio: i === 0 ? 0 : e.segmentos[0].inicio,
    fin: i === escenas.length - 1 ? duracionTotal : escenas[i + 1].segmentos[0].inicio,
    texto: e.segmentos.map(s => (s.voz ? `${s.voz}: ` : '') + s.texto).join(' '),
  }));
}

/** Optional cast of the video: [{ id, descripcion }], one lead per story. */
function sanitizarReparto(reparto) {
  const vistos = new Set();
  return (Array.isArray(reparto) ? reparto : [])
    .map(r => ({ id: String(r?.id || '').trim().slice(0, 40), descripcion: String(r?.descripcion || '').trim().slice(0, 800) }))
    .filter(r => r.id && r.descripcion && !vistos.has(r.id) && vistos.add(r.id))
    .slice(0, MAX_REPARTO);
}

async function generarGuiaEstilo({ titulo, tema, idioma, nivel, formato, secciones, perfil }) {
  const f = claveFormato(formato);
  const personajes = perfil.textos.personajes[f];
  const prompt = renderPrompt(perfil.prompts.directorEstilo, {
    tono: perfil.tono, nombre_nicho: perfil.nombreNicho,
    titulo, tema, nivel,
    idioma: LANG_NAMES[idioma],
    formato: perfil.textos.formatoArte[f],
    secciones: secciones.map((s, i) => `${i + 1}. ${s.titulo}`).join('\n'),
    guion: secciones.map(s => s.texto || '').join('\n\n').trim().slice(0, MAX_CHARS_GUION),
    personajes,
  });
  const guia = JSON.parse(await chat(prompt, { maxTokens: 1200, temperature: 0.5, json: true }));
  if (!guia.estilo) throw new Error('El director de arte no devolvió una guía de estilo.');
  const reparto = sanitizarReparto(guia.reparto);
  if (reparto.length) {
    return { estilo: String(guia.estilo), personajes: reparto.map(r => `${r.id}: ${r.descripcion}`).join('\n'), reparto };
  }
  return { estilo: String(guia.estilo), personajes: typeof guia.personajes === 'string' ? guia.personajes : '' };
}

function textoGuia(guia) {
  return guia.personajes ? `${guia.estilo}\nRecurring characters: ${guia.personajes}` : guia.estilo;
}

/** Guide for one image: with a cast, only the character of that scene is described, so the others are not drawn. */
function textoGuiaEscena(guia, escena) {
  if (!guia.reparto?.length) return textoGuia(guia);
  const actor = guia.reparto.find(r => r.id === escena.personaje);
  return `${guia.estilo}\n${actor
    ? `Main character, if this scene shows a person: ${actor.descripcion}`
    : 'No recurring character in this scene: anyone visible is anonymous, distant, from behind or in silhouette.'}`;
}

/** ASS usa llaves y barra invertida como marcado; se neutralizan. */
function limpiarTextoPantalla(texto) {
  return String(texto || '').replace(/[{}\\]/g, '').replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS_TEXTO);
}

async function dirigirLote(lote, guia, { titulo, idioma, formato, perfil, plan }) {
  const prompt = renderPrompt(perfil.prompts.directorEscenas, {
    tono: perfil.tono, nombre_nicho: perfil.nombreNicho,
    titulo,
    idioma: LANG_NAMES[idioma],
    guia: textoGuia(guia),
    cantidad: lote.length,
    formatoNota: perfil.textos.formatoNota[claveFormato(formato)],
    escenas: lote.map((e, i) => `Scene ${i + 1}:\n"""${e.texto}"""${describirPlano(plan?.get(e.n))}`).join('\n\n'),
  });
  const resp = JSON.parse(await chat(prompt, { maxTokens: 400 * lote.length, temperature: 0.7, json: true }));
  const items = Array.isArray(resp.escenas) ? resp.escenas : [];
  lote.forEach((e, i) => {
    const item = items.find(it => Number(it.n) === i + 1) || items[i] || {};
    e.prompt = String(item.prompt || '').trim()
      || `${perfil.textos.promptRespaldo} ${e.texto.slice(0, 300)}`;
    const plano = plan?.get(e.n);
    if (plano && esProhibido(e.prompt) && !esProhibido(`${plano.sujeto} ${plano.lugar}`)) e.prompt = promptDePlano(plano);
    e.textoPantalla = limpiarTextoPantalla(item.texto);
    const actor = [item.personaje, plan?.get(e.n)?.personaje].find(id => guia.reparto?.some(r => r.id === id));
    if (actor) e.personaje = actor;
  });
}

/**
 * Paso agéntico: define la guía de estilo del video y un prompt + texto en pantalla por escena.
 * Muta cada escena añadiendo { prompt, textoPantalla, personaje? }. Si el perfil trae directorPlan, antes
 * se planifican todas las escenas juntas para que los lotes no repitan motivos.
 * @param {object} ctx - { titulo, tema, idioma, nivel, formato, secciones, perfil? } (perfil default: idiomas)
 */
async function dirigirArte(escenas, ctx) {
  ctx = { ...ctx, perfil: perfilDe(ctx.perfil) };
  const guia = await generarGuiaEstilo(ctx);
  if (ctx.perfil.prompts.directorPlan) {
    try {
      ctx.plan = await planificarVideo(escenas, textoGuia(guia), ctx);
    } catch (err) {
      console.warn(`[escenasLargo] sin plan visual conjunto: ${err.message}`);
    }
  }
  const lotes = [];
  for (let i = 0; i < escenas.length; i += ESCENAS_POR_LOTE) lotes.push(escenas.slice(i, i + ESCENAS_POR_LOTE));
  await ejecutarConLimite(lotes.map(lote => () => dirigirLote(lote, guia, ctx)), CONCURRENCIA_LOTES);
  deduplicarTextos(escenas);
  return guia;
}

const normalizarTexto = t => String(t || '').normalize('NFC').toLowerCase()
  .replace(/[\p{P}\p{S}]/gu, '').replace(/\s+/g, ' ').trim();

/** Blanks a caption equal (normalized) to one still shown in the previous VENTANA_TEXTO_REPETIDO scenes. Mutates. */
function deduplicarTextos(escenas) {
  escenas.forEach((e, i) => {
    const clave = normalizarTexto(e.textoPantalla);
    if (!clave) return;
    const previas = escenas.slice(Math.max(0, i - VENTANA_TEXTO_REPETIDO), i);
    if (previas.some(p => normalizarTexto(p.textoPantalla) === clave)) e.textoPantalla = '';
  });
  return escenas;
}

// Image models render quoted words literally (garbled letters): the quoted fragment becomes a neutral symbol.
const CITAS = [/"[^"\n]*"/g, /„[^“”"\n]*[“”"]/g, /“[^”\n]*”/g, /«[^»\n]*»/g, /‹[^›\n]*›/g, /‘[^’\n]*’/g,
  /(?<=^|[\s([{,;:])'[^'\n]{1,80}?'(?=$|[\s.,;:!?)\]}])/g];

const CONECTORES_CITA = /(^|\b(like|labell?ed|saying|says|reads?|reading|with|and|or|as|of|words?|text|called|named|between|to|from|is|are|shows?|showing|for|on|in)\s+)$/i;

function quitarCitas(texto) {
  let r = String(texto || '');
  for (const re of CITAS) {
    // Inside a noun phrase ("a bright 'zu' arrow") the word just becomes a modifier; after a verb/preposition it needs an article
    r = r.replace(re, (m, offset, s) => (CONECTORES_CITA.test(s.slice(0, offset)) ? 'a symbol' : 'symbol'));
  }
  return r.replace(/\s{2,}/g, ' ').trim();
}

function componerPrompt(guia, escena, orientacion) {
  return `${textoGuiaEscena(guia, escena)}

Scene: ${quitarCitas(escena.prompt)}

Strict rules: absolutely no text, letters, words, numbers, labels or logos anywhere in the image. ${formatoDe(orientacion).composicion} The picture fills the entire canvas edge to edge, with real scene content reaching the top and bottom edges: no letterbox, no black bars, no borders or frames. Keep the bottom fifth visually calm and uncluttered; never draw subtitles or captions.`;
}

// Image APIs enforce per-minute quotas (429); retrying immediately just hits the same wall.
function esTransitorio(err) {
  const m = err.message || '';
  return /HTTP (429|5\d\d|undefined)/.test(m) || /rate|quota|timeout|ECONN|ETIMEDOUT|socket/i.test(m);
}

function esBloqueoContenido(err) {
  return /filtro de seguridad|moderation|safety|content_policy/i.test(err.message || '');
}

async function generarEscena(e, guia, generar, ruta, orientacion, escenaRespaldo) {
  let prompt = componerPrompt(guia, e, orientacion);
  for (let intento = 1; intento <= INTENTOS_IMAGEN; intento++) {
    try {
      fs.writeFileSync(ruta, await generar(prompt));
      await recortarBandas(ruta).catch(err => console.warn(`[escenasLargo] escena ${e.n}: no se pudieron revisar las bandas negras: ${err.message}`));
      e.imagen = ruta;
      delete e.errorImagen;
      return;
    } catch (err) {
      e.errorImagen = err.message.slice(0, 300);
      console.error(`[escenasLargo] escena ${e.n} intento ${intento}: ${err.message}`);
      if (err.code === 'MODELO_IMAGEN') throw err;
      if (esBloqueoContenido(err)) {
        // Fall back to the style guide alone: the scene prompt is what usually trips the filter.
        prompt = `${guia.estilo}\n\nScene: ${escenaRespaldo}.\n\nNo text, letters, subtitles or logos. No letterbox or black bars. ${formatoDe(orientacion).composicion}`;
      } else if (!esTransitorio(err)) {
        return;
      }
      if (intento < INTENTOS_IMAGEN) {
        const base = esTransitorio(err) ? BACKOFF_BASE_MS * 2 ** (intento - 1) : 2000;
        await esperar(Math.min(base, BACKOFF_MAX_MS) + Math.random() * 3000);
      }
    }
  }
}

/**
 * Genera una imagen por escena con backoff ante límites de cuota y una pasada de rescate
 * secuencial para las fallidas. Lo que siga fallando reutiliza la imagen vecina.
 */
async function generarImagenesEscenas(escenas, guia, { apiImagen, modeloImagen, dir, orientacion, calidad = 'medium', perfil }, onProgreso) {
  const formato = formatoDe(orientacion);
  const { escenaRespaldo } = perfilDe(perfil).textos;
  fs.mkdirSync(dir, { recursive: true });
  const turno = crearLimitadorTiempo(MS_ENTRE_IMAGENES);
  let errorModelo = null;
  const generar = async prompt => {
    await turno();
    // Workers already waiting for their slot must not call a model known to be gone
    if (errorModelo) throw errorModelo;
    try {
      return await (apiImagen === 'google'
        ? llamarGoogleImagen(prompt, modeloImagen, formato.google)
        : llamarOpenAIImagen(prompt, modeloImagen, calidad, formato.openai));
    } catch (err) {
      if (err.code === 'MODELO_IMAGEN') errorModelo = err;
      throw err;
    }
  };
  const rutaDe = e => path.join(dir, `escena-${String(e.n).padStart(3, '0')}.png`);

  let hechos = 0;
  await ejecutarConLimite(escenas.map(e => async () => {
    await generarEscena(e, guia, generar, rutaDe(e), orientacion, escenaRespaldo);
    hechos++;
    if (onProgreso) onProgreso(hechos, escenas.length);
  }), CONCURRENCIA_IMAGENES);

  const pendientes = escenas.filter(e => !e.imagen);
  if (pendientes.length) {
    console.warn(`[escenasLargo] rescate: ${pendientes.length} escenas fallidas, reintentando en serie`);
    await esperar(PAUSA_RESCATE_MS);
    for (const e of pendientes) await generarEscena(e, guia, generar, rutaDe(e), orientacion, escenaRespaldo);
  }

  const conImagen = escenas.filter(e => e.imagen);
  if (!conImagen.length) {
    const ultimo = escenas.find(e => e.errorImagen)?.errorImagen;
    throw new Error(`No se pudo generar ninguna imagen de escena.${ultimo ? ` Motivo: ${ultimo}` : ''}`);
  }
  escenas.forEach((e, i) => {
    if (e.imagen) return;
    e.imagen = (escenas.slice(0, i).reverse().find(x => x.imagen) || conImagen[0]).imagen;
    e.imagenReutilizada = true;
  });
}

function tiempoAss(seg) {
  const cs = Math.max(0, Math.round(seg * 100));
  const h = Math.floor(cs / 360000);
  const m = Math.floor((cs % 360000) / 6000);
  const s = Math.floor((cs % 6000) / 100);
  return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

/** Escribe el archivo ASS con el texto clave de cada escena (caja semitransparente abajo al centro). */
function escribirAss(escenas, rutaAss, orientacion) {
  const { ancho, alto, fuente, margenV, margenH } = formatoDe(orientacion);
  deduplicarTextos(escenas);
  const eventos = escenas
    .filter(e => e.textoPantalla && e.fin - e.inicio > 1.5)
    .map(e => `Dialogue: 0,${tiempoAss(e.inicio + 0.4)},${tiempoAss(e.fin - 0.3)},Clave,,0,0,0,,{\\fad(300,300)}${e.textoPantalla}`);

  const ass = `[Script Info]
ScriptType: v4.00+
PlayResX: ${ancho}
PlayResY: ${alto}
WrapStyle: 0
ScaledBorderAndShadow: yes

[V4+ Styles]
Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding
Style: Clave,Arial,${fuente},&H00FFFFFF,&H00FFFFFF,&H60000000,&H60000000,1,0,0,0,100,100,0,0,3,20,0,2,${margenH},${margenH},${margenV},1

[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
${eventos.join('\n')}
`;
  fs.writeFileSync(rutaAss, ass, 'utf-8');
  return eventos.length;
}

module.exports = { agruparEscenas, dirigirArte, generarImagenesEscenas, escribirAss, FORMATOS, componerPrompt, quitarCitas, deduplicarTextos };
