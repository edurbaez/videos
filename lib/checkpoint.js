const fs = require('fs');
const { escribirJsonAtomico } = require('../utils/archivos');

const RE_UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const VERSION_ESTADO = 1;

const existe = ruta => { try { return fs.statSync(ruta).size > 0; } catch { return false; } };

/** Reads a checkpoint file. Returns null when it is missing, corrupt or belongs to another id. */
function leerEstado(ruta, id) {
  try {
    const estado = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
    if (!estado || estado.id !== id || !estado.params || typeof estado.params !== 'object' || !Array.isArray(estado.etapas)) return null;
    estado.etapas = estado.etapas.filter(e => typeof e === 'string');
    return estado;
  } catch {
    return null;
  }
}

/**
 * Stage checkpoint of one job, persisted at `ruta` after every change.
 * `dependencias` maps a stage to the stages whose output it consumes: when a stage has to be redone,
 * every stage depending on it (transitively) is dropped too, except the `fijas` ones (external side
 * effects such as a Telegram message or a YouTube upload, which must never be repeated).
 *
 * @param {{ ruta: string, id: string, previo?: object|null, params: object, dependencias: Record<string,string[]>, fijas?: string[] }} opciones
 */
function crearCheckpoint({ ruta, id, previo = null, params, dependencias, fijas = [] }) {
  const reanudando = !!previo && previo.id === id;
  const estado = reanudando ? previo : { version: VERSION_ESTADO, id, creado: new Date().toISOString(), etapas: [] };
  estado.params = params;
  delete estado.error;

  const hecha = etapa => estado.etapas.includes(etapa);

  function guardar(etapa) {
    if (etapa && !hecha(etapa)) estado.etapas.push(etapa);
    estado.actualizado = new Date().toISOString();
    escribirJsonAtomico(ruta, estado);
  }

  function invalidar(etapa) {
    const caidas = new Set([etapa]);
    for (let cambio = true; cambio;) {
      cambio = false;
      for (const [e, deps] of Object.entries(dependencias)) {
        if (!caidas.has(e) && !fijas.includes(e) && deps.some(d => caidas.has(d))) { caidas.add(e); cambio = true; }
      }
    }
    estado.etapas = estado.etapas.filter(e => !caidas.has(e));
  }

  /** True if `etapa` can be skipped; otherwise it and its dependents are dropped from the checkpoint. */
  function completa(etapa, datosOk = true) {
    if (hecha(etapa) && datosOk) return true;
    invalidar(etapa);
    return false;
  }

  /** Records a failure without marking any stage, so the job stays resumable. */
  function fallo(etapa, mensaje) {
    estado.error = { etapa, mensaje: String(mensaje).slice(0, 500), fecha: new Date().toISOString() };
    guardar();
  }

  return { estado, reanudando, hecha, guardar, completa, fallo, invalidar };
}

/** Error carrying the HTTP status a route should answer with. */
const errorConCodigo = (mensaje, codigo) => Object.assign(new Error(mensaje), { codigo });

module.exports = { crearCheckpoint, leerEstado, existe, errorConCodigo, RE_UUID };
