const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

// Paid services are replaced before the pipeline destructures them
const guionLargo = require('../services/guionLargo');
const audioLargo = require('../services/audioLargo');
const escenasLargo = require('../services/escenasLargo');
const video = require('../services/video');
const yt = require('../services/youtube');
const historial = require('../utils/historial');
const { DIR_CURSO } = require('../utils/archivos');

const llamadas = {};
const fallos = { humanizar: 0, video: 0, youtube: 0 };
const contar = nombre => { llamadas[nombre] = (llamadas[nombre] || 0) + 1; };
const reiniciar = () => {
  for (const k of Object.keys(llamadas)) delete llamadas[k];
  Object.keys(fallos).forEach(k => { fallos[k] = 0; });
};
let escenasPedidas = [];

// The humanization prompt embeds the draft; the draft prompt does not
guionLargo.chat = async prompt => {
  contar('chat');
  if (!prompt.includes('Hallo Welt')) return 'Hallo Welt. Wie geht es?';
  if (fallos.humanizar > 0) { fallos.humanizar--; throw new Error('openai caído'); }
  return 'Hallo Welt. Wie geht es dir?';
};
audioLargo.generarAudioLargo = async (secciones, rutaDestino) => {
  contar('audio');
  fs.writeFileSync(rutaDestino, 'mp3');
  const segmentos = [0, 1, 2, 3].map(i => ({ seccion: 0, voz: null, texto: `Satz ${i}.`, inicio: i * 10, fin: i * 10 + 10, palabras: [] }));
  return { duracionTotal: 40, capitulos: [], segmentos };
};
escenasLargo.dirigirArte = async escenas => {
  contar('arte');
  escenas.forEach(e => { e.prompt = `prompt ${e.n}`; e.textoPantalla = `texto ${e.n}`; });
  return { estilo: 'flat', personajes: '' };
};
escenasLargo.generarImagenesEscenas = async (escenas, guia, { dir }, onProgreso) => {
  contar('imagenes');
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
  if (fallos.video > 0) { fallos.video--; throw new Error('ffmpeg roto'); }
  escenas.forEach(e => assert.ok(fs.existsSync(e.imagen), e.imagen));
  fs.writeFileSync(rutaMp4, 'mp4');
};
yt.generarMetadatosYoutube = async () => ({ titulo: 'T', descripcion: 'D', tags: [] });
yt.subirVideo = async () => {
  contar('youtube');
  if (fallos.youtube > 0) { fallos.youtube--; throw new Error('cuota'); }
  return { url: 'https://youtu.be/curso', videoId: 'curso' };
};
let ultimaEntrada = null;
historial.guardarEntrada = e => { contar('historial'); ultimaEntrada = e; };
const qaSrv = require('../services/qaVideo');
const costes = require('../services/costes');
costes.configurarArchivoCostes(path.join(fs.mkdtempSync(path.join(require('os').tmpdir(), 'costes-curso-')), 'costes.json'));
delete process.env.QA_VIDEO;
delete process.env.QA_VIDEO_ESTRICTO;
delete process.env.COSTES_MODO;
let resultadoQa = { ok: true, errores: [], avisos: [] };
let ultimoEsperadoQa = null;
qaSrv.verificarVideo = async (ruta, esperado) => { ultimoEsperadoQa = esperado; return resultadoQa; };

const pipeline = require('../pipelines/curso');

fs.mkdirSync(DIR_CURSO, { recursive: true });

const numerosDe = new Map(); // id -> sequence numbers used

function nuevoId(t) {
  const id = 'curso-' + crypto.randomUUID();
  t.after(() => {
    const nums = new Set(numerosDe.get(id) || []);
    const actual = pipeline.cargarEstado(id)?.numero;
    if (actual) nums.add(actual);
    for (const n of nums) {
      for (const f of [`audio${n}.txt`, `audio${n}.mp3`, `video${n}.mp4`, `video${n}-img`]) {
        fs.rmSync(path.join(DIR_CURSO, f), { recursive: true, force: true });
      }
    }
    fs.rmSync(path.join(DIR_CURSO, `${id}-estado.json`), { force: true });
  });
  return id;
}
const recordar = id => {
  const n = pipeline.cargarEstado(id)?.numero;
  if (n) numerosDe.set(id, [...(numerosDe.get(id) || []), n]);
  return n;
};

