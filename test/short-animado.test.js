const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

// Paid services are replaced before the pipeline destructures them
const openai = require('../services/openai');
let respuestaChat = '{}';
let promptChat = null;
openai.chat = async ({ prompt }) => { promptChat = prompt; return respuestaChat; };
const costes = require('../services/costes');
costes.configurarArchivoCostes(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'costes-animado-')), 'costes.json'));
for (const v of ['QA_VIDEO', 'QA_VIDEO_ESTRICTO', 'COSTES_MODO']) delete process.env[v];

const archivos = require('../utils/archivos');
const llamadas = {};
const contar = n => { llamadas[n] = (llamadas[n] || 0) + 1; };
const GUION = 'Hoy te duele la espalda. ¿Sabes por qué? Pasas 3.5 horas sentado. Muévete ya.';
require('../services/guion').generarGuion = async () => ({ guion_final: GUION, guion_audio: GUION });
require('../services/caption').generarCaption = async () => 'caption';
require('../services/audio').generarAudio = async (texto, ruta) => { contar('audio'); fs.writeFileSync(ruta, 'mp3'); };
require('../services/imagenes').generarImagenes = async () => { contar('imagenes'); throw new Error('no debe llamarse'); };
require('../services/telegram').enviarATelegram = async () => { contar('telegram'); };
let entrada = null;
require('../utils/historial').guardarEntrada = e => { entrada = e; };
require('../services/qaVideo').verificarVideo = async () => ({ ok: true, errores: [], avisos: [] });
const videoSrv = require('../services/video');
videoSrv.obtenerDuracionAudio = async () => 12;
videoSrv.generarVideo = async () => { contar('ffmpeg'); };
require('../services/alineacion').alinearAudio = async () => { contar('alinear'); return null; };
const videoAnimado = require('../services/videoAnimado');
let ultimoRender = null;
let fallosRender = 0;
videoAnimado.generarVideoAnimado = async o => {
  contar('render');
  ultimoRender = o;
  if (fallosRender-- > 0) throw new Error('remotion roto');
  o.onProgreso(0.5);
  fs.writeFileSync(o.rutaDestino, 'mp4');
};

const pipeline = require('../pipelines/short');
const director = require('../services/directorAnimado');
const { construirLineaTiempoShort, estimarSincronia, construirFrasesShort } = require('../services/lineaTiempoShort');
const { cargarNicho } = require('../services/nichos');

archivos.crearCarpetas();
const nichoConfig = cargarNicho('salud_ejercicio');
const params = (id, extra = {}) => pipeline.construirParams({ id, tema: 'Espalda', nicho: 'salud_ejercicio', nichoConfig, visual: 'animado', genero: 'masculino', ...extra });
const PLAN = { escenas: [
  { desde: 1, personaje: 'leo', vestuario: 'oficina', accion: 'cansado', expresion: 'preocupado', fondo: 'oficina', texto: '' },
  { desde: 3, personaje: 'leo', vestuario: 'oficina', accion: 'senalar', expresion: 'neutral', fondo: 'oficina', texto: '3.5 horas' },
  { desde: 4, personaje: 'ana', vestuario: 'casual', accion: 'sentadilla', expresion: 'alegre', fondo: 'gimnasio', texto: 'Muévete' },
] };

function trabajo(t) {
  const id = crypto.randomUUID();
  t.after(() => [path.join(path.dirname(archivos.rutaVideo(id)), `short-${id}-estado.json`), archivos.rutaAudio(id), archivos.rutaVideo(id)].forEach(r => fs.rmSync(r, { force: true })));
  Object.keys(llamadas).forEach(k => delete llamadas[k]);
  const eventos = [];
  const emit = (evento, datos) => eventos.push({ evento, datos });
  emit.de = n => eventos.find(e => e.evento === n)?.datos;
  return { id, emit };
}

test('oracionesDe keeps decimals whole and drops empty pieces', () => {
  assert.deepEqual(director.oracionesDe(GUION), ['Hoy te duele la espalda.', '¿Sabes por qué?', 'Pasas 3.5 horas sentado.', 'Muévete ya.']);
  assert.deepEqual(director.oracionesDe('…  \n'), []);
});

test('normalizarPlan replaces unknown ids, bad starts and unsafe labels', async () => {
  const catalogo = await director.cargarCatalogo();
  const plan = director.normalizarPlan([
    { desde: 3, personaje: '__proto__', vestuario: 'traje', accion: 'volar', expresion: 7, fondo: '../x', texto: '<b>hola</b> este texto es larguísimo para un rótulo' },
    { desde: 99 }, null, { desde: 3, accion: 'pensar' },
    { desde: 2, personaje: 'leo', vestuario: 'oficina', accion: 'flexion', expresion: 'alegre', fondo: 'gimnasio', texto: 'Hazlo ya.' },
  ], { totalOraciones: 4, narrador: 'ana', catalogo });
  assert.equal(plan.length, 2);
  assert.equal(plan[0].desde, 1);
  assert.equal(plan[0].vestuario, 'deportivo', 'exercise forces sportswear');
  assert.equal(plan[0].texto, 'Hazlo ya');
  assert.equal(plan[0].habla, false);
  assert.equal(plan[1].texto, '');
  for (const e of plan) for (const g of Object.keys(catalogo)) assert.ok((g === 'icono' && e[g] === '') || Object.hasOwn(catalogo[g], e[g]), `${g}=${e[g]}`);
  assert.deepEqual(director.normalizarPlan(plan, { totalOraciones: 4, narrador: 'ana', catalogo }), plan, 'idempotent (it runs again on resume)');
});

