const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Paid services are replaced before the pipeline destructures them
const guionSrv = require('../services/guion');
const captionSrv = require('../services/caption');
const audioSrv = require('../services/audio');
const imagenesSrv = require('../services/imagenes');
const videoSrv = require('../services/video');
const subtitulosSrv = require('../services/subtitulos');
const telegramSrv = require('../services/telegram');
const yt = require('../services/youtube');
const historial = require('../utils/historial');
const archivos = require('../utils/archivos');
const qaSrv = require('../services/qaVideo');
const costes = require('../services/costes');
const os = require('os');

costes.configurarArchivoCostes(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'costes-short-')), 'costes.json'));
delete process.env.QA_VIDEO;
delete process.env.QA_VIDEO_ESTRICTO;
delete process.env.COSTES_MODO;
delete process.env.SCHEDULER_PLATAFORMAS;

const llamadas = {};
const fallos = { video: 0, telegram: 0, youtube: 0 };
const contar = nombre => { llamadas[nombre] = (llamadas[nombre] || 0) + 1; };
const reiniciar = () => {
  for (const k of Object.keys(llamadas)) delete llamadas[k];
  Object.keys(fallos).forEach(k => { fallos[k] = 0; });
};
let ultimoGuionAudio = null;
let ultimoCaptionTelegram = null;

guionSrv.generarGuion = async () => { contar('guion'); return { guion_final: 'Guion original.', guion_audio: 'Guion original audio.' }; };
captionSrv.generarCaption = async guion => { contar('caption'); return `caption de ${guion}`; };
let costeSimulado = null;
audioSrv.generarAudio = async (texto, ruta) => { contar('audio'); if (costeSimulado) costes.registrarCoste(costeSimulado); ultimoGuionAudio = texto; fs.writeFileSync(ruta, 'mp3'); };
subtitulosSrv.generarSubtitulos = async (rutaMp3, rutaSrt) => { contar('subtitulos'); fs.writeFileSync(rutaSrt, 'srt'); return rutaSrt; };
imagenesSrv.generarImagenes = async ({ cantidad, id, onErrorImagen }) => {
  contar('imagenes');
  const rutas = [];
  for (let n = 1; n <= cantidad; n++) {
    const ruta = archivos.rutaImagen(id, n);
    fs.writeFileSync(ruta, 'png');
    rutas.push(ruta);
  }
  onErrorImagen(2, 'cuota');
  return rutas;
};
let ultimasOpcionesVideo = null;
videoSrv.generarVideo = async (rutaMp3, rutasImg, rutaMp4, rutaSrt, opciones) => {
  contar('video');
  ultimasOpcionesVideo = opciones;
  if (fallos.video > 0) { fallos.video--; throw new Error('ffmpeg roto'); }
  rutasImg.forEach(r => assert.ok(fs.existsSync(r), r));
  fs.writeFileSync(rutaMp4, 'mp4');
};
telegramSrv.enviarATelegram = async (ruta, caption) => {
  contar('telegram');
  ultimoCaptionTelegram = caption;
  if (fallos.telegram > 0) { fallos.telegram--; throw new Error('telegram caído'); }
};
yt.generarMetadatosShorts = async () => ({ titulo: 'T', descripcion: 'D', tags: [] });
yt.subirVideo = async () => {
  contar('youtube');
  if (fallos.youtube > 0) { fallos.youtube--; throw new Error('cuota'); }
  return { url: 'https://youtu.be/xyz', videoId: 'xyz' };
};
let ultimaEntrada = null;
historial.guardarEntrada = e => { contar('historial'); ultimaEntrada = e; };
let resultadoQa = { ok: true, errores: [], avisos: [] };
let ultimoEsperadoQa = null;
let llamadasQa = 0;
qaSrv.verificarVideo = async (ruta, esperado) => { llamadasQa++; ultimoEsperadoQa = esperado; return resultadoQa; };
videoSrv.obtenerDuracionAudio = async () => 30;
const exportados = [];
videoSrv.exportarPlataforma = async (base, plataforma, salida) => { exportados.push(plataforma); fs.writeFileSync(salida, `mp4 ${plataforma}`); return salida; };
const captionsTelegram = [];
const enviarOriginal = telegramSrv.enviarATelegram;
telegramSrv.enviarATelegram = async (ruta, caption) => { captionsTelegram.push({ ruta, caption }); return enviarOriginal(ruta, caption); };