const params = (id, extra = {}) => pipeline.construirParams({
  id, tema: 'Tema', idioma: 'de', nivel: 'B1', genero: 'masculino', modo: 'video', cantidadImagenes: 2, ...extra,
}, extra.youtube);
const conYoutube = { youtube: { subirYoutube: true, canalYoutube: 'c1', privacidadYoutube: 'private', publicarYoutubeEn: null } };

function grabador() {
  const eventos = [];
  const emit = (evento, datos) => eventos.push({ evento, datos });
  emit.nombres = () => eventos.map(e => e.evento);
  emit.de = nombre => eventos.find(e => e.evento === nombre)?.datos;
  return emit;
}

test('fresh video run checkpoints every stage', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  const r = await pipeline.ejecutar(params(id), grabador());
  const n = recordar(id);
  assert.equal(r.numero, n);
  const estado = pipeline.cargarEstado(id);
  assert.deepEqual(estado.etapas, ['guion', 'audio', 'escenas', 'imagenes', 'video', 'finalizado']);
  assert.ok(estado.escenas.every(e => /^escena-\d{3}\.png$/.test(e.imagen)));
  assert.equal(pipeline.etapaPendiente(estado), null);
  assert.ok(fs.existsSync(path.join(DIR_CURSO, `video${n}.mp4`)));
});

test('audio mode only has guion and audio stages', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  await pipeline.ejecutar(params(id, { modo: 'audio' }), grabador());
  recordar(id);
  assert.deepEqual(pipeline.cargarEstado(id).etapas, ['guion', 'audio', 'finalizado']);
  assert.deepEqual(llamadas, { chat: 2, audio: 1, historial: 1 });
});

test('video failure: resume keeps the number and skips guion, audio and images', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  const emit1 = grabador();
  await assert.rejects(pipeline.ejecutar(params(id), emit1), /ffmpeg roto/);
  const n = recordar(id);
  assert.equal(emit1.nombres().at(-1), 'pipeline_error');
  const estado = pipeline.cargarEstado(id);
  assert.equal(estado.error.etapa, 'video');
  assert.ok(pipeline.listarReanudables().some(it => it.id === id && it.reanudable && it.etapaPendiente === 'video'));

  reiniciar();
  const emit2 = grabador();
  const r = await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { video: 1, historial: 1 });
  assert.equal(r.numero, n);
  for (const ev of ['revision_lista', 'audio_listo', 'imagen_lista', 'video_listo', 'finalizado']) assert.ok(emit2.nombres().includes(ev), ev);
  assert.ok(pipeline.cargarEstado(id).etapas.includes('finalizado'));
});

test('missing scene images are regenerated alone', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.video = 1;
  await assert.rejects(pipeline.ejecutar(params(id, { cantidadImagenes: 4 }), grabador()));
  const n = recordar(id);
  const estado = pipeline.cargarEstado(id);
  estado.etapas = ['guion', 'audio', 'escenas'];
  fs.writeFileSync(path.join(DIR_CURSO, `${id}-estado.json`), JSON.stringify(estado));
  fs.rmSync(path.join(DIR_CURSO, `video${n}-img`, 'escena-002.png'));

  reiniciar();
  await pipeline.reanudar(id, grabador());
  assert.deepEqual(llamadas, { imagenes: 1, video: 1, historial: 1 });
  assert.deepEqual(escenasPedidas, [2]);
});

test('failed upload: resume only uploads; a done upload is never repeated', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.youtube = 1;
  const r1 = await pipeline.ejecutar(params(id, conYoutube), grabador());
  recordar(id);
  assert.equal(r1.etapaPendiente, 'youtube');
  const estado = pipeline.cargarEstado(id);
  assert.equal(pipeline.etapaPendiente(estado), 'youtube');
  assert.equal(pipeline.motivoNoReanudable(estado), null);

  reiniciar();
  const r2 = await pipeline.reanudar(id, grabador());
  assert.deepEqual(llamadas, { youtube: 1 });
  assert.equal(r2.youtubeUrl, 'https://youtu.be/curso');
  assert.match(pipeline.motivoNoReanudable(pipeline.cargarEstado(id)), /finalizado/);
});

test('script failure releases the number; resume reserves a new one and reuses the draft', async (t) => {
  reiniciar();
  const id = nuevoId(t);
  fallos.humanizar = 1;
  await assert.rejects(pipeline.ejecutar(params(id, { modo: 'audio' }), grabador()), /openai caído/);
  const estado = pipeline.cargarEstado(id);
  assert.equal(estado.numero, undefined, 'empty reserved script released');
  assert.ok(estado.borrador);
  assert.equal(estado.error.etapa, 'guion');

  reiniciar();
  await pipeline.reanudar(id, grabador());
  recordar(id);
  assert.deepEqual(llamadas, { chat: 1, audio: 1, historial: 1 });
});

