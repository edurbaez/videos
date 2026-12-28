const fs   = require('fs');
const os   = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { ts } = require('../utils/log');

const MAX_BYTES = 2 * 1024 * 1024;
const CALIDADES_JPG = [3, 5, 8, 12, 18, 25, 31];

const DIMENSIONES = {
  horizontal: { ancho: 1280, alto: 720 },
  vertical:   { ancho: 720,  alto: 1280 },
};

const RAIZ = path.join(__dirname, '..');
// FreeType in common FFmpeg builds can't read WOFF2 (remotion/public/fonts is Inter WOFF2), so only TTF/OTF count
const DIRS_FUENTES_REPO = ['assets/fuentes', 'assets/fonts', 'remotion/public/fonts'].map(d => path.join(RAIZ, d));
const FUENTES_SISTEMA = [
  'C:/Windows/Fonts/arialbd.ttf',
  'C:/Windows/Fonts/segoeuib.ttf',
  'C:/Windows/Fonts/impact.ttf',
  '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/dejavu/DejaVuSans-Bold.ttf',
  '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
  '/Library/Fonts/Arial Bold.ttf',
  '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
];

let fuenteCache;
function buscarFuente() {
  if (fuenteCache !== undefined) return fuenteCache;
  fuenteCache = null;
  for (const dir of DIRS_FUENTES_REPO) {
    let archivos = [];
    try { archivos = fs.readdirSync(dir); } catch { continue; }
    const fuentes = archivos.filter(a => /\.(ttf|otf)$/i.test(a));
    const elegida = fuentes.find(a => /bold|black|heavy|extra/i.test(a)) || fuentes[0];
    if (elegida) return (fuenteCache = path.join(dir, elegida));
  }
  fuenteCache = FUENTES_SISTEMA.find(f => fs.existsSync(f)) || null;
  return fuenteCache;
}

// ── Title → lines (pure) ──────────────────────────────────────────────────────