const pipeline = require('../pipelines/short');
const { cargarNicho } = require('../services/nichos');

archivos.crearCarpetas();
const nichoConfig = cargarNicho('motivacion');

function nuevoId(t) {
  const id = crypto.randomUUID();
  t.after(() => {
    const borrar = [
      path.join(path.dirname(archivos.rutaVideo(id)), `short-${id}-estado.json`),
      archivos.rutaAudio(id), archivos.rutaVideo(id), archivos.rutaSubtitulo(id),
      ...[1, 2, 3].map(n => archivos.rutaImagen(id, n)),
      ...['instagram_reels', 'tiktok', 'youtube_shorts'].map(pl => archivos.rutaVideoPlataforma(id, pl)),
    ];
    borrar.forEach(r => fs.rmSync(r, { force: true }));
  });
  return id;
}

const params = (id, extra = {}) => pipeline.construirParams({
  id, tema: 'Tema de prueba', nicho: 'motivacion', nichoConfig, cantidad: 3, api: 'openai', modelo: 'gpt-image-1-mini',
  youtube: { subirYoutube: false, canalYoutube: null, privacidadYoutube: 'private', publicarYoutubeEn: null },
  ...extra,
});
const conYoutube = { youtube: { subirYoutube: true, canalYoutube: 'c1', privacidadYoutube: 'private', publicarYoutubeEn: null } };

function grabador() {
  const eventos = [];
  const emit = (evento, datos) => eventos.push({ evento, datos });
  emit.nombres = () => eventos.map(e => e.evento);
  emit.de = nombre => eventos.find(e => e.evento === nombre)?.datos;
  return emit;
}

test('fresh run checkpoints every stage and finishes', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  const emit = grabador();
  const r = await pipeline.ejecutar(params(id, { subtitulos: true }), emit);
  assert.equal(r.video, archivos.urlVideo(id));
  const estado = pipeline.cargarEstado(id);
  assert.deepEqual([...estado.etapas].sort(), ['audio', 'caption', 'finalizado', 'guion', 'imagenes', 'subtitulos', 'telegram', 'video']);
  assert.deepEqual(estado.imagenes, { cantidad: 3, placeholders: [2] });
  assert.equal(estado.conSrt, true);
  assert.equal(estado.params.nichoConfig, undefined, 'niche prompts are not persisted');
  assert.equal(pipeline.etapaPendiente(estado), null);
  assert.equal(emit.nombres().at(-1), 'finalizado');
  assert.match(pipeline.motivoNoReanudable(estado), /finalizado/);
});

test('video failure: resume skips guion, caption, audio and images', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  const emit1 = grabador();
  await assert.rejects(pipeline.ejecutar(params(id), emit1), /ffmpeg roto/);
  assert.equal(emit1.nombres().at(-1), 'pipeline_error');
  const estado = pipeline.cargarEstado(id);
  assert.equal(estado.error.etapa, 'video');
  assert.equal(pipeline.etapaPendiente(estado), 'video');
  assert.ok(pipeline.listarReanudables().some(it => it.id === id && it.reanudable && it.etapaPendiente === 'video'));

  reiniciar();
  const emit2 = grabador();
  const r = await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { video: 1, telegram: 1, historial: 1 });
  for (const ev of ['guion_listo', 'caption_listo', 'audio_listo', 'subtitulos_listos', 'imagenes_listas', 'video_listo', 'telegram_listo', 'finalizado']) {
    assert.ok(emit2.nombres().includes(ev), ev);
  }
  assert.equal(r.caption, 'caption de Guion original.');
  assert.equal(emit2.de('imagenes_listas').rutas.length, 3);
  const final = pipeline.cargarEstado(id);
  assert.ok(final.etapas.includes('finalizado'));
  assert.ok(!final.error);
  assert.ok(!pipeline.listarReanudables().some(it => it.id === id));
});

test('a missing audio file redoes audio, subtitles and video only', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  await assert.rejects(pipeline.ejecutar(params(id), grabador()));
  fs.rmSync(archivos.rutaAudio(id));
  reiniciar();
  await pipeline.reanudar(id, grabador());
  assert.deepEqual(llamadas, { audio: 1, video: 1, telegram: 1, historial: 1 });
});

