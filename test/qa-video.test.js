require('dotenv').config({ quiet: true });

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

const {
  verificarVideo, modoQa, parsearFfprobe, parsearVolumedetect, parsearTramos, tieneBandas,
  lumaMedia, sonCuadrosIguales, evaluarMetricas, toleranciaDuracion,
} = require('../services/qaVideo');

test('modoQa: default avisar, off and bloquear via env', () => {
  assert.equal(modoQa({}), 'avisar');
  assert.equal(modoQa({ QA_VIDEO: 'false' }), 'off');
  assert.equal(modoQa({ QA_VIDEO: 'false', QA_VIDEO_ESTRICTO: 'true' }), 'off');
  assert.equal(modoQa({ QA_VIDEO_ESTRICTO: 'true' }), 'bloquear');
  assert.equal(modoQa({ QA_VIDEO: 'true', QA_VIDEO_ESTRICTO: 'no' }), 'avisar');
});

test('parsearFfprobe extracts streams, resolution and duration', () => {
  const m = parsearFfprobe(JSON.stringify({
    streams: [
      { codec_type: 'video', codec_name: 'mjpeg', width: 10, height: 10, disposition: { attached_pic: 1 } },
      { codec_type: 'video', codec_name: 'h264', width: 1080, height: 1920 },
      { codec_type: 'audio', codec_name: 'aac', duration: '30.1' },
    ],
    format: { duration: '30.000000' },
  }));
  assert.deepEqual(m, {
    duracion: 30, tieneVideo: true, tieneAudio: true, ancho: 1080, alto: 1920,
    codecVideo: 'h264', codecAudio: 'aac',
  });
  const vacio = parsearFfprobe({});
  assert.equal(vacio.tieneVideo, false);
  assert.equal(vacio.tieneAudio, false);
  assert.equal(vacio.duracion, null);
});

test('parsearVolumedetect reads mean/max and -inf', () => {
  const stderr = '[Parsed_volumedetect_0 @ 0x1] n_samples: 88200\n'
    + '[Parsed_volumedetect_0 @ 0x1] mean_volume: -20.5 dB\n'
    + '[Parsed_volumedetect_0 @ 0x1] max_volume: 0.0 dB\n';
  assert.deepEqual(parsearVolumedetect(stderr), { mediaDb: -20.5, maximoDb: 0 });
  assert.deepEqual(parsearVolumedetect('mean_volume: -inf dB\nmax_volume: -inf dB'), { mediaDb: -Infinity, maximoDb: -Infinity });
  assert.deepEqual(parsearVolumedetect('nada'), { mediaDb: null, maximoDb: null });
});

test('lumaMedia and sonCuadrosIguales', () => {
  assert.equal(lumaMedia(Buffer.from([0, 10, 20])), 10);
  assert.equal(lumaMedia(Buffer.alloc(0)), null);
  const a = Buffer.from([1, 2, 3]);
  assert.equal(sonCuadrosIguales([a, Buffer.from(a), Buffer.from(a)]), true);
  assert.equal(sonCuadrosIguales([a, Buffer.from([90, 2, 3])]), false);
  assert.equal(sonCuadrosIguales([a]), false);
  assert.equal(sonCuadrosIguales([a, Buffer.from([1, 2])]), false);
});

test('toleranciaDuracion: 1.5 s floor or 3 %', () => {
  assert.equal(toleranciaDuracion(10), 1.5);
  assert.equal(toleranciaDuracion(600), 18);
});

const base = {
  tieneVideo: true, tieneAudio: true, ancho: 1080, alto: 1920, duracion: 30,
  cuadros: [{ luma: 100 }, { luma: 90 }, { luma: 80 }, { luma: 70 }],
  congelado: false,
  audio: { mediaDb: -18, maximoDb: -1 },
};

test('evaluarMetricas: valid video has no errors or warnings', () => {
  const r = evaluarMetricas(base, { ancho: 1080, alto: 1920, duracionMin: 10, duracionMax: 60, duracionAudio: 29 });
  assert.deepEqual(r, { errores: [], avisos: [] });
});

