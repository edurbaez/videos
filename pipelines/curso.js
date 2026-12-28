const fs = require('fs');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { DIR_CURSO, urlCurso } = require('../utils/archivos');
const { ts } = require('../utils/log');
const { LANG_NAMES, IDIOMAS_CURSO, IDIOMA_CURSO_DEFAULT, NIVELES, NIVEL_DEFAULT } = require('../utils/constantes');
const { renderPrompt } = require('../utils/prompts');
const { resolverVozGoogle, resolverVozGoogleHd } = require('../services/audio');
const { chat } = require('../services/guionLargo');
const { generarAudioLargo } = require('../services/audioLargo');
const { agruparEscenas, dirigirArte, generarImagenesEscenas, escribirAss, FORMATOS } = require('../services/escenasLargo');
const { generarVideoEscenas } = require('../services/video');
const yt = require('../services/youtube');
const seg = require('../middleware/seguridad');
const { cola } = require('../lib/cola');
const { crearCheckpoint, leerEstado, existe, errorConCodigo, RE_UUID } = require('../lib/checkpoint');
const { guardarEntrada } = require('../utils/historial');
const costes = require('../services/costes');
const { controlarVideo, seguimientoCostes } = require('../lib/entrega');

const DIR_PROMPTS_CURSO = path.join(__dirname, '..', 'prompts', 'curso');
const leerPromptCurso = nombre => fs.readFileSync(path.join(DIR_PROMPTS_CURSO, nombre), 'utf-8');

// Prompts saved in the frontend use {placeholder}; renderPrompt expects {{placeholder}}
const llavesDobles = plantilla => plantilla.replace(/(?<!\{)\{(\w+)\}(?!\})/g, '{{$1}}');

const RE_ARCHIVO_CURSO = /^(audio|video)(\d+)\.(mp3|txt|mp4)$/;

const ETAPAS = ['guion', 'audio', 'escenas', 'imagenes', 'video', 'youtube', 'finalizado'];
// Stage → stages whose output it consumes. Redoing a stage redoes its dependents, except the upload.
const DEPENDENCIAS = {
  audio:    ['guion'],
  escenas:  ['audio'],
  imagenes: ['escenas'],
  video:    ['audio', 'escenas', 'imagenes'],
  youtube:  ['video'],
};
const PUBLICACION = ['youtube'];
const PRIVACIDADES = ['public', 'unlisted', 'private'];
const RE_ID = new RegExp(`^curso-${RE_UUID}$`);
const RE_ARCHIVO_ESTADO = new RegExp(`^(curso-${RE_UUID})-estado\\.json$`);
const RE_IMAGEN = /^escena-\d{3,4}\.png$/;

const esIdValido = id => typeof id === 'string' && RE_ID.test(id);
const rutaEstado = id => path.join(DIR_CURSO, `${id}-estado.json`);
const rutaImagenEscena = (dirImg, n) => path.join(dirImg, `escena-${String(n).padStart(3, '0')}.png`);
const esNumero = n => Number.isInteger(n) && n > 0;

// Ids launched through ejecutar() that have not settled yet (waiting in the queue or running)
const activos = new Set();
const estaActivo = id => activos.has(id) || cola.idsActivos().has(id);

/**
 * Reserves the next sequence number in output/curso/ by creating audio<n>.txt exclusively ('wx'),
 * so two simultaneous requests never get the same number.
 */
function reservarNumero() {
  const nums = fs.readdirSync(DIR_CURSO)
    .map(f => { const m = f.match(RE_ARCHIVO_CURSO); return m ? parseInt(m[2]) : 0; })
    .filter(n => n > 0);
  let n = nums.length ? Math.max(...nums) + 1 : 1;
  for (;;) {
    try {
      fs.closeSync(fs.openSync(path.join(DIR_CURSO, `audio${n}.txt`), 'wx'));
      return n;
    } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      n++;
    }
  }
}