test('telegram already sent is never resent; a failed upload is retried alone', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.youtube = 1;
  const emit1 = grabador();
  const r1 = await pipeline.ejecutar(params(id, conYoutube), emit1);
  assert.ok(emit1.nombres().includes('youtube_error'));
  assert.equal(emit1.nombres().at(-1), 'finalizado');
  assert.equal(r1.etapaPendiente, 'youtube');
  const estado = pipeline.cargarEstado(id);
  assert.ok(estado.etapas.includes('telegram'));
  assert.ok(!estado.etapas.includes('finalizado'));
  assert.equal(pipeline.etapaPendiente(estado), 'youtube');
  assert.equal(pipeline.motivoNoReanudable(estado), null);

  reiniciar();
  const emit2 = grabador();
  const r2 = await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { youtube: 1 });
  assert.equal(emit2.de('telegram_listo').previo, true);
  assert.equal(r2.youtubeUrl, 'https://youtu.be/xyz');
  const final = pipeline.cargarEstado(id);
  assert.ok(final.etapas.includes('finalizado'));
  assert.match(pipeline.motivoNoReanudable(final), /finalizado/);
});

test('a redone video does not resend telegram nor reupload', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.telegram = 1;
  await pipeline.ejecutar(params(id, conYoutube), grabador());
  let estado = pipeline.cargarEstado(id);
  assert.equal(pipeline.etapaPendiente(estado), 'telegram');
  assert.equal(estado.error.etapa, 'telegram');
  assert.equal(estado.youtubeUrl, 'https://youtu.be/xyz');

  reiniciar();
  await pipeline.reanudar(id, grabador());
  assert.deepEqual(llamadas, { telegram: 1 });
  estado = pipeline.cargarEstado(id);
  assert.ok(estado.etapas.includes('finalizado'));

  // Video lost after publishing: redoing it must not publish again
  estado.etapas = estado.etapas.filter(e => e !== 'finalizado');
  fs.rmSync(archivos.rutaVideo(id));
  fs.writeFileSync(path.join(path.dirname(archivos.rutaVideo(id)), `short-${id}-estado.json`), JSON.stringify(estado));
  reiniciar();
  await pipeline.ejecutar(params(id, conYoutube), grabador(), { estado: pipeline.cargarEstado(id) });
  assert.deepEqual(llamadas, { video: 1 });
});

test('edited script: resume after confirmation does not pause again', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  const emit1 = grabador();
  const ejecucion = pipeline.ejecutar(params(id, { editarGuion: true }), emit1);
  while (!pipeline.idsEnPausa().has(id)) await new Promise(r => setImmediate(r));
  assert.equal(emit1.de('guion_listo').editable, true);
  assert.match(pipeline.motivoNoReanudable(pipeline.cargarEstado(id)), /cola o generándose/);
  assert.ok(pipeline.confirmarGuion(id, 'Guion editado.'));
  await assert.rejects(ejecucion, /ffmpeg roto/);
  assert.equal(ultimoGuionAudio, 'Guion editado.');
  const estado = pipeline.cargarEstado(id);
  assert.equal(estado.guion.texto, 'Guion editado.');
  assert.equal(estado.guion.confirmado, true);

  reiniciar();
  const emit2 = grabador();
  await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { video: 1, telegram: 1, historial: 1 });
  assert.equal(emit2.de('guion_listo').confirmado, true);
  assert.ok(emit2.nombres().includes('guion_confirmado'));
  assert.equal(ultimoCaptionTelegram, 'caption de Guion editado.');
});

test('cargarEstado rejects invalid ids and tampered states', async (t) => {
  assert.equal(pipeline.cargarEstado('../x'), null);
  assert.equal(pipeline.cargarEstado('..%2F..%2Fserver'), null);
  assert.equal(pipeline.cargarEstado('largo-' + crypto.randomUUID()), null);
  assert.equal(pipeline.esIdValido(crypto.randomUUID()), true);

  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  await assert.rejects(pipeline.ejecutar(params(id), grabador()));
  const ruta = path.join(path.dirname(archivos.rutaVideo(id)), `short-${id}-estado.json`);
  const estado = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
  estado.params.refImagen = '../../../server.js';
  estado.params.nicho = '../nichos';
  fs.writeFileSync(ruta, JSON.stringify(estado));
  assert.throws(() => pipeline.prepararReanudacion(id), err => err.codigo === 409);
  estado.id = crypto.randomUUID();
  fs.writeFileSync(ruta, JSON.stringify(estado));
  assert.equal(pipeline.cargarEstado(id), null, 'state of another id is ignored');
});

