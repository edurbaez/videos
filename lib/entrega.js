const qa = require('../services/qaVideo');
const costes = require('../services/costes');
const { ts } = require('../utils/log');

const MAX_MENSAJES = 20;
const MAX_LARGO_MENSAJE = 300;
// ffmpeg/ffprobe errors may embed absolute server paths; they reach SSE clients and Telegram
const RE_RUTA_ABSOLUTA = /(?:[A-Za-z]:[\\/]|\\\\|\/)(?:[^\s'"<>|:]+[\\/])+([^\s'"<>|\\/:]*)/g;
const ocultarRutas = texto => texto.replace(RE_RUTA_ABSOLUTA, (_, archivo) => `…/${archivo}`);
const recortar = lista => (Array.isArray(lista) ? lista : []).slice(0, MAX_MENSAJES).map(m => ocultarRutas(String(m)).slice(0, MAX_LARGO_MENSAJE));
const redondear = n => Math.round(n * 1e6) / 1e6;

class ErrorQa extends Error {
  constructor(errores) {
    super(`QA del video bloqueó la entrega: ${errores.join('; ')}`.slice(0, 1000));
    this.name = 'ErrorQa';
    this.code = 'QA_VIDEO';
    this.errores = errores;
  }
}

/**
 * Pre-publish QA gate. Returns null when QA is off; otherwise the stored result
 * { ok, modo, errores, avisos, fecha } after emitting 'qa_resultado'.
 * In 'bloquear' mode with errors, calls alBloquear(resultado) (so the caller can drop the video stage
 * from its checkpoint) and throws ErrorQa.
 */
async function controlarVideo({ ruta, esperado = {}, emit, etiqueta = 'QA', alBloquear }) {
  const modo = qa.modoQa();
  if (modo === 'off') return null;
  let r;
  try {
    r = await qa.verificarVideo(ruta, esperado);
  } catch (err) {
    r = { ok: false, errores: [`QA no se pudo ejecutar: ${err.message}`], avisos: [] };
  }
  const errores = recortar(r?.errores);
  const avisos = recortar(r?.avisos);
  const resultado = { ok: errores.length === 0, modo, errores, avisos, fecha: new Date().toISOString() };
  emit('qa_resultado', { ok: resultado.ok, modo, errores, avisos });
  if (errores.length || avisos.length) {
    console.warn(`[${ts()}] ${etiqueta}: QA (${modo}) errores=[${errores.join(' | ')}] avisos=[${avisos.join(' | ')}]`);
  }
  if (modo === 'bloquear' && errores.length) {
    if (alBloquear) alBloquear(resultado);
    throw new ErrorQa(errores);
  }
  return resultado;
}

/** QA findings appended to a Telegram message ('' when there is nothing to report). */
function textoQa(resultado) {
  if (!resultado || (!resultado.errores?.length && !resultado.avisos?.length)) return '';
  const lineas = [...(resultado.errores || []), ...(resultado.avisos || [])].map(m => `• ${m}`);
  return `\n\n⚠️ QA del video:\n${lineas.join('\n')}`;
}

const porServicioValido = v => {
  const salida = {};
  if (!v || typeof v !== 'object' || Array.isArray(v)) return salida;
  for (const [k, n] of Object.entries(v)) {
    if (typeof k === 'string' && k.length <= 40 && Number.isFinite(n) && n >= 0) salida[k] = n;
  }
  return salida;
};

/**
 * Accumulates the cost of the current run (services/costes context) on top of what previous runs of
 * the same job already stored in `estado` (costeUsd, costesPorServicio).
 * actualizar() writes the totals into `estado` and returns { totalUsd, porServicio, ejecucionUsd }.
 * guardarCon(guardar) persists them after every paid call, so killing the server does not lose the spend.
 */
function seguimientoCostes(estado) {
  const base = Number.isFinite(estado.costeUsd) && estado.costeUsd >= 0 ? estado.costeUsd : 0;
  const basePorServicio = porServicioValido(estado.costesPorServicio);
  const seguimiento = {
    guardarCon(guardar) {
      costes.alRegistrarCoste(() => { seguimiento.actualizar(); guardar(); });
    },
    actualizar() {
      const actual = costes.costesActuales();
      const ejecucionUsd = actual?.totalUsd || 0;
      const porServicio = { ...basePorServicio };
      for (const [k, n] of Object.entries(actual?.porServicio || {})) porServicio[k] = redondear((porServicio[k] || 0) + n);
      estado.costeUsd = redondear(base + ejecucionUsd);
      estado.costesPorServicio = porServicio;
      return { totalUsd: estado.costeUsd, porServicio, ejecucionUsd: redondear(ejecucionUsd) };
    },
  };
  return seguimiento;
}

/** Routes: 402 for a budget error (sends the response and returns true), false otherwise. */
function responderPresupuesto(res, err) {
  if (err?.code !== 'PRESUPUESTO') return false;
  res.status(402).json({ error: err.message, codigo: 'PRESUPUESTO' });
  return true;
}

/**
 * Synchronous budget check for a route before it answers. Returns true if the job may start;
 * otherwise it has already answered 402.
 */
function presupuestoDisponible(res, estimadoUsd = 0) {
  try {
    costes.asegurarPresupuesto({ estimadoUsd });
    return true;
  } catch (err) {
    if (responderPresupuesto(res, err)) return false;
    throw err;
  }
}

module.exports = { controlarVideo, textoQa, seguimientoCostes, responderPresupuesto, presupuestoDisponible, ErrorQa };