/** Lists course files sorted by number, newest first */
function listarArchivos() {
  if (!fs.existsSync(DIR_CURSO)) return [];
  const nums = new Set();
  fs.readdirSync(DIR_CURSO).forEach(f => { const m = f.match(RE_ARCHIVO_CURSO); if (m) nums.add(parseInt(m[2])); });
  return [...nums].sort((a, b) => b - a).map(n => {
    let texto = '';
    try { texto = fs.readFileSync(path.join(DIR_CURSO, `audio${n}.txt`), 'utf-8'); } catch {}
    return {
      numero: n,
      mp3:   urlCurso(`audio${n}.mp3`),
      txt:   urlCurso(`audio${n}.txt`),
      video: fs.existsSync(path.join(DIR_CURSO, `video${n}.mp4`)) ? urlCurso(`video${n}.mp4`) : null,
      texto,
    };
  });
}

const textoOpcional = (valor, max) => (valor ? String(valor).trim().slice(0, max) : null);

/**
 * Full, validated params of a course job from loose input (HTTP body or a saved checkpoint).
 * `youtube` must already be resolved (resolverOpcionesYoutube). Throws when the topic is missing.
 */
function construirParams(datos = {}, youtube) {
  const modo = datos.modo === 'video' ? 'video' : 'audio';
  const tema = seg.sanitizarTema(datos.tema);
  if (!tema) throw new Error('El campo "tema" es obligatorio.');
  if (datos.id !== undefined && !esIdValido(datos.id)) throw new Error('Id de curso inválido.');
  return {
    id: datos.id || 'curso-' + uuidv4(),
    tema,
    idioma:   IDIOMAS_CURSO.includes(datos.idioma) ? datos.idioma : IDIOMA_CURSO_DEFAULT,
    genero:   datos.genero === 'femenino' ? 'femenino' : 'masculino',
    nivel:    NIVELES.includes(datos.nivel) ? datos.nivel : NIVEL_DEFAULT,
    palabras: textoOpcional(datos.palabras, 300) || '',
    modo,
    cantidadImagenes: seg.validarCantidad(datos.cantidadImagenes ?? 3, 5),
    ...seg.resolverImagen(datos.apiImagen, datos.modeloImagen),
    promptPersonalizado: textoOpcional(datos.promptPersonalizado, 3000),
    promptHumanizacion:  textoOpcional(datos.promptHumanizacion, 3000),
    youtube: youtube || { subirYoutube: false, canalYoutube: null, privacidadYoutube: 'private', publicarYoutubeEn: null },
  };
}

const textoONull = (v, max) => (typeof v === 'string' && v ? v.slice(0, max) : null);

/** Only the known, non-sensitive input params are persisted. */
function paramsPersistibles(p) {
  const y = p.youtube || {};
  return {
    tema: p.tema, idioma: p.idioma, genero: p.genero, nivel: p.nivel, palabras: p.palabras || '', modo: p.modo,
    cantidadImagenes: p.cantidadImagenes, apiImagen: p.apiImagen, modeloImagen: p.modeloImagen,
    promptPersonalizado: p.promptPersonalizado || null, promptHumanizacion: p.promptHumanizacion || null,
    youtube: {
      subirYoutube: y.subirYoutube === true && p.modo === 'video',
      canalYoutube: textoONull(y.canalYoutube, 100),
      privacidadYoutube: PRIVACIDADES.includes(y.privacidadYoutube) ? y.privacidadYoutube : 'private',
      publicarYoutubeEn: textoONull(y.publicarYoutubeEn, 40),
      ...(y.playlistYoutube ? { playlistYoutube: textoONull(y.playlistYoutube, 100) } : {}),
    },
  };
}

/** Stages this job has to go through, in order (depends on modo and the YouTube option). */
function etapasDe(params) {
  const video = params?.modo === 'video';
  return ETAPAS.filter(e =>
    ['guion', 'audio', 'finalizado'].includes(e)
    || (['escenas', 'imagenes', 'video'].includes(e) && video)
    || (e === 'youtube' && video && !!params?.youtube?.subirYoutube));
}

/** First stage not completed yet, or null when the job is fully done. */
function etapaPendiente(estado, params = estado?.params) {
  const hechas = new Set(estado?.etapas || []);
  return etapasDe(params).find(e => !hechas.has(e) && !(e === 'youtube' && estado?.youtubeUrl)) || null;
}

/** Loads output/curso/<id>-estado.json. Returns null for invalid ids, missing or corrupt files. */
function cargarEstado(id) {
  if (!esIdValido(id)) return null;
  return leerEstado(rutaEstado(id), id);
}