test('route POST /reanudar/:id validates id, existence and state; SSE gets a fresh stream', async (t) => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use(require('../routes/shorts'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = id => fetch(`${base}/reanudar/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

  assert.equal((await post('..%2F..%2Fx')).status, 400);
  assert.equal((await post('no-es-un-id')).status, 400);
  assert.equal((await post(crypto.randomUUID())).status, 404);

  reiniciar();
  const terminado = nuevoId(t);
  await pipeline.ejecutar(params(terminado), grabador());
  assert.equal((await post(terminado)).status, 409);

  fallos.video = 1;
  const id = nuevoId(t);
  await assert.rejects(pipeline.ejecutar(params(id), grabador()));
  const lista = await (await fetch(`${base}/reanudables`)).json();
  assert.ok(lista.some(it => it.id === id && it.etapaPendiente === 'video'));
  const r = await post(id);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { id, etapaPendiente: 'video' });
  assert.equal((await post(id)).status, 409, 'already queued/running');

  const sse = await fetch(`${base}/progreso/${id}`);
  const lector = sse.body.getReader();
  let texto = '';
  while (!/event: (finalizado|pipeline_error)/.test(texto)) {
    const { value, done } = await lector.read();
    if (done) break;
    texto += Buffer.from(value).toString();
  }
  await lector.cancel();
  assert.match(texto, /event: finalizado/);
  assert.doesNotMatch(texto, /pipeline_error/);
  assert.match(texto, /event: video_listo/);
});

// ─── Integration: QA gate, costs and platforms ──────────────────────────────

function conEnv(t, vars) {
  const previos = {};
  for (const [k, v] of Object.entries(vars)) { previos[k] = process.env[k]; process.env[k] = v; }
  t.after(() => {
    for (const [k, v] of Object.entries(previos)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
    resultadoQa = { ok: true, errores: [], avisos: [] };
  });
}

test('QA bloquear: errors stop telegram/youtube, drop the video stage and a resume re-renders', async (t) => {
  conEnv(t, { QA_VIDEO_ESTRICTO: 'true' });
  reiniciar();
  captionsTelegram.length = 0;
  resultadoQa = { ok: false, errores: ['Audio en silencio'], avisos: [] };
  const id = nuevoId(t);
  const emit1 = grabador();
  await assert.rejects(pipeline.ejecutar(params(id, conYoutube), emit1), err => err.code === 'QA_VIDEO' && /QA del video/.test(err.message));
  assert.equal(llamadas.telegram, undefined);
  assert.equal(llamadas.youtube, undefined);
  assert.deepEqual(emit1.de('qa_resultado'), { ok: false, modo: 'bloquear', errores: ['Audio en silencio'], avisos: [] });
  assert.equal(emit1.nombres().at(-1), 'pipeline_error');
  const estado = pipeline.cargarEstado(id);
  assert.ok(!estado.etapas.includes('video'));
  assert.equal(estado.qa.ok, false);
  assert.equal(pipeline.etapaPendiente(estado), 'video');

  resultadoQa = { ok: true, errores: [], avisos: [] };
  reiniciar();
  const emit2 = grabador();
  await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { video: 1, telegram: 1, youtube: 1, historial: 1 });
  assert.equal(emit2.de('qa_resultado').ok, true);
  assert.equal(pipeline.cargarEstado(id).qa.ok, true);
});

test('QA avisar: delivers with the findings in the Telegram message, SSE, checkpoint and history', async (t) => {
  conEnv(t, { QA_VIDEO_ESTRICTO: 'false' });
  reiniciar();
  captionsTelegram.length = 0;
  resultadoQa = { ok: false, errores: ['Duración 10 s no coincide'], avisos: ['Audio muy bajo'] };
  const id = nuevoId(t);
  const emit = grabador();
  const r = await pipeline.ejecutar(params(id, { subtitulos: true }), emit);
  assert.equal(llamadas.telegram, 1);
  assert.match(captionsTelegram[0].caption, /^caption de Guion original\.\n\n⚠️ QA del video:\n• Duración 10 s no coincide\n• Audio muy bajo$/);
  assert.equal(emit.de('qa_resultado').modo, 'avisar');
  assert.deepEqual(r.qa.avisos, ['Audio muy bajo']);
  assert.deepEqual(ultimaEntrada.qa.errores, ['Duración 10 s no coincide']);
  assert.equal(pipeline.cargarEstado(id).qa.modo, 'avisar');
  assert.deepEqual({ ancho: ultimoEsperadoQa.ancho, alto: ultimoEsperadoQa.alto, duracionAudio: ultimoEsperadoQa.duracionAudio },
    { ancho: 1080, alto: 1920, duracionAudio: 30 });
  assert.equal(ultimoEsperadoQa.rutaSubtitulos, archivos.rutaSubtitulo(id));
});

test('QA off skips the check entirely', async (t) => {
  conEnv(t, { QA_VIDEO: 'false' });
  reiniciar();
  const antes = llamadasQa;
  const emit = grabador();
  const r = await pipeline.ejecutar(params(nuevoId(t)), emit);
  assert.equal(llamadasQa, antes);
  assert.ok(!emit.nombres().includes('qa_resultado'));
  assert.equal(r.qa, undefined);
});

test('costs: SSE costes, costeUsd in result, history and checkpoint; cap blocks before any work', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  const emit = grabador();
  // Recorded from inside a service: the cost context must survive the queue and the parallel stages
  costeSimulado = { servicio: 'tts', modelo: 'tts-1', unidades: { caracteres: 1000 } };
  t.after(() => { costeSimulado = null; });
  const r = await pipeline.ejecutar(params(id), emit);
  costeSimulado = null;
  const { totalUsd, porServicio } = emit.de('costes');
  assert.ok(totalUsd > 0);
  assert.deepEqual(Object.keys(porServicio), ['tts']);
  assert.ok(emit.nombres().indexOf('costes') < emit.nombres().indexOf('finalizado'));
  assert.equal(r.costeUsd, totalUsd);
  assert.equal(ultimaEntrada.costeUsd, totalUsd);
  assert.equal(pipeline.cargarEstado(id).costeUsd, totalUsd);
  assert.equal(costes.costesActuales(), null, 'no context leaks outside the job');

  conEnv(t, { COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '1000', COSTES_TOPE_TRABAJO_USD: '0.0001' });
  reiniciar();
  const bloqueado = nuevoId(t);
  const emit2 = grabador();
  await assert.rejects(pipeline.ejecutar(params(bloqueado), emit2), err => err.code === 'PRESUPUESTO');
  assert.deepEqual(llamadas, {});
  assert.equal(emit2.nombres().at(-1), 'pipeline_error');
  assert.equal(emit2.de('pipeline_error').codigo, 'PRESUPUESTO');
  assert.equal(pipeline.cargarEstado(bloqueado), null, 'no checkpoint left behind');
});

test('costs: usage recorded inside the run accumulates over resumes', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  await assert.rejects(pipeline.ejecutar(params(id), grabador()));
  assert.equal(pipeline.cargarEstado(id).costeUsd, 0);
  const estado = pipeline.cargarEstado(id);
  estado.costeUsd = 0.25;
  estado.costesPorServicio = { chat: 0.25 };
  fs.writeFileSync(path.join(path.dirname(archivos.rutaVideo(id)), `short-${id}-estado.json`), JSON.stringify(estado));
  reiniciar();
  const emit = grabador();
  const r = await pipeline.reanudar(id, emit);
  assert.equal(r.costeUsd, 0.25);
  assert.deepEqual(emit.de('costes').porServicio, { chat: 0.25 });
});

test('platforms: extra exports next to the video, sent to Telegram, in result/history/checkpoint', async (t) => {
  reiniciar();
  captionsTelegram.length = 0;
  exportados.length = 0;
  const id = nuevoId(t);
  const emit = grabador();
  const r = await pipeline.ejecutar(params(id, { plataformas: ['youtube_shorts', 'tiktok', 'instagram_reels'], ...conYoutube }), emit);
  assert.deepEqual(exportados, ['tiktok', 'instagram_reels']);
  assert.deepEqual(r.plataformas, {
    youtube_shorts: archivos.urlVideo(id),
    tiktok: archivos.urlVideoPlataforma(id, 'tiktok'),
    instagram_reels: archivos.urlVideoPlataforma(id, 'instagram_reels'),
  });
  assert.deepEqual(ultimaEntrada.rutas.plataformas, r.plataformas);
  assert.deepEqual(captionsTelegram.map(c => path.basename(c.ruta)), [
    path.basename(archivos.rutaVideo(id)), `video-${id}-tiktok.mp4`, `video-${id}-instagram_reels.mp4`,
  ]);
  assert.equal(llamadas.telegram, 3);
  const estado = pipeline.cargarEstado(id);
  assert.ok(estado.etapas.includes('plataformas'));
  assert.deepEqual(estado.params.plataformas, ['youtube_shorts', 'tiktok', 'instagram_reels']);

  // Lost export after the video: only the export is redone, nothing is published again
  estado.etapas = estado.etapas.filter(e => e !== 'finalizado');
  fs.rmSync(archivos.rutaVideoPlataforma(id, 'tiktok'));
  fs.writeFileSync(path.join(path.dirname(archivos.rutaVideo(id)), `short-${id}-estado.json`), JSON.stringify(estado));
  reiniciar();
  exportados.length = 0;
  await pipeline.ejecutar(pipeline.prepararReanudacion(id, { estado: pipeline.cargarEstado(id) }).params, grabador(), { estado: pipeline.cargarEstado(id) });
  assert.deepEqual(exportados, ['tiktok', 'instagram_reels']);
  assert.deepEqual(llamadas, {});
});

test('platforms: a non-default main platform renders with its profile; YouTube gets the Shorts export', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  let rutaSubida = null;
  const subir = yt.subirVideo;
  yt.subirVideo = async (o) => { rutaSubida = o.rutaVideo; return subir(o); };
  t.after(() => { yt.subirVideo = subir; });
  await pipeline.ejecutar(params(id, { plataformas: ['tiktok', 'youtube_shorts'], ...conYoutube }), grabador());
  assert.deepEqual(ultimasOpcionesVideo, { plataforma: 'tiktok' });
  assert.equal(rutaSubida, archivos.rutaVideoPlataforma(id, 'youtube_shorts'));
  assert.equal(ultimoEsperadoQa.duracionMax, 600);
});

test('construirParams validates platforms (400) and defaults to youtube_shorts', () => {
  assert.deepEqual(params(crypto.randomUUID()).plataformas, ['youtube_shorts']);
  assert.throws(() => params(crypto.randomUUID(), { plataformas: ['myspace'] }), err => err.status === 400);
  assert.throws(() => params(crypto.randomUUID(), { plataformas: 'tiktok,reels' }), err => err.status === 400);
});

test('a scheduled short finished through a resume notifies alFinalizar with its idea', async (t) => {
  const vistos = [];
  const quitar = pipeline.alFinalizar((r, info) => vistos.push(info));
  t.after(quitar);
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  await assert.rejects(pipeline.ejecutar(params(id, { ideaScheduler: { clave: 'abcdef0123456789', nicho: 'historia' } }), grabador()));
  assert.equal(vistos.length, 0);
  assert.deepEqual(pipeline.cargarEstado(id).params.ideaScheduler, { clave: 'abcdef0123456789', nicho: 'historia' });
  await pipeline.reanudar(id, grabador());
  assert.equal(vistos.length, 1);
  assert.equal(vistos[0].reanudado, true);
  assert.deepEqual(vistos[0].params.ideaScheduler, { clave: 'abcdef0123456789', nicho: 'historia' });
  assert.equal(params(crypto.randomUUID(), { ideaScheduler: { clave: '../x', nicho: 'historia' } }).ideaScheduler, null);
});

test('route POST /generar: invalid platforms → 400, budget cap → 402; GET /plataformas lists profiles', async (t) => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use(require('../routes/shorts'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const generar = body => fetch(`${base}/generar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

  const mal = await generar({ tema: 'x', plataformas: ['snapchat'] });
  assert.equal(mal.status, 400);
  assert.match((await mal.json()).error, /Plataforma no válida/);
  assert.equal((await generar({ tema: 'x', plataformas: { a: 1 } })).status, 400);

  conEnv(t, { COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '1000', COSTES_TOPE_TRABAJO_USD: '0.0001' });
  reiniciar();
  const caro = await generar({ tema: 'x', plataformas: ['tiktok'] });
  assert.equal(caro.status, 402);
  assert.equal((await caro.json()).codigo, 'PRESUPUESTO');
  assert.deepEqual(llamadas, {});

  const lista = await (await fetch(`${base}/plataformas`)).json();
  assert.deepEqual(lista.map(p => p.id), ['youtube_shorts', 'instagram_reels', 'tiktok']);
});
