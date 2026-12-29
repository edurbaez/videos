// Cost tracking with axios mocked: no paid API is called.
process.env.OPENAI_API_KEY = 'test';
delete process.env.COSTES_PRECIOS_JSON;

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');

let respuestaChat = () => ({ data: { model: 'gpt-4o-mini-2024-07-18', usage: { prompt_tokens: 1000, completion_tokens: 500 }, choices: [{ message: { content: 'ok' } }] } });
axios.post = async () => respuestaChat();

const costes = require('../services/costes');
const { chat } = require('../services/openai');
const { duracionSrt } = require('../services/subtitulos');

const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'costes-'));
let n = 0;
function archivoNuevo() {
  const ruta = path.join(dirTmp, `costes-${++n}.json`);
  costes.configurarArchivoCostes(ruta);
  return ruta;
}

function conEnv(vars, fn) {
  const previo = {};
  for (const [k, v] of Object.entries(vars)) { previo[k] = process.env[k]; process.env[k] = v; }
  try { return fn(); } finally {
    for (const [k, v] of Object.entries(previo)) v === undefined ? delete process.env[k] : (process.env[k] = v);
  }
}

test.after(() => fs.rmSync(dirTmp, { recursive: true, force: true }));

test('calcularCoste: chat, image, TTS and Whisper pricing', () => {
  const c = costes.calcularCoste;
  assert.deepEqual(c({ servicio: 'chat', modelo: 'gpt-4o', unidades: { entrada: 1e6, salida: 1e6 } }), { usd: 12.5, estimado: false });
  assert.equal(c({ servicio: 'chat', modelo: 'gpt-4o-mini-2024-07-18', unidades: { entrada: 1e6, salida: 0 } }).usd, 0.15);
  const raro = c({ servicio: 'chat', modelo: 'gpt-6.1-sol', unidades: { entrada: 1e6, salida: 1e6 } });
  assert.equal(raro.estimado, true);
  assert.equal(raro.usd, 25);

  assert.equal(c({ servicio: 'imagen', modelo: 'gpt-image-2', unidades: { imagenes: 2, calidad: 'high', tamano: '1024x1536' } }).usd, 0.5);
  assert.equal(c({ servicio: 'imagen', modelo: 'gpt-image-1-mini', unidades: { imagenes: 1, calidad: 'low', tamano: '1024x1024' } }).usd, 0.005);
  assert.equal(c({ servicio: 'imagen', modelo: 'gemini-2.5-flash-image', unidades: { imagenes: 1 } }).usd, 0.039);
  assert.equal(c({ servicio: 'imagen', modelo: 'gemini-3.1-flash-image', unidades: { imagenes: 1 } }).usd, 0.067);

  assert.equal(c({ servicio: 'tts', modelo: 'google-neural2', unidades: { caracteres: 1000 } }).usd, 0.016);
  assert.equal(c({ servicio: 'tts', modelo: 'google-chirp3-hd', unidades: { caracteres: 1e6 } }).usd, 30);
  assert.equal(c({ servicio: 'whisper', modelo: 'whisper-1', unidades: { segundos: 90 } }).usd, 0.009);
  assert.equal(c({ servicio: 'whisper', modelo: 'whisper-1', unidades: { segundos: 60, estimado: true } }).estimado, true);
  assert.equal(c({ servicio: 'nada', modelo: 'x', unidades: {} }).usd, 0);
});

test('COSTES_PRECIOS_JSON overrides the table; invalid file falls back to defaults', () => {
  const ruta = path.join(dirTmp, 'precios.json');
  fs.writeFileSync(ruta, '{"chat":{"gpt-4o":{"entrada":1}},"__proto__":{"contaminado":1}}');
  conEnv({ COSTES_PRECIOS_JSON: ruta }, () => {
    costes.recargarPrecios();
    assert.equal(costes.calcularCoste({ servicio: 'chat', modelo: 'gpt-4o', unidades: { entrada: 1e6, salida: 1e6 } }).usd, 11);
    assert.equal(costes.precios().chat['gpt-4o-mini'].entrada, 0.15);
    assert.equal(({}).contaminado, undefined);
  });
  fs.writeFileSync(ruta, 'no json');
  conEnv({ COSTES_PRECIOS_JSON: ruta }, () => {
    costes.recargarPrecios();
    assert.equal(costes.precios().chat['gpt-4o'].entrada, 2.5);
  });
  costes.recargarPrecios();
});

