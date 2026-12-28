const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');
require('dotenv').config();

const { detectarBandas, recortarBandas } = require('../services/bandasNegras');

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hayFfmpeg = spawnSync(FFMPEG, ['-version']).status === 0;

/** 64-wide gray image: `arriba`/`abajo` flat rows of `luma`, textured content in between. */
function imagen(alto, arriba, abajo, luma = 0) {
  const b = Buffer.alloc(64 * alto);
  for (let y = 0; y < alto; y++) for (let x = 0; x < 64; x++) {
    b[y * 64 + x] = y < arriba || y >= alto - abajo ? luma : 20 + x * 2;
  }
  return b;
}

test('detectarBandas: only flat, symmetric dark bars count', () => {
  assert.deepEqual(detectarBandas(imagen(768, 100, 100)), { y: 102, alto: 564 });
  assert.deepEqual(detectarBandas(imagen(768, 60, 62, 16)), { y: 62, alto: 642 });
  assert.deepEqual(detectarBandas(imagen(768, 104, 120, 15)), { y: 106, alto: 540 }, 'slightly uneven bars');
  assert.equal(detectarBandas(imagen(768, 0, 0)), null);
  assert.equal(detectarBandas(imagen(768, 100, 0)), null, 'dark sky only');
  assert.equal(detectarBandas(imagen(768, 100, 40)), null, 'asymmetric');
  assert.equal(detectarBandas(imagen(768, 5, 5)), null, 'too thin');
  assert.equal(detectarBandas(Buffer.alloc(64 * 768)), null, 'fully black');
});

test('recortarBandas crops the file in place and leaves clean images alone', { skip: !hayFfmpeg && 'FFmpeg no disponible' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const ruta = path.join(dir, 'a.png');
  execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', 'testsrc=size=640x260', '-vf', 'pad=640:360:0:50:black', '-frames:v', '1', ruta]);
  assert.equal(await recortarBandas(ruta), true);
  assert.equal(fs.readFileSync(ruta).readUInt32BE(20), 256);
  assert.equal(await recortarBandas(ruta), false);
  assert.deepEqual(fs.readdirSync(dir), ['a.png']);
});

test('recortarBandas crops side bars, alone or together with a letterbox', { skip: !hayFfmpeg && 'FFmpeg no disponible' }, async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bandas-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const medidas = async (contenido, pad) => {
    const ruta = path.join(dir, 'b.png');
    execFileSync(FFMPEG, ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=size=${contenido}`, '-vf', `${pad},format=rgb24`, '-frames:v', '1', '-y', ruta]);
    assert.equal(await recortarBandas(ruta), true);
    const b = fs.readFileSync(ruta);
    return [b.readUInt32BE(16), b.readUInt32BE(20)];
  };
  assert.deepEqual(await medidas('540x360', 'pad=640:360:50:0:black'), [536, 360]);
  assert.deepEqual(await medidas('540x260', 'pad=640:360:50:50:black'), [536, 256]);
});
