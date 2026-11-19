const test = require('node:test');
const assert = require('node:assert');
const { ajustarPublicacion } = require('../lib/opcionesYoutube');
const { construirSrt } = require('../pipelines/largo');

test('ajustarPublicacion keeps a future date and shifts a past one by whole days', () => {
  const ahora = Date.parse('2026-11-18T12:00:00Z');
  assert.strictEqual(ajustarPublicacion(null, ahora), null);
  assert.strictEqual(ajustarPublicacion('no-date', ahora), null);
  assert.strictEqual(ajustarPublicacion('2026-11-18T18:00:00.000Z', ahora), '2026-11-18T18:00:00.000Z');
  assert.strictEqual(ajustarPublicacion('2026-11-18T12:05:00.000Z', ahora), '2026-11-19T12:05:00.000Z');
  assert.strictEqual(ajustarPublicacion('2026-11-16T09:00:00.000Z', ahora), '2026-11-19T09:00:00.000Z');
});

test('construirSrt numbers cues, formats times and skips invalid segments', () => {
  const srt = construirSrt([
    { texto: 'Hallo  zusammen.', inicio: 0, fin: 1.5 },
    { texto: '', inicio: 1.5, fin: 2 },
    { texto: 'Wie geht es?', inicio: 3661.25, fin: 3662 },
    { texto: 'Mal', inicio: 5, fin: 4 },
  ]);
  assert.strictEqual(srt,
    '1\n00:00:00,000 --> 00:00:01,500\nHallo zusammen.\n\n'
    + '2\n01:01:01,250 --> 01:01:02,000\nWie geht es?\n');
  assert.strictEqual(construirSrt(undefined), '');
});