test('cargarEstado and routes reject invalid ids', async (t) => {
  assert.equal(pipeline.cargarEstado('../x'), null);
  assert.equal(pipeline.cargarEstado(crypto.randomUUID()), null);
  assert.equal(pipeline.cargarEstado('curso-123'), null);

  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use(require('../routes/curso'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;
  const post = id => fetch(`${base}/curso/reanudar/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });

  assert.equal((await post('curso-..%2F..%2Fx')).status, 400);
  assert.equal((await post(crypto.randomUUID())).status, 400);
  assert.equal((await post('curso-' + crypto.randomUUID())).status, 404);

  reiniciar();
  const terminado = nuevoId(t);
  await pipeline.ejecutar(params(terminado, { modo: 'audio' }), grabador());
  recordar(terminado);
  assert.equal((await post(terminado)).status, 409);

  fallos.video = 1;
  const id = nuevoId(t);
  await assert.rejects(pipeline.ejecutar(params(id), grabador()));
  recordar(id);
  const lista = await (await fetch(`${base}/curso/reanudables`)).json();
  assert.ok(lista.some(it => it.id === id && it.etapaPendiente === 'video'));
  const r = await post(id);
  assert.equal(r.status, 200);
  assert.deepEqual(await r.json(), { id, etapaPendiente: 'video' });
  assert.equal((await post(id)).status, 409);

  const sse = await fetch(`${base}/curso/progreso/${id}`);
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
});

test('QA bloquear: no upload, video stage dropped, resume re-renders and uploads; costs in result and history', async (t) => {
  process.env.QA_VIDEO_ESTRICTO = 'true';
  t.after(() => { delete process.env.QA_VIDEO_ESTRICTO; resultadoQa = { ok: true, errores: [], avisos: [] }; });
  reiniciar();
  const id = nuevoId(t);
  resultadoQa = { ok: false, errores: ['Todos los cuadros muestreados están en negro'], avisos: [] };
  const emit1 = grabador();
  await assert.rejects(pipeline.ejecutar(params(id, conYoutube), emit1), err => err.code === 'QA_VIDEO');
  recordar(id);
  assert.equal(llamadas.youtube, undefined);
  assert.equal(emit1.de('qa_resultado').ok, false);
  assert.deepEqual({ ancho: ultimoEsperadoQa.ancho, alto: ultimoEsperadoQa.alto, duracionAudio: ultimoEsperadoQa.duracionAudio },
    { ancho: 1080, alto: 1920, duracionAudio: 40 });
  const estado = pipeline.cargarEstado(id);
  assert.ok(!estado.etapas.includes('video'));
  assert.equal(pipeline.etapaPendiente(estado), 'video');
  assert.equal(estado.qa.ok, false);

  resultadoQa = { ok: true, errores: [], avisos: ['Audio muy bajo'] };
  reiniciar();
  const emit2 = grabador();
  const r = await pipeline.reanudar(id, emit2);
  assert.deepEqual(llamadas, { video: 1, youtube: 1, historial: 1 });
  assert.deepEqual(r.qa.avisos, ['Audio muy bajo']);
  assert.equal(r.costeUsd, 0);
  assert.equal(ultimaEntrada.costeUsd, 0);
  assert.deepEqual(ultimaEntrada.qa.avisos, ['Audio muy bajo']);
  assert.ok(emit2.nombres().indexOf('costes') < emit2.nombres().indexOf('finalizado'));
});

test('budget cap stops a course job before any paid call', async (t) => {
  Object.assign(process.env, { COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '0' });
  t.after(() => { delete process.env.COSTES_MODO; delete process.env.COSTES_TOPE_DIARIO_USD; });
  costes.registrarCoste({ servicio: 'tts', modelo: 'tts-1', unidades: { caracteres: 1000 } });
  reiniciar();
  const id = nuevoId(t);
  const emit = grabador();
  await assert.rejects(pipeline.ejecutar(params(id), emit), err => err.code === 'PRESUPUESTO');
  assert.deepEqual(llamadas, {});
  assert.equal(emit.de('pipeline_error').codigo, 'PRESUPUESTO');
  assert.equal(pipeline.cargarEstado(id), null);
});
