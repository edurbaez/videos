// The pipeline must never write to the real memory of scripts
process.env.MEMORIA_GUIONES_ARCHIVO = require('path').join(require('os').tmpdir(), `memoria-guiones-test-${process.pid}.json`);
process.on('exit', () => require('fs').rmSync(process.env.MEMORIA_GUIONES_ARCHIVO, { force: true }));
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Paid services are replaced before the pipeline destructures them
const guionLargo = require('../services/guionLargo');
const audioLargo = require('../services/audioLargo');
const escenasLargo = require('../services/escenasLargo');
const video = require('../services/video');
const videoRemotion = require('../services/videoRemotion');
const yt = require('../services/youtube');
const historial = require('../utils/historial');
const { DIR_LARGO } = require('../utils/archivos');

const llamadas = {};
const contar = nombre => { llamadas[nombre] = (llamadas[nombre] || 0) + 1; };
const reiniciar = () => { for (const k of Object.keys(llamadas)) delete llamadas[k]; fallos.render = 0; fallos.youtube = 0; fallos.modelo = 0; };
const fallos = { render: 0, youtube: 0, modelo: 0 };
let escenasPedidas = [];
let imagenPedida = null;

guionLargo.generarGuionLargo = async (opciones, onSeccion) => {
  contar('guion');
  const secciones = [
    { titulo: 'S1', texto: 'Hola. Mundo.', palabras: 2, visual: null, ejemplos: [] },
    { titulo: 'S2', texto: 'Adiós. Amigo.', palabras: 2, visual: { puntosClave: ['x'], ejemplos: [], tabla: null, quiz: null }, ejemplos: [] },
  ];
  await onSeccion({ tipo: 'esquema', esquema: { titulo: 'Lección', secciones } });
  for (let i = 0; i < secciones.length; i++) await onSeccion({ tipo: 'seccion', indice: i, total: 2, seccion: secciones[i] });
  return { titulo: 'Lección', secciones, palabrasTotales: 4, palabrasObjetivo: 10 };
};
audioLargo.generarAudioLargo = async (secciones, rutaDestino, { dirTrabajo }, onProgreso) => {
  contar('audio');
  fs.mkdirSync(dirTrabajo, { recursive: true });
  fs.writeFileSync(rutaDestino, 'mp3');
  onProgreso(1, 1);
  const segmentos = [];
  for (let i = 0; i < 6; i++) segmentos.push({ seccion: i < 3 ? 0 : 1, voz: null, texto: `Frase ${i}.`, inicio: i * 10, fin: i * 10 + 10, palabras: [] });
  return { duracionTotal: 60, capitulos: [{ titulo: 'S1', inicio: 0 }, { titulo: 'S2', inicio: 30 }], segmentos };
};
escenasLargo.dirigirArte = async (escenas) => {
  contar('arte');
  escenas.forEach(e => { e.prompt = `prompt ${e.n}`; e.textoPantalla = `texto ${e.n}`; });
  return { estilo: 'flat', personajes: '' };
};
escenasLargo.generarImagenesEscenas = async (escenas, guia, { dir, apiImagen, modeloImagen }, onProgreso) => {
  contar('imagenes');
  imagenPedida = { apiImagen, modeloImagen };
  if (fallos.modelo > 0) { fallos.modelo--; throw Object.assign(new Error('modelo retirado'), { code: 'MODELO_IMAGEN' }); }
  escenasPedidas = escenas.map(e => e.n);
  fs.mkdirSync(dir, { recursive: true });
  escenas.forEach((e, i) => {
    e.imagen = path.join(dir, `escena-${String(e.n).padStart(3, '0')}.png`);
    fs.writeFileSync(e.imagen, 'png');
    onProgreso(i + 1, escenas.length);
  });
};
video.generarVideoEscenas = async (rutaMp3, escenas, rutaMp4) => {
  contar('video');
  if (fallos.render > 0) { fallos.render--; throw new Error('ffmpeg roto'); }
  escenas.forEach(e => assert.ok(fs.existsSync(e.imagen), e.imagen));
  fs.writeFileSync(rutaMp4, 'mp4');
};
videoRemotion.modoRender = () => 'ffmpeg';
yt.generarMetadatosYoutube = async () => ({ titulo: 'T <x>', descripcion: 'D', tags: [] });
yt.subirVideo = async () => {
  contar('youtube');
  if (fallos.youtube > 0) { fallos.youtube--; throw new Error('cuota'); }
  return { url: 'https://youtu.be/abc' };
};
let ultimaEntrada = null;
historial.guardarEntrada = e => { contar('historial'); ultimaEntrada = e; };
const qaSrv = require('../services/qaVideo');
const costes = require('../services/costes');
costes.configurarArchivoCostes(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'costes-largo-')), 'costes.json'));
delete process.env.QA_VIDEO;
delete process.env.QA_VIDEO_ESTRICTO;
delete process.env.COSTES_MODO;
let resultadoQa = { ok: true, errores: [], avisos: [] };
let ultimoEsperadoQa = null;
qaSrv.verificarVideo = async (ruta, esperado) => { ultimoEsperadoQa = esperado; return resultadoQa; };

