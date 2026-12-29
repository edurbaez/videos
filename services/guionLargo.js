const { chat: chatOpenAI } = require('./openai');
const { LANG_NAMES } = require('../utils/constantes');
const { renderPrompt } = require('../utils/prompts');
const { cargarPerfilLargo, PALABRAS_POR_MINUTO_DEFECTO, MINUTOS_POR_SECCION_DEFECTO } = require('./perfilesLargo');
const { bloqueEsquema, bloqueSeccion, nombresRepetidos } = require('./memoriaGuiones');
const { ts } = require('../utils/log');

// Neural2 / tts-1 hablan ~140 palabras por minuto en ritmo explicativo (los perfiles pueden cambiarlo)
const PALABRAS_POR_MINUTO = PALABRAS_POR_MINUTO_DEFECTO;
const TARJETAS_IDIOMAS = ['puntosClave', 'ejemplos', 'tabla', 'quiz'];

const MODELO_GUION_DEFAULT = 'gpt-6.1-sol';
const MODELO_AUX_DEFAULT = 'gpt-4o';
const MARCA_EJEMPLOS = '###EJEMPLOS###';
const MAX_EJEMPLOS_USADOS = 40;

// Read at call time: a script may require this module before loading dotenv.
const modeloGuion = () => process.env.OPENAI_MODELO_GUION || MODELO_GUION_DEFAULT;

/**
 * Shared helper for the auxiliary calls (art director, course scripts): short JSON/text tasks
 * where gpt-4o is cheap, fast and honours temperature. Override with OPENAI_MODELO_LARGO_AUX.
 */
function chat(prompt, { maxTokens, temperature = 0.7, json = false, model, reasoningEffort }) {
  const modelo = model || process.env.OPENAI_MODELO_LARGO_AUX || MODELO_AUX_DEFAULT;
  return chatOpenAI({ model: modelo, prompt, maxTokens, temperature, json, reasoningEffort });
}

function chatGuion(prompt, opciones) {
  return chat(prompt, { ...opciones, model: modeloGuion() });
}

function contarPalabras(texto) {
  return texto.replace(/^\s*[FM]\s*:/gm, ' ').split(/\s+/).filter(Boolean).length;
}

/** Quita las etiquetas de hablante del diálogo (para metadatos/lectura). */
function limpiarEtiquetas(texto) {
  return texto.replace(/^\s*[FM]\s*:\s*/gm, '');
}

/**
 * Sections and word budget for `minutos` of speech.
 * @param {object} [perfil] - { palabrasPorMinuto, minutosPorSeccion, secciones: { min, max } } (default: idiomas)
 */
function planificar(minutos, perfil = {}) {
  const ppm = perfil.palabrasPorMinuto || PALABRAS_POR_MINUTO;
  const mps = perfil.minutosPorSeccion || MINUTOS_POR_SECCION_DEFECTO;
  const min = perfil.secciones?.min ?? 3;
  const max = perfil.secciones?.max ?? Infinity;
  const numSecciones = Math.min(max, Math.max(min, Math.round(minutos / mps)));
  const palabrasTotales = Math.round(minutos * ppm);
  return { numSecciones, palabrasPorSeccion: Math.round(palabrasTotales / numSecciones), palabrasTotales };
}

const perfilDe = perfil => perfil || cargarPerfilLargo();
const promptLargo = (plantilla, vars) => renderPrompt(plantilla, vars).replace(/\s+$/, '');

function reglasFormato(formato, perfil) {
  return promptLargo(formato === 'dialogo' ? perfil.prompts.formatoDialogo : perfil.prompts.formatoMonologo, {});
}

/** Trimmed single-line string capped at `max` chars; anything else → ''. */
function texto(valor, max) {
  if (typeof valor !== 'string' && typeof valor !== 'number') return '';
  const limpio = String(valor).replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim();
  return limpio.length > max ? limpio.slice(0, max - 1).trimEnd() + '…' : limpio;
}

function listaTextos(valor, maxItems, maxLen) {
  if (!Array.isArray(valor)) return [];
  return valor.map(v => texto(v, maxLen)).filter(Boolean).slice(0, maxItems);
}

