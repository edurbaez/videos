const express = require('express');
const seg = require('../middleware/seguridad');
const { crearCanal } = require('../lib/sse');
const { resolverOpcionesYoutube } = require('../lib/opcionesYoutube');
const pipelineCurso = require('../pipelines/curso');
const { presupuestoDisponible } = require('../lib/entrega');

const router = express.Router();
const canal = crearCanal('curso');

// A resumed job gets a fresh SSE buffer under a new key: the old buffer ends with 'pipeline_error'/'finalizado'
// (it would be replayed to the new EventSource) and its 10-minute expiry would also drop the new events.
const sesionesSse = new Map(); // job id -> current SSE buffer key
let contadorSesiones = 0;
const claveSse = id => sesionesSse.get(id) || id;
function nuevaSesionSse(id) {
  const clave = `${id}#${++contadorSesiones}`;
  sesionesSse.set(id, clave);
  return canal.emisor(clave);
}

router.get('/curso/archivos', (req, res) => res.json(pipelineCurso.listarArchivos()));

router.get('/curso/reanudables', (req, res) => res.json(pipelineCurso.listarReanudables()));

router.get('/curso/progreso/:id', (req, res) => {
  req.params.id = claveSse(req.params.id);
  canal.ruta(req, res);
});

router.post('/curso/generar', seg.limitarGenerar, (req, res) => {
  const body = req.body || {};
  let params;
  try {
    const youtube = resolverOpcionesYoutube(body, body.modo === 'video' ? 'video' : 'audio');
    params = pipelineCurso.construirParams({ ...body, id: undefined }, youtube);
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (!presupuestoDisponible(res)) return;

  res.json({ id: params.id });
  pipelineCurso.ejecutar(params, canal.emisor(params.id)).catch(() => {});
});

router.post('/curso/reanudar/:id', seg.limitarGenerar, (req, res) => {
  const { id } = req.params;
  if (!pipelineCurso.esIdValido(id)) return res.status(400).json({ error: 'Id inválido.' });
  const estado = pipelineCurso.cargarEstado(id);
  if (!estado) return res.status(404).json({ error: 'No hay un estado reanudable para ese curso.' });

  let youtube;
  if (req.body && req.body.subirYoutube !== undefined) {
    try {
      youtube = resolverOpcionesYoutube(req.body, estado.params.modo === 'video' ? 'video' : 'audio');
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
  }

  let prep;
  try {
    prep = pipelineCurso.prepararReanudacion(id, { youtube, estado });
  } catch (e) {
    return res.status(e.codigo || 500).json({ error: e.message });
  }
  if (!presupuestoDisponible(res)) return;

  res.json({ id, etapaPendiente: prep.etapaPendiente });
  pipelineCurso.ejecutar(prep.params, nuevaSesionSse(id), { estado: prep.estado }).catch(() => {});
});

module.exports = router;