test('normalizarPlan keeps known icons, drops the rest and never repeats one in a row', async () => {
  const catalogo = await director.cargarCatalogo();
  const iconosDe = iconos => {
    const opciones = { totalOraciones: iconos.length, narrador: 'ana', catalogo };
    const plan = director.normalizarPlan(iconos.map((icono, i) => ({ desde: i + 1, accion: 'pensar', icono })), opciones);
    assert.deepEqual(director.normalizarPlan(plan, opciones), plan, 'idempotent');
    return plan.map(e => e.icono);
  };
  assert.deepEqual(iconosDe(['cerebro', 'dragon', '__proto__', 7, undefined, 'luna']), ['cerebro', '', '', '', '', 'luna']);
  assert.deepEqual(iconosDe(['luna', 'luna', 'luna', 'perro']), ['luna', '', 'luna', 'perro']);
});

test('the director is offered every icon', async () => {
  respuestaChat = JSON.stringify(PLAN);
  await director.planificarEscenasAnimadas({ guion: GUION, voz: 'femenino', nichoConfig });
  const ids = Object.keys((await director.cargarCatalogo()).icono);
  assert.equal(ids.length, 20);
  for (const id of ids) assert.ok(promptChat.includes(`- ${id}: `), id);
  assert.ok(!promptChat.includes('{{'));
});

test('an unusable answer becomes a default plan', async () => {
  respuestaChat = 'no es json';
  const { escenas } = await director.planificarEscenasAnimadas({ guion: GUION, voz: 'femenino', nichoConfig });
  assert.equal(escenas.length, 4);
  assert.ok(escenas.every(e => e.personaje === 'ana'));
  assert.ok(!/\{\{|undefined/.test(promptChat));
});

test('timeline: scenes cover the whole audio without gaps and short ones are absorbed', () => {
  const oraciones = [[0.2, 3], [3.2, 4], [4.1, 8], [11.5, 12]].map(([inicio, fin]) => ({ inicio, fin, palabras: [] }));
  const l = construirLineaTiempoShort({ escenas: [1, 2, 3, 4].map(desde => ({ desde, n: desde, accion: 'pensar', icono: desde === 1 ? 'luna' : '' })), oraciones, duracion: 12, plataforma: 'instagram_reels' });
  assert.deepEqual(l.escenas.map(e => e.n), [1, 3], 'the short scene is dropped, not the one after it');
  assert.deepEqual(l.escenas.map(e => e.icono), ['luna', '']);
  assert.equal(l.fps, 30);
  assert.equal(l.duracionFrames, 360);
  assert.deepEqual(l.escenas.map(e => [e.inicio, e.fin]), [[0, 4.1], [4.1, 12]]);
});

test('subtitles: short phrases, no overlap, no trailing punctuation', () => {
  const frases = construirFrasesShort(estimarSincronia(director.oracionesDe(GUION), 12));
  assert.equal(frases.flatMap(f => f.palabras.map(p => p.t)).join(' '), 'Hoy te duele la espalda ¿Sabes por qué? Pasas 3.5 horas sentado Muévete ya');
  frases.forEach((f, i) => { assert.ok(f.palabras.length <= 4 && f.fin > f.inicio); if (i) assert.ok(f.inicio >= frases[i - 1].fin); });
});

test('mouth opens inside words and closes between them', async () => {
  const { aperturaBoca } = await import('../remotion/personajes/boca.js');
  const palabras = [{ t: 'espalda', i: 1, f: 1.6 }, { t: 'ya', i: 2, f: 2.2 }];
  assert.equal(aperturaBoca(palabras, 0.5), 0);
  assert.equal(aperturaBoca(palabras, 1.8), 0);
  assert.ok(aperturaBoca(palabras, 1.1) > 0.4);
  for (let t = 0; t < 3; t += 0.01) { const b = aperturaBoca(palabras, t); assert.ok(b >= 0 && b <= 1); }
});

test('visual is validated, defaults to images and lowers the estimate', () => {
  const id = crypto.randomUUID();
  assert.equal(params(id, { visual: undefined }).visual, 'imagenes');
  assert.throws(() => params(id, { visual: 'svg' }), /visual/);
  assert.throws(() => params(id, { visual: ['animado'] }), /visual/);
  assert.ok(pipeline.estimarCoste(params(id)) < pipeline.estimarCoste(params(id, { visual: 'imagenes' })) / 2);
});

test('animated run: no images, checkpointed, resumes at the render without calling the director again', async t => {
  const { id, emit } = trabajo(t);
  respuestaChat = JSON.stringify(PLAN);
  fallosRender = 1;
  await assert.rejects(pipeline.ejecutar(params(id), emit), /remotion roto/);
  const estado = pipeline.cargarEstado(id);
  assert.equal(pipeline.etapaPendiente(estado), 'video');
  assert.equal(estado.params.visual, 'animado');

  promptChat = null;
  const r = await pipeline.reanudar(id, emit);
  assert.equal(promptChat, null);
  assert.deepEqual(r.imagenes, []);
  assert.deepEqual(llamadas, { audio: 1, alinear: 1, render: 2, telegram: 1 });
  assert.deepEqual(ultimoRender.escenas.map(e => [e.desde, e.accion, e.habla]), [[1, 'cansado', false], [3, 'senalar', true], [4, 'sentadilla', false]]);
  assert.equal(ultimoRender.oraciones.length, 4);
  assert.equal(emit.de('escenas_listas').escenas[1].narracion, 'Pasas 3.5 horas sentado.');
  assert.deepEqual(emit.de('video_progreso'), { porcentaje: 50 });
  assert.equal(entrada.parametros.visual, 'animado');
  assert.equal(pipeline.etapaPendiente(pipeline.cargarEstado(id)), null);
});