// Only file names are persisted; absolute paths are rebuilt so a tampered state cannot point outside output/
const serializarEscena = e => ({
  n: e.n, seccion: e.seccion, inicio: e.inicio, fin: e.fin, texto: e.texto,
  textoPantalla: e.textoPantalla, prompt: e.prompt,
  imagen: e.imagen ? path.basename(e.imagen) : null,
  imagenReutilizada: !!e.imagenReutilizada,
  ...(e.errorImagen ? { errorImagen: e.errorImagen } : {}),
});

function restaurarEscena(e, dirImg) {
  const escena = {
    n: Number(e.n), seccion: e.seccion, inicio: Number(e.inicio), fin: Number(e.fin), texto: String(e.texto || ''),
    textoPantalla: String(e.textoPantalla || ''), prompt: String(e.prompt || ''),
  };
  if (typeof e.imagen === 'string' && RE_IMAGEN.test(e.imagen)) escena.imagen = path.join(dirImg, e.imagen);
  if (e.imagenReutilizada) escena.imagenReutilizada = true;
  if (e.errorImagen) escena.errorImagen = String(e.errorImagen);
  return escena;
}

const leerTexto = ruta => { try { return fs.readFileSync(ruta, 'utf-8'); } catch { return null; } };

/**
 * Course pipeline: script → humanized script → TTS → (video mode) art direction + images + vertical video
 * → (optional) YouTube. Resolves with the final payload; on failure emits 'pipeline_error' and rejects.
 *
 * Each stage is checkpointed in output/curso/<id>-estado.json. With `opciones.estado` (a previous state of the
 * same id) completed stages whose files still exist are skipped, re-emitting their "_listo" event. The sequence
 * number is kept only while audio<n>.txt still holds this job's script; otherwise a new one is reserved and the
 * stages writing numbered files are redone. A failed upload is not fatal and leaves 'youtube' pending.
 *
 * @param {object} p - { id, tema, idioma, genero, nivel, palabras, modo, cantidadImagenes, apiImagen, modeloImagen,
 *                       promptPersonalizado, promptHumanizacion, youtube: { subirYoutube, canalYoutube, privacidadYoutube, publicarYoutubeEn } }
 * @param {(evento: string, datos: object) => void} emit
 * @param {{ estado?: object }} [opciones]
 */
