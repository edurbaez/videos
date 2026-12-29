// Memory between long-video scripts: no paid API is called, the memory file lives in a temp folder.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');

process.env.OPENAI_API_KEY = 'test';
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'memoria-'));
const RUTA = path.join(dir, 'memoria.json');
process.env.MEMORIA_GUIONES_ARCHIVO = RUTA;
test.after(() => fs.rmSync(dir, { recursive: true, force: true }));
test.beforeEach(() => fs.rmSync(RUTA, { force: true }));

let responder;
const prompts = [];
axios.post = async (url, body) => {
  prompts.push(body.messages[0].content);
  return { data: { choices: [{ message: { content: responder(body) }, finish_reason: 'stop' }] } };
};

const { recordarGuion, leerMemoria, bloqueEsquema, bloqueSeccion, nombresRepetidos, extraerNombres } = require('../services/memoriaGuiones');
const { generarGuionLargo } = require('../services/guionLargo');
const { cargarPerfilLargo } = require('../services/perfilesLargo');

const guion = (nombre, titulo = 'T') => ({
  titulo,
  secciones: [{
    texto: `Imagina a ${nombre}. Hoy ${nombre} abre el taller. Piénsalo un momento… Mañana ${nombre} vuelve.`,
    visual: { principio: { numero: 1, titulo: 'Dale una cita' } }, ejemplos: [`${nombre} en el taller`],
  }],
});

test('extraerNombres ignores sentence starts, quotes and one-off names', () => {
  assert.deepEqual(extraerNombres('Trabaja cada día. Trabaja más. Imagina a Clara. «Nadie llama». Luego Clara sale con Tomás. ¿Quieres? Dijo: Quieres.'), ['Clara']);
});

test('extraerNombres: the outline rescues a name that only opens sentences', () => {
  const texto = 'Leila tiene sesenta años. Leila limpia la pantalla. Imagina otra escena. Imagina el taller.';
  assert.deepEqual(extraerNombres(texto), []);
  assert.deepEqual(extraerNombres(texto, 'Introduce Leila, a receptionist. Imagine the workshop.'), ['Leila']);
});

test('leerMemoria: names, lines repeated across videos, own id and requested names excluded', () => {
  assert.equal(leerMemoria('motivacion'), null);
  recordarGuion({ id: 'a', nicho: 'motivacion', guion: guion('Clara', 'Uno') });
  recordarGuion({ id: 'b', nicho: 'motivacion', guion: guion('Tomás', 'Dos') });
  recordarGuion({ id: 'b', nicho: 'motivacion', guion: guion('Tomás', 'Dos') });
  const m = leerMemoria('motivacion');
  assert.equal(m.videos.length, 2);
  assert.deepEqual(m.nombres, ['Clara', 'Tomás']);
  assert.deepEqual(m.frases, ['piénsalo un momento']);
  assert.deepEqual(leerMemoria('motivacion', { excluirId: 'a' }).nombres, ['Tomás']);
  assert.deepEqual(leerMemoria('motivacion', { pedido: 'la historia de clara' }).nombres, ['Tomás']);
  assert.equal(leerMemoria('otro'), null);
  assert.deepEqual(nombresRepetidos(m, 'Clara walks; Tomasa too'), ['Clara']);
  assert.match(bloqueEsquema(m), /"Uno"[\s\S]*Dale una cita[\s\S]*Clara en el taller/);
  assert.equal(bloqueEsquema(null) + bloqueSeccion(null), '');
});

test('the memory keeps the last 10 videos and survives a corrupt file', () => {
  for (let i = 0; i < 12; i++) recordarGuion({ id: `v${i}`, nicho: 'motivacion', guion: guion('Clara') });
  const { videos } = leerMemoria('motivacion');
  assert.deepEqual([videos.length, videos[0].id], [10, 'v2']);
  fs.writeFileSync(RUTA, '{roto');
  assert.equal(leerMemoria('motivacion'), null);
});

test('generarGuionLargo: an outline that reuses a name is requested again, once', async () => {
  recordarGuion({ id: 'a', nicho: 'motivacion', guion: guion('Clara') });
  const memoria = leerMemoria('motivacion');
  const perfil = cargarPerfilLargo('motivacion');
  assert.equal(perfil.memoria, true);
  assert.equal(cargarPerfilLargo('idiomas').memoria, false);
  const esquema = nombre => JSON.stringify({ titulo: 'T', secciones: [1, 2].map(n => ({ titulo: `S${n}`, contenido: `${nombre} at the harbor`, visual: null })) });
  const ejecutar = async nombres => {
    prompts.length = 0;
    let n = 0;
    responder = body => (body.response_format ? esquema(nombres[n++]) : 'palabra '.repeat(400));
    await generarGuionLargo({ tema: 't', idioma: 'es', nivel: null, minutos: 5, formato: 'monologo', perfil, memoria });
    return n;
  };
  assert.equal(await ejecutar(['Clara', 'Marta']), 2);
  assert.match(prompts[0], /Names already used[^\n]*Clara/);
  assert.match(prompts[1], /rejected because it reused these names[^\n]*Clara/);
  assert.match(prompts[2], /Marta at the harbor/);
  assert.match(prompts[2], /Already used in previous videos[\s\S]*Clara/);
  assert.equal(await ejecutar(['Clara', 'Clara']), 2);
  assert.equal(await ejecutar(['Marta']), 1);
});
