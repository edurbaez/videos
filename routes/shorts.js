const express = require('express');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const seg = require('../middleware/seguridad');
const { crearCanal } = require('../lib/sse');
const { resolverOpcionesYoutube } = require('../lib/opcionesYoutube');
const { DIR_REFERENCIAS } = require('../utils/archivos');
const { ts } = require('../utils/log');
const { leerHistorial } = require('../utils/historial');
const { listarNichos, cargarNicho } = require('../services/nichos');
const { obtenerGaleria } = require('../services/imagenes');
const { enviarATelegram } = require('../services/telegram');
const pipelineShort = require('../pipelines/short');
const { listarPlataformas } = require('../utils/plataformas');
const { presupuestoDisponible } = require('../lib/entrega');

const RAIZ = path.join(__dirname, '..');
const router = express.Router();
// 'error_pipeline' kept as alias for the current frontend (creacion_de_contenido.html)
const canal = crearCanal('shorts', { aliasError: ['error_pipeline'], log: true });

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

router.get('/progreso/:id', (req, res) => {
  req.params.id = claveSse(req.params.id);
  canal.ruta(req, res);
});

router.post('/continuar/:id', (req, res) => {
  const guion = typeof req.body.guion === 'string' ? req.body.guion.trim().slice(0, 5000) : null;
  if (!guion) return res.status(400).json({ error: 'El campo "guion" es obligatorio.' });
  if (!pipelineShort.confirmarGuion(req.params.id, guion)) {
    return res.status(404).json({ error: 'No hay pipeline en espera para este ID.' });
  }
  res.json({ ok: true });
});

router.post('/generar', seg.limitarGenerar, (req, res) => {
  const { nicho = 'motivacion', genero, api, subtitulos = false, tts, estilo, escenario, editarGuion = false } = req.body;

  const tema = seg.sanitizarTema(req.body.tema);
  if (!tema) return res.status(400).json({ error: 'El campo "tema" es obligatorio.' });

  let params;
  try {
    const quality = seg.validarQuality(req.body.quality);
    const refImagePath = seg.validarRefImagePath(req.body.refImagePath, DIR_REFERENCIAS);
    const youtube = resolverOpcionesYoutube(req.body);
    const nichoConfig = cargarNicho(nicho);
    params = pipelineShort.construirParams({
      id: uuidv4(), tema, nicho, nichoConfig, genero, api, tts, estilo, escenario,
      cantidad: req.body.cantidad, modelo: req.body.modelo,
      quality, subtitulos, editarGuion, refImagePath, youtube, plataformas: req.body.plataformas, visual: req.body.visual,
    });
  } catch (e) {
    return res.status(400).json({ error: e.message });
  }
  if (!presupuestoDisponible(res, pipelineShort.estimarCoste(params))) return;
  console.log(`\n[${ts()}] === NUEVA GENERACIÓN id=${params.id} nicho=${nicho} tema="${tema}" visual=${params.visual} imágenes=${params.visual === 'animado' ? 0 : params.cantidad} voz=${params.voz} tts=${params.tts} modelo=${params.modelo} estilo=${params.estilo} escenario=${params.escenario} plataformas=${params.plataformas.join(',')} ===`);

  res.json({ id: params.id });
  pipelineShort.ejecutar(params, canal.emisor(params.id)).catch(() => {});
});

router.get('/reanudables', (req, res) => res.json(pipelineShort.listarReanudables()));

router.post('/reanudar/:id', seg.limitarGenerar, (req, res) => {
  const { id } = req.params;
  if (!pipelineShort.esIdValido(id)) return res.status(400).json({ error: 'Id inválido.' });
  const estado = pipelineShort.cargarEstado(id);
  if (!estado) return res.status(404).json({ error: 'No hay un estado reanudable para ese video.' });

  let youtube;
  if (req.body && req.body.subirYoutube !== undefined) {
    try {
      youtube = resolverOpcionesYoutube(req.body);
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }
  }

  let prep;
  try {
    prep = pipelineShort.prepararReanudacion(id, { youtube, estado });
  } catch (e) {
    return res.status(e.codigo || 500).json({ error: e.message });
  }

  if (!presupuestoDisponible(res)) return;
  console.log(`[${ts()}] === REANUDAR SHORT id=${id} etapa=${prep.etapaPendiente} ===`);
  res.json({ id, etapaPendiente: prep.etapaPendiente });
  pipelineShort.ejecutar(prep.params, nuevaSesionSse(id), { estado: prep.estado }).catch(() => {});
});

router.get('/nichos', (req, res) => res.json(listarNichos()));
router.get('/plataformas', (req, res) => res.json(listarPlataformas()));
// Shorts only by default (the shorts page and /reenviar expect that shape); ?tipo=curso|largo|todos for the rest
router.get('/historial', (req, res) => {
  const tipo = ['short', 'curso', 'largo', 'todos'].includes(req.query.tipo) ? req.query.tipo : 'short';
  res.json(leerHistorial(tipo === 'todos' ? {} : { tipo }));
});
router.get('/galeria', (req, res) => res.json(obtenerGaleria()));

router.post('/reenviar/:id', seg.limitarGenerar, async (req, res) => {
  const { id } = req.params;
  const entrada = leerHistorial({ tipo: 'short' }).find(e => e.id === id);
  if (!entrada) return res.status(404).json({ error: 'Entrada no encontrada en el historial.' });

  try {
    console.log(`[${ts()}] Reenvío: enviando id=${id} a Telegram...`);
    await enviarATelegram(path.join(RAIZ, entrada.rutas.video.replace(/^\//, '')), entrada.caption);
    res.json({ ok: true });
  } catch (err) {
    console.error(`[${ts()}] Reenvío ERROR [${id}]:`, err.message);
    res.status(500).json({ error: err.message });
  }
});

module.exports = router;
