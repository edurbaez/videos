const fs = require('fs');
const path = require('path');
const { DIR_LARGO, escribirJsonAtomico, urlDeRuta } = require('../utils/archivos');
const { ts } = require('../utils/log');
const { v4: uuidv4 } = require('uuid');
const seg = require('../middleware/seguridad');
const { IDIOMAS_CURSO, NIVELES } = require('../utils/constantes');
const { generarGuionLargo, limpiarEtiquetas } = require('../services/guionLargo');
const { recordarGuion, leerMemoria } = require('../services/memoriaGuiones');
const { cargarPerfilLargo, ID_PERFIL_DEFECTO, SEG_IMAGEN_MIN, SEG_IMAGEN_MAX } = require('../services/perfilesLargo');
const { generarAudioLargo, formatearTiempo } = require('../services/audioLargo');
const { agruparEscenas, dirigirArte, generarImagenesEscenas, escribirAss } = require('../services/escenasLargo');
const { generarVideoEscenas, elegirMusicaPerfil } = require('../services/video');
const { generarVideoRemotion, modoRender } = require('../services/videoRemotion');
const { construirLineaTiempo } = require('../services/lineaTiempoLargo');
const yt = require('../services/youtube');
const { cola } = require('../lib/cola');
const { guardarEntrada } = require('../utils/historial');
const { ajustarPublicacion, resolverOpcionesYoutube, ErrorValidacion } = require('../lib/opcionesYoutube');
const { generarMiniatura, vistaPrevia } = require('../services/miniatura');
const costes = require('../services/costes');
const { controlarVideo, seguimientoCostes } = require('../lib/entrega');

const ANCHO_VIDEO = 1920;
const ALTO_VIDEO = 1080;

/** GET /largo/config shape for a profile (the default one keeps the historical limits). */
function limitesDe(perfil) {
  return {
    minMinutos: perfil.minutos.min, maxMinutos: perfil.minutos.max, palabrasPorMinuto: perfil.palabrasPorMinuto,
    segundosPorImagen: perfil.defaults.segundosPorImagen, minSegundosImagen: SEG_IMAGEN_MIN, maxSegundosImagen: SEG_IMAGEN_MAX,
  };
}

const LIMITES = limitesDe(cargarPerfilLargo(ID_PERFIL_DEFECTO));
const MODOS = ['guion', 'audio', 'video'];
const normalizarModo = modo => (MODOS.includes(modo) ? modo : 'video');
const acotar = (n, min, max) => Math.min(max, Math.max(min, n));

const ETAPAS = ['guion', 'audio', 'escenas', 'imagenes', 'video', 'youtube', 'finalizado'];
const RE_ID = /^largo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const RE_ARCHIVO_ESTADO = /^(largo-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})-estado\.json$/;
const RE_IMAGEN = /^escena-\d{3,4}\.png$/;
const VERSION_ESTADO = 1;

// Ids launched through ejecutar() that have not settled yet (waiting in the queue or running)
const activos = new Set();
const estaActivo = id => activos.has(id) || cola.idsActivos().has(id);

const esIdValido = id => typeof id === 'string' && RE_ID.test(id);
const rutaEstado = id => path.join(DIR_LARGO, `${id}-estado.json`);
const existe = ruta => { try { return fs.statSync(ruta).size > 0; } catch { return false; } };
const rutaImagenEscena = (dirImg, n) => path.join(dirImg, `escena-${String(n).padStart(3, '0')}.png`);

/** Stages this job has to go through, in order (depends on modo and the YouTube option). */
function etapasDe(params) {
  const modo = params?.modo;
  return ETAPAS.filter(e =>
    e === 'guion' || e === 'finalizado'
    || (e === 'audio' && modo !== 'guion')
    || (['escenas', 'imagenes', 'video'].includes(e) && modo === 'video')
    || (e === 'youtube' && modo === 'video' && !!params?.youtube?.subirYoutube));
}

/** First stage not completed yet, or null when the job is fully done. */
function etapaPendiente(estado, params = estado?.params) {
  const hechas = new Set(estado?.etapas || []);
  return etapasDe(params).find(e => !hechas.has(e) && !(e === 'youtube' && estado?.youtubeUrl)) || null;
}

/**
 * Full, validated params of a long video from loose input (HTTP body, scheduler): applies the profile's
 * defaults and limits. Throws ErrorValidacion (→ 400) for an unknown profile, a missing topic or, when the
 * profile requires it, a missing/invalid idioma or nivel. `youtube` must already be resolved
 * (resolverOpcionesYoutube); without it nothing is uploaded.
 * @param {object} datos - { id?, nicho='idiomas', tema, idioma?, nivel?, minutos?, formato?, genero?, tts?,
 *   segundosPorImagen?, apiImagen?, modeloImagen?, palabras?, modo?, youtube? }
 */
