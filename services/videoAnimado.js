const fs = require('fs');
const os = require('os');
const path = require('path');
const { ts } = require('../utils/log');
const { obtenerPlataforma } = require('../utils/plataformas');
const videoSrv = require('./video');
const { obtenerBundle } = require('./videoRemotion');
const { construirLineaTiempoShort } = require('./lineaTiempoShort');

const COMPOSICION = 'Short';
// Intermediate file: it is encoded again with the platform profile, so it is kept near-lossless
const CRF_INTERMEDIO = 14;

/**
 * Renders the animated short with Remotion (silent) and encodes it with the narration using the platform profile.
 * @param {object} o - { escenas, oraciones (timed), rutaAudio, rutaDestino, plataforma, onProgreso?(0..1) }
 */
async function generarVideoAnimado({ escenas, oraciones, rutaAudio, rutaDestino, plataforma, onProgreso }) {
  const { selectComposition, renderMedia } = require('@remotion/renderer');
  const t0 = Date.now();
  const p = obtenerPlataforma(plataforma);
  // Capturing frames dominates the time: 720p saves about 30 % of the total and is hardly noticeable on flat drawings
  const a720 = process.env.ANIMADO_RENDER_720 === 'true';
  const duracion = await videoSrv.obtenerDuracionAudio(rutaAudio);
  videoSrv.verificarDuracionPlataforma(duracion, p);
  const inputProps = construirLineaTiempoShort({ escenas, oraciones, duracion, plataforma: p });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'short-animado-'));
  const rutaMudo = path.join(dir, 'video.mp4');
  try {
    const serveUrl = await obtenerBundle();
    const composition = await selectComposition({ serveUrl, id: COMPOSICION, inputProps, logLevel: 'error' });
    console.log(`[${ts()}] Video animado: ${composition.durationInFrames} frames @${composition.fps}fps, ${inputProps.escenas.length} escenas`);
    let ultimo = -1;
    await renderMedia({
      composition, serveUrl, inputProps,
      scale: a720 ? 2 / 3 : 1,
      codec: 'h264', muted: true, outputLocation: rutaMudo,
      imageFormat: 'jpeg', jpegQuality: 92, crf: CRF_INTERMEDIO, x264Preset: 'veryfast', pixelFormat: 'yuv420p', colorSpace: 'bt709',
      concurrency: Math.min(os.cpus().length, parseInt(process.env.LARGO_REMOTION_CONCURRENCIA) || os.cpus().length),
      chromiumOptions: { gl: process.env.LARGO_REMOTION_GL || (process.platform === 'win32' ? 'angle' : null) },
      logLevel: 'error',
      onProgress: ({ progress }) => {
        const pct = Math.floor(progress * 10);
        if (pct <= ultimo) return;
        ultimo = pct;
        if (onProgreso) onProgreso(progress);
      },
    });
    await videoSrv.ejecutarFFmpeg([
      '-i', rutaMudo, '-i', rutaAudio, '-map', '0:v:0', '-map', '1:a:0',
      ...(a720 ? ['-vf', `scale=${p.ancho}:${p.alto}:flags=lanczos`] : []),
      ...videoSrv.argsCodificacion(p), '-t', duracion.toFixed(3), '-movflags', '+faststart', '-y', rutaDestino,
    ]);
  } finally {
    fs.rm(dir, { recursive: true, force: true }, () => {});
  }
  const seg = (Date.now() - t0) / 1000;
  console.log(`[${ts()}] Video animado: listo en ${seg.toFixed(0)}s (${(seg / duracion).toFixed(1)}x la duración)`);
  return rutaDestino;
}

module.exports = { generarVideoAnimado };