async function ejecutarSinCola(p, emit, { estado: previo = null } = {}) {
  const { id, tema, idioma, genero, nivel, modo } = p;
  if (!esIdValido(id)) {
    const err = new Error(`Id de curso inválido: ${String(id).slice(0, 60)}`);
    emit('pipeline_error', { mensaje: err.message });
    throw err;
  }
  const youtube = p.youtube || {};
  // Checked before any checkpoint is written: a rejected fresh job leaves nothing resumable behind
  try {
    costes.asegurarPresupuesto({ estimadoUsd: 0 });
  } catch (err) {
    emit('pipeline_error', { mensaje: err.message, codigo: err.code || null });
    throw err;
  }
  const cp = crearCheckpoint({
    ruta: rutaEstado(id), id, previo, params: paramsPersistibles(p), dependencias: DEPENDENCIAS, fijas: PUBLICACION,
  });
  const { estado } = cp;
  const gasto = seguimientoCostes(estado);
  gasto.guardarCon(() => cp.guardar());
  const dirTrabajo = path.join(DIR_CURSO, `trabajo-${id}`);
  let rutaTxt = null;
  let numeroNuevo = false;
  try {
    const guionPrevio = cp.hecha('guion') && typeof estado.guion?.texto === 'string' && estado.guion.texto ? estado.guion.texto : null;
    // audio<n>.txt is created exclusively, so it is still ours while it holds our script (or is still empty)
    let numero = estado.numero;
    const txtPrevio = esNumero(numero) ? leerTexto(path.join(DIR_CURSO, `audio${numero}.txt`)) : null;
    if (txtPrevio === null || txtPrevio !== (guionPrevio || '')) {
      numero = reservarNumero();
      numeroNuevo = true;
      estado.numero = numero;
    }
    rutaTxt = path.join(DIR_CURSO, `audio${numero}.txt`);
    const rutaMp3 = path.join(DIR_CURSO, `audio${numero}.mp3`);
    const dirImg = path.join(DIR_CURSO, `video${numero}-img`);
    const rutaVideoCurso = path.join(DIR_CURSO, `video${numero}.mp4`);
    const langName = LANG_NAMES[idioma];
    const varsPrompt = { tema, nivel, idioma_code: idioma, idioma_nombre: langName };
    cp.guardar();
    if (cp.reanudando) console.log(`[${ts()}] Curso ${id}: reanudando (etapas hechas: ${estado.etapas.join(', ') || 'ninguna'}) audio${numero}`);

    // ── Stage: guion (draft + humanized) ──
    let guion;
    if (cp.completa('guion', !!guionPrevio)) {
      guion = guionPrevio;
      if (numeroNuevo) fs.writeFileSync(rutaTxt, guion, 'utf-8');
      emit('revision_lista', { numero, guion, rutaTxt: urlCurso(`audio${numero}.txt`) });
    } else {
      let guionBorrador = typeof estado.borrador === 'string' && estado.borrador ? estado.borrador : null;
      if (!guionBorrador) {
        emit('progreso', { paso: 1, mensaje: `Generando guion en ${langName}...` });
        console.log(`[${ts()}] Curso: generando audio${numero} idioma=${idioma} genero=${genero} tema="${tema}"`);
        const palabrasLinea = p.palabras
          ? `\n⚠ PRIORITY REQUIREMENT — You MUST use ALL of the following words or phrases at least once in the script. This is mandatory, not optional:\n${p.palabras}\nBuild the script around these words whenever possible.\n`
          : '';
        const promptGuion = p.promptPersonalizado
          || renderPrompt(leerPromptCurso('guion.txt'), { ...varsPrompt, palabras_linea: palabrasLinea });
        guionBorrador = await chat(promptGuion, { maxTokens: 800, temperature: 0.8 });
        estado.borrador = guionBorrador;
        cp.guardar();
        console.log(`[${ts()}] Curso: borrador generado (${guionBorrador.length} chars)`);
      }
      emit('guion_listo', { numero, guion: guionBorrador });

      emit('progreso', { paso: 2, mensaje: 'Humanizando y ajustando guion para audio...' });
      const plantillaHumanizacion = p.promptHumanizacion
        ? llavesDobles(p.promptHumanizacion)
        : leerPromptCurso('humanizacion.txt');
      guion = await chat(
        renderPrompt(plantillaHumanizacion, { ...varsPrompt, guion: guionBorrador }),
        { maxTokens: 900, temperature: 0.6 }
      );
      fs.writeFileSync(rutaTxt, guion, 'utf-8');
      estado.guion = { texto: guion };
      delete estado.borrador;
      cp.guardar('guion');
      emit('revision_lista', { numero, guion, rutaTxt: urlCurso(`audio${numero}.txt`) });
      console.log(`[${ts()}] Curso: guion humanizado guardado en ${rutaTxt}`);
    }

    let videoListo = false;
    let duracionAudio = 0;
    try {
      // ── Stage: audio ──
      const { nombreVoz, langCode } = (process.env.LARGO_TTS_HD === 'false' ? resolverVozGoogle : resolverVozGoogleHd)(idioma, genero);
      let audio = estado.audio;
      if (!cp.completa('audio', Array.isArray(audio?.segmentos) && audio.duracionTotal > 0 && existe(rutaMp3))) {
        emit('progreso', { paso: 3, mensaje: `Sintetizando audio ${idioma} (${genero})...` });
        const r = await generarAudioLargo([{ titulo: tema, texto: guion }], rutaMp3, {
          formato: 'monologo', genero, tts: 'google', idioma, dirTrabajo,
        });
        audio = { segmentos: r.segmentos, duracionTotal: r.duracionTotal };
        estado.audio = audio;
        cp.guardar('audio');
        console.log(`[${ts()}] Curso: audio guardado en ${rutaMp3}`);
      }
      duracionAudio = audio.duracionTotal;
      emit('audio_listo', { numero, rutaMp3: urlCurso(`audio${numero}.mp3`), nombreVoz, langCode });

      if (modo === 'video') {
        // ── Stage: escenas (grouping + art direction) ──
        let escenas;
        let guia;
        if (cp.completa('escenas', Array.isArray(estado.escenas) && estado.escenas.length && estado.guia && typeof estado.guia === 'object')) {
          escenas = estado.escenas.map(e => restaurarEscena(e, dirImg));
          guia = estado.guia;
        } else {
          escenas = agruparEscenas(audio.segmentos, audio.duracionTotal / p.cantidadImagenes, audio.duracionTotal);
          emit('progreso', { paso: 4, mensaje: `Director de arte: guía de estilo y prompts para ${escenas.length} escena(s)...` });
          guia = await dirigirArte(escenas, {
            titulo: tema, tema, idioma, nivel, formato: 'monologo', secciones: [{ titulo: tema }],
          });
          // Images of a previous art direction no longer match these scenes
          if (cp.reanudando) fs.rmSync(dirImg, { recursive: true, force: true });
          estado.guia = guia;
          estado.escenas = escenas.map(serializarEscena);
          cp.guardar('escenas');
        }

        // ── Stage: imagenes (scene images already on disk are kept) ──
        if (!cp.completa('imagenes', escenas.every(e => e.imagen && existe(e.imagen)))) {
          for (const e of escenas) {
            const propia = rutaImagenEscena(dirImg, e.n);
            delete e.imagenReutilizada;
            if (existe(propia)) { e.imagen = propia; delete e.errorImagen; } else delete e.imagen;
          }
          const pendientes = escenas.filter(e => !e.imagen);
          const previas = escenas.length - pendientes.length;
          emit('progreso', { paso: 4, mensaje: `Generando ${pendientes.length} imagen(es) con ${p.apiImagen}...` });
          console.log(`[${ts()}] Curso: iniciando imágenes api=${p.apiImagen} modelo=${p.modeloImagen} escenas=${pendientes.length}/${escenas.length}`);
          if (pendientes.length) {
            await generarImagenesEscenas(pendientes, guia, {
              apiImagen: p.apiImagen, modeloImagen: p.modeloImagen, dir: dirImg, orientacion: 'vertical', calidad: 'high',
            }, (hechos, total) => {
              emit('imagen_lista', { n: previas + hechos, total: escenas.length });
              console.log(`[${ts()}] Curso: imagen ${previas + hechos}/${escenas.length} lista.`);
            });
          }
          estado.escenas = escenas.map(serializarEscena);
          cp.guardar('imagenes');
        } else {
          emit('imagen_lista', { n: escenas.length, total: escenas.length });
        }

        // ── Stage: video ──
        if (!cp.completa('video', existe(rutaVideoCurso))) {
          emit('progreso', { paso: 5, mensaje: 'Renderizando video con FFmpeg...' });
          fs.mkdirSync(dirTrabajo, { recursive: true });
          const rutaAss = path.join(dirTrabajo, 'textos.ass');
          const conTexto = escribirAss(escenas, rutaAss, 'vertical');
          const { ancho, alto } = FORMATOS.vertical;
          await generarVideoEscenas(rutaMp3, escenas, rutaVideoCurso, {
            rutaAss: conTexto ? rutaAss : null, dirTrabajo, ancho, alto,
          });
          delete estado.qa;
          cp.guardar('video');
          console.log(`[${ts()}] Curso: video guardado en ${rutaVideoCurso}`);
        }
        videoListo = true;
        emit('video_listo', { numero, video: urlCurso(`video${numero}.mp4`) });
      }
    } finally {
      fs.rm(dirTrabajo, { recursive: true, force: true }, () => {});
    }

    // ── Pre-publish QA gate (before the upload; a block drops the video so a resume re-renders) ──
    let qa = null;
    if (videoListo) {
      qa = await controlarVideo({
        ruta: path.join(DIR_CURSO, `video${numero}.mp4`),
        esperado: { ancho: FORMATOS.vertical.ancho, alto: FORMATOS.vertical.alto, duracionAudio, requiereAudio: true },
        emit,
        etiqueta: `Curso ${id}`,
        alBloquear: resultado => { estado.qa = resultado; cp.invalidar('video'); cp.guardar(); },
      });
      if (qa) { estado.qa = qa; cp.guardar(); }
    }

    // ── Stage: youtube (never repeated once uploaded) ──
    let youtubeUrl = estado.youtubeUrl || null;
    if (youtube.subirYoutube && videoListo && youtubeUrl) {
      emit('youtube_listo', { url: youtubeUrl, videoId: estado.youtubeVideoId || null, previo: true });
    } else if (youtube.subirYoutube && videoListo) {
      try {
        emit('progreso', { paso: 6, mensaje: 'Generando título y descripción para YouTube...' });
        const meta = await yt.generarMetadatosYoutube(tema, guion, idioma, nivel);
        emit('youtube_metadatos', { titulo: meta.titulo, descripcion: meta.descripcion, tags: meta.tags });
        console.log(`[${ts()}] YouTube: metadatos listos → "${meta.titulo}"`);

        emit('youtube_subiendo', {});
        console.log(`[${ts()}] YouTube: subiendo video al canal "${youtube.canalYoutube}"...`);
        const youtubeResult = await yt.subirVideo({
          rutaVideo:   rutaVideoCurso,
          titulo:      meta.titulo,
          descripcion: meta.descripcion,
          tags:        meta.tags,
          canal:       youtube.canalYoutube,
          privacidad:  youtube.privacidadYoutube,
          publicarEn:  youtube.publicarYoutubeEn,
          idioma,
          playlist:    youtube.playlistYoutube || null,
        });
        youtubeUrl = youtubeResult.url;
        estado.youtubeUrl = youtubeResult.url;
        estado.youtubeVideoId = youtubeResult.videoId || null;
        delete estado.errorYoutube;
        cp.guardar('youtube');
        emit('youtube_listo', { url: youtubeResult.url, videoId: youtubeResult.videoId });
        console.log(`[${ts()}] YouTube: video publicado → ${youtubeResult.url}`);
      } catch (errYT) {
        // Not fatal: the video is already generated locally
        console.error(`[curso/generar] YouTube ERROR:`, errYT.message);
        estado.errorYoutube = String(errYT.message || errYT).slice(0, 500);
        cp.guardar();
        emit('youtube_error', { mensaje: errYT.message });
      }
    }

    const resultado = {
      numero,
      guion,
      mp3: urlCurso(`audio${numero}.mp3`),
      txt: urlCurso(`audio${numero}.txt`),
      ...(videoListo ? { video: urlCurso(`video${numero}.mp4`) } : {}),
      ...(youtubeUrl ? { youtubeUrl } : {}),
      ...(qa ? { qa: { ok: qa.ok, modo: qa.modo, errores: qa.errores, avisos: qa.avisos } } : {}),
    };
    const coste = gasto.actualizar();
    resultado.costeUsd = coste.totalUsd;
    if (!estado.historialGuardado) {
      try {
        guardarEntrada({
          tipo: 'curso',
          id,
          tema,
          numero,
          idioma,
          nivel,
          modo,
          fecha: new Date().toISOString(),
          rutas: {
            audio: resultado.mp3,
            txt:   resultado.txt,
            ...(resultado.video ? { video: resultado.video } : {}),
          },
          ...(youtubeUrl ? { youtubeUrl } : {}),
          ...(resultado.qa ? { qa: resultado.qa } : {}),
          costeUsd: coste.totalUsd,
        });
        estado.historialGuardado = true;
      } catch (errHist) {
        console.error(`[${ts()}] Curso: no se pudo guardar el historial: ${errHist.message}`);
      }
    }
    // A failed upload keeps the job resumable: only 'youtube' is pending
    if (etapaPendiente(estado) === 'youtube') {
      cp.fallo('youtube', estado.errorYoutube || 'Subida a YouTube pendiente.');
      resultado.etapaPendiente = 'youtube';
    } else {
      cp.guardar('finalizado');
    }
    emit('costes', { totalUsd: coste.totalUsd, porServicio: coste.porServicio });
    emit('finalizado', resultado);
    console.log(`[${ts()}] Curso: audio${numero} completado (${idioma}, modo=${modo}).`);
    return resultado;
  } catch (err) {
    const mensaje = err?.response?.data ? JSON.stringify(err.response.data) : (err?.message || String(err));
    console.error(`[curso/generar] ERROR:`, mensaje);
    console.error(err?.stack || err);
    // Release the reserved number if the script was never written
    if (rutaTxt && !cp.hecha('guion')) {
      try { if (fs.statSync(rutaTxt).size === 0) { fs.unlinkSync(rutaTxt); delete estado.numero; } } catch {}
    }
    let coste = null;
    try {
      coste = gasto.actualizar();
      cp.fallo(etapaPendiente(estado), mensaje);
    } catch (errEstado) {
      console.error(`[${ts()}] Curso ${id}: no se pudo guardar el checkpoint: ${errEstado.message}`);
    }
    if (coste) emit('costes', { totalUsd: coste.totalUsd, porServicio: coste.porServicio });
    emit('pipeline_error', { mensaje, codigo: err?.code || null });
    throw err;
  }
}