function construirParams(datos = {}) {
  const nicho = datos.nicho === undefined || datos.nicho === null || datos.nicho === '' ? ID_PERFIL_DEFECTO : datos.nicho;
  let perfil;
  try {
    perfil = cargarPerfilLargo(nicho);
  } catch (err) {
    throw new ErrorValidacion(`Perfil de video largo "${String(nicho).slice(0, 64)}" no disponible.`);
  }
  if (datos.id !== undefined && !esIdValido(datos.id)) throw new ErrorValidacion('Id de video largo inválido.');
  const tema = seg.sanitizarTema(datos.tema);
  if (!tema) throw new ErrorValidacion('El campo "tema" es obligatorio.');

  let idioma = perfil.idioma;
  let nivel = null;
  if (perfil.requiereIdioma) {
    if (!IDIOMAS_CURSO.includes(datos.idioma)) throw new ErrorValidacion(`"idioma" debe ser ${IDIOMAS_CURSO.join(' | ')}.`);
    if (!NIVELES.includes(datos.nivel)) throw new ErrorValidacion(`"nivel" debe ser ${NIVELES.join(' | ')}.`);
    idioma = datos.idioma;
    nivel = datos.nivel;
  }

  const modo = normalizarModo(datos.modo);
  const d = perfil.defaults;
  const minutosNum = parseInt(datos.minutos);
  const segNum = parseInt(datos.segundosPorImagen);
  return {
    id: datos.id || 'largo-' + uuidv4(),
    nicho: perfil.id,
    tema,
    idioma,
    nivel,
    formato: perfil.formatos.includes(datos.formato) ? datos.formato : d.formato,
    genero: ['masculino', 'femenino'].includes(datos.genero) ? datos.genero : d.genero,
    tts: ['google', 'openai'].includes(datos.tts) ? datos.tts : d.tts,
    modo,
    palabras: datos.palabras ? String(datos.palabras).trim().slice(0, 300) : '',
    minutos: acotar(Number.isNaN(minutosNum) ? perfil.minutos.default : minutosNum, perfil.minutos.min, perfil.minutos.max),
    segundosPorImagen: Number.isNaN(segNum) ? d.segundosPorImagen : acotar(segNum, SEG_IMAGEN_MIN, SEG_IMAGEN_MAX),
    ...seg.resolverImagen(datos.apiImagen, datos.modeloImagen),
    youtube: datos.youtube || resolverOpcionesYoutube({}, modo),
  };
}

/** Only the known, non-sensitive input params are persisted. A state without `nicho` is an 'idiomas' job. */
function paramsPersistibles(p) {
  const y = p.youtube || {};
  return {
    nicho: p.nicho || ID_PERFIL_DEFECTO,
    tema: p.tema, idioma: p.idioma, nivel: p.nivel, formato: p.formato, genero: p.genero, tts: p.tts, modo: p.modo,
    palabras: p.palabras || '', minutos: p.minutos, segundosPorImagen: p.segundosPorImagen,
    apiImagen: p.apiImagen, modeloImagen: p.modeloImagen,
    youtube: {
      subirYoutube: !!y.subirYoutube, canalYoutube: y.canalYoutube ?? null,
      privacidadYoutube: y.privacidadYoutube || 'private', publicarYoutubeEn: y.publicarYoutubeEn ?? null,
    },
  };
}

/** Loads output/largo/<id>-estado.json. Returns null for invalid ids, missing or corrupt files. */
function cargarEstado(id) {
  if (!esIdValido(id)) return null;
  try {
    const estado = JSON.parse(fs.readFileSync(rutaEstado(id), 'utf-8'));
    if (!estado || estado.id !== id || !estado.params || !Array.isArray(estado.etapas)) return null;
    return estado;
  } catch {
    return null;
  }
}

// Only file names are persisted; absolute paths are rebuilt from the id so a tampered state cannot point outside output/
const serializarEscena = e => ({
  n: e.n, seccion: e.seccion, inicio: e.inicio, fin: e.fin, texto: e.texto,
  textoPantalla: e.textoPantalla, prompt: e.prompt,
  ...(e.personaje ? { personaje: e.personaje } : {}),
  imagen: e.imagen ? path.basename(e.imagen) : null,
  imagenReutilizada: !!e.imagenReutilizada,
  ...(e.errorImagen ? { errorImagen: e.errorImagen } : {}),
});

function restaurarEscena(e, dirImg) {
  const escena = {
    n: Number(e.n), seccion: e.seccion, inicio: Number(e.inicio), fin: Number(e.fin), texto: String(e.texto || ''),
    textoPantalla: e.textoPantalla || '', prompt: e.prompt || '',
  };
  if (e.personaje) escena.personaje = String(e.personaje);
  if (typeof e.imagen === 'string' && RE_IMAGEN.test(e.imagen)) escena.imagen = path.join(dirImg, e.imagen);
  if (e.imagenReutilizada) escena.imagenReutilizada = true;
  if (e.errorImagen) escena.errorImagen = String(e.errorImagen);
  return escena;
}