function limpiarTitulo(titulo) {
  return String(titulo ?? '')
    .replace(/#[\p{L}\p{N}_]+/gu, ' ')
    .replace(/[\p{Extended_Pictographic}\p{Cc}\p{Cf}\u{FE0F}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function envolver(palabras, ancho) {
  const lineas = [];
  let actual = '';
  for (const p of palabras) {
    if (!actual) actual = p;
    else if (actual.length + 1 + p.length <= ancho) actual += ` ${p}`;
    else { lineas.push(actual); actual = p; }
  }
  if (actual) lineas.push(actual);
  return lineas;
}

/**
 * Splits a title into at most `maxLineas` balanced lines for the thumbnail.
 * Hashtags, emoji and control characters are dropped; overflow is truncated with an ellipsis.
 */
function partirTitulo(titulo, { maxLineas = 3, minAncho = 14, maxAncho = 24 } = {}) {
  const texto = limpiarTitulo(titulo);
  if (!texto) return [];
  const palabras = texto.split(' ').map(p => (p.length > maxAncho ? `${p.slice(0, maxAncho - 1)}…` : p));
  const total = palabras.join(' ').length;
  if (total <= minAncho) return [palabras.join(' ')];

  const palabraMasLarga = Math.max(...palabras.map(p => p.length));
  const inicio = Math.max(minAncho, Math.ceil(total / maxLineas), palabraMasLarga);
  for (let ancho = inicio; ancho <= maxAncho; ancho++) {
    const lineas = envolver(palabras, ancho);
    if (lineas.length <= maxLineas) return lineas;
  }

  const lineas = envolver(palabras, maxAncho).slice(0, maxLineas);
  const ultima = lineas[lineas.length - 1];
  lineas[lineas.length - 1] = `${ultima.length >= maxAncho ? ultima.slice(0, maxAncho - 1).trimEnd() : ultima}…`;
  return lineas;
}

// ── Filtergraph ──────────────────────────────────────────────────────────────

/**
 * Builds the filter_complex. Text and font are referenced only by fixed relative file names
 * (linea1.txt…, fuente.ttf) resolved in the temp working dir, so no user text ever reaches the filtergraph.
 * Heads sit in the upper part, so any vertical crop is taken mostly from the bottom.
 */
function construirFiltro({ ancho, alto, lineas, conFuente, extFuente = '.ttf', destacado = false }) {
  const vertical = alto > ancho;
  const margen   = Math.round(ancho * 0.05);
  const maxChars = Math.max(...lineas.map(l => l.length), 1);
  const fontsize = Math.max(28, Math.min(
    Math.round(alto * (vertical ? 0.075 : 0.15) * (destacado ? 1.15 : 1)),
    Math.floor((ancho - 2 * margen) / (maxChars * (destacado ? 0.74 : 0.6))),
  ));
  const interlinea = Math.round(fontsize * 1.12);
  // Short text sits low so it does not cover the face. Baseline of the last line; y_align=baseline keeps spacing even regardless of accents/descenders
  const base       = vertical ? Math.round(alto * 0.8) : alto - Math.round(margen * (destacado ? 1.3 : 1.8));
  const borde      = Math.max(3, Math.round(fontsize * 0.07));
  const sombra     = Math.max(2, Math.round(fontsize * 0.05));

  const fondo = `[0:v]scale=${ancho}:${alto}:force_original_aspect_ratio=increase,crop=${ancho}:${alto}:(iw-ow)/2:(ih-oh)/4,setsar=1,` +
    `eq=${destacado ? 'brightness=0.05:contrast=1.08:saturation=1.2' : 'brightness=-0.06:saturation=1.08'},format=rgba[fondo]`;
  const inicioGrad = vertical || destacado ? 0.45 : 0.3;
  const degradado = `color=c=black:s=${ancho}x${alto}:d=1,format=rgba,` +
    `geq=r=0:g=0:b=0:a='235*pow(clip((Y-H*${inicioGrad})/(H*${1 - inicioGrad}),0,1),1.2)'[grad]`;

  const textos = lineas.map((_, i) => {
    const y = base - (lineas.length - 1 - i) * interlinea;
    return [
      'drawtext=expansion=none',
      conFuente ? `fontfile=fuente${extFuente}` : null,
      `textfile=linea${i + 1}.txt`,
      `fontsize=${fontsize}`,
      'fontcolor=white',
      `borderw=${borde}`,
      'bordercolor=black',
      `shadowx=${sombra}`,
      `shadowy=${sombra}`,
      'shadowcolor=black@0.6',
      // Left-aligned short text leaves the bottom-right corner free for YouTube's duration badge
      destacado ? `x=${margen}` : 'x=(w-text_w)/2',
      'y_align=baseline',
      `y=${y}`,
    ].filter(Boolean).join(':');
  });

  return `${fondo};${degradado};[fondo][grad]overlay=format=auto,${[...textos, 'format=yuvj420p'].join(',')}[out]`;
}

// ── FFmpeg ───────────────────────────────────────────────────────────────────

function ejecutarFFmpegEn(cwd, args) {
  const ffmpeg = process.env.FFMPEG_PATH || 'ffmpeg';
  return new Promise((resolve, reject) => {
    const proc = spawn(ffmpeg, args, { cwd, windowsHide: true });
    let stderr = '';
    proc.stderr.on('data', d => { stderr = (stderr + d.toString()).slice(-4000); });
    proc.on('close', code => (code === 0
      ? resolve()
      : reject(new Error(`FFmpeg (miniatura) falló con código ${code}.\nSTDERR:\n${stderr}`))));
    proc.on('error', err => reject(new Error(`No se pudo iniciar FFmpeg: ${err.message}\nRuta configurada: ${ffmpeg}`)));
  });
}

/**
 * Renders a YouTube thumbnail: cover-cropped background, darkened bottom gradient and a big
 * bordered title in up to 3 lines, or `texto` (a few words, bigger, left-aligned, brighter image) when given. Output is a JPG under 2 MB (quality is lowered if needed).
 * @returns {Promise<string>} absolute path of the thumbnail
 */
async function generarMiniatura({ imagenFondo, titulo, texto = null, rutaDestino, orientacion = 'horizontal' }) {
  const dims = DIMENSIONES[orientacion];
  if (!dims) throw new Error(`Orientación de miniatura inválida: "${orientacion}".`);
  if (typeof imagenFondo !== 'string' || !fs.statSync(imagenFondo, { throwIfNoEntry: false })?.isFile()) {
    throw new Error('Imagen de fondo de la miniatura inexistente.');
  }
  if (typeof rutaDestino !== 'string' || !/\.jpe?g$/i.test(rutaDestino)) {
    throw new Error('rutaDestino de la miniatura debe terminar en .jpg o .jpeg.');
  }
  const cortas = texto ? partirTitulo(String(texto).toLocaleUpperCase(), { maxLineas: 2, minAncho: 16, maxAncho: 20 }) : [];
  const destacado = cortas.length > 0;
  const lineas = destacado ? cortas : partirTitulo(String(titulo ?? '').toLocaleUpperCase());
  if (!lineas.length) throw new Error('Título vacío para la miniatura.');

  // cwd changes for FFmpeg, so every path passed as an argument must be absolute
  const fondoAbs   = path.resolve(imagenFondo);
  const destinoAbs = path.resolve(rutaDestino);
  fs.mkdirSync(path.dirname(destinoAbs), { recursive: true });

  const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'miniatura-'));
  try {
    lineas.forEach((l, i) => fs.writeFileSync(path.join(dirTmp, `linea${i + 1}.txt`), l, 'utf-8'));
    const fuente = buscarFuente();
    const extFuente = fuente ? path.extname(fuente).toLowerCase() : '.ttf';
    if (fuente) fs.copyFileSync(fuente, path.join(dirTmp, `fuente${extFuente}`));
    else console.warn(`[${ts()}] [Miniatura] Sin fuente TTF/OTF local; FFmpeg usará la fuente por defecto.`);

    const filtro = construirFiltro({ ...dims, lineas, conFuente: Boolean(fuente), extFuente, destacado });
    for (const q of CALIDADES_JPG) {
      await ejecutarFFmpegEn(dirTmp, [
        '-hide_banner', '-loglevel', 'error', '-y',
        '-i', fondoAbs,
        '-filter_complex', filtro,
        '-map', '[out]',
        '-frames:v', '1', '-update', '1',
        '-q:v', String(q),
        destinoAbs,
      ]);
      if (fs.statSync(destinoAbs).size < MAX_BYTES) return destinoAbs;
    }
    fs.rmSync(destinoAbs, { force: true });
    throw new Error('No se pudo generar una miniatura menor de 2 MB.');
  } finally {
    fs.rmSync(dirTmp, { recursive: true, force: true });
  }
}

/** Small JPG (Buffer) of an image, light enough to send to a vision model. */
async function vistaPrevia(ruta, ancho = 512) {
  const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'vista-'));
  try {
    await ejecutarFFmpegEn(dirTmp, ['-hide_banner', '-loglevel', 'error', '-y', '-i', path.resolve(ruta),
      '-vf', `scale=${ancho}:-2`, '-frames:v', '1', '-update', '1', '-q:v', '5', 'vista.jpg']);
    return fs.readFileSync(path.join(dirTmp, 'vista.jpg'));
  } finally {
    fs.rmSync(dirTmp, { recursive: true, force: true });
  }
}

module.exports = { vistaPrevia, generarMiniatura, partirTitulo, limpiarTitulo, construirFiltro };
