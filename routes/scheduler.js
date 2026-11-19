const express = require('express');
const seg = require('../middleware/seguridad');
const scheduler = require('../scheduler');

const router = express.Router();

router.get('/scheduler/estado', (req, res) => res.json(scheduler.estado()));

// Manual trigger: only when the scheduler is enabled; the run continues in the background.
// Body { tarea?: '<id>' } — without it, the default (first) task runs.
router.post('/scheduler/ejecutar', seg.limitarGenerar, (req, res) => {
  const { habilitado } = scheduler.estado();
  if (!habilitado) return res.status(409).json({ error: 'Scheduler desactivado (SCHEDULER_ENABLED != true).' });

  const pedida = req.body?.tarea;
  if (pedida !== undefined && typeof pedida !== 'string') return res.status(400).json({ error: '"tarea" debe ser un id de tarea.' });
  const tareas = scheduler.listarTareas();
  const tarea = pedida ? tareas.find(t => t.id === pedida) : tareas[0];
  if (!tarea) {
    return res.status(pedida ? 400 : 409).json({ error: pedida ? 'Tarea no encontrada.' : 'No hay tareas configuradas.' });
  }
  if (scheduler.tareaEnCurso(tarea.id)) return res.status(409).json({ error: `La tarea "${tarea.id}" ya tiene una ejecución en curso.` });

  scheduler.ejecutarTarea(tarea, 'manual').catch(() => {});
  res.status(202).json({ ok: true, tarea: tarea.id, mensaje: 'Ejecución iniciada. Consulta GET /scheduler/estado.' });
});

module.exports = router;
