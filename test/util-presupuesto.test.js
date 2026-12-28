// Util routes: budget cap answered synchronously (402) and cost context per job; paid services mocked.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

const guionSrv = require('../services/guion');
const captionSrv = require('../services/caption');
const telegramSrv = require('../services/telegram');
const costes = require('../services/costes');

costes.configurarArchivoCostes(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'costes-util-')), 'costes.json'));

const llamadas = [];
guionSrv.generarGuion = async () => {
  llamadas.push('guion');
  costes.registrarCoste({ servicio: 'chat', modelo: 'gpt-4o', unidades: { entrada: 1000, salida: 500 } });
  return { guion_final: 'Guion.', guion_audio: 'Guion.' };
};
captionSrv.generarCaption = async () => { llamadas.push('caption'); return 'caption'; };
telegramSrv.enviarTexto = async () => { llamadas.push('telegram'); };

const express = require('express');
const app = express();
app.use(express.json());
app.use(require('../routes/util'));

async function servidor(t) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => server.close());
  return `http://127.0.0.1:${server.address().port}`;
}
const post = (base, ruta, body) => fetch(`${base}${ruta}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });

test('POST /util/guion runs in its own cost context and returns costeUsd', async (t) => {
  delete process.env.COSTES_MODO;
  const base = await servidor(t);
  llamadas.length = 0;
  const r = await post(base, '/util/guion', { tema: 'x' });
  assert.equal(r.status, 200);
  const datos = await r.json();
  assert.equal(datos.guion, 'Guion.');
  assert.ok(datos.costeUsd > 0);
  assert.deepEqual(llamadas, ['guion', 'caption', 'telegram']);
  assert.equal(costes.costesActuales(), null);
});

test('util routes answer 402 before any paid call when the budget cap is reached', async (t) => {
  Object.assign(process.env, { COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '0' });
  t.after(() => { delete process.env.COSTES_MODO; delete process.env.COSTES_TOPE_DIARIO_USD; });
  costes.registrarCoste({ servicio: 'tts', modelo: 'tts-1', unidades: { caracteres: 1000 } });
  const base = await servidor(t);
  llamadas.length = 0;
  for (const [ruta, body] of [['/util/guion', { tema: 'x' }], ['/util/imagenes', { tema: 'x' }], ['/util/audio', { tema: 'x' }], ['/util/imagenes-directas', { prompt: 'x' }]]) {
    const r = await post(base, ruta, body);
    assert.equal(r.status, 402, ruta);
    const datos = await r.json();
    assert.equal(datos.codigo, 'PRESUPUESTO');
    assert.match(datos.error, /Presupuesto excedido: tope diario/);
  }
  assert.deepEqual(llamadas, []);
});