test('evaluarMetricas: structural errors', () => {
  const r = evaluarMetricas(
    { ...base, ancho: 1920, alto: 1080, duracion: 5, tieneAudio: false, audio: undefined },
    { ancho: 1080, alto: 1920, duracionMin: 10, duracionAudio: 30 },
  );
  assert.equal(r.errores.length, 4);
  assert.match(r.errores.join('|'), /Resolución 1920x1080/);
  assert.match(r.errores.join('|'), /mínimo/);
  assert.match(r.errores.join('|'), /no coincide con el audio/);
  assert.match(r.errores.join('|'), /pista de audio/);

  assert.deepEqual(evaluarMetricas({ ...base, tieneAudio: false, audio: undefined }, { requiereAudio: false }).errores, []);
  assert.match(evaluarMetricas({ ...base, duracion: 100 }, { duracionMax: 60 }).errores[0], /máximo/);
  assert.match(evaluarMetricas({ tieneVideo: false }, {}).errores.join('|'), /pista de video/);
});

test('evaluarMetricas: black and frozen frames', () => {
  const negro = evaluarMetricas({ ...base, cuadros: base.cuadros.map(() => ({ luma: 2 })), congelado: true });
  assert.equal(negro.errores.length, 1);
  assert.match(negro.errores[0], /negro/);
  assert.deepEqual(negro.avisos, []);

  const uno = evaluarMetricas({ ...base, cuadros: [{ luma: 3 }, ...base.cuadros.slice(1)] });
  assert.deepEqual(uno.errores, []);
  assert.match(uno.avisos[0], /1 de 4/);

  const congelado = evaluarMetricas({ ...base, congelado: true });
  assert.match(congelado.avisos[0], /congelado/);
});

test('evaluarMetricas: audio levels', () => {
  assert.match(evaluarMetricas({ ...base, audio: { mediaDb: -91, maximoDb: -91 } }).errores[0], /silencio/);
  assert.match(evaluarMetricas({ ...base, audio: { mediaDb: -Infinity, maximoDb: -Infinity } }).errores[0], /silencio/);
  assert.match(evaluarMetricas({ ...base, audio: { mediaDb: -40, maximoDb: -10 } }).avisos[0], /muy bajo/);
  assert.match(evaluarMetricas({ ...base, audio: { mediaDb: -12, maximoDb: 0 } }).avisos[0], /saturación/);
});

test('verificarVideo: invalid args throw, missing file becomes an error', async () => {
  await assert.rejects(verificarVideo(''), TypeError);
  await assert.rejects(verificarVideo(42), TypeError);
  await assert.rejects(verificarVideo('a.mp4', null), TypeError);
  const r = await verificarVideo(path.join(os.tmpdir(), `qa-no-existe-${Date.now()}.mp4`));
  assert.equal(r.ok, false);
  assert.match(r.errores[0], /No existe/);
});

test('parsearTramos: closed, open and missing spans', () => {
  assert.deepEqual(parsearTramos('[blackdetect] black_start:3 black_end:5.2 black_duration:2.2', 'negro'), [{ inicio: 3, fin: 5.2 }]);
  assert.deepEqual(parsearTramos('lavfi.freezedetect.freeze_start: 10\nx\nlavfi.freezedetect.freeze_end: 20', 'congelado'), [{ inicio: 10, fin: 20 }]);
  assert.deepEqual(parsearTramos('silence_start: -0.01\nsilence_end: 4 | silence_duration: 4\nsilence_start: 50', 'silencio', 60), [{ inicio: 0, fin: 4 }, { inicio: 50, fin: 60 }]);
  assert.deepEqual(parsearTramos('', 'negro', 60), []);
});

test('tieneBandas: flat bars on both sides, progress bar ignored', () => {
  const cuadro = (arriba, abajo) => {
    const b = Buffer.alloc(64 * 200);
    for (let y = arriba; y < 200 - abajo; y++) for (let x = 0; x < 64; x++) b[y * 64 + x] = 20 + x * 2;
    return b;
  };
  assert.equal(tieneBandas(cuadro(20, 20)), true);
  assert.equal(tieneBandas(cuadro(20, 0)), false);
  assert.equal(tieneBandas(cuadro(0, 0)), false);
  const conProgreso = cuadro(20, 20);
  for (let x = 0; x < 30; x++) conProgreso[199 * 64 + x] = 200;
  assert.equal(tieneBandas(conProgreso), true);
});

