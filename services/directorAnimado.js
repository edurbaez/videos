const { chat } = require('./openai');
const { ts } = require('../utils/log');
const { renderPrompt, leerPromptArchivo } = require('../utils/prompts');

const MAX_ESCENAS = 12;
const MAX_TEXTO = 32;
const EJERCICIOS = new Set(['sentadilla', 'flexion', 'plancha']);
const CON_PLANO_MEDIO = new Set(['explicar', 'pensar']);
const RESPALDO = ['explicar', 'pensar', 'senalar', 'caminar', 'explicar', 'celebrar'];

let catalogoPromesa = null;
/** The catalogue is ESM (shared with the Remotion bundle), hence the dynamic import. */
function cargarCatalogo() {
  catalogoPromesa ||= Promise.all([
    import('../remotion/catalogo/personajes.js'), import('../remotion/catalogo/vestuarios.js'), import('../remotion/catalogo/acciones.js'),
    import('../remotion/catalogo/expresiones.js'), import('../remotion/catalogo/escenarios.js'), import('../remotion/catalogo/iconos.js'),
  ]).then(([p, v, a, e, f, i]) => ({ personaje: p.PERSONAJES, vestuario: v.VESTUARIOS, accion: a.ACCIONES, expresion: e.EXPRESIONES, fondo: f.ESCENARIOS, icono: i.ICONOS }));
  return catalogoPromesa;
}

/** Spoken sentences of a script. A cut needs a space after the sign, so decimals (3.5) stay whole. */
const oracionesDe = guion => String(guion).replace(/\s+/g, ' ').trim().split(/(?<=[.!?…]["»”“’)]?)\s+/).filter(o => /[\p{L}\p{N}]/u.test(o));

const narradorDe = voz => (voz === 'masculino' ? 'leo' : 'ana');
const tiene = (grupo, id) => typeof id === 'string' && Object.prototype.hasOwnProperty.call(grupo, id);

/** Plain one-line label; anything that is not a short text becomes ''. */
function limpiarTexto(v) {
  if (typeof v !== 'string') return '';
  const t = v.replace(/[^\p{L}\p{N}\p{P}\p{Sc}+=°\s]/gu, '').replace(/\s+/g, ' ').trim().replace(/\.$/, '');
  return t.length <= MAX_TEXTO ? t : '';
}

/**
 * Turns whatever the model returned into a valid plan: unknown ids fall back to safe ones (no icon at all
 * for icons, never a made-up one), starts are sorted and unique, and an unusable answer becomes a default plan.
 */
function normalizarPlan(escenas, { totalOraciones, narrador, catalogo, fondo = 'casa' }) {
  const vistos = new Set();
  let lista = (Array.isArray(escenas) ? escenas : [])
    .filter(e => e && typeof e === 'object' && Number.isInteger(e.desde) && e.desde >= 1 && e.desde <= totalOraciones)
    .sort((a, b) => a.desde - b.desde)
    .filter(e => !vistos.has(e.desde) && vistos.add(e.desde));
  if (!lista.length) {
    const paso = Math.max(1, Math.ceil(totalOraciones / 8));
    lista = Array.from({ length: Math.ceil(totalOraciones / paso) }, (_, i) => ({ desde: i * paso + 1, accion: RESPALDO[i % RESPALDO.length] }));
  }
  let anterior = null;
  return lista.slice(0, MAX_ESCENAS).map((e, i) => {
    const elegir = (grupo, def) => (tiene(catalogo[grupo], e[grupo]) ? e[grupo] : def);
    const personaje = elegir('personaje', narrador);
    const accion = elegir('accion', RESPALDO[i % RESPALDO.length]);
    const icono = tiene(catalogo.icono, e.icono) ? e.icono : '';
    const escena = {
      desde: i === 0 ? 1 : e.desde,
      personaje,
      accion,
      vestuario: EJERCICIOS.has(accion) ? 'deportivo' : elegir('vestuario', anterior?.vestuario || 'casual'),
      expresion: elegir('expresion', 'neutral'),
      fondo: elegir('fondo', anterior?.fondo || fondo),
      texto: limpiarTexto(e.texto),
      icono: icono === anterior?.icono ? '' : icono,
      // Only the owner of the voice moves the mouth, and never while exercising
      habla: personaje === narrador && catalogo.accion[accion].habla !== false,
    };
    // Same framing twice in a row looks like a glitch, so close-ups alternate
    escena.plano = CON_PLANO_MEDIO.has(accion) && anterior?.plano !== 'medio' && i > 0 ? 'medio' : 'entero';
    anterior = escena;
    return escena;
  });
}

const listar = grupo => Object.entries(grupo).map(([id, v]) => `- ${id}: ${v.uso}`).join('\n');

/**
 * Picks catalogue scenes for a script. API errors propagate (the job stays resumable);
 * a malformed answer falls back to a default plan.
 * @returns {Promise<{ oraciones: string[], escenas: object[] }>}
 */
async function planificarEscenasAnimadas({ guion, voz, nichoConfig }) {
  const oraciones = oracionesDe(guion);
  if (!oraciones.length) throw new Error('El guion no tiene oraciones para animar.');
  const catalogo = await cargarCatalogo();
  const narrador = narradorDe(voz);
  const max = Math.min(MAX_ESCENAS, Math.max(1, oraciones.length));
  const prompt = renderPrompt(leerPromptArchivo('shorts', 'director-animado.txt'), {
    nombre_nicho: nichoConfig.nombre, idioma: nichoConfig.idioma || 'es', narrador,
    oraciones: oraciones.map((o, i) => `${i + 1}. ${o}`).join('\n'),
    min_escenas: Math.min(max, 4), max_escenas: max,
    personajes: listar(catalogo.personaje), vestuarios: listar(catalogo.vestuario), acciones: listar(catalogo.accion),
    expresiones: listar(catalogo.expresion), fondos: listar(catalogo.fondo), iconos: listar(catalogo.icono),
  });
  const respuesta = await chat({ model: 'gpt-4o', prompt, temperature: 0.7, json: true });
  let escenas = null;
  try { escenas = JSON.parse(respuesta).escenas; } catch {}
  if (!Array.isArray(escenas) || !escenas.length) console.warn(`[${ts()}] Director animado: respuesta no válida, se usa el plan por defecto.`);
  return { oraciones, escenas: normalizarPlan(escenas, { totalOraciones: oraciones.length, narrador, catalogo }) };
}

module.exports = { planificarEscenasAnimadas, normalizarPlan, oracionesDe, cargarCatalogo, narradorDe };
