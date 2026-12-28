const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const POSICIONES_MUESTRA = [0.10, 0.35, 0.60, 0.90];
const LUMA_NEGRO = 8;
const DB_SILENCIO = -60;
const DB_MUY_BAJO = -35;
const DB_SATURACION = 0;
const LUMA_OSCURA = 28;
const NEGRO_MIN_SEG = 1;
const CONGELADO_MIN_SEG = 8;
// Longest intentional pause in the narration is well below this
const SILENCIO_MIN_SEG = 3;
const SEG_ENTRE_MUESTRAS = 3;
const ANCHO_MUESTRA = 64;
const BANDA_LUMA_MAX = 24;
const BANDA_VARIACION_MAX = 8;
const BANDA_FRACCION_MIN = 0.02;
// Dark rooms often have plain edges, so side bars must be wider to count
const BANDA_LATERAL_FRACCION_MIN = 0.04;
// The progress bar drawn on the bottom edge would hide a black bar behind it
const BANDA_IGNORAR_ABAJO = 0.015;
// A dark full-screen card can look like bars in a couple of samples; real ones last a whole scene
const BANDA_FRACCION_MUESTRAS = 0.05;
const MAX_TRAMOS = 200;
const TIMEOUT_MS = 60000;
const MAX_STDERR = 256 * 1024;

function rutasFfmpeg() {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const ffprobe = ffmpeg.replace('ffmpeg.exe', 'ffprobe.exe').replace(/ffmpeg$/, 'ffprobe');
  return { ffmpeg, ffprobe };
}

function modoQa(env = process.env) {
  if (String(env.QA_VIDEO || '').trim().toLowerCase() === 'false') return 'off';
  return String(env.QA_VIDEO_ESTRICTO || '').trim().toLowerCase() === 'true' ? 'bloquear' : 'avisar';
}

// Never rejects: the result carries the failure so checks can turn it into `errores`.
function ejecutar(bin, args, timeoutMs = TIMEOUT_MS) {
  return new Promise(resolve => {
    let proc;
    try {
      proc = spawn(bin, args, { windowsHide: true });
    } catch (err) {
      return resolve({ code: null, stdout: Buffer.alloc(0), stderr: '', error: err.message });
    }
    const trozos = [];
    let stderr = '';
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; proc.kill('SIGKILL'); }, timeoutMs);
    proc.stdout.on('data', d => trozos.push(d));
    proc.stderr.on('data', d => {
      stderr += d.toString();
      if (stderr.length > MAX_STDERR) stderr = stderr.slice(-MAX_STDERR);
    });
    proc.on('error', err => {
      clearTimeout(timer);
      resolve({ code: null, stdout: Buffer.concat(trozos), stderr, error: err.message });
    });
    proc.on('close', code => {
      clearTimeout(timer);
      resolve({
        code,
        stdout: Buffer.concat(trozos),
        stderr,
        error: timedOut ? `timeout tras ${Math.round(timeoutMs / 1000)} s` : null,
      });
    });
  });
}

function numero(v) {
  const n = parseFloat(v);
  return Number.isFinite(n) ? n : null;
}

function parsearFfprobe(json) {
  const datos = typeof json === 'string' ? JSON.parse(json) : (json || {});
  const streams = Array.isArray(datos.streams) ? datos.streams : [];
  const video = streams.find(s => s.codec_type === 'video' && !(s.disposition && s.disposition.attached_pic));
  const audio = streams.find(s => s.codec_type === 'audio');
  const duracion = numero(datos.format && datos.format.duration)
    ?? numero(video && video.duration)
    ?? numero(audio && audio.duration);
  return {
    duracion,
    tieneVideo: !!video,
    tieneAudio: !!audio,
    ancho: video ? numero(video.width) : null,
    alto: video ? numero(video.height) : null,
    codecVideo: video ? video.codec_name || null : null,
    codecAudio: audio ? audio.codec_name || null : null,
  };
}