/** Same as ejecutarSinCola but waits for a slot in the global pipeline queue, inside its own cost context. */
function ejecutar(p, emit, opciones) {
  activos.add(p.id);
  return costes.ejecutarConCostes({ id: p.id, tipo: 'curso' }, () => cola.ejecutar(p.id, emit, () => ejecutarSinCola(p, emit, opciones)))
    .finally(() => activos.delete(p.id));
}

/**
 * Why a job cannot be resumed (→ HTTP 409), or null if it can.
 * A finished job can only be resumed to upload it to YouTube when it has no URL yet.
 */
function motivoNoReanudable(estado, { youtube } = {}) {
  if (estaActivo(estado.id)) return 'El curso ya está en cola o generándose.';
  const params = youtube ? { ...estado.params, youtube } : estado.params;
  const pendiente = etapaPendiente(estado, params);
  if (!pendiente || (estado.etapas.includes('finalizado') && pendiente !== 'youtube')) return 'El curso ya está finalizado.';
  return null;
}

/**
 * Validates that a course job can be resumed and rebuilds its params (synchronous, so a route can answer first).
 * @param {{ youtube?: object, estado?: object }} [opciones] - youtube replaces the saved upload options
 * @returns {{ params: object, estado: object, etapaPendiente: string }} throws with err.codigo 404/409
 */
