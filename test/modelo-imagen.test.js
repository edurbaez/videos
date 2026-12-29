// Retired image models: migration to a working one and early abort. axios is mocked.
process.env.LARGO_SEGUNDOS_ENTRE_IMAGENES = '0';
process.env.OPENAI_API_KEY = 'test';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');

let peticiones = 0;
axios.post = async () => {
  peticiones++;
  throw Object.assign(new Error('Request failed with status code 400'), {
    response: { status: 400, data: { error: { message: "The model 'gpt-image-2' does not exist.", param: 'model', code: 'invalid_value' } } },
  });
};

// Stubbed before anything loads services/imagenes, which destructures it
const googleAuth = require('../services/googleAuth');
googleAuth.obtenerAccessToken = async () => 'token';
const seg = require('../middleware/seguridad');
const { generarImagenesEscenas } = require('../services/escenasLargo');
const { generarImagenesDirectas, llamarOpenAIImagen, llamarGoogleImagen } = require('../services/imagenes');
const short = require('../pipelines/short');
const curso = require('../pipelines/curso');
const { cargarNicho } = require('../services/nichos');

const GEMINI = 'gemini-2.5-flash-image';
const GEMINI_31 = 'gemini-3.1-flash-image';

test('resolverImagen always returns a valid provider/model pair', () => {
  const google = { apiImagen: 'google', modeloImagen: GEMINI };
  const openai = { apiImagen: 'openai', modeloImagen: 'gpt-image-2' };
  assert.deepEqual(seg.resolverImagen('openai', 'gpt-image-1-mini'), google);
  assert.deepEqual(seg.resolverImagen(undefined, undefined), google);
  assert.deepEqual(seg.resolverImagen('google', 'gpt-image-2'), google);
  assert.deepEqual(seg.resolverImagen('google', GEMINI_31), { apiImagen: 'google', modeloImagen: GEMINI_31 });
  assert.deepEqual(seg.resolverImagen('google', 'gemini-../x'), google);
  assert.deepEqual(seg.resolverImagen('openai', 'gpt-image-2'), openai);
  assert.deepEqual(seg.resolverImagen(undefined, 'gpt-image-2'), openai);
  assert.deepEqual(seg.resolverImagen('openai', 'gpt-image-1'), openai);
  assert.deepEqual(seg.resolverImagen('openai', '../x'), openai);
});

test('short and course params migrate the retired model', () => {
  const p = short.construirParams({ id: 'x', tema: 't', nicho: 'motivacion', nichoConfig: cargarNicho('motivacion'), api: 'openai', modelo: 'gpt-image-1-mini' });
  assert.deepEqual([p.api, p.modelo], ['google', GEMINI]);
  const c = curso.construirParams({ tema: 't', modo: 'video', apiImagen: 'openai', modeloImagen: 'gpt-image-1-mini' });
  assert.deepEqual([c.apiImagen, c.modeloImagen], ['google', GEMINI]);
});

test('Gemini 3.1 is requested by id and its thought images are skipped', async (t) => {
  const original = axios.post;
  t.after(() => { axios.post = original; });
  let url;
  axios.post = async (u) => {
    url = u;
    const imagen = (texto, extra) => ({ inlineData: { data: Buffer.from(texto).toString('base64') }, ...extra });
    return { data: { candidates: [{ content: { parts: [imagen('draft', { thought: true }), imagen('final')] } }] } };
  };
  assert.equal((await llamarGoogleImagen('p', GEMINI_31, '16:9')).toString(), 'final');
  assert.match(url, /models\/gemini-3\.1-flash-image:generateContent$/);
});

test('a missing model aborts the scenes without retries or a rescue pass', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'escenas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  peticiones = 0;
  const escenas = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, prompt: 'p' }));
  await assert.rejects(
    generarImagenesEscenas(escenas, { estilo: 'e', personajes: '' }, { apiImagen: 'openai', modeloImagen: 'gpt-image-2', dir }),
    err => err.code === 'MODELO_IMAGEN' && /gpt-image-2.*does not exist/.test(err.message));
  assert.ok(peticiones <= 4, `${peticiones} peticiones`);
});

test('direct images abort instead of saving black placeholders', async () => {
  peticiones = 0;
  await assert.rejects(generarImagenesDirectas('p', 3, 'test-modelo', 'gpt-image-2', 'openai'), { code: 'MODELO_IMAGEN' });
  assert.equal(peticiones, 1);
});

test('a network failure with an empty message reports its code', async (t) => {
  const original = axios.post;
  t.after(() => { axios.post = original; });
  axios.post = async () => { throw Object.assign(new Error(''), { code: 'ETIMEDOUT' }); };
  await assert.rejects(llamarOpenAIImagen('p', 'gpt-image-2'), /HTTP undefined: ETIMEDOUT/);
});