function parsearVolumedetect(stderr) {
  const leer = clave => {
    const m = new RegExp(`${clave}:\\s*(-?inf|-?[\\d.]+)\\s*dB`, 'i').exec(stderr || '');
    if (!m) return null;
    return /inf/i.test(m[1]) ? (m[1].startsWith('-') ? -Infinity : Infinity) : parseFloat(m[1]);
  };
  return { mediaDb: leer('mean_volume'), maximoDb: leer('max_volume') };
}

/** { inicio, fin } spans (seconds) printed by blackdetect, freezedetect or silencedetect; an open span ends at `duracion`. */
function parsearTramos(stderr, filtro, duracion = null) {
  const [reInicio, reFin] = {
    negro: [/black_start:\s*(-?[\d.]+)/, /black_end:\s*(-?[\d.]+)/],
    congelado: [/freeze_start:\s*(-?[\d.]+)/, /freeze_end:\s*(-?[\d.]+)/],
    silencio: [/silence_start:\s*(-?[\d.]+)/, /silence_end:\s*(-?[\d.]+)/],
  }[filtro];
  const tramos = [];
  let abierto = null;
  for (const linea of String(stderr || '').split(/\r?\n/)) {
    const i = reInicio.exec(linea);
    if (i) abierto = Math.max(0, parseFloat(i[1]));
    const f = reFin.exec(linea);
    if (f && abierto !== null) {
      tramos.push({ inicio: abierto, fin: parseFloat(f[1]) });
      abierto = null;
    }
  }
  if (abierto !== null && Number.isFinite(duracion)) tramos.push({ inicio: abierto, fin: duracion });
  return tramos.slice(0, MAX_TRAMOS);
}

/** True if a grayscale frame has flat dark bars on both the left and the right (the bottom progress bar is ignored). */
function tieneBandasLaterales(cuadro, ancho = ANCHO_MUESTRA) {
  const alto = Math.floor(cuadro.length / ancho);
  const filas = alto - Math.ceil(alto * BANDA_IGNORAR_ABAJO);
  const plana = x => {
    let min = 255, max = 0;
    for (let y = 0; y < filas; y++) {
      const v = cuadro[y * ancho + x];
      if (v < min) min = v;
      if (v > max) max = v;
    }
    return max <= BANDA_LUMA_MAX && max - min <= BANDA_VARIACION_MAX;
  };
  let izquierda = 0;
  while (izquierda < ancho && plana(izquierda)) izquierda++;
  if (izquierda === ancho) return false;
  let derecha = 0;
  while (plana(ancho - 1 - derecha)) derecha++;
  const minimo = ancho * BANDA_LATERAL_FRACCION_MIN;
  return izquierda >= minimo && derecha >= minimo;
}

/** True if a grayscale frame has flat dark bars both at the top and at the bottom. */
function tieneBandas(cuadro, ancho = ANCHO_MUESTRA) {
  const alto = Math.floor(cuadro.length / ancho);
  const plana = y => {
    const fila = cuadro.subarray(y * ancho, (y + 1) * ancho);
    const max = Math.max(...fila);
    return max <= BANDA_LUMA_MAX && max - Math.min(...fila) <= BANDA_VARIACION_MAX;
  };
  let arriba = 0;
  while (arriba < alto && plana(arriba)) arriba++;
  if (arriba === alto) return false;
  const base = alto - 1 - Math.ceil(alto * BANDA_IGNORAR_ABAJO);
  let abajo = 0;
  while (base - abajo > arriba && plana(base - abajo)) abajo++;
  const minimo = alto * BANDA_FRACCION_MIN;
  return arriba >= minimo && abajo >= minimo;
}

function lumaMedia(buffer) {
  if (!buffer || !buffer.length) return null;
  let suma = 0;
  for (let i = 0; i < buffer.length; i++) suma += buffer[i];
  return suma / buffer.length;
}

function sonCuadrosIguales(buffers, tolerancia = 0.5) {
  if (!Array.isArray(buffers) || buffers.length < 2) return false;
  if (buffers.some(b => !b || !b.length)) return false;
  const base = buffers[0];
  return buffers.slice(1).every(b => {
    if (b.length !== base.length) return false;
    let dif = 0;
    for (let i = 0; i < b.length; i++) dif += Math.abs(b[i] - base[i]);
    return dif / b.length <= tolerancia;
  });
}

