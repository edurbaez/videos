const express = require('express');
const seg = require('../middleware/seguridad');
const { crearCanal } = require('../lib/sse');
const { resolverOpcionesYoutube, ErrorValidacion } = require('../lib/opcionesYoutube');
const { IDIOMAS_CURSO, IDIOMA_CURSO_DEFAULT, NIVELES, NIVEL_DEFAULT } = require('../utils/constantes');
const { planificar } = require('../services/guionLargo');
const { listarPerfilesLargo, cargarPerfilLargo, ID_PERFIL_DEFECTO } = require('../services/perfilesLargo');
const pipelineLargo = require('../pipelines/largo');
const { presupuestoDisponible } = require('../lib/entrega');

const { LIMITES } = pipelineLargo;
const router = express.Router();
const canal = crearCanal('largo');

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

router.get('/largo/config', (req, res) => res.json(LIMITES));

router.get('/largo/perfiles', (req, res) => res.json(listarPerfilesLargo()));

router.get('/largo/archivos', (req, res) => res.json(pipelineLargo.listarArchivos()));

router.get('/largo/progreso/:id', (req, res) => {
  req.params.id = claveSse(req.params.id);
  canal.ruta(req, res);
});

router.post('/largo/generar', seg.limitarGenerar, (req, res) => {
  const body = req.body || {};
  const nicho = body.nicho || ID_PERFIL_DEFECTO;
  let youtube;
  try {
    youtube = resolverOpcionesYoutube(body, pipelineLargo.normalizarModo(body.modo));
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }

  let params;
  try {
    // The web form historically fell back to German B1 for a missing/unknown language or level
    const legado = nicho === ID_PERFIL_DEFECTO ? {
      idioma: IDIOMAS_CURSO.includes(body.idioma) ? body.idioma : IDIOMA_CURSO_DEFAULT,
      nivel:  NIVELES.includes(body.nivel) ? body.nivel : NIVEL_DEFAULT,
    } : {};
    params = pipelineLargo.construirParams({
      nicho, tema: body.tema, idioma: body.idioma, nivel: body.nivel, minutos: body.minutos, formato: body.formato,
      genero: body.genero, tts: body.tts, segundosPorImagen: body.segundosPorImagen, apiImagen: body.apiImagen,
      modeloImagen: body.modeloImagen, palabras: body.palabras, modo: body.modo, youtube, ...legado,
    });
  } catch (e) {
    if (e instanceof ErrorValidacion) return res.status(400).json({ error: e.message });
    throw e;
  }
  if (!presupuestoDisponible(res)) return;

  const secciones = planificar(params.minutos, cargarPerfilLargo(params.nicho)).numSecciones;
  res.json({ id: params.id, minutos: params.minutos, secciones });
  pipelineLargo.ejecutar(params, canal.emisor(params.id)).catch(() => {});
});

router.post('/largo/reanudar/:id', seg.limitarGenerar, (req, res) => {
  const { id } = req.params;
  if (!pipelineLargo.esIdValido(id)) return res.status(400).json({ error: 'Id inválido.' });
  const estado = pipelineLargo.cargarEstado(id);
  if (!estado) return res.status(404).json({ error: 'No hay un estado reanudable para ese video.' });

  let youtube;
  if (req.body && req.body.subirYoutube !== undefined) {
    try {
      youtube = resolverOpcionesYoutube(req.body, estado.params.modo);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
  }

  const motivo = pipelineLargo.motivoNoReanudable(estado, { youtube });
  if (motivo) return res.status(409).json({ error: motivo });
  if (!presupuestoDisponible(res)) return;

  const etapaPendiente = pipelineLargo.etapaPendiente(estado, youtube ? { ...estado.params, youtube } : estado.params);
  const emit = nuevaSesionSse(id);
  res.json({ id, etapaPendiente });
  pipelineLargo.reanudar(id, emit, { youtube, estado }).catch(err => {
    if (err.codigo) emit('pipeline_error', { mensaje: err.message });
  });
});

module.exports = router;