test('evaluarMetricas: whole-video findings are warnings; image ones only when pantallaCompleta', () => {
  const m = {
    ...base, negros: [{ inicio: 61, fin: 63 }], silencios: [{ inicio: 5, fin: 9 }], congelados: [{ inicio: 0, fin: 12 }],
    muestras: [{ segundo: 0, luma: 10, bandas: true }, { segundo: 3, luma: 12, bandas: true }, { segundo: 6, luma: 90, bandas: false }],
  };
  const completo = evaluarMetricas(m, { pantallaCompleta: true });
  assert.deepEqual(completo.errores, []);
  const txt = completo.avisos.join('|');
  for (const re of [/negro: 1:01–1:03/, /Silencios de más de 3 s: 0:05/, /congelada: 0:00–0:12/, /Barras negras en 2 de 3/, /muy oscuro/]) assert.match(txt, re);
  assert.equal(evaluarMetricas(m, {}).avisos.length, 2);
});

const FFMPEG = process.env.FFMPEG_PATH || 'ffmpeg';
const hayFfmpeg = (() => {
  try {
    return spawnSync(FFMPEG, ['-version'], { windowsHide: true }).status === 0;
  } catch {
    return false;
  }
})();

test('verificarVideo with real ffmpeg (testsrc ok, black+silent fails)', { skip: !hayFfmpeg && 'ffmpeg no disponible' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-video-'));
  try {
    const bueno = path.join(dir, 'bueno.mp4');
    const malo = path.join(dir, 'malo.mp4');
    const srt = path.join(dir, 'sub.srt');
    const gen = (salida, video, audio, segundos = '2') => spawnSync(FFMPEG, [
      '-hide_banner', '-v', 'error', '-y',
      '-f', 'lavfi', '-i', video, '-f', 'lavfi', '-i', audio,
      '-t', segundos, '-pix_fmt', 'yuv420p', '-c:v', 'libx264', '-c:a', 'aac', '-shortest', salida,
    ], { windowsHide: true });
    assert.equal(gen(bueno, 'testsrc=size=320x240:rate=25', 'sine=frequency=440:sample_rate=44100').status, 0);
    assert.equal(gen(malo, 'color=c=black:size=320x240:rate=25', 'anullsrc=r=44100:cl=mono').status, 0);
    fs.writeFileSync(srt, '1\n00:00:00,000 --> 00:00:01,000\nhola\n');

    const ok = await verificarVideo(bueno, {
      ancho: 320, alto: 240, duracionMin: 1, duracionMax: 3, duracionAudio: 2, rutaSubtitulos: srt,
    });
    assert.deepEqual(ok.errores, []);
    assert.equal(ok.ok, true);
    assert.equal(ok.metricas.cuadros.length, 4);
    assert.ok(Number.isFinite(ok.metricas.audio.mediaDb));

    const barras = path.join(dir, 'barras.mp4');
    assert.equal(gen(barras, 'testsrc=size=320x180:rate=25,pad=320:240:0:30:black,tpad=stop_mode=clone:stop_duration=6', 'sine=frequency=440:sample_rate=44100', '7').status, 0);
    const conBarras = await verificarVideo(barras, { pantallaCompleta: true });
    assert.deepEqual(conBarras.errores, []);
    assert.match(conBarras.avisos.join('|'), /Barras negras/);

    const ko = await verificarVideo(malo, { ancho: 1080, alto: 1920, rutaSubtitulos: path.join(dir, 'falta.srt') });
    assert.equal(ko.ok, false);
    const txt = ko.errores.join('|');
    assert.match(txt, /Resolución/);
    assert.match(txt, /negro/);
    assert.match(txt, /silencio/);
    assert.match(txt, /subtítulos/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('tieneBandasLaterales: flat bars on both sides only', () => {
  const { tieneBandasLaterales } = require('../services/qaVideo');
  const cuadro = (izq, der) => Buffer.from(Array.from({ length: 100 * 60 }, (_, i) => {
    const x = i % 100;
    return x < izq || x >= 100 - der ? 2 : 90 + x;
  }));
  assert.equal(tieneBandasLaterales(cuadro(10, 10), 100), true);
  assert.equal(tieneBandasLaterales(cuadro(10, 0), 100), false);
  assert.equal(tieneBandasLaterales(cuadro(2, 2), 100), false);
  assert.equal(tieneBandasLaterales(Buffer.alloc(6000), 100), false, 'fully black');
});