function toleranciaDuracion(duracionAudio) {
  return Math.max(1.5, duracionAudio * 0.03);
}

const minutos = s => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const describirTramos = tramos => tramos.slice(0, 5).map(t => `${minutos(t.inicio)}–${minutos(t.fin)}`).join(', ') + (tramos.length > 5 ? ` y ${tramos.length - 5} más` : '');

const fmt = n => (Number.isFinite(n) ? n.toFixed(2) : String(n));

// Pure: maps metrics gathered by verificarVideo to errores/avisos.
function evaluarMetricas(metricas = {}, esperado = {}) {
  const errores = [];
  const avisos = [];
  const requiereAudio = esperado.requiereAudio !== false;

  if (!metricas.tieneVideo) errores.push('El archivo no tiene pista de video');

  if (metricas.tieneVideo && (esperado.ancho || esperado.alto)) {
    const anchoMal = esperado.ancho && metricas.ancho !== esperado.ancho;
    const altoMal = esperado.alto && metricas.alto !== esperado.alto;
    if (anchoMal || altoMal) {
      errores.push(`Resolución ${metricas.ancho}x${metricas.alto}, se esperaba ${esperado.ancho || '?'}x${esperado.alto || '?'}`);
    }
  }

  const d = metricas.duracion;
  if (!Number.isFinite(d) || d <= 0) {
    errores.push('No se pudo determinar la duración del video');
  } else {
    if (Number.isFinite(esperado.duracionMin) && d < esperado.duracionMin) {
      errores.push(`Duración ${fmt(d)} s menor que el mínimo ${esperado.duracionMin} s`);
    }
    if (Number.isFinite(esperado.duracionMax) && d > esperado.duracionMax) {
      errores.push(`Duración ${fmt(d)} s mayor que el máximo ${esperado.duracionMax} s`);
    }
    if (Number.isFinite(esperado.duracionAudio) && esperado.duracionAudio > 0) {
      const tol = toleranciaDuracion(esperado.duracionAudio);
      if (Math.abs(d - esperado.duracionAudio) > tol) {
        errores.push(`Duración ${fmt(d)} s no coincide con el audio (${fmt(esperado.duracionAudio)} s, tolerancia ${fmt(tol)} s)`);
      }
    }
  }

  if (requiereAudio && !metricas.tieneAudio) errores.push('El video no tiene pista de audio');

  const lumas = (metricas.cuadros || []).map(c => c.luma).filter(Number.isFinite);
  if (lumas.length) {
    const negros = lumas.filter(l => l < LUMA_NEGRO).length;
    if (negros === lumas.length) {
      errores.push(`Todos los cuadros muestreados están en negro (${lumas.map(l => l.toFixed(1)).join(', ')})`);
    } else {
      if (negros > 0) avisos.push(`${negros} de ${lumas.length} cuadros muestreados están en negro`);
      if (metricas.congelado) avisos.push('Los cuadros muestreados son idénticos (posible video congelado)');
    }
  }

  if (metricas.tieneAudio && metricas.audio) {
    const { mediaDb, maximoDb } = metricas.audio;
    if (mediaDb === null || mediaDb === undefined) {
      if (requiereAudio) avisos.push('No se pudo medir el volumen del audio');
    } else if (mediaDb < DB_SILENCIO) {
      errores.push(`Audio en silencio (volumen medio ${fmt(mediaDb)} dB)`);
    } else if (mediaDb < DB_MUY_BAJO) {
      avisos.push(`Audio muy bajo (volumen medio ${fmt(mediaDb)} dB)`);
    }
    if (Number.isFinite(maximoDb) && maximoDb >= DB_SATURACION) {
      avisos.push(`Posible saturación de audio (pico ${fmt(maximoDb)} dB)`);
    }
  }

  if (!errores.some(e => /en negro/.test(e)) && metricas.negros?.length) avisos.push(`Tramos en negro: ${describirTramos(metricas.negros)}`);
  if (metricas.silencios?.length && !errores.some(e => /silencio/.test(e))) avisos.push(`Silencios de más de ${SILENCIO_MIN_SEG} s: ${describirTramos(metricas.silencios)}`);
  if (esperado.pantallaCompleta) {
    if (metricas.congelados?.length) avisos.push(`Imagen congelada: ${describirTramos(metricas.congelados)}`);
    const muestras = metricas.muestras || [];
    const conBandas = muestras.filter(m => m.bandas);
    if (conBandas.length >= Math.max(2, muestras.length * BANDA_FRACCION_MUESTRAS)) avisos.push(`Barras negras en ${conBandas.length} de ${muestras.length} muestras (primera en ${minutos(conBandas[0].segundo)})`);
    if (muestras.length) {
      const mediana = muestras.map(m => m.luma).sort((a, b) => a - b)[Math.floor(muestras.length / 2)];
      if (mediana < LUMA_OSCURA) avisos.push(`Video muy oscuro (brillo mediano ${fmt(mediana)} de 255)`);
    }
  }

  return { errores, avisos };
}