function esObjeto(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function sanitizarTabla(t) {
  if (!esObjeto(t)) return null;
  const columnas = listaTextos(t.columnas, 5, 30);
  if (!columnas.length || !Array.isArray(t.filas)) return null;
  const filas = t.filas
    .filter(f => Array.isArray(f) && f.length === columnas.length)
    .map(f => f.map(c => texto(c, 40)))
    .filter(f => f.some(Boolean))
    .slice(0, 8);
  if (!filas.length) return null;
  return { titulo: texto(t.titulo, 60), columnas, filas };
}

function sanitizarQuiz(q) {
  if (!esObjeto(q)) return null;
  const pregunta = texto(q.pregunta, 140);
  if (!pregunta || !Array.isArray(q.opciones) || q.opciones.length < 2 || q.opciones.length > 4) return null;
  const opciones = q.opciones.map(o => texto(o, 80));
  const correcta = typeof q.correcta === 'number' ? q.correcta : NaN;
  if (opciones.some(o => !o) || !Number.isInteger(correcta) || correcta < 0 || correcta >= opciones.length) return null;
  return { pregunta, opciones, correcta };
}

const contarPalabrasTexto = t => t.split(/\s+/).filter(Boolean).length;

/** Single string of at most maxPalabras words (longer → '' since it must be spoken literally). */
function frase(valor, maxPalabras, maxLen) {
  const t = texto(valor, maxLen);
  return t && !t.endsWith('…') && contarPalabrasTexto(t) <= maxPalabras ? t : '';
}

function sanitizarCita(c) {
  if (!esObjeto(c)) return null;
  const textoCita = texto(c.texto, 220);
  const autor = texto(c.autor, 60);
  return textoCita && autor ? { texto: textoCita, autor } : null;
}

function sanitizarPrincipio(p) {
  if (!esObjeto(p)) return null;
  const numero = typeof p.numero === 'number' ? p.numero : NaN;
  const titulo = texto(p.titulo, 60).split(/\s+/).filter(Boolean).slice(0, 6).join(' ');
  return Number.isInteger(numero) && numero >= 1 && numero <= 20 && titulo ? { numero, titulo } : null;
}

// Every card a profile can enable: sanitizer + its "empty" value (also used to build the {{tarjetas}} schema)
const TARJETAS = {
  puntosClave: {
    sanitizar: v => listaTextos(v, 4, 80),
    esquema: '["<up to 4 very short key points, max 8 words each>"]',
  },
  ejemplos: {
    sanitizar: v => (Array.isArray(v) ? v : [])
      .map(e => (esObjeto(e)
        ? { texto: texto(e.texto, 140), traduccion: texto(e.traduccion, 140) || null }
        : { texto: texto(e, 140), traduccion: null }))
      .filter(e => e.texto)
      .slice(0, 4),
    esquema: '[{"texto": "<example sentence>", "traduccion": "<Spanish>"}]',
  },
  tabla: {
    sanitizar: sanitizarTabla,
    esquema: 'null | {"titulo": "...", "columnas": ["..."], "filas": [["..."]]}',
  },
  quiz: {
    sanitizar: sanitizarQuiz,
    esquema: 'null | {"pregunta": "...", "opciones": ["..."], "correcta": 0}',
  },
  frasesClave: {
    sanitizar: v => (Array.isArray(v) ? v : []).map(f => frase(f, 12, 120)).filter(Boolean).slice(0, 3),
    esquema: '["<up to 3 short punchy phrases (max 12 words each) that the narrator will say WORD FOR WORD in this section>"]',
  },
  cita: {
    sanitizar: sanitizarCita,
    esquema: 'null | {"texto": "<a real, verifiable quote, said word for word in this section>", "autor": "<its real author>"}',
  },
  principio: {
    sanitizar: sanitizarPrincipio,
    esquema: 'null | {"numero": <1..N, order of the principle>, "titulo": "<max 6 words>"}',
  },
  pregunta: {
    sanitizar: v => frase(v, 15, 140) || null,
    esquema: 'null | "<one reflective question to the viewer, max 15 words, asked word for word in this section>"',
  },
};

const vacia = v => v === null || (Array.isArray(v) && !v.length);

/** JSON-like description of the allowed cards, injected as {{tarjetas}} in the outline prompt. */
function describirTarjetas(tarjetas = TARJETAS_IDIOMAS) {
  return '{\n' + tarjetas.filter(t => TARJETAS[t]).map(t => `  "${t}": ${TARJETAS[t].esquema}`).join(',\n') + '\n}';
}

/**
 * On-screen data for a section (animated cards). Untrusted model output: only the profile's cards are kept,
 * every field is type-checked and size-capped; returns null when nothing usable remains.
 * @param {string[]} [tarjetas] - allowed card keys (default: the language profile's)
 */
function sanitizarVisual(v, tarjetas = TARJETAS_IDIOMAS) {
  if (!esObjeto(v)) return null;
  const visual = {};
  for (const t of tarjetas) if (TARJETAS[t]) visual[t] = TARJETAS[t].sanitizar(v[t]);
  return Object.values(visual).every(vacia) ? null : visual;
}

const normalizarHabla = t => String(t || '').normalize('NFC').toLowerCase()
  .replace(/[\p{P}\p{S}]/gu, ' ').replace(/\s+/g, ' ').trim();

/**
 * Drops the cards that must be spoken literally (frasesClave, cita, pregunta) but are not in the section text,
 * so the on-screen cards can always be synced to the audio. Returns a new object (or null when empty).
 */
function ajustarVisualAlTexto(visual, textoSeccion) {
  if (!visual) return null;
  const habla = ` ${normalizarHabla(textoSeccion)} `;
  const dicho = t => { const n = normalizarHabla(t); return !!n && habla.includes(` ${n} `); };
  const r = { ...visual };
  if (Array.isArray(r.frasesClave)) r.frasesClave = r.frasesClave.filter(dicho);
  if (r.cita && !dicho(r.cita.texto)) r.cita = null;
  if (r.pregunta && !dicho(r.pregunta)) r.pregunta = null;
  return Object.values(r).every(vacia) ? null : r;
}

/** Splits the model output into the spoken text and the trailing list of example sentences. */
function separarEjemplos(salida) {
  const i = salida.indexOf(MARCA_EJEMPLOS);
  if (i === -1) return { texto: salida.trim(), ejemplos: [] };
  const ejemplos = salida.slice(i + MARCA_EJEMPLOS.length).split('\n')
    .map(l => texto(l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').replace(/^["„“«]+|["“”»]+$/g, ''), 200))
    .filter(Boolean);
  return { texto: salida.slice(0, i).trim(), ejemplos };
}

function lineaLista(items) {
  return items.length ? items.map(e => `"${e}"`).join(' | ') : '(none)';
}

/** Extra per-section instructions for the cards shown on screen (tabla/quiz and the motivational cards). */
function describirVisual(visual) {
  let out = '';
  if (visual?.tabla) {
    out += `A table is shown on screen ("${visual.tabla.titulo}": ${visual.tabla.columnas.join(' / ')}); explain its content (do not describe its columns or layout).\n`;
  }
  if (visual?.quiz) {
    const { pregunta, opciones, correcta } = visual.quiz;
    out += `Include this quiz as a pattern interrupt (ask it, give a moment to think, then the answer): ${pregunta} Options: ${opciones.join(' / ')}. Correct: ${opciones[correcta]}.\n`;
  }
  if (visual?.principio) {
    out += `This section develops principle number ${visual.principio.numero}: "${visual.principio.titulo}". Name it clearly when you introduce it.\n`;
  }
  if (visual?.frasesClave?.length) {
    out += `Key phrases shown on screen during this section (say each of them WORD FOR WORD, woven naturally into the speech): ${lineaLista(visual.frasesClave)}\n`;
  }
  if (visual?.cita) {
    out += `Quote shown on screen (say it WORD FOR WORD and attribute it to ${visual.cita.autor}): "${visual.cita.texto}"\n`;
  }
  if (visual?.pregunta) {
    out += `Reflective question shown on screen (ask it WORD FOR WORD, then give the viewer a short moment to think): "${visual.pregunta}"\n`;
  }
  return out;
}

const formatoDe = formato => (formato === 'dialogo' ? 'dialogo' : 'monologo');

/** Placeholders every long-video prompt can use, on top of its own. */
function varsPerfil(perfil) {
  return { tono: perfil.tono, nombre_nicho: perfil.nombreNicho, tarjetas: describirTarjetas(perfil.tarjetas) };
}

async function generarEsquema({ tema, idioma, nivel, minutos, formato, palabras, perfil, memoria }) {
  const { numSecciones } = planificar(minutos, perfil);
  const prompt = promptLargo(perfil.prompts.esquema, {
    ...varsPerfil(perfil),
    tema, nivel, minutos,
    idioma_nombre: LANG_NAMES[idioma],
    tipo_formato: perfil.textos.tipoFormato[formatoDe(formato)],
    palabras_linea: palabras ? renderPrompt(perfil.textos.lineaPalabras, { palabras }) : '',
    memoria: bloqueEsquema(memoria),
    num_secciones: numSecciones,
    num_intermedias: Math.max(0, numSecciones - 2),
    minutos_por_seccion: Math.round(minutos / numSecciones * 10) / 10,
  });

  const pedir = async (texto) => {
    const e = JSON.parse(await chatGuion(texto, { maxTokens: 6000, temperature: 0.6, json: true, reasoningEffort: 'medium' }));
    if (!Array.isArray(e.secciones) || e.secciones.length < 2) throw new Error('El esquema generado no tiene secciones válidas.');
    return e;
  };
  let esquema = await pedir(prompt);
  const repetidos = nombresRepetidos(memoria, JSON.stringify(esquema));
  if (repetidos.length) {
    console.warn(`[${ts()}] Guion largo: el esquema repite nombres de videos anteriores (${repetidos.join(', ')}); se pide otro.`);
    try {
      const otro = await pedir(`${prompt}\n\nA previous attempt was rejected because it reused these names from earlier videos: ${repetidos.join(', ')}. Build different stories with different people, do not just rename them.`);
      if (nombresRepetidos(memoria, JSON.stringify(otro)).length < repetidos.length) esquema = otro;
    } catch (err) {
      console.warn(`[${ts()}] Guion largo: el segundo esquema falló, se usa el primero: ${err.message.slice(0, 200)}`);
    }
  }
  esquema.titulo = texto(esquema.titulo, 120) || texto(tema, 120);
  esquema.secciones = esquema.secciones.map((s, i) => ({
    titulo: texto(s?.titulo, 100) || String(i + 1),
    contenido: texto(Array.isArray(s?.contenido) ? s.contenido.join('; ') : s?.contenido, 1500),
    visual: sanitizarVisual(s?.visual, perfil.tarjetas),
  }));
  return esquema;
}

const TARJETAS_LITERALES = ['frasesClave', 'cita', 'pregunta'];

async function generarSeccion({ tema, idioma, nivel, formato, esquema, indice, palabrasObjetivo, textoAnterior, ejemplosUsados = [], perfil, memoria }) {
  const total = esquema.secciones.length;
  const seccion = esquema.secciones[indice];
  const esPrimera = indice === 0;
  const esUltima = indice === total - 1;

  const visualSeccion = describirVisual(seccion.visual);
  const prompt = promptLargo(perfil.prompts.seccion, {
    ...varsPerfil(perfil),
    tema, nivel, total,
    numero: indice + 1,
    idioma_nombre: LANG_NAMES[idioma],
    titulo_leccion: esquema.titulo,
    indice: esquema.secciones.map((s, i) => `${i + 1}. ${s.titulo}${i === indice ? '  ← CURRENT' : ''}`).join('\n'),
    titulo_seccion: seccion.titulo,
    contenido: seccion.contenido,
    puntos_clave: lineaLista(seccion.visual?.puntosClave || []),
    ejemplos_obligatorios: lineaLista((seccion.visual?.ejemplos || []).map(e => e.texto)),
    tabla_quiz: visualSeccion,
    visual_seccion: visualSeccion,
    ejemplos_usados: ejemplosUsados.length
      ? `${perfil.textos.etiquetaUsados} already used in previous sections (do NOT reuse them${esUltima ? ', except briefly in the final recap' : ''}): ${lineaLista(ejemplosUsados.slice(-MAX_EJEMPLOS_USADOS))}\n`
      : '',
    memoria: bloqueSeccion(memoria),
    // Only the tail of the previous section: enough to link without bloating the prompt
    contexto: textoAnterior
      ? `\nThe previous section ended like this (continue naturally from here, do NOT repeat it):\n"""${textoAnterior.slice(-900)}"""\n`
      : '',
    reglas_formato: reglasFormato(formato, perfil),
    palabras_objetivo: palabrasObjetivo,
    palabras_min: Math.round(palabrasObjetivo * 0.9),
    palabras_max: Math.round(palabrasObjetivo * 1.1),
    regla_inicio: esPrimera ? perfil.textos.reglaInicio : perfil.textos.reglaContinuacion,
    regla_final: esUltima ? perfil.textos.reglaFinal : perfil.textos.reglaIntermedia,
  });

  const maxTokens = Math.max(2500, palabrasObjetivo * 3 + 600);
  let salida = separarEjemplos(await chatGuion(prompt, { maxTokens, reasoningEffort: 'low' }));
  let palabras = contarPalabras(salida.texto);

  if (palabras < palabrasObjetivo * 0.75) {
    const reintento = prompt + promptLargo(perfil.prompts.seccionReintento, { ...varsPerfil(perfil), palabras, palabras_objetivo: palabrasObjetivo });
    salida = separarEjemplos(await chatGuion(reintento, { maxTokens, reasoningEffort: 'low' }));
    palabras = contarPalabras(salida.texto);
  }

  const textoFinal = formato === 'dialogo' ? normalizarDialogo(salida.texto) : salida.texto;
  const visual = perfil.tarjetas.some(t => TARJETAS_LITERALES.includes(t))
    ? ajustarVisualAlTexto(seccion.visual, textoFinal)
    : seccion.visual;
  return { titulo: seccion.titulo, contenido: seccion.contenido, texto: textoFinal, palabras, visual, ejemplos: salida.ejemplos };
}

/** Garantiza que cada línea empiece por "F:" o "M:"; líneas sueltas se unen al turno anterior. */
function normalizarDialogo(texto) {
  const turnos = parsearDialogo(texto);
  return turnos.map(t => `${t.voz}: ${t.texto}`).join('\n');
}

function parsearDialogo(texto) {
  const turnos = [];
  for (const linea of texto.split('\n')) {
    const l = linea.trim();
    if (!l) continue;
    const m = l.match(/^\**\s*([FM])\s*\**\s*:\s*\**\s*(.+)$/);
    if (m) {
      turnos.push({ voz: m[1], texto: m[2].trim() });
    } else if (turnos.length) {
      turnos[turnos.length - 1].texto += ' ' + l;
    } else {
      turnos.push({ voz: 'F', texto: l });
    }
  }
  return turnos;
}

/**
 * Genera el guion completo por secciones, secuencialmente para mantener coherencia.
 * Modelo: OPENAI_MODELO_GUION (esquema + secciones).
 * @param {object} opciones - { tema, idioma, nivel, minutos, formato, palabras, perfil?, memoria? } (perfil: cargarPerfilLargo(), default idiomas;
 *   memoria: leerMemoria() of the niche, what earlier videos used and this one must avoid)
 * @returns {{ titulo, secciones: [{titulo, contenido, texto, palabras, visual, ejemplos}], palabrasTotales, palabrasObjetivo }}
 *   visual: null | object with only the profile's `tarjetas` keys, e.g. idiomas: { puntosClave: string[],
 *   ejemplos: [{texto, traduccion}], tabla: null|{titulo, columnas, filas}, quiz: null|{pregunta, opciones, correcta} };
 *   motivación: { frasesClave: string[], cita: null|{texto, autor}, principio: null|{numero, titulo}, pregunta: null|string }
 */
async function generarGuionLargo(opciones, onSeccion) {
  opciones = { ...opciones, perfil: perfilDe(opciones.perfil) };
  const { minutos } = opciones;
  const plan = planificar(minutos, opciones.perfil);
  const esquema = await generarEsquema(opciones);
  if (onSeccion) await onSeccion({ tipo: 'esquema', esquema });

  const secciones = [];
  const ejemplosUsados = [];
  const anotar = lista => lista.forEach(e => { if (!ejemplosUsados.includes(e)) ejemplosUsados.push(e); });
  for (let i = 0; i < esquema.secciones.length; i++) {
    const sec = await generarSeccion({
      ...opciones,
      esquema,
      indice: i,
      palabrasObjetivo: plan.palabrasPorSeccion,
      textoAnterior: secciones[i - 1]?.texto,
      ejemplosUsados: [...ejemplosUsados],
    });
    anotar((sec.visual?.ejemplos || []).map(e => e.texto));
    anotar(sec.ejemplos);
    secciones.push(sec);
    if (onSeccion) await onSeccion({ tipo: 'seccion', indice: i, total: esquema.secciones.length, seccion: sec });
  }

  return {
    titulo: esquema.titulo,
    secciones,
    palabrasTotales: secciones.reduce((a, s) => a + s.palabras, 0),
    palabrasObjetivo: plan.palabrasTotales,
  };
}

module.exports = {
  generarGuionLargo, parsearDialogo, limpiarEtiquetas, planificar, chat, PALABRAS_POR_MINUTO,
  sanitizarVisual, separarEjemplos, describirTarjetas, ajustarVisualAlTexto, TARJETAS_IDIOMAS,
};
