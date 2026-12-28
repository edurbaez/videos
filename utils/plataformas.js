// Export profiles for vertical short videos.
// safeZone: px (on the 1080x1920 frame) covered by each app's UI overlays; subtitles stay out of them.
// duracionMax: upload limits known as of 2026 (Shorts 3 min since Oct 2024, Reels 3 min since Jan 2025, TikTok 10 min in-app).
// fps/video/audio null or absent = not forced (FFmpeg default), which keeps youtube_shorts identical to the original render.

const PLATAFORMA_DEFAULT = 'youtube_shorts';
const MAX_PLATAFORMAS = 3;
const MAX_ENTRADAS = 20;

const deepFreeze = obj => {
  for (const v of Object.values(obj)) if (v && typeof v === 'object') deepFreeze(v);
  return Object.freeze(obj);
};

const PLATAFORMAS = deepFreeze({
  youtube_shorts: {
    id: 'youtube_shorts',
    nombre: 'YouTube Shorts',
    ancho: 1080,
    alto: 1920,
    fps: null,
    duracionMax: 180,
    video: { codec: 'libx264', preset: 'fast', crf: 23, maxrate: null, bufsize: null },
    audio: { codec: 'aac', bitrate: '192k', sampleRate: null },
    safeZone: { top: 160, bottom: 380, left: 60, right: 120 },
    // The original Shorts render never constrained subtitle sides; kept for identical output
    subtitulosLaterales: false,
    loudnessLUFS: -14,
  },
  instagram_reels: {
    id: 'instagram_reels',
    nombre: 'Instagram Reels',
    ancho: 1080,
    alto: 1920,
    fps: 30,
    duracionMax: 180,
    video: { codec: 'libx264', preset: 'fast', crf: 21, maxrate: '8M', bufsize: '16M' },
    audio: { codec: 'aac', bitrate: '128k', sampleRate: 48000 },
    safeZone: { top: 250, bottom: 420, left: 60, right: 120 },
    subtitulosLaterales: true,
    loudnessLUFS: -14,
  },
  tiktok: {
    id: 'tiktok',
    nombre: 'TikTok',
    ancho: 1080,
    alto: 1920,
    fps: 30,
    duracionMax: 600,
    video: { codec: 'libx264', preset: 'fast', crf: 21, maxrate: '10M', bufsize: '20M' },
    audio: { codec: 'aac', bitrate: '192k', sampleRate: 44100 },
    safeZone: { top: 150, bottom: 440, left: 60, right: 140 },
    subtitulosLaterales: true,
    loudnessLUFS: -14,
  },
});

const esIdValido = id => typeof id === 'string' && Object.prototype.hasOwnProperty.call(PLATAFORMAS, id);

/**
 * Canonical profile for an id or a profile object (resolved by its `id`, so foreign fields never reach FFmpeg).
 * Unknown or missing → youtube_shorts.
 */
function obtenerPlataforma(plataforma) {
  const id = plataforma && typeof plataforma === 'object' ? plataforma.id : plataforma;
  return PLATAFORMAS[esIdValido(id) ? id : PLATAFORMA_DEFAULT];
}

/**
 * Validates request input: array of ids (or a single id). Dedupes, max 3.
 * Missing/empty → [youtube_shorts]. Throws Error (status 400) on invalid input.
 * @returns {string[]}
 */
function validarPlataformas(lista) {
  if (lista === undefined || lista === null || lista === '') return [PLATAFORMA_DEFAULT];
  const arr = typeof lista === 'string' ? [lista] : lista;
  const fallar = mensaje => { const e = new Error(mensaje); e.status = 400; throw e; };
  if (!Array.isArray(arr)) fallar('plataformas debe ser un array de ids.');
  if (arr.length === 0) return [PLATAFORMA_DEFAULT];
  if (arr.length > MAX_ENTRADAS) fallar(`Máximo ${MAX_PLATAFORMAS} plataformas.`);
  const unicas = [];
  for (const id of arr) {
    if (!esIdValido(id)) fallar(`Plataforma no válida. Opciones: ${Object.keys(PLATAFORMAS).join(', ')}.`);
    if (!unicas.includes(id)) unicas.push(id);
  }
  if (unicas.length > MAX_PLATAFORMAS) fallar(`Máximo ${MAX_PLATAFORMAS} plataformas.`);
  return unicas;
}

function listarPlataformas() {
  return Object.values(PLATAFORMAS).map(p => ({ id: p.id, nombre: p.nombre, duracionMax: p.duracionMax }));
}

module.exports = { PLATAFORMAS, PLATAFORMA_DEFAULT, MAX_PLATAFORMAS, obtenerPlataforma, validarPlataformas, listarPlataformas };