test('ejecutarConCostes isolates concurrent jobs; registrarCoste outside a context only counts for the day', async () => {
  archivoNuevo();
  const espera = ms => new Promise(r => setTimeout(r, ms));
  const trabajo = (id, usdPorPaso) => costes.ejecutarConCostes({ id, tipo: 'short' }, async () => {
    for (let i = 0; i < 3; i++) {
      await espera(5);
      costes.registrarCoste({ servicio: 'whisper', modelo: 'whisper-1', unidades: { segundos: usdPorPaso / 0.006 * 60 } });
    }
    return costes.costesActuales();
  });
  const [a, b] = await Promise.all([trabajo('a', 0.01), trabajo('b', 0.1)]);
  assert.equal(a.id, 'a');
  assert.equal(a.partidas.length, 3);
  assert.ok(Math.abs(a.totalUsd - 0.03) < 1e-9);
  assert.equal(b.id, 'b');
  assert.ok(Math.abs(b.totalUsd - 0.3) < 1e-9);
  assert.ok(Math.abs(a.porServicio.whisper - 0.03) < 1e-9);

  assert.equal(costes.costesActuales(), null);
  const p = costes.registrarCoste({ servicio: 'tts', modelo: 'tts-1', unidades: { caracteres: 1e6 } });
  assert.equal(p.usd, 15);
  assert.ok(Math.abs(costes.gastoDelDia() - 15.33) < 1e-9);
});

test('registrarCoste never throws', () => {
  archivoNuevo();
  assert.doesNotThrow(() => costes.registrarCoste());
  assert.doesNotThrow(() => costes.registrarCoste({ servicio: 'chat', modelo: null, unidades: { entrada: 'x' } }));
});

test('daily total is persisted and reloaded; only the last 60 days are kept', () => {
  const ruta = archivoNuevo();
  const viejos = {};
  for (let i = 0; i < 70; i++) viejos[`2020-01-${String(i).padStart(2, '0')}`] = { totalUsd: 1, porServicio: {} };
  fs.writeFileSync(ruta, JSON.stringify({ dias: viejos }));
  costes.configurarArchivoCostes(ruta);

  costes.registrarCoste({ servicio: 'imagen', modelo: 'gemini-2.5-flash-image', unidades: { imagenes: 2 } });
  const datos = JSON.parse(fs.readFileSync(ruta, 'utf-8'));
  const hoy = costes.fechaLocal();
  assert.equal(Object.keys(datos.dias).length, 60);
  assert.equal(datos.dias[hoy].totalUsd, 0.078);
  assert.equal(datos.dias[hoy].porServicio.imagen, 0.078);

  costes.configurarArchivoCostes(ruta);
  assert.equal(costes.gastoDelDia(), 0.078);
});

test('fechaLocal uses SCHEDULER_TZ and falls back on an invalid zone', () => {
  const instante = new Date('2026-01-01T03:00:00Z');
  conEnv({ SCHEDULER_TZ: 'America/Mexico_City' }, () => assert.equal(costes.fechaLocal(instante), '2025-12-31'));
  conEnv({ SCHEDULER_TZ: 'UTC' }, () => assert.equal(costes.fechaLocal(instante), '2026-01-01'));
  conEnv({ SCHEDULER_TZ: 'No/Existe' }, () => assert.equal(costes.fechaLocal(instante), '2025-12-31'));
});

test('verificarPresupuesto: observe, warn and cap modes with daily and per-job caps', async () => {
  archivoNuevo();
  costes.registrarCoste({ servicio: 'tts', modelo: 'tts-1', unidades: { caracteres: 6e5 } }); // $9 today

  conEnv({ COSTES_MODO: 'observe' }, () => {
    const r = costes.verificarPresupuesto({ estimadoUsd: 5 });
    assert.equal(r.ok, true);
    assert.equal(r.gastoDia, 9);
    assert.equal(r.tope, 10);
  });
  conEnv({ COSTES_MODO: 'warn' }, () => {
    const r = costes.verificarPresupuesto({ estimadoUsd: 5 });
    assert.equal(r.ok, true);
    assert.match(r.motivo, /tope diario/);
  });
  conEnv({ COSTES_MODO: 'cap' }, () => {
    assert.equal(costes.verificarPresupuesto({ estimadoUsd: 0.5 }).ok, true);
    const r = costes.verificarPresupuesto({ estimadoUsd: 5 });
    assert.equal(r.ok, false);
    assert.match(r.motivo, /tope diario/);
    assert.throws(() => costes.asegurarPresupuesto({ estimadoUsd: 5 }), e => e instanceof costes.ErrorPresupuesto && e.code === 'PRESUPUESTO');
  });

  await conEnv({ COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '100', COSTES_TOPE_TRABAJO_USD: '1' }, () =>
    costes.ejecutarConCostes({ id: 'x', tipo: 'largo' }, async () => {
      assert.equal(costes.verificarPresupuesto({ estimadoUsd: 0.9 }).ok, true);
      costes.registrarCoste({ servicio: 'chat', modelo: 'gpt-4o', unidades: { entrada: 0, salida: 50_000 } }); // $0.50
      const r = costes.verificarPresupuesto({ estimadoUsd: 0.6 });
      assert.equal(r.ok, false);
      assert.match(r.motivo, /tope por trabajo/);
      assert.equal(r.gastoTrabajo, 0.5);
    }));

  conEnv({ COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '100', COSTES_TOPE_TRABAJO_USD: '1' }, () => {
    assert.equal(costes.verificarPresupuesto({ estimadoUsd: 1.5 }).ok, false);
  });
  conEnv({ COSTES_MODO: 'cualquiera' }, () => assert.equal(costes.configPresupuesto().modo, 'observe'));
});