const pipeline = require('../pipelines/largo');

fs.mkdirSync(DIR_LARGO, { recursive: true });

function nuevoId(t) {
  const id = 'largo-' + crypto.randomUUID();
  t.after(() => {
    for (const f of fs.readdirSync(DIR_LARGO)) {
      if (f.startsWith(id)) fs.rmSync(path.join(DIR_LARGO, f), { recursive: true, force: true });
    }
  });
  return id;
}

const params = (id, extra = {}) => ({
  id, tema: 'Tema', idioma: 'de', nivel: 'B1', formato: 'monologo', genero: 'masculino', tts: 'google', modo: 'video',
  palabras: '', minutos: 3, segundosPorImagen: 10, apiImagen: 'openai', modeloImagen: 'gpt-image-1-mini',
  youtube: { subirYoutube: false, canalYoutube: null, privacidadYoutube: 'private', publicarYoutubeEn: null },
  ...extra,
});

function grabador() {
  const eventos = [];
  const emit = (evento, datos) => eventos.push({ evento, datos });
  emit.nombres = () => eventos.map(e => e.evento);
  emit.de = nombre => eventos.find(e => e.evento === nombre)?.datos;
  return emit;
}

test('fresh run writes a checkpoint after each stage and finishes', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  const emit = grabador();
  const meta = await pipeline.ejecutarSinCola(params(id), emit);

  assert.ok(meta.video && meta.mp3 && meta.png);
  const estado = pipeline.cargarEstado(id);
  assert.deepEqual(estado.etapas, ['guion', 'audio', 'escenas', 'imagenes', 'video', 'finalizado']);
  assert.equal(estado.guion.secciones[1].visual.puntosClave[0], 'x');
  assert.equal(estado.segmentos.length, 6);
  assert.equal(estado.duracionAudio, 60);
  assert.equal(estado.guia.estilo, 'flat');
  assert.equal(estado.escenas.length, 6);
  assert.ok(estado.escenas.every(e => /^escena-\d{3}\.png$/.test(e.imagen)), 'only file names are persisted');
  assert.equal(estado.historialGuardado, true);
  assert.equal(pipeline.etapaPendiente(estado), null);
  assert.equal(emit.nombres().at(-1), 'finalizado');
  assert.ok(fs.existsSync(path.join(DIR_LARGO, `${id}.json`)));
});

test('failed upload leaves youtube pending; resuming only retries the upload', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.youtube = 1;
  const p = params(id, { youtube: { subirYoutube: true, canalYoutube: 'c1', privacidadYoutube: 'private', publicarYoutubeEn: null } });
  const emit1 = grabador();
  await pipeline.ejecutarSinCola(p, emit1);
  assert.ok(emit1.nombres().includes('youtube_error'));
  assert.equal(emit1.nombres().at(-1), 'finalizado');

  const estado = pipeline.cargarEstado(id);
  assert.equal(pipeline.etapaPendiente(estado), 'youtube');
  assert.equal(estado.error.etapa, 'youtube');
  assert.equal(pipeline.motivoNoReanudable(estado), null);
  assert.ok(pipeline.listarArchivos().some(it => it.id === id && it.reanudable && it.etapaPendiente === 'youtube'));

  reiniciar();
  const emit2 = grabador();
  const meta = await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { youtube: 1 });
  assert.equal(meta.youtubeUrl, 'https://youtu.be/abc');
  for (const ev of ['guion_listo', 'audio_listo', 'escenas_listas', 'imagen_lista', 'video_listo', 'youtube_listo', 'finalizado']) {
    assert.ok(emit2.nombres().includes(ev), ev);
  }
  assert.equal(emit2.de('audio_listo').duracion, 60);
  const final = pipeline.cargarEstado(id);
  assert.ok(final.etapas.includes('finalizado'));
  assert.equal(final.youtubeUrl, 'https://youtu.be/abc');
  assert.ok(!pipeline.listarArchivos().some(it => it.id === id && it.reanudable));
  assert.match(pipeline.motivoNoReanudable(final), /finalizado/);
});

