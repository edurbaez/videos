const { google } = require('googleapis');
const fs          = require('fs');
const path        = require('path');
const crypto      = require('crypto');

const CHANNELS_CONFIG = path.join(__dirname, '..', 'youtube-channels.json');
const SCOPES = [
  'https://www.googleapis.com/auth/youtube.upload',
  'https://www.googleapis.com/auth/youtube.readonly',
  // Needed by captions.insert and playlistItems.insert; channels authorized earlier must re-authorize to use them
  'https://www.googleapis.com/auth/youtube.force-ssl',
];

const { chat } = require('./openai');
const { LANG_NAMES } = require('../utils/constantes');
const { escribirJsonAtomico } = require('../utils/archivos');
const { renderPrompt, joinHashtags, leerPromptArchivo } = require('../utils/prompts');
const { ts } = require('../utils/log');
const cuota = require('./cuotaYoutube');
const { ErrorCuota } = cuota;

// ── OAuth helpers ─────────────────────────────────────────────────────────────

function tokenPath(canal) {
  if (!/^[\w-]+$/.test(canal)) throw new Error(`Nombre de canal inválido: "${canal}".`);
  return path.join(__dirname, '..', `youtube-tokens-${canal}.json`);
}

// state OAuth de un solo uso → canal (protege contra CSRF y evita confiar en el valor que vuelve de Google)
const STATE_TTL_MS = 10 * 60 * 1000;
const estadosOAuth = new Map();

function crearCliente() {
  return new google.auth.OAuth2(
    process.env.YOUTUBE_CLIENT_ID,
    process.env.YOUTUBE_CLIENT_SECRET,
    process.env.YOUTUBE_REDIRECT_URI,
  );
}

function obtenerUrlAuth(canal) {
  tokenPath(canal);
  const state = crypto.randomUUID();
  const timer = setTimeout(() => estadosOAuth.delete(state), STATE_TTL_MS);
  timer.unref();
  estadosOAuth.set(state, { canal, timer });
  const client = crearCliente();
  return client.generateAuthUrl({
    access_type: 'offline',
    scope: SCOPES,
    prompt: 'consent',
    state,
  });
}

/** Consume el state y devuelve el canal asociado; lanza si es inválido, expiró o el canal ya no existe. */
function consumirEstadoOAuth(state) {
  const entrada = typeof state === 'string' ? estadosOAuth.get(state) : null;
  if (!entrada) throw new Error('Estado OAuth inválido o expirado. Vuelve a iniciar la autorización.');
  clearTimeout(entrada.timer);
  estadosOAuth.delete(state);
  if (!leerCanalesConfig().some(c => c.nombre === entrada.canal)) {
    throw new Error('El canal ya no existe en youtube-channels.json.');
  }
  return entrada.canal;
}

async function manejarCallback(code, state) {
  const canal = consumirEstadoOAuth(state);
  const client = crearCliente();
  const { tokens } = await client.getToken(code);
  escribirJsonAtomico(tokenPath(canal), tokens);
  return canal;
}

function cargarTokens(canal) {
  const p = tokenPath(canal);
  if (!fs.existsSync(p)) return null;
  return JSON.parse(fs.readFileSync(p, 'utf-8'));
}

async function obtenerClienteAutenticado(canal) {
  const tokens = cargarTokens(canal);
  if (!tokens) {
    throw new Error(`Canal "${canal}" no autorizado. Visita /youtube/auth?canal=${canal} para autorizar.`);
  }
  const client = crearCliente();
  client.setCredentials(tokens);
  // Persiste el refresh automático si googleapis renueva el token
  client.on('tokens', (newTokens) => {
    const current = cargarTokens(canal) || {};
    try {
      escribirJsonAtomico(tokenPath(canal), { ...current, ...newTokens });
    } catch (err) {
      console.error(`[YouTube] No se pudieron guardar los tokens renovados de "${canal}": ${err.message}`);
    }
  });
  return client;
}

// ── Canales config ────────────────────────────────────────────────────────────