const resumenCache = new Map(); // id -> { mtimeMs, size, resumen }

/** Small summary of a state file (cached by mtime/size: states hold word timings and can be large). */
function resumenEstado(id) {
  let st;
  try { st = fs.statSync(rutaEstado(id)); } catch { resumenCache.delete(id); return null; }
  const cache = resumenCache.get(id);
  if (cache && cache.mtimeMs === st.mtimeMs && cache.size === st.size) return cache.resumen;
  const estado = cargarEstado(id);
  const resumen = estado ? {
    id, params: estado.params, etapaPendiente: etapaPendiente(estado), creado: estado.creado,
    titulo: estado.guion?.titulo, palabras: estado.guion?.palabrasTotales, error: estado.error?.mensaje,
  } : null;
  resumenCache.set(id, { mtimeMs: st.mtimeMs, size: st.size, resumen });
  return resumen;
}

/**
 * Metadata of the latest 50 long videos (output/largo/*.json), newest first.
 * Jobs with an unfinished state get `reanudable` (false while queued/running, then `enCurso: true`) and `etapaPendiente`.
 */
function listarArchivos() {
  const archivos = fs.readdirSync(DIR_LARGO);
  const items = new Map();
  for (const f of archivos) {
    if (!/^largo-[0-9a-f-]+\.json$/.test(f)) continue;
    try {
      const meta = JSON.parse(fs.readFileSync(path.join(DIR_LARGO, f), 'utf-8'));
      if (meta) items.set(meta.id || f, meta);
    } catch {}
  }
  for (const f of archivos) {
    const m = RE_ARCHIVO_ESTADO.exec(f);
    if (!m) continue;
    const resumen = resumenEstado(m[1]);
    if (!resumen?.etapaPendiente) continue;
    const { params } = resumen;
    const base = items.get(resumen.id) || {
      id: resumen.id, fecha: resumen.creado, nicho: params.nicho || ID_PERFIL_DEFECTO,
      tema: params.tema, idioma: params.idioma, nivel: params.nivel,
      formato: params.formato, tts: params.tts, minutosSolicitados: params.minutos,
      titulo: resumen.titulo || params.tema, palabras: resumen.palabras,
    };
    const activo = estaActivo(resumen.id);
    items.set(resumen.id, {
      ...base,
      modo: params.modo,
      reanudable: !activo,
      ...(activo ? { enCurso: true } : {}),
      etapaPendiente: resumen.etapaPendiente,
      ...(resumen.error ? { errorReanudable: resumen.error } : {}),
    });
  }
  return [...items.values()]
    .sort((a, b) => (b.fecha || '').localeCompare(a.fecha || ''))
    .slice(0, 50);
}

/**
 * Long video pipeline: sectioned script → chunked TTS → scenes + art direction + images → horizontal video
 * → (optional) YouTube. Resolves with the final metadata; on failure emits 'pipeline_error' and rejects.
 *
 * Each stage is checkpointed in output/largo/<id>-estado.json. With `opciones.estado` (a previous state of the
 * same id) completed stages whose files still exist are skipped, re-emitting their "_listo" event; once a stage
 * has to be redone every later stage is redone too.
 *
 * @param {object} p - { id, tema, idioma, nivel, formato, genero, tts, modo, palabras, minutos, segundosPorImagen,
 *                       apiImagen, modeloImagen, youtube: { subirYoutube, canalYoutube, privacidadYoutube, publicarYoutubeEn } }
 * @param {(evento: string, datos: object) => void} emit
 * @param {{ estado?: object }} [opciones]
 */
const tiempoSrt = seg => {
  const ms = Math.max(0, Math.round(seg * 1000));
  const p2 = (n, l = 2) => String(n).padStart(l, '0');
  return `${p2(Math.floor(ms / 3_600_000))}:${p2(Math.floor(ms / 60_000) % 60)}:${p2(Math.floor(ms / 1000) % 60)},${p2(ms % 1000, 3)}`;
};

/** SRT from the aligned sentence segments (one cue per sentence). */
function construirSrt(segmentos) {
  return (segmentos || [])
    .map(s => ({ ...s, texto: limpiarEtiquetas(String(s.texto || '')).replace(/\s+/g, ' ').trim() }))
    .filter(s => s.texto && Number.isFinite(s.inicio) && Number.isFinite(s.fin) && s.fin > s.inicio)
    .map((s, i) => `${i + 1}\n${tiempoSrt(s.inicio)} --> ${tiempoSrt(s.fin)}\n${s.texto}\n`)
    .join('\n');
}

