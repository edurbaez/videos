const fs = require('fs');
const { execFile } = require('child_process');
const { promisify } = require('util');

const ejecutar = promisify(execFile);
const ANCHO_MUESTRA = 64;
const LUMA_MAX = 24;
const VARIACION_MAX = 8;
const FRACCION_MIN = 0.02;
const FRACCION_MAX = 0.25;
const ASIMETRIA_MAX = 0.03;
// Bars end in a soft edge a couple of pixels wide
const MARGEN_BORDE = 2;

/**
 * Finds a baked-in letterbox in a grayscale buffer of `ancho`-wide rows. Bars are flat, near black and
 * about the same size on both sides, which is what separates them from a scene that is simply dark.
 * @returns {{ y: number, alto: number } | null} area to keep, or null when there are no bars
 */
function detectarBandas(gris, ancho = ANCHO_MUESTRA) {
  const altoTotal = Math.floor(gris.length / ancho);
  const esBanda = y => {
    let min = 255, max = 0;
    for (let i = y * ancho; i < (y + 1) * ancho; i++) {
      if (gris[i] < min) min = gris[i];
      if (gris[i] > max) max = gris[i];
    }
    return max <= LUMA_MAX && max - min <= VARIACION_MAX;
  };
  let arriba = 0;
  while (arriba < altoTotal && esBanda(arriba)) arriba++;
  if (arriba === altoTotal) return null;
  let abajo = 0;
  while (esBanda(altoTotal - 1 - abajo)) abajo++;
  const menor = Math.min(arriba, abajo);
  const mayor = Math.max(arriba, abajo);
  if (menor < altoTotal * FRACCION_MIN || mayor > altoTotal * FRACCION_MAX) return null;
  if (mayor - menor > Math.max(3, altoTotal * ASIMETRIA_MAX)) return null;
  const y = arriba + MARGEN_BORDE;
  return { y, alto: altoTotal - y - abajo - MARGEN_BORDE };
}

/** Crops the letterbox of an image in place (the render scales it to cover the frame). Returns true if it was cropped. */
async function recortarBandas(ruta) {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  const opciones = { windowsHide: true, timeout: 30_000 };
  const { stdout } = await ejecutar(ffmpeg,
    ['-v', 'error', '-i', ruta, '-vf', `scale=${ANCHO_MUESTRA}:ih,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'],
    { ...opciones, encoding: 'buffer', maxBuffer: 8 * 1024 * 1024 });
  const area = detectarBandas(stdout);
  if (!area) return false;
  const tmp = `${ruta}.tmp.png`;
  try {
    await ejecutar(ffmpeg, ['-v', 'error', '-i', ruta, '-vf', `crop=iw:${area.alto}:0:${area.y}`, '-frames:v', '1', '-y', tmp], opciones);
    await fs.promises.rename(tmp, ruta);
  } finally {
    await fs.promises.rm(tmp, { force: true });
  }
  return true;
}

module.exports = { detectarBandas, recortarBandas };
