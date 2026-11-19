const fs   = require('fs');
const path = require('path');
const { escribirJsonAtomico } = require('../utils/archivos');
const { ts } = require('../utils/log');

const RUTA_DEFAULT = path.join(__dirname, '..', 'youtube-cuota.json');
let rutaArchivo = RUTA_DEFAULT;

const LIMITE_DEFAULT = 10000;

const COSTES = Object.freeze({
  'videos.insert':        1600,
  'thumbnails.set':       50,
  'captions.insert':      400,
  'playlistItems.insert': 50,
  list:                   1,
});

class ErrorCuota extends Error {
  constructor(mensaje, { operacion = null, restantes = 0, cause } = {}) {
    super(mensaje, cause ? { cause } : undefined);
    this.name = 'ErrorCuota';
    this.code = 'YOUTUBE_CUOTA';
    this.operacion = operacion;
    this.restantes = restantes;
  }
}

// YouTube resets the daily quota at midnight Pacific time, not UTC or local time.
const FORMATO_DIA = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Los_Angeles', year: 'numeric', month: '2-digit', day: '2-digit',
});
const diaPacifico = (ahora = new Date()) => FORMATO_DIA.format(ahora);

function limiteDiario() {
  const n = Number.parseInt(process.env.YOUTUBE_CUOTA_DIARIA, 10);
  return Number.isFinite(n) && n > 0 ? n : LIMITE_DEFAULT;
}

function costeDe(operacion) {
  const coste = COSTES[operacion];
  if (coste === undefined) throw new Error(`Operación de YouTube desconocida: "${operacion}".`);
  return coste;
}

/** Reads the stored state; a different (or corrupt) day starts from zero. */
function leerEstado(ahora = new Date()) {
  const dia = diaPacifico(ahora);
  try {
    const datos = JSON.parse(fs.readFileSync(rutaArchivo, 'utf-8'));
    if (datos?.dia === dia && Number.isFinite(datos.usadas) && datos.usadas >= 0) {
      return { dia, usadas: datos.usadas, agotada: datos.agotada === true, operaciones: { ...(datos.operaciones || {}) } };
    }
  } catch {}
  return { dia, usadas: 0, agotada: false, operaciones: {} };
}

function guardarEstado(estado) {
  try {
    escribirJsonAtomico(rutaArchivo, estado);
  } catch (err) {
    console.error(`[${ts()}] [YouTube] No se pudo guardar el registro de cuota: ${err.message}`);
  }
}

function restantesDe(estado, limite = limiteDiario()) {
  return estado.agotada ? 0 : Math.max(0, limite - estado.usadas);
}

function hayCuota(operacion, ahora = new Date()) {
  return restantesDe(leerEstado(ahora)) >= costeDe(operacion);
}

/** Throws ErrorCuota (without calling the API) if the operation doesn't fit in today's quota. */
function verificarCuota(operacion, ahora = new Date()) {
  const estado    = leerEstado(ahora);
  const restantes = restantesDe(estado);
  const coste     = costeDe(operacion);
  if (restantes < coste) {
    throw new ErrorCuota(
      `Cuota diaria de YouTube insuficiente para ${operacion}: requiere ${coste} unidades, quedan ${restantes} ` +
      `(día ${estado.dia} del Pacífico; se renueva a medianoche America/Los_Angeles).`,
      { operacion, restantes },
    );
  }
}

function registrarUso(operacion, ahora = new Date()) {
  const coste  = costeDe(operacion);
  const estado = leerEstado(ahora);
  estado.usadas += coste;
  estado.operaciones[operacion] = (estado.operaciones[operacion] || 0) + 1;
  guardarEstado(estado);
}

function marcarAgotada(ahora = new Date()) {
  const estado = leerEstado(ahora);
  estado.agotada = true;
  estado.usadas  = Math.max(estado.usadas, limiteDiario());
  guardarEstado(estado);
  console.warn(`[${ts()}] [YouTube] Cuota del día ${estado.dia} marcada como agotada.`);
}

const RAZONES_CUOTA = new Set(['quotaExceeded', 'dailyLimitExceeded']);

/** True if a googleapis error means the daily quota is exhausted. */
function esErrorCuotaApi(err) {
  const razones = [
    ...(err?.errors || []),
    ...(err?.response?.data?.error?.errors || []),
  ].map(e => e?.reason);
  return razones.some(r => RAZONES_CUOTA.has(r));
}

function estadoCuota(ahora = new Date()) {
  const estado    = leerEstado(ahora);
  const limite    = limiteDiario();
  const restantes = restantesDe(estado, limite);
  return {
    dia: estado.dia,
    usadas: estado.usadas,
    limite,
    restantes,
    subidasPosibles: Math.floor(restantes / COSTES['videos.insert']),
  };
}

/** Test hook: points the registry to another file (null restores the default). */
function establecerArchivoCuota(ruta) {
  rutaArchivo = ruta || RUTA_DEFAULT;
}

module.exports = {
  COSTES,
  ErrorCuota,
  diaPacifico,
  hayCuota,
  verificarCuota,
  registrarUso,
  marcarAgotada,
  esErrorCuotaApi,
  estadoCuota,
  establecerArchivoCuota,
};