/** Thumbnail + subtitles for the upload; any failure only skips that extra. */
async function prepararExtrasYoutube({ id, titulo, guion, perfil, segmentos, estado, dirImg }) {
  const extras = {};
  try {
    const srt = construirSrt(segmentos);
    if (srt) {
      const rutaSrt = path.join(DIR_LARGO, `${id}.srt`);
      fs.writeFileSync(rutaSrt, srt, 'utf-8');
      extras.subtitulos = rutaSrt;
    }
  } catch (err) {
    console.warn(`[${ts()}] Largo ${id}: no se pudo escribir el SRT: ${err.message}`);
  }
  try {
    const propias = (estado.escenas || []).filter(e => typeof e.imagen === 'string' && RE_IMAGEN.test(e.imagen)
      && !e.imagenReutilizada && fs.existsSync(path.join(dirImg, e.imagen)));
    if (propias.length) {
      let portada = null;
      try {
        portada = await yt.elegirPortada(titulo, guion, propias, perfil, e => vistaPrevia(path.join(dirImg, e.imagen)));
      } catch (err) {
        console.warn(`[${ts()}] Largo ${id}: miniatura con el título y la primera imagen: ${err.message}`);
      }
      const elegida = propias.find(e => e.n === portada?.escena) || propias[0];
      extras.miniatura = await generarMiniatura({ imagenFondo: path.join(dirImg, elegida.imagen), titulo, texto: portada?.texto, rutaDestino: path.join(DIR_LARGO, `${id}-miniatura.jpg`) });
    }
  } catch (err) {
    console.warn(`[${ts()}] Largo ${id}: no se pudo generar la miniatura: ${err.message}`);
  }
  return extras;
}