test('a missing image model aborts with its reason; resuming migrates the retired model and keeps script and audio', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.modelo = 1;
  const emit = grabador();
  await assert.rejects(pipeline.ejecutarSinCola(params(id), emit), { code: 'MODELO_IMAGEN' });
  assert.deepEqual(emit.de('pipeline_error'), { mensaje: 'modelo retirado', codigo: 'MODELO_IMAGEN' });
  assert.equal(pipeline.cargarEstado(id).params.modeloImagen, 'gpt-image-1-mini');

  reiniciar();
  await pipeline.reanudar(id, grabador());
  assert.deepEqual(imagenPedida, { apiImagen: 'google', modeloImagen: 'gemini-2.5-flash-image' });
  assert.equal(llamadas.guion, undefined);
  assert.equal(llamadas.audio, undefined);
  assert.equal(pipeline.cargarEstado(id).params.apiImagen, 'google');
});

test('a missing image model aborts even when some images were already on disk', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.modelo = 2;
  await assert.rejects(pipeline.ejecutarSinCola(params(id), grabador()));
  const dir = path.join(DIR_LARGO, `${id}-img`);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'escena-001.png'), 'png');
  await assert.rejects(pipeline.reanudar(id, grabador()), { code: 'MODELO_IMAGEN' });
  assert.equal(llamadas.video, undefined);
});

test('a missing file redoes its stage and every later one, but not the script', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  await pipeline.ejecutarSinCola(params(id), grabador());
  fs.rmSync(path.join(DIR_LARGO, `${id}.mp3`));
  fs.rmSync(path.join(DIR_LARGO, `${id}.txt`));
  const estado = pipeline.cargarEstado(id);
  estado.etapas = estado.etapas.filter(e => e !== 'finalizado');
  fs.writeFileSync(path.join(DIR_LARGO, `${id}-estado.json`), JSON.stringify(estado));

  reiniciar();
  await pipeline.reanudar(id, grabador());
  assert.deepEqual(llamadas, { audio: 1, arte: 1, imagenes: 1, video: 1 });
  assert.equal(escenasPedidas.length, 6, 'new art direction discards previous images');
  assert.ok(fs.existsSync(path.join(DIR_LARGO, `${id}.txt`)), 'script file rewritten from the checkpoint');
});

test('render failure keeps images; resuming skips existing scene images and re-renders', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.render = 1;
  const emit1 = grabador();
  await assert.rejects(pipeline.ejecutarSinCola(params(id), emit1), /ffmpeg roto/);
  assert.equal(emit1.nombres().at(-1), 'pipeline_error');
  let estado = pipeline.cargarEstado(id);
  assert.deepEqual(estado.etapas, ['guion', 'audio', 'escenas', 'imagenes']);
  assert.equal(estado.error.etapa, 'video');

  // Simulate a crash in the middle of the images stage: only some images reached the disk
  estado.etapas = ['guion', 'audio', 'escenas'];
  fs.writeFileSync(path.join(DIR_LARGO, `${id}-estado.json`), JSON.stringify(estado));
  for (const n of [2, 5]) fs.rmSync(path.join(DIR_LARGO, `${id}-img`, `escena-00${n}.png`));

  reiniciar();
  const emit2 = grabador();
  await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { imagenes: 1, video: 1, historial: 1 });
  assert.deepEqual(escenasPedidas, [2, 5]);
  const progreso = emit2.nombres().filter(e => e === 'imagenes_progreso').length;
  assert.equal(progreso, 2);
  assert.deepEqual(emit2.de('imagenes_progreso'), { hechos: 5, total: 6 });
  estado = pipeline.cargarEstado(id);
  assert.ok(estado.etapas.includes('finalizado'));
  assert.ok(!estado.error);
});

test('cargarEstado rejects invalid ids and tampered image names', async (t) => {
  assert.equal(pipeline.cargarEstado('../x'), null);
  assert.equal(pipeline.cargarEstado('largo-123'), null);
  reiniciar();
  const id = nuevoId(t);
  await pipeline.ejecutarSinCola(params(id), grabador());
  const estado = pipeline.cargarEstado(id);
  estado.etapas = estado.etapas.filter(e => e !== 'finalizado' && e !== 'video');
  estado.escenas[0].imagen = '../../../server.js';
  fs.writeFileSync(path.join(DIR_LARGO, `${id}-estado.json`), JSON.stringify(estado));
  reiniciar();
  await pipeline.reanudar(id, grabador());
  // The tampered name is ignored: its stage is redone from the scene's own file on disk
  assert.equal(llamadas.imagenes, undefined);
  assert.equal(pipeline.cargarEstado(id).escenas[0].imagen, 'escena-001.png');
});