function leerCanalesConfig() {
  if (!fs.existsSync(CHANNELS_CONFIG)) return [];
  try {
    const data = JSON.parse(fs.readFileSync(CHANNELS_CONFIG, 'utf-8'));
    return Array.isArray(data.canales)
      ? data.canales.filter(c => typeof c?.nombre === 'string' && /^[\w-]+$/.test(c.nombre))
      : [];
  } catch {
    return [];
  }
}

function listarCanalesConfig() {
  return leerCanalesConfig().map(c => ({
    nombre:     c.nombre,
    label:      c.label || c.nombre,
    descripcion: c.descripcion || '',
    autorizado: fs.existsSync(tokenPath(c.nombre)),
  }));
}

// ── Generación de metadatos con GPT-4o-mini ───────────────────────────────────

// Title and thumbnail decide the click: they get the better model and the whole script
const MAX_CANDIDATAS_PORTADA = 8;
const MODELO_PORTADA = 'gpt-4o';
const MAX_CHARS_GUION = 40000;
const MAX_PALABRAS_PORTADA = 4;
const MAX_CHARS_PORTADA = 28;

function gptMini(prompt, maxTokens = 200) {
  return chat({ model: 'gpt-4o-mini', prompt, temperature: 0.7, maxTokens });
}

async function generarMetadatosYoutube(tema, guion, idioma, nivel, { esShort = true } = {}) {
  const langName = LANG_NAMES[idioma] || idioma;
  const vars = {
    tema,
    nivel,
    idioma_nombre: langName,
    idioma_corto:  langName.split(' ')[0],
    extracto:      guion.slice(0, 300),
    tipo_video:    esShort ? 'short educational video' : 'long-form educational video',
  };
  const prompt = archivo => renderPrompt(leerPromptArchivo('curso', archivo), vars).trim();

  const [titulo, descripcion, tagsRaw] = await Promise.all([
    gptMini(prompt('youtube-titulo.txt'), 100),
    gptMini(prompt('youtube-descripcion.txt'), 500),
    gptMini(prompt('youtube-tags.txt'), 200),
  ]);

  const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean).slice(0, 14);
  if (!esShort) return { titulo, descripcion, tags };
  tags.push('Shorts');

  // Añadir #Shorts al título para que YouTube lo clasifique como Short
  const tituloShort = titulo.endsWith('#Shorts') ? titulo : `${titulo} #Shorts`;

  return { titulo: tituloShort, descripcion, tags };
}

/**
 * Title, description and tags of a long video from its profile's youtube-*.txt prompts
 * (placeholders: tema, extracto, guion (full script), nivel, idioma, idioma_nombre, idioma_corto, tipo_video, nombre_nicho, tono).
 * The 'idiomas' profile keeps using generarMetadatosYoutube (same prompts, same output).
 * @param {object} perfil - cargarPerfilLargo() result
 */