async function ejecutarSinCola(p, emit, { estado: previo = null } = {}) {
  const { id, tema, idioma, nivel, formato, genero, tts, modo, minutos, segundosPorImagen, apiImagen, modeloImagen } = p;
  if (!esIdValido(id)) throw new Error(`Id de video largo inválido: ${id}`);
  const nicho = p.nicho || ID_PERFIL_DEFECTO;
  // Loaded before any checkpoint is written: an unknown profile must not leave a resumable state behind
  let perfil;
  try {
    perfil = cargarPerfilLargo(nicho);
  } catch (err) {
    emit('pipeline_error', { mensaje: err.message });
    throw err;
  }
  // Checked before any checkpoint is written: a rejected fresh job leaves nothing resumable behind
  try {
    costes.asegurarPresupuesto({ estimadoUsd: 0 });
  } catch (err) {
    emit('pipeline_error', { mensaje: err.message, codigo: err.code || null });
    throw err;
  }
  const esIdiomas = perfil.id === ID_PERFIL_DEFECTO;
  const youtube = p.youtube || {};
  const dirTrabajo  = path.join(DIR_LARGO, id);
  const rutaTxt     = path.join(DIR_LARGO, `${id}.txt`);
  const rutaMp3     = path.join(DIR_LARGO, `${id}.mp3`);
  const dirImg      = path.join(DIR_LARGO, `${id}-img`);
  const rutaAss     = path.join(dirTrabajo, 'textos.ass');
  const rutaEscenas = path.join(DIR_LARGO, `${id}-escenas.json`);
  const rutaMp4     = path.join(DIR_LARGO, `${id}.mp4`);
  const rutaMeta    = path.join(DIR_LARGO, `${id}.json`);

  const reanudando = !!previo && previo.id === id;
  const estado = reanudando
    ? previo
    : { version: VERSION_ESTADO, id, creado: new Date().toISOString(), etapas: [] };
  estado.params = paramsPersistibles({ ...p, nicho });
  delete estado.error;
  const gasto = seguimientoCostes(estado);

  const guardarEstado = etapa => {
    if (etapa && !estado.etapas.includes(etapa)) estado.etapas.push(etapa);
    estado.actualizado = new Date().toISOString();
    escribirJsonAtomico(rutaEstado(id), estado);
  };

  gasto.guardarCon(() => guardarEstado());

  let rehacer = false;
  /** True if `etapa` can be skipped. Otherwise it and every later stage are dropped from the checkpoint. */
  const completa = (etapa, datosOk) => {
    if (!rehacer && estado.etapas.includes(etapa) && datosOk) return true;
    rehacer = true;
    estado.etapas = estado.etapas.filter(e => ETAPAS.indexOf(e) < ETAPAS.indexOf(etapa));
    return false;
  };

  try {
    guardarEstado();
    console.log(`[${ts()}] Largo ${id}: ${reanudando ? `reanudando (etapas hechas: ${estado.etapas.join(', ') || 'ninguna'}) ` : ''}nicho=${nicho} tema="${tema}" idioma=${idioma} nivel=${nivel} formato=${formato} minutos=${minutos} tts=${tts} modo=${modo}`);

    let guion;
    let meta;
    const guardarMeta = () => escribirJsonAtomico(rutaMeta, meta);
    const g = estado.guion;
    if (completa('guion', g && Array.isArray(g.secciones) && g.secciones.length && estado.meta)) {
      guion = g;
      meta = estado.meta;
      emit('progreso', { paso: 1, mensaje: 'Guion recuperado del checkpoint.' });
      emit('esquema_listo', { titulo: guion.titulo, secciones: guion.secciones.map(s => s.titulo) });
      guion.secciones.forEach((s, i) => emit('seccion_lista', { n: i + 1, total: guion.secciones.length, titulo: s.titulo, palabras: s.palabras }));
    } else {
      emit('progreso', { paso: 1, mensaje: `Diseñando el esquema ${esIdiomas ? 'de la lección' : 'del video'}...` });
      const memoria = perfil.memoria ? leerMemoria(nicho, { excluirId: id, pedido: `${tema} ${p.palabras || ''}` }) : null;
      guion = await generarGuionLargo({ tema, idioma, nivel, minutos, formato, palabras: p.palabras, perfil, memoria }, async (ev) => {
        if (ev.tipo === 'esquema') {
          emit('esquema_listo', { titulo: ev.esquema.titulo, secciones: ev.esquema.secciones.map(s => s.titulo) });
        } else {
          emit('seccion_lista', { n: ev.indice + 1, total: ev.total, titulo: ev.seccion.titulo, palabras: ev.seccion.palabras });
          console.log(`[${ts()}] Largo ${id}: sección ${ev.indice + 1}/${ev.total} (${ev.seccion.palabras} palabras)`);
        }
      });
      if (perfil.memoria) {
        try {
          recordarGuion({ id, nicho, guion });
        } catch (err) {
          console.warn(`[${ts()}] Largo ${id}: no se pudo guardar la memoria de guiones: ${err.message}`);
        }
      }
    }

    // The script lives in the checkpoint, so a missing .txt is rewritten instead of paying for a new script
    if (!reanudando || !existe(rutaTxt)) {
      const textoCompleto = `${guion.titulo}\n\n` + guion.secciones.map((s, i) => `## ${i + 1}. ${s.titulo}\n\n${s.texto}`).join('\n\n');
      fs.writeFileSync(rutaTxt, textoCompleto, 'utf-8');
    }
    emit('guion_listo', {
      titulo: guion.titulo,
      palabras: guion.palabrasTotales,
      palabrasObjetivo: guion.palabrasObjetivo,
      minutosEstimados: +(guion.palabrasTotales / perfil.palabrasPorMinuto).toFixed(1),
      txt: urlDeRuta(rutaTxt),
    });

    if (!meta) {
      meta = {
        id, fecha: new Date().toISOString(), nicho, tema, idioma, nivel, formato, tts, minutosSolicitados: minutos,
        titulo: guion.titulo, palabras: guion.palabrasTotales, txt: urlDeRuta(rutaTxt),
      };
      estado.guion = {
        titulo: guion.titulo, secciones: guion.secciones,
        palabrasTotales: guion.palabrasTotales, palabrasObjetivo: guion.palabrasObjetivo,
      };
    }
    estado.meta = meta;
    estado.rutas = { txt: meta.txt };
    guardarMeta();
    guardarEstado('guion');

    let capitulos = [];
    let segmentos = [];
    let duracionAudio = 0;
    if (modo !== 'guion') {
      if (completa('audio', Array.isArray(estado.segmentos) && estado.duracionAudio > 0 && existe(rutaMp3))) {
        capitulos = estado.capitulos || [];
        segmentos = estado.segmentos;
        duracionAudio = estado.duracionAudio;
        emit('audio_listo', { mp3: meta.mp3, duracion: meta.duracion, capitulos: meta.capitulos });
      } else {
        emit('progreso', { paso: 2, mensaje: `Sintetizando audio (${tts}, ${formato === 'dialogo' ? '2 voces' : 'voz ' + genero})...` });
        const audio = await generarAudioLargo(guion.secciones, rutaMp3, {
          formato, genero, tts, idioma, dirTrabajo, ttsInstrucciones: perfil.ttsInstrucciones, pausas: perfil.pausas,
        }, (hechos, total) => {
          emit('audio_progreso', { hechos, total });
        });
        capitulos = audio.capitulos;
        segmentos = audio.segmentos;
        duracionAudio = audio.duracionTotal;
        meta.mp3 = urlDeRuta(rutaMp3);
        meta.duracion = Math.round(audio.duracionTotal);
        meta.capitulos = capitulos.map(c => ({ titulo: c.titulo, inicio: formatearTiempo(c.inicio) }));
        guardarMeta();
        Object.assign(estado, { capitulos, segmentos, duracionAudio });
        estado.rutas.mp3 = meta.mp3;
        guardarEstado('audio');
        emit('audio_listo', { mp3: meta.mp3, duracion: meta.duracion, capitulos: meta.capitulos });
        console.log(`[${ts()}] Largo ${id}: audio ${meta.duracion}s`);
      }
    }

    if (modo === 'video') {
      let escenas;
      let guia;
      if (completa('escenas', Array.isArray(estado.escenas) && estado.escenas.length && estado.guia?.estilo)) {
        escenas = estado.escenas.map(e => restaurarEscena(e, dirImg));
        guia = estado.guia;
      } else {
        escenas = agruparEscenas(segmentos, segundosPorImagen, duracionAudio);
        emit('progreso', { paso: 3, mensaje: `Director de arte: guía de estilo y prompts para ${escenas.length} escenas (~${segundosPorImagen}s c/u)...` });
        guia = await dirigirArte(escenas, {
          titulo: guion.titulo, tema, idioma, nivel, formato, secciones: guion.secciones, perfil,
        });
        // Images of a previous art direction no longer match these scenes
        if (reanudando) fs.rmSync(dirImg, { recursive: true, force: true });
        estado.guia = guia;
        estado.escenas = escenas.map(serializarEscena);
        guardarEstado('escenas');
      }
      emit('escenas_listas', { total: escenas.length, segundosPorImagen });

      if (!completa('imagenes', escenas.every(e => e.imagen && existe(e.imagen)))) {
        for (const e of escenas) {
          const propia = rutaImagenEscena(dirImg, e.n);
          delete e.imagenReutilizada;
          if (existe(propia)) { e.imagen = propia; delete e.errorImagen; } else delete e.imagen;
        }
        const pendientes = escenas.filter(e => !e.imagen);
        const previas = escenas.length - pendientes.length;
        if (previas) console.log(`[${ts()}] Largo ${id}: ${previas} imágenes recuperadas de disco, ${pendientes.length} pendientes`);

        emit('progreso', { paso: 4, mensaje: `Generando ${pendientes.length} imágenes (${apiImagen})...` });
        if (pendientes.length) {
          try {
            await generarImagenesEscenas(pendientes, guia, { apiImagen, modeloImagen, dir: dirImg, perfil }, (hechos) => {
              emit('imagenes_progreso', { hechos: previas + hechos, total: escenas.length });
            });
          } catch (errImg) {
            if (!previas || errImg.code === 'MODELO_IMAGEN') throw errImg;
            console.warn(`[${ts()}] Largo ${id}: ninguna imagen pendiente se pudo generar, se reutilizan las recuperadas: ${errImg.message}`);
          }
        }
        if (previas) {
          // The service only reuses neighbours inside the subset it was given; refill against the whole video
          pendientes.forEach(e => { if (e.imagenReutilizada) { delete e.imagen; delete e.imagenReutilizada; } });
          const conImagen = escenas.filter(e => e.imagen);
          escenas.forEach((e, i) => {
            if (e.imagen) return;
            e.imagen = (escenas.slice(0, i).reverse().find(x => x.imagen) || conImagen[0]).imagen;
            e.imagenReutilizada = true;
          });
        }
        estado.escenas = escenas.map(serializarEscena);
        guardarEstado('imagenes');
      }
      const reutilizadas = escenas.filter(e => e.imagenReutilizada).length;
      const errorImagen = escenas.find(e => e.imagenReutilizada)?.errorImagen;
      if (reutilizadas) console.warn(`[${ts()}] Largo ${id}: ${reutilizadas} escenas reutilizan imagen vecina por fallo. Último error: ${errorImagen}`);

      escribirJsonAtomico(rutaEscenas, {
        segundosPorImagen,
        guia,
        escenas: escenas.map(e => ({
          n: e.n, inicio: +e.inicio.toFixed(2), fin: +e.fin.toFixed(2), textoPantalla: e.textoPantalla,
          prompt: e.prompt, imagen: urlDeRuta(e.imagen), reutilizada: !!e.imagenReutilizada, errorImagen: e.errorImagen, texto: e.texto,
        })),
      });
      meta.png = urlDeRuta(escenas[0].imagen);
      meta.escenas = urlDeRuta(rutaEscenas);
      meta.numImagenes = escenas.length;
      emit('imagen_lista', { png: meta.png, total: escenas.length, reutilizadas, errorImagen });

      if (!completa('video', existe(rutaMp4))) {
        fs.mkdirSync(dirTrabajo, { recursive: true });
        let renderizado = false;
        const musica = elegirMusicaPerfil(perfil, path.basename(rutaMp4)) || false;
        if ((perfil.render || modoRender()) === 'remotion') {
          emit('progreso', { paso: 5, mensaje: 'Renderizando video 1920×1080 con gráficos (Remotion)...' });
          try {
            const props = construirLineaTiempo({
              titulo: guion.titulo, secciones: guion.secciones, capitulos, segmentos, escenas, duracion: duracionAudio,
              perfil: { id: perfil.id, tarjetas: perfil.tarjetas },
            });
            await generarVideoRemotion(props, {
              rutaAudio: rutaMp3, rutaDestino: rutaMp4, dirImagenes: dirImg, dirTrabajo, musica,
              onProgreso: p => emit('render_progreso', { porcentaje: Math.round(p * 100) }),
            });
            renderizado = true;
          } catch (errRemotion) {
            console.warn(`[${ts()}] Largo ${id}: Remotion falló, se renderiza con FFmpeg: ${errRemotion.message.slice(0, 500)}`);
            emit('progreso', { paso: 5, mensaje: 'El render con gráficos falló; renderizando con FFmpeg...' });
          }
        }
        if (!renderizado) {
          emit('progreso', { paso: 5, mensaje: 'Renderizando video 1920×1080...' });
          const conTexto = escribirAss(escenas, rutaAss);
          await generarVideoEscenas(rutaMp3, escenas, rutaMp4, { rutaAss: conTexto ? rutaAss : null, dirTrabajo, musica });
        }
        meta.video = urlDeRuta(rutaMp4);
        guardarMeta();
        estado.rutas.mp4 = meta.video;
        delete estado.qa;
        guardarEstado('video');
      } else {
        meta.video = urlDeRuta(rutaMp4);
        guardarMeta();
      }
      emit('video_listo', { video: meta.video });

      // Pre-publish QA gate (before the upload; a block drops the video so a resume re-renders)
      const qa = await controlarVideo({
        ruta: rutaMp4,
        esperado: { ancho: ANCHO_VIDEO, alto: ALTO_VIDEO, duracionAudio, requiereAudio: true, pantallaCompleta: true },
        emit,
        etiqueta: `Largo ${id}`,
        alBloquear: resultado => {
          estado.qa = resultado;
          estado.etapas = estado.etapas.filter(e => e !== 'video');
          guardarEstado();
        },
      });
      if (qa) {
        estado.qa = qa;
        meta.qa = { ok: qa.ok, modo: qa.modo, errores: qa.errores, avisos: qa.avisos };
        guardarMeta();
        guardarEstado();
      }
    }

    let youtubePendiente = false;
    if (youtube.subirYoutube) {
      if (estado.youtubeUrl) {
        meta.youtubeUrl = estado.youtubeUrl;
        emit('youtube_listo', { url: estado.youtubeUrl });
      } else {
        try {
          emit('progreso', { paso: 6, mensaje: 'Generando metadatos y subiendo a YouTube...' });
          const textoPlano = limpiarEtiquetas(guion.secciones.map(s => s.texto).join('\n'));
          const ytMeta = esIdiomas
            ? await yt.generarMetadatosYoutube(tema, textoPlano, idioma, nivel, { esShort: false })
            : await yt.generarMetadatosLargo(tema, textoPlano, perfil, { idioma });
          // YouTube rejects '<' and '>' in title and description
          const capitulosTxt = capitulos.map(c => `${formatearTiempo(c.inicio)} ${c.titulo}`).join('\n');
          const titulo = ytMeta.titulo.replace(/[<>]/g, '').slice(0, 100);
          const extras = await prepararExtrasYoutube({ id, titulo, guion: textoPlano, perfil, segmentos, estado, dirImg });
          const resultado = await yt.subirVideo({
            rutaVideo: rutaMp4,
            titulo,
            descripcion: `${ytMeta.descripcion}\n\n${capitulosTxt}`.replace(/[<>]/g, '').slice(0, 4900),
            tags: ytMeta.tags,
            canal: youtube.canalYoutube,
            privacidad: youtube.privacidadYoutube,
            publicarEn: ajustarPublicacion(youtube.publicarYoutubeEn),
            idioma,
            categoria: perfil.youtube.categoria,
            playlist: youtube.playlistYoutube || null,
            ...extras,
          });
          meta.youtubeUrl = resultado.url;
          guardarMeta();
          estado.youtubeUrl = resultado.url;
          delete estado.errorYoutube;
          guardarEstado('youtube');
          emit('youtube_listo', { url: resultado.url });
          if (resultado.avisos?.length) emit('youtube_avisos', { avisos: resultado.avisos });
        } catch (errYT) {
          console.error(`[largo/generar] YouTube ERROR:`, errYT.message);
          youtubePendiente = true;
          estado.errorYoutube = String(errYT.message || errYT).slice(0, 500);
          guardarEstado();
          emit('youtube_error', { mensaje: errYT.message });
        }
      }
    }

    const coste = gasto.actualizar();
    meta.costeUsd = coste.totalUsd;
    guardarMeta();
    if (!estado.historialGuardado) {
      try {
        guardarEntrada({
          tipo: 'largo',
          id,
          nicho,
          tema,
          titulo: meta.titulo,
          idioma,
          nivel,
          formato,
          modo,
          fecha: meta.fecha,
          rutas: {
            txt: meta.txt,
            ...(meta.mp3 ? { audio: meta.mp3 } : {}),
            ...(meta.video ? { video: meta.video } : {}),
          },
          ...(meta.youtubeUrl ? { youtubeUrl: meta.youtubeUrl } : {}),
          ...(meta.qa ? { qa: meta.qa } : {}),
          costeUsd: coste.totalUsd,
        });
        estado.historialGuardado = true;
      } catch (errHist) {
        console.error(`[${ts()}] Largo ${id}: no se pudo guardar el historial: ${errHist.message}`);
      }
    }
    // A failed upload keeps the job resumable: the video is done and only 'youtube' is pending
    if (youtubePendiente) {
      estado.error = { etapa: 'youtube', mensaje: estado.errorYoutube };
      guardarEstado();
    } else {
      guardarEstado('finalizado');
    }
    emit('costes', { totalUsd: coste.totalUsd, porServicio: coste.porServicio });
    emit('finalizado', meta);
    console.log(`[${ts()}] Largo ${id}: completado.`);
    return meta;
  } catch (err) {
    const mensaje = err?.response?.data ? JSON.stringify(err.response.data) : (err?.message || String(err));
    console.error(`[largo/generar] ERROR:`, mensaje);
    let coste = null;
    try {
      coste = gasto.actualizar();
      estado.error = { etapa: etapaPendiente(estado), mensaje: mensaje.slice(0, 500), fecha: new Date().toISOString() };
      guardarEstado();
    } catch (errEstado) {
      console.error(`[${ts()}] Largo ${id}: no se pudo guardar el checkpoint: ${errEstado.message}`);
    }
    if (coste) emit('costes', { totalUsd: coste.totalUsd, porServicio: coste.porServicio });
    emit('pipeline_error', { mensaje, codigo: err?.code || null });
    throw err;
  } finally {
    // Partial TTS chunks are never reused by generarAudioLargo, so the work dir is always disposable
    fs.rm(dirTrabajo, { recursive: true, force: true }, () => {});
  }
}