/** Decodes the whole video once: black and frozen spans plus a small gray sample every few seconds. */
async function analizarVideoCompleto(ruta, duracion, ffmpeg, timeoutMs) {
  const r = await ejecutar(ffmpeg, [
    '-hide_banner', '-nostats', '-i', ruta,
    '-filter_complex',
    '[0:v:0]split[a][b];' +
    `[a]fps=5,scale=320:-2,blackdetect=d=${NEGRO_MIN_SEG}:pic_th=0.95:pix_th=0.06,freezedetect=n=-60dB:d=${CONGELADO_MIN_SEG},nullsink;` +
    `[b]fps=1/${SEG_ENTRE_MUESTRAS},scale=${ANCHO_MUESTRA}:ih,format=gray[m]`,
    '-map', '[m]', '-f', 'rawvideo', 'pipe:1',
  ], Math.max(timeoutMs, duracion * 1000));
  if (r.error || r.code !== 0) throw new Error(r.error || `código ${r.code}`);
  return { stderr: r.stderr, muestras: r.stdout };
}

async function sondear(ruta, ffprobe, timeoutMs) {
  const r = await ejecutar(ffprobe, [
    '-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', ruta,
  ], timeoutMs);
  if (r.error || r.code !== 0) {
    throw new Error(`ffprobe falló: ${r.error || `código ${r.code}`} ${r.stderr.trim().slice(0, 300)}`.trim());
  }
  return parsearFfprobe(r.stdout.toString());
}

async function muestrearCuadro(ruta, segundo, ffmpeg, timeoutMs) {
  const r = await ejecutar(ffmpeg, [
    '-hide_banner', '-nostats', '-v', 'error',
    '-ss', segundo.toFixed(3), '-i', ruta,
    '-frames:v', '1', '-vf', 'scale=32:-2,format=gray',
    '-f', 'rawvideo', 'pipe:1',
  ], timeoutMs);
  if (r.error || r.code !== 0 || !r.stdout.length) {
    throw new Error(r.error || `código ${r.code}`);
  }
  return r.stdout;
}

async function medirVolumen(ruta, ffmpeg, timeoutMs) {
  const r = await ejecutar(ffmpeg, [
    '-hide_banner', '-nostats', '-i', ruta,
    '-map', '0:a:0', '-af', `silencedetect=n=-50dB:d=${SILENCIO_MIN_SEG},volumedetect`, '-vn', '-sn', '-dn', '-f', 'null', '-',
  ], timeoutMs);
  if (r.error || r.code !== 0) throw new Error(r.error || `código ${r.code}`);
  return { ...parsearVolumedetect(r.stderr), stderr: r.stderr };
}

async function verificarSubtitulos(ruta) {
  try {
    const st = await fs.promises.stat(path.resolve(ruta));
    if (!st.isFile() || st.size === 0) return 'El archivo de subtítulos está vacío';
    return null;
  } catch {
    return 'No existe el archivo de subtítulos';
  }
}

