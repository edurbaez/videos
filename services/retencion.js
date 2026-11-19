const fs = require('fs');
const path = require('path');
const { ts } = require('../utils/log');

const BASE = path.join(__dirname, '..', 'output');
const DIA_MS = 24 * 60 * 60 * 1000;
const PROTEGIDOS = [/^\./, /^_placeholder-/];

/** OUTPUT_RETENCION_DIAS as a positive integer, or 0 (retention disabled). */
function diasRetencion() {
  const n = parseInt(process.env.OUTPUT_RETENCION_DIAS, 10);
  return Number.isInteger(n) && n > 0 ? n : 0;
}

function dentroDe(base, ruta) {
  const rel = path.relative(base, ruta);
  return rel && !rel.startsWith('..') && !path.isAbsolute(rel);
}

/** Newest mtime inside a directory tree (symlinks are not followed). */
function mtimeMasReciente(dir) {
  let max = fs.lstatSync(dir).mtimeMs;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const ruta = path.join(dir, e.name);
    max = Math.max(max, e.isDirectory() ? mtimeMasReciente(ruta) : fs.lstatSync(ruta).mtimeMs);
  }
  return max;
}

const RE_UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i;

/**
 * Deletes job outputs older than `dias` days from each first-level folder of `base`
 * (output/audios, output/imagenes, output/largo, ...). A job directory (e.g. output/largo/<id>-img)
 * counts as old only if nothing inside it was modified recently.
 * Entries of the same folder that share a job UUID (output/largo/<id>.mp4, <id>-estado.json, <id>-img/, ...)
 * are deleted all together or not at all, so a resumable job is never left half-deleted.
 * Never touches: files directly in `base`, dotfiles (.gitkeep), `_placeholder-*`, symlinks,
 * anything outside `base`, or entries whose name contains an active job id.
 *
 * @returns {{ borrados: number, bytes: number, errores: number }}
 */
function limpiarOutput({ base = BASE, dias = diasRetencion(), idsActivos = new Set(), ahora = Date.now() } = {}) {
  const resultado = { borrados: 0, bytes: 0, errores: 0 };
  if (!dias || dias < 1 || !fs.existsSync(base)) return resultado;

  const limite = ahora - dias * DIA_MS;
  const baseReal = fs.realpathSync(base);
  const activos = [...idsActivos].filter(id => typeof id === 'string' && id.length >= 8);

  for (const carpeta of fs.readdirSync(baseReal, { withFileTypes: true })) {
    if (!carpeta.isDirectory()) continue;
    const dirCarpeta = path.join(baseReal, carpeta.name);
    const grupos = new Map(); // job UUID (or the entry name itself) -> { entradas, conservar }

    for (const e of fs.readdirSync(dirCarpeta, { withFileTypes: true })) {
      const clave = e.name.match(RE_UUID)?.[0].toLowerCase() ?? `nombre:${e.name}`;
      if (!grupos.has(clave)) grupos.set(clave, { entradas: [], conservar: false });
      const grupo = grupos.get(clave);
      const ruta = path.join(dirCarpeta, e.name);
      if (PROTEGIDOS.some(re => re.test(e.name)) || activos.some(id => e.name.includes(id)) || !dentroDe(baseReal, ruta)) {
        grupo.conservar = true;
        continue;
      }
      try {
        const st = fs.lstatSync(ruta);
        const viejo = !st.isSymbolicLink() && (
          (st.isFile() && st.mtimeMs < limite) || (st.isDirectory() && mtimeMasReciente(ruta) < limite));
        if (viejo) grupo.entradas.push({ nombre: e.name, ruta, st });
        else grupo.conservar = true;
      } catch (err) {
        grupo.conservar = true;
        resultado.errores++;
        console.warn(`[${ts()}] Retención: no se pudo revisar ${e.name}: ${err.code || err.message}`);
      }
    }

    for (const { entradas, conservar } of grupos.values()) {
      if (conservar) continue;
      for (const { nombre, ruta, st } of entradas) {
        try {
          if (st.isDirectory()) {
            fs.rmSync(ruta, { recursive: true });
          } else {
            fs.unlinkSync(ruta);
            resultado.bytes += st.size;
          }
          resultado.borrados++;
        } catch (err) {
          resultado.errores++;
          console.warn(`[${ts()}] Retención: no se pudo borrar ${nombre}: ${err.code || err.message}`);
        }
      }
    }
  }
  return resultado;
}

module.exports = { limpiarOutput, diasRetencion };