/** Same as ejecutarSinCola but waits for a slot in the global pipeline queue, inside its own cost context. */
function ejecutar(p, emit, opciones) {
  activos.add(p.id);
  return costes.ejecutarConCostes({ id: p.id, tipo: 'largo' }, () => cola.ejecutar(p.id, emit, () => ejecutarSinCola(p, emit, opciones)))
    .finally(() => activos.delete(p.id));
}

/**
 * Why a job cannot be resumed (→ HTTP 409), or null if it can.
 * A finished job can only be resumed to upload it to YouTube when it has no URL yet.
 */
function motivoNoReanudable(estado, { youtube } = {}) {
  if (estaActivo(estado.id)) return 'El video ya está en cola o generándose.';
  const params = youtube ? { ...estado.params, youtube } : estado.params;
  const pendiente = etapaPendiente(estado, params);
  if (!pendiente || (estado.etapas.includes('finalizado') && pendiente !== 'youtube')) return 'El video ya está finalizado.';
  return null;
}

/**
 * Resumes a long video from its checkpoint (through the queue).
 * @param {string} id
 * @param {(evento: string, datos: object) => void} emit
 * @param {{ youtube?: object, estado?: object }} [opciones] - youtube replaces the saved upload options;
 *   estado avoids re-reading a state the caller already loaded
 * @returns {Promise<object>} final metadata. Rejects with err.codigo 404/409 when it cannot be resumed.
 */
async function reanudar(id, emit, { youtube, estado } = {}) {
  const actual = estado && estado.id === id ? estado : cargarEstado(id);
  if (!actual) throw Object.assign(new Error('No hay un estado reanudable para ese video.'), { codigo: 404 });
  const motivo = motivoNoReanudable(actual, { youtube });
  if (motivo) throw Object.assign(new Error(motivo), { codigo: 409 });
  const p = {
    ...actual.params,
    // The saved model may have been retired since the checkpoint was written
    ...seg.resolverImagen(actual.params.apiImagen, actual.params.modeloImagen),
    id,
    ...(youtube ? { youtube } : {}),
  };
  return ejecutar(p, emit, { estado: actual });
}

module.exports = {
  ejecutar, ejecutarSinCola, reanudar, cargarEstado, motivoNoReanudable, etapaPendiente, esIdValido,
  listarArchivos, construirSrt, construirParams, normalizarModo, limitesDe, LIMITES, ETAPAS,
};