async function verificarVideo(rutaVideo, esperado = {}, { timeoutMs = TIMEOUT_MS } = {}) {
  if (typeof rutaVideo !== 'string' || !rutaVideo.trim()) {
    throw new TypeError('verificarVideo: rutaVideo debe ser un string no vacío');
  }
  if (esperado === null || typeof esperado !== 'object') {
    throw new TypeError('verificarVideo: esperado debe ser un objeto');
  }
  if (esperado.rutaSubtitulos !== undefined && esperado.rutaSubtitulos !== null && typeof esperado.rutaSubtitulos !== 'string') {
    throw new TypeError('verificarVideo: rutaSubtitulos debe ser un string');
  }

  // Absolute path: never starts with "-" (ffmpeg option) nor is read as a protocol URL.
  const ruta = path.resolve(rutaVideo);
  const { ffmpeg, ffprobe } = rutasFfmpeg();
  const metricas = { ruta, tamano: 0 };
  const errores = [];
  const avisos = [];
  const fin = () => ({ ok: errores.length === 0, errores, avisos, metricas });

  try {
    const st = await fs.promises.stat(ruta);
    if (!st.isFile()) {
      errores.push('La ruta del video no es un archivo');
      return fin();
    }
    metricas.tamano = st.size;
    if (st.size === 0) {
      errores.push('El archivo de video está vacío');
      return fin();
    }
  } catch {
    errores.push('No existe el archivo de video');
    return fin();
  }

  try {
    Object.assign(metricas, await sondear(ruta, ffprobe, timeoutMs));
  } catch (err) {
    errores.push(err.message);
    return fin();
  }

  if (metricas.tieneVideo && Number.isFinite(metricas.duracion) && metricas.duracion > 0) {
    const buffers = [];
    metricas.cuadros = [];
    for (const p of POSICIONES_MUESTRA) {
      const segundo = metricas.duracion * p;
      try {
        const buf = await muestrearCuadro(ruta, segundo, ffmpeg, timeoutMs);
        buffers.push(buf);
        metricas.cuadros.push({ posicion: p, segundo, luma: lumaMedia(buf) });
      } catch (err) {
        avisos.push(`No se pudo muestrear el cuadro al ${Math.round(p * 100)} %: ${err.message}`);
      }
    }
    metricas.congelado = buffers.length === POSICIONES_MUESTRA.length && sonCuadrosIguales(buffers);
    try {
      const { stderr, muestras } = await analizarVideoCompleto(ruta, metricas.duracion, ffmpeg, timeoutMs);
      metricas.negros = parsearTramos(stderr, 'negro', metricas.duracion);
      metricas.congelados = parsearTramos(stderr, 'congelado', metricas.duracion);
      const bytes = ANCHO_MUESTRA * (metricas.alto || 0);
      metricas.muestras = [];
      for (let i = 0; bytes && (i + 1) * bytes <= muestras.length; i++) {
        const cuadro = muestras.subarray(i * bytes, (i + 1) * bytes);
        metricas.muestras.push({ segundo: i * SEG_ENTRE_MUESTRAS, luma: lumaMedia(cuadro), bandas: tieneBandas(cuadro) || tieneBandasLaterales(cuadro) });
      }
    } catch (err) {
      avisos.push(`No se pudo analizar el video completo: ${err.message}`);
    }
  }

  if (metricas.tieneAudio) {
    try {
      const { stderr, ...audio } = await medirVolumen(ruta, ffmpeg, timeoutMs);
      metricas.audio = audio;
      metricas.silencios = parsearTramos(stderr, 'silencio', metricas.duracion);
    } catch (err) {
      avisos.push(`No se pudo medir el volumen: ${err.message}`);
    }
  }

  const evaluacion = evaluarMetricas(metricas, esperado);
  errores.push(...evaluacion.errores);
  avisos.push(...evaluacion.avisos);

  if (esperado.rutaSubtitulos) {
    const errSub = await verificarSubtitulos(esperado.rutaSubtitulos);
    if (errSub) errores.push(errSub);
  }

  return fin();
}

module.exports = {
  verificarVideo,
  modoQa,
  parsearFfprobe,
  parsearVolumedetect,
  parsearTramos,
  tieneBandas,
  tieneBandasLaterales,
  lumaMedia,
  sonCuadrosIguales,
  evaluarMetricas,
  toleranciaDuracion,
};