async function generarMetadatosLargo(tema, guion, perfil, { idioma = perfil.idioma || 'es', nivel = '' } = {}) {
  const langName = LANG_NAMES[idioma] || idioma;
  const vars = {
    tema,
    nivel,
    idioma,
    idioma_nombre: langName,
    idioma_corto:  langName.split(' ')[0],
    extracto:      guion.slice(0, 300),
    guion:         guion.slice(0, MAX_CHARS_GUION),
    tipo_video:    'long-form video',
    nombre_nicho:  perfil.nombreNicho,
    tono:          perfil.tono,
  };
  const prompt = clave => renderPrompt(perfil.prompts[clave], vars).trim();

  const [titulo, descripcion, tagsRaw] = await Promise.all([
    chat({ model: MODELO_PORTADA, prompt: prompt('youtubeTitulo'), temperature: 0.7, maxTokens: 100 }),
    gptMini(prompt('youtubeDescripcion'), 600),
    gptMini(prompt('youtubeTags'), 200),
  ]);
  const tags = tagsRaw.split(',').map(t => t.trim().replace(/^#/, '')).filter(Boolean).slice(0, 14);
  return { titulo: titulo.trim().replace(/^["'«“]+|["'»”]+$/g, ''), descripcion: descripcion.trim(), tags };
}

/**
 * Thumbnail text (≤4 words, complements the title) and the scene whose image fits it best.
 * The model shortlists scenes by description; with `verImagen` it then looks at them, since a description
 * does not tell whether the generated image cut the face.
 * @param {{ n: number, prompt: string }[]} escenas - only scenes with their own image
 * @param {(escena: object) => Promise<Buffer>} [verImagen] - small JPG of a scene
 * @returns {Promise<{ texto: string|null, escena: number|null } | null>} null when the profile has no thumbnail prompt
 */
async function elegirPortada(titulo, guion, escenas, perfil, verImagen) {
  if (!perfil.prompts.youtubeMiniatura || !escenas.length) return null;
  const prompt = renderPrompt(perfil.prompts.youtubeMiniatura, {
    titulo,
    guion: guion.slice(0, MAX_CHARS_GUION),
    escenas: escenas.map(e => `${e.n}. ${String(e.prompt || '').slice(0, 300)}`).join('\n'),
    nombre_nicho: perfil.nombreNicho,
  }).trim();
  const r = JSON.parse(await chat({ model: MODELO_PORTADA, prompt, json: true, temperature: 0.7, maxTokens: 200 }));
  const texto = typeof r.texto === 'string' ? r.texto.replace(/["'«»“”<>]/g, '').replace(/\s+/g, ' ').trim() : '';
  const cabe = texto && texto.length <= MAX_CHARS_PORTADA && texto.split(' ').length <= MAX_PALABRAS_PORTADA;
  const candidatas = [...new Set([].concat(r.escenas ?? r.escena).map(Number))]
    .map(n => escenas.find(e => e.n === n)).filter(Boolean).slice(0, MAX_CANDIDATAS_PORTADA);
  let escena = candidatas[0]?.n ?? null;
  if (verImagen && candidatas.length > 1) {
    try {
      escena = await revisarCandidatas(titulo, cabe ? texto : titulo, candidatas, verImagen) ?? escena;
    } catch (err) {
      console.warn(`[YouTube] Miniatura elegida sin ver las imágenes: ${err.message}`);
    }
  }
  return { texto: cabe ? texto : null, escena };
}

/** Scene number of the best candidate after looking at the images, or null if the answer is not one of them. */
async function revisarCandidatas(titulo, texto, candidatas, verImagen) {
  const prompt = renderPrompt(leerPromptArchivo('largo', 'miniatura-revision.txt'), {
    titulo, texto, candidatas: candidatas.map(e => `scene ${e.n}`).join(', '),
  });
  const imagenes = [];
  for (const e of candidatas) imagenes.push(await verImagen(e));
  const content = [{ type: 'text', text: prompt }, ...imagenes.map(b => ({
    type: 'image_url', image_url: { url: `data:image/jpeg;base64,${b.toString('base64')}`, detail: 'low' },
  }))];
  const r = JSON.parse(await chat({ model: MODELO_PORTADA, messages: [{ role: 'user', content }], json: true, temperature: 0.2, maxTokens: 500 }));
  return candidatas.find(e => e.n === Number(r.escena))?.n ?? null;
}

// ── Subida a YouTube ──────────────────────────────────────────────────────────

const CATEGORIA_DEFAULT = '27'; // Education

/** YouTube category id: digits only, else the Education default. */
const categoriaValida = c => (/^\d{1,3}$/.test(String(c ?? '')) ? String(c) : CATEGORIA_DEFAULT);

// BCP-47 language tag as YouTube expects it ('es', 'de', 'en-US', 'zh-Hans')
const RE_IDIOMA   = /^[a-zA-Z]{2,3}(-[a-zA-Z0-9]{2,8}){0,3}$/;
const RE_PLAYLIST = /^[\w-]{10,64}$/;
const esIdiomaValido   = v => typeof v === 'string' && RE_IDIOMA.test(v);
const esPlaylistValida = v => typeof v === 'string' && RE_PLAYLIST.test(v);

const EXT_MINIATURA        = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png' };
const EXT_SUBTITULOS       = { '.srt': 'application/octet-stream' };
const MAX_BYTES_MINIATURA  = 2 * 1024 * 1024;
const MAX_BYTES_SUBTITULOS = 10 * 1024 * 1024;

function idiomaOpcional(valor, nombre, avisar) {
  if (valor == null || valor === '') return null;
  if (esIdiomaValido(valor)) return valor;
  avisar(`${nombre} ignorado: código de idioma inválido "${String(valor).slice(0, 40)}".`);
  return null;
}

/** Checks an optional local file (extension, regular file, size); returns { ruta, ext } or { error }. */
function validarArchivoExtra(ruta, extensiones, maxBytes) {
  if (typeof ruta !== 'string') return { error: 'ruta inválida.' };
  const ext = path.extname(ruta).toLowerCase();
  if (!extensiones[ext]) return { error: `extensión no permitida (${Object.keys(extensiones).join(', ')}).` };
  let stat;
  try { stat = fs.statSync(ruta); } catch { return { error: `no existe ${path.basename(ruta)}.` }; }
  if (!stat.isFile()) return { error: 'no es un archivo.' };
  if (stat.size === 0) return { error: 'archivo vacío.' };
  if (stat.size > maxBytes) return { error: `supera ${Math.round(maxBytes / 1024 / 1024)} MB.` };
  return { ruta, ext };
}

/** Runs a YouTube call and records its quota cost; a quotaExceeded response marks the day as exhausted. */
async function llamarConCuota(operacion, fn) {
  try {
    const resultado = await fn();
    cuota.registrarUso(operacion);
    return resultado;
  } catch (err) {
    if (cuota.esErrorCuotaApi(err)) cuota.marcarAgotada();
    else cuota.registrarUso(operacion);
    throw err;
  }
}

function razonesError(err) {
  return [...(err?.errors || []), ...(err?.response?.data?.error?.errors || [])].map(e => e?.reason).filter(Boolean);
}

/** Post-upload extra: never throws, every failure becomes an aviso. */
async function ejecutarExtra(operacion, nombre, fn, avisar) {
  if (!cuota.hayCuota(operacion)) {
    avisar(`${nombre} omitido: no queda cuota diaria para ${operacion}.`);
    return false;
  }
  try {
    await llamarConCuota(operacion, fn);
    return true;
  } catch (err) {
    const estado  = err?.response?.status ?? err?.status ?? err?.code;
    const razones = razonesError(err);
    let detalle = err?.message || String(err);
    if (cuota.esErrorCuotaApi(err)) detalle = 'cuota de YouTube agotada';
    else if (razones.includes('insufficientPermissions') || /insufficient.*(scope|permission)/i.test(detalle)) {
      detalle = 'permisos OAuth insuficientes (re-autoriza el canal en /youtube/auth)';
    } else if (operacion === 'thumbnails.set' && Number(estado) === 403) {
      detalle = 'el canal no puede subir miniaturas personalizadas (verifícalo en youtube.com/verify)';
    }
    avisar(`${nombre} falló (${operacion}${estado ? `, ${estado}` : ''}): ${detalle}`);
    return false;
  }
}

async function subirVideo({
  rutaVideo, titulo, descripcion, tags, canal,
  privacidad = 'private', publicarEn = null, categoria = CATEGORIA_DEFAULT,
  sintetico = true, idioma = null, idiomaAudio = null, playlist = null,
  miniatura = null, subtitulos = null, idiomaSubtitulos = null,
}) {
  const avisos = [];
  const avisar = msg => {
    avisos.push(msg);
    console.warn(`[${ts()}] [YouTube] ${msg}`);
  };

  // Fails before any API call (auth refresh included) when the upload can't fit in today's quota
  cuota.verificarCuota('videos.insert');

  const auth    = await obtenerClienteAutenticado(canal);
  const youtube = google.youtube({ version: 'v3', auth });

  // Publicación programada: YouTube exige que el video quede en 'private' hasta publishAt,
  // momento en el que lo publica automáticamente con la privacidad definitiva.
  const status = {
    privacyStatus:           publicarEn ? 'private' : privacidad,
    selfDeclaredMadeForKids: false,
    containsSyntheticMedia:  Boolean(sintetico),
  };
  if (publicarEn) status.publishAt = publicarEn;

  const snippet = {
    title:       titulo,
    description: descripcion,
    tags,
    categoryId:  categoriaValida(categoria),
  };
  const lang      = idiomaOpcional(idioma, 'idioma', avisar);
  const langAudio = idiomaOpcional(idiomaAudio, 'idiomaAudio', avisar) || lang;
  if (lang) snippet.defaultLanguage = lang;
  if (langAudio) snippet.defaultAudioLanguage = langAudio;

  let resp;
  try {
    resp = await llamarConCuota('videos.insert', () => youtube.videos.insert({
      part: 'snippet,status',
      requestBody: { snippet, status },
      media: { body: fs.createReadStream(rutaVideo) },
    }));
  } catch (err) {
    if (cuota.esErrorCuotaApi(err)) {
      throw new ErrorCuota(`YouTube rechazó la subida por cuota agotada: ${err.message}`, { operacion: 'videos.insert', cause: err });
    }
    throw err;
  }

  const videoId = resp.data.id;
  const extra = (operacion, descripcionExtra, fn) => ejecutarExtra(operacion, descripcionExtra, fn, avisar);

  if (miniatura) {
    const archivo = validarArchivoExtra(miniatura, EXT_MINIATURA, MAX_BYTES_MINIATURA);
    if (archivo.error) avisar(`Miniatura omitida: ${archivo.error}`);
    else await extra('thumbnails.set', 'miniatura', () => youtube.thumbnails.set({
      videoId,
      media: { mimeType: EXT_MINIATURA[archivo.ext], body: fs.createReadStream(archivo.ruta) },
    }));
  }

  if (subtitulos) {
    const archivo   = validarArchivoExtra(subtitulos, EXT_SUBTITULOS, MAX_BYTES_SUBTITULOS);
    const langSubs  = idiomaOpcional(idiomaSubtitulos, 'idiomaSubtitulos', avisar) || langAudio;
    if (archivo.error) avisar(`Subtítulos omitidos: ${archivo.error}`);
    else if (!langSubs) avisar('Subtítulos omitidos: falta idiomaSubtitulos (o idioma/idiomaAudio).');
    else await extra('captions.insert', 'subtítulos', () => youtube.captions.insert({
      part: 'snippet',
      requestBody: { snippet: { videoId, language: langSubs, name: '', isDraft: false } },
      media: { mimeType: 'application/octet-stream', body: fs.createReadStream(archivo.ruta) },
    }));
  }

  if (playlist) {
    if (!esPlaylistValida(playlist)) avisar(`Playlist omitida: id inválido "${String(playlist).slice(0, 80)}".`);
    else await extra('playlistItems.insert', 'playlist', () => youtube.playlistItems.insert({
      part: 'snippet',
      requestBody: { snippet: { playlistId: playlist, resourceId: { kind: 'youtube#video', videoId } } },
    }));
  }

  return {
    videoId,
    url: `https://www.youtube.com/watch?v=${videoId}`,
    avisos,
  };
}

// Built-in prompts, used when the niche has no prompt-youtube-*.txt (original behavior)
const PROMPTS_SHORTS_FALLBACK = {
  youtubeTitulo: `You are a YouTube SEO expert. Generate ONE optimized YouTube Shorts title.
Topic: {{tema}}
Niche: {{nombre_nicho}}
Script excerpt: "{{extracto}}..."
Rules:
- Language: Spanish
- Length: 50–70 characters
- Include main keyword naturally
- Engaging, motivational tone, no clickbait
- Output ONLY the title text, nothing else.`,
  youtubeDescripcion: `You are a YouTube content creator. Write a description for a YouTube Short.
Topic: {{tema}}
Niche: {{nombre_nicho}}
Format:
[2–3 sentences in Spanish describing the video content]

#hashtag1 #hashtag2 #hashtag3 #hashtag4 #hashtag5 #hashtag6 #hashtag7
Rules:
- All in Spanish
- Motivational tone
- Hashtags: topic keywords + #Shorts + niche terms
- Output ONLY the formatted text, nothing else.`,
  youtubeTags: `Generate 12 YouTube tags for a motivational Short video.
Topic: {{tema}}
Niche: {{nombre_nicho}}
Rules:
- Mix: topic keywords, niche terms, motivational terms
- Each tag max 30 characters, no # symbol
- Output comma-separated values only.`,
};

/**
 * Title, description and tags for a Short, from the niche's prompt-youtube-*.txt files
 * (placeholders: tema, extracto, nombre_nicho, idioma, idioma_nombre, tono, hashtags_base).
 * @param {object} nichoConfig - cargarNicho() result
 */
async function generarMetadatosShorts(tema, guion, nichoConfig) {
  const idioma = nichoConfig.idioma || 'es';
  const vars = {
    tema,
    extracto:      guion.slice(0, 300),
    nombre_nicho:  nichoConfig.nombre,
    idioma,
    idioma_nombre: LANG_NAMES[idioma] || idioma,
    tono:          nichoConfig.guion?.tono || '',
    hashtags_base: joinHashtags(nichoConfig.caption?.hashtagsBase || []),
  };
  const prompt = clave => renderPrompt(nichoConfig.prompts?.[clave] || PROMPTS_SHORTS_FALLBACK[clave], vars).trim();

  const [titulo, descripcion, tagsRaw] = await Promise.all([
    gptMini(prompt('youtubeTitulo'), 100),
    gptMini(prompt('youtubeDescripcion'), 400),
    gptMini(prompt('youtubeTags'), 200),
  ]);

  const tags = tagsRaw.split(',').map(t => t.trim()).filter(Boolean).slice(0, 14);
  tags.push('Shorts');

  const tituloShort = titulo.endsWith('#Shorts') ? titulo : `${titulo} #Shorts`;

  return { titulo: tituloShort, descripcion, tags };
}

// ── Estadísticas del canal ────────────────────────────────────────────────────

// Convierte duración ISO 8601 (PT1M30S) a string legible "1:30"
function parseDuracion(iso) {
  if (!iso) return null;
  const m = iso.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  if (!m) return null;
  const h = parseInt(m[1] || '0');
  const min = parseInt(m[2] || '0');
  const s = parseInt(m[3] || '0');
  const mm = h > 0 ? `${h}:${String(min).padStart(2, '0')}` : `${min}`;
  return `${mm}:${String(s).padStart(2, '0')}`;
}

const DIAS_ES = ['domingo', 'lunes', 'martes', 'miércoles', 'jueves', 'viernes', 'sábado'];

async function obtenerEstadisticasCanal(canal) {
  const auth = await obtenerClienteAutenticado(canal);
  const ytApi = google.youtube({ version: 'v3', auth });

  // Info del canal
  const chRes = await llamarConCuota('list', () => ytApi.channels.list({
    part: 'snippet,statistics,contentDetails',
    mine: true,
  }));
  const ch        = chRes.data.items?.[0];
  if (!ch) throw new Error('No se encontró el canal en YouTube.');
  const uploadsId = ch.contentDetails.relatedPlaylists.uploads;

  const totalVideos     = parseInt(ch.statistics.videoCount   || '0', 10);
  const totalVistas     = parseInt(ch.statistics.viewCount    || '0', 10);
  const canalInfo = {
    id:                   ch.id,
    titulo:               ch.snippet.title,
    descripcion:          ch.snippet.description,
    thumbnail:            ch.snippet.thumbnails?.default?.url || '',
    suscriptores:         ch.statistics.subscriberCount || '0',
    vistasTotal:          ch.statistics.viewCount        || '0',
    videosTotal:          ch.statistics.videoCount       || '0',
    pais:                 ch.snippet.country             || '',
    creadoEn:             ch.snippet.publishedAt         || null,
    promedioVistasPorVideo: totalVideos > 0 ? Math.round(totalVistas / totalVideos) : 0,
  };

  // Últimos 10 videos de la lista de subidos
  const plRes = await llamarConCuota('list', () => ytApi.playlistItems.list({
    part:       'snippet',
    playlistId: uploadsId,
    maxResults: 10,
  }));
  const items    = plRes.data.items || [];
  const videoIds = items.map(i => i.snippet.resourceId.videoId).join(',');

  if (!videoIds) return { canal: canalInfo, videos: [], resumen: null };

  // Estadísticas + duración + privacidad en un solo request
  const vRes = await llamarConCuota('list', () => ytApi.videos.list({
    part: 'snippet,statistics,contentDetails,status',
    id:   videoIds,
  }));

  const ahora = Date.now();
  const videos = (vRes.data.items || [])
    .map(v => {
      const vistas      = parseInt(v.statistics.viewCount    || '0', 10);
      const likes       = parseInt(v.statistics.likeCount    || '0', 10);
      const comentarios = parseInt(v.statistics.commentCount || '0', 10);
      const diasVivos   = Math.max(1, Math.floor((ahora - new Date(v.snippet.publishedAt)) / 86_400_000));
      const engagement  = vistas > 0 ? parseFloat(((likes + comentarios) / vistas * 100).toFixed(2)) : 0;
      const vistasPorDia = Math.round(vistas / diasVivos);

      return {
        id:           v.id,
        titulo:       v.snippet.title,
        thumbnail:    v.snippet.thumbnails?.medium?.url || v.snippet.thumbnails?.default?.url || '',
        publicadoEn:  v.snippet.publishedAt,
        privacidad:   v.status?.privacyStatus || 'public',
        duracion:     parseDuracion(v.contentDetails?.duration),
        vistas,
        likes,
        comentarios,
        engagement,
        vistasPorDia,
        url: `https://www.youtube.com/watch?v=${v.id}`,
      };
    })
    .sort((a, b) => b.vistas - a.vistas);

  // Mejor día para publicar: promedio de vistas por día de la semana
  const vistasXDia = Array(7).fill(0);
  const countXDia  = Array(7).fill(0);
  videos.forEach(v => {
    const dia = new Date(v.publicadoEn).getDay();
    vistasXDia[dia] += v.vistas;
    countXDia[dia]++;
  });
  let mejorDiaIdx = 0;
  let mejorPromedio = -1;
  vistasXDia.forEach((total, i) => {
    const prom = countXDia[i] > 0 ? total / countXDia[i] : 0;
    if (prom > mejorPromedio) { mejorPromedio = prom; mejorDiaIdx = i; }
  });

  const resumen = {
    mejorDia:         countXDia[mejorDiaIdx] > 0 ? DIAS_ES[mejorDiaIdx] : null,
    videoMasVisto:    videos[0]?.titulo || null,
    promedioVistas:   videos.length > 0 ? Math.round(videos.reduce((s, v) => s + v.vistas, 0) / videos.length) : 0,
    promedioEngagement: videos.length > 0
      ? parseFloat((videos.reduce((s, v) => s + v.engagement, 0) / videos.length).toFixed(2))
      : 0,
  };

  return { canal: canalInfo, videos, resumen };
}

module.exports = {
  obtenerUrlAuth,
  manejarCallback,
  listarCanalesConfig,
  leerCanalesConfig,
  generarMetadatosYoutube,
  generarMetadatosLargo,
  elegirPortada,
  generarMetadatosShorts,
  subirVideo,
  categoriaValida,
  esIdiomaValido,
  esPlaylistValida,
  ErrorCuota,
  estadoCuota: cuota.estadoCuota,
  obtenerEstadisticasCanal,
};