test('estimarShort gives a plausible breakdown', () => {
  const openai = costes.estimarShort({ cantidadImagenes: 5, modeloImagen: 'gpt-image-2', apiImagen: 'openai', tts: 'google', palabras: 150 });
  const servicios = openai.desglose.map(d => d.servicio);
  assert.deepEqual(servicios, ['chat', 'chat', 'imagen', 'tts', 'whisper']);
  assert.equal(openai.desglose[2].usd, 0.315);
  assert.ok(openai.totalUsd > 0.3 && openai.totalUsd < 0.5, `total ${openai.totalUsd}`);

  const google = costes.estimarShort({ cantidadImagenes: 5, apiImagen: 'google', tts: 'openai' });
  assert.equal(google.desglose[2].modelo, 'gemini-2.5-flash-image');
  assert.ok(google.totalUsd < openai.totalUsd);
});

test('openai chat() records token usage in the current job', async () => {
  archivoNuevo();
  const r = await costes.ejecutarConCostes({ id: 'chat', tipo: 'short' }, async () => {
    assert.equal(await chat({ model: 'gpt-4o-mini', prompt: 'hola' }), 'ok');
    return costes.costesActuales();
  });
  assert.equal(r.partidas.length, 1);
  assert.equal(r.partidas[0].servicio, 'chat');
  assert.deepEqual(r.partidas[0].unidades, { entrada: 1000, salida: 500 });
  assert.ok(Math.abs(r.totalUsd - 0.00045) < 1e-9);

  respuestaChat = () => ({ data: { choices: [{ message: { content: 'sin uso' } }] } });
  const sinUso = await costes.ejecutarConCostes({ id: 'c2' }, async () => {
    await chat({ model: 'gpt-4o', prompt: 'x' });
    return costes.costesActuales();
  });
  assert.equal(sinUso.partidas.length, 0);
});

test('helpers: Google voice price key and SRT duration', () => {
  assert.equal(costes.modeloTtsGoogle('es-US-Neural2-A'), 'google-neural2');
  assert.equal(costes.modeloTtsGoogle('de-DE-Chirp3-HD-Achird'), 'google-chirp3-hd');
  assert.equal(costes.calcularCoste({ servicio: 'tts', modelo: costes.modeloTtsGoogle('xx'), unidades: { caracteres: 1 } }).estimado, true);
  assert.equal(duracionSrt('1\n00:00:00,000 --> 00:00:02,500\nhola\n\n2\n00:00:02,500 --> 00:01:05,250\nadiós\n'), 65.25);
  assert.equal(duracionSrt(''), 0);
});

test('seguimientoCostes.guardarCon persists after every paid call and stops when the job settles', async () => {
  archivoNuevo();
  const { seguimientoCostes } = require('../lib/entrega');
  const pagar = () => costes.registrarCoste({ servicio: 'imagen', modelo: 'gemini-2.5-flash-image', unidades: { imagenes: 1 } });
  const estado = { costeUsd: 0.5, costesPorServicio: { chat: 0.5 } };
  const guardados = [];
  let tardio;
  const trabajo = costes.ejecutarConCostes({ id: 'x', tipo: 'largo' }, async () => {
    seguimientoCostes(estado).guardarCon(() => guardados.push(JSON.parse(JSON.stringify(estado))));
    pagar();
    pagar();
    tardio = new Promise(r => setTimeout(() => { pagar(); r(); }, 20));
    throw new Error('killed');
  });
  await assert.rejects(trabajo, /killed/);
  await tardio;
  assert.deepEqual(guardados.map(g => g.costeUsd), [0.539, 0.578]);
  assert.deepEqual(guardados[1].costesPorServicio, { chat: 0.5, imagen: 0.078 });
});

test('a failing save never breaks the paid call', () => {
  archivoNuevo();
  costes.ejecutarConCostes({ id: 'y', tipo: 'largo' }, () => {
    costes.alRegistrarCoste(() => { throw new Error('disk full'); });
    assert.equal(costes.registrarCoste({ servicio: 'imagen', modelo: 'gemini-2.5-flash-image', unidades: { imagenes: 1 } }).usd, 0.039);
  });
});