function prepararReanudacion(id, { youtube, estado } = {}) {
  const actual = estado && estado.id === id ? estado : cargarEstado(id);
  if (!actual) throw errorConCodigo('No hay un estado reanudable para ese curso.', 404);
  const motivo = motivoNoReanudable(actual, { youtube });
  if (motivo) throw errorConCodigo(motivo, 409);
  let params;
  try {
    const g = actual.params;
    params = construirParams({ ...g, id }, youtube || paramsPersistibles({ modo: g.modo, youtube: g.youtube }).youtube);
  } catch (err) {
    throw errorConCodigo(`El estado guardado no es válido: ${err.message}`, 409);
  }
  return { params, estado: actual, etapaPendiente: etapaPendiente(actual, params) };
}

/** Resumes a course job from its checkpoint (through the queue). Rejects with err.codigo 404/409. */
async function reanudar(id, emit, opciones) {
  const { params, estado } = prepararReanudacion(id, opciones);
  return ejecutar(params, emit, { estado });
}

/** Unfinished course jobs with a checkpoint, newest first (max 50). */
function listarReanudables() {
  let archivos = [];
  try { archivos = fs.readdirSync(DIR_CURSO); } catch {}
  const items = [];
  for (const f of archivos) {
    const m = RE_ARCHIVO_ESTADO.exec(f);
    if (!m) continue;
    const estado = cargarEstado(m[1]);
    const pendiente = estado && etapaPendiente(estado);
    if (!pendiente) continue;
    const activo = estaActivo(estado.id);
    items.push({
      id: estado.id,
      tema: String(estado.params.tema || ''),
      idioma: estado.params.idioma,
      nivel: estado.params.nivel,
      modo: estado.params.modo,
      numero: esNumero(estado.numero) ? estado.numero : null,
      fecha: estado.creado,
      actualizado: estado.actualizado,
      etapaPendiente: pendiente,
      reanudable: !activo,
      ...(activo ? { enCurso: true } : {}),
      ...(estado.error?.mensaje ? { error: estado.error.mensaje } : {}),
    });
  }
  return items.sort((a, b) => String(b.fecha || '').localeCompare(String(a.fecha || ''))).slice(0, 50);
}

module.exports = {
  ejecutar, ejecutarSinCola, reanudar, prepararReanudacion, listarArchivos, listarReanudables,
  construirParams, cargarEstado, etapaPendiente, motivoNoReanudable, esIdValido, ETAPAS,
};