test('route POST /largo/reanudar/:id validates id, existence and state', async (t) => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use(require('../routes/largo'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = (id, body = {}) => fetch(`${base}/largo/reanudar/${id}`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });

  assert.equal((await post('largo-..%2F..%2Fx')).status, 400);
  assert.equal((await post('no-es-un-id')).status, 400);
  assert.equal((await post('largo-' + crypto.randomUUID())).status, 404);

  reiniciar();
  const id = nuevoId(t);
  await pipeline.ejecutarSinCola(params(id), grabador());
  const fin = await post(id);
  assert.equal(fin.status, 409);

  fallos.render = 1;
  const id2 = nuevoId(t);
  await assert.rejects(pipeline.ejecutarSinCola(params(id2), grabador()));
  const r = await post(id2);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { id: id2, etapaPendiente: 'video' });
  // Already queued/running
  assert.equal((await post(id2)).status, 409);

  // The SSE stream of the resumed job ends with 'finalizado' (fresh buffer, not the old 'pipeline_error')
  const sse = await fetch(`${base}/largo/progreso/${id2}`);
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

test('retencion deletes a job all together or not at all', (t) => {
  const { limpiarOutput } = require('../services/retencion');
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ret-largo-'));
  t.after(() => fs.rmSync(base, { recursive: true, force: true }));
  const dir = path.join(base, 'largo');
  fs.mkdirSync(dir);
  const ahora = Date.now();
  const viejo = new Date(ahora - 40 * 864e5);
  const crear = (nombre, fecha) => {
    const ruta = path.join(dir, nombre);
    fs.writeFileSync(ruta, 'x');
    fs.utimesSync(ruta, fecha, fecha);
    return ruta;
  };
  const a = 'largo-' + crypto.randomUUID();
  const b = 'largo-' + crypto.randomUUID();
  const viejosA = [crear(`${a}.mp3`, viejo), crear(`${a}.txt`, viejo)];
  const estadoA = crear(`${a}-estado.json`, new Date(ahora)); // recently checkpointed: keep the whole job
  const viejosB = [crear(`${b}.mp4`, viejo), crear(`${b}-estado.json`, viejo)];

  const r = limpiarOutput({ base, dias: 30, ahora });
  assert.equal(r.borrados, 2);
  for (const p of [...viejosA, estadoA]) assert.ok(fs.existsSync(p), p);
  for (const p of viejosB) assert.equal(fs.existsSync(p), false, p);
});

test('QA bloquear: no upload, video dropped from the checkpoint; resume re-renders and uploads', async (t) => {
  process.env.QA_VIDEO_ESTRICTO = 'true';
  t.after(() => { delete process.env.QA_VIDEO_ESTRICTO; resultadoQa = { ok: true, errores: [], avisos: [] }; });
  reiniciar();
  const id = nuevoId(t);
  resultadoQa = { ok: false, errores: ['Resolución 1280x720, se esperaba 1920x1080'], avisos: [] };
  const p = params(id, { youtube: { subirYoutube: true, canalYoutube: 'c1', privacidadYoutube: 'private', publicarYoutubeEn: null } });
  const emit1 = grabador();
  await assert.rejects(pipeline.ejecutar(p, emit1), err => err.code === 'QA_VIDEO');
  assert.equal(llamadas.youtube, undefined);
  assert.deepEqual({ ancho: ultimoEsperadoQa.ancho, alto: ultimoEsperadoQa.alto, duracionAudio: ultimoEsperadoQa.duracionAudio },
    { ancho: 1920, alto: 1080, duracionAudio: 60 });
  const estado = pipeline.cargarEstado(id);
  assert.deepEqual(estado.etapas, ['guion', 'audio', 'escenas', 'imagenes']);
  assert.equal(estado.qa.ok, false);
  assert.equal(estado.error.etapa, 'video');

  resultadoQa = { ok: true, errores: [], avisos: [] };
  reiniciar();
  const emit2 = grabador();
  const meta = await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { video: 1, youtube: 1, historial: 1 });
  assert.equal(meta.qa.ok, true);
  assert.equal(meta.costeUsd, 0);
  assert.equal(ultimaEntrada.costeUsd, 0);
  assert.equal(pipeline.cargarEstado(id).costeUsd, 0);
  assert.deepEqual(emit2.de('costes'), { totalUsd: 0, porServicio: {} });
});
