const test = require('node:test');
const assert = require('node:assert/strict');
const {
  PLATAFORMAS, obtenerPlataforma, validarPlataformas, listarPlataformas,
} = require('../utils/plataformas');
const {
  construirArgsShort, estiloSubtitulosShort, argsCodificacion, argsExportarPlataforma, exportarPlataforma,
} = require('../services/video');

// Verbatim copy of the arg building in generarVideo before platform profiles existed
function argsLegacy(rutaAudio, rutasImagenes, rutaDestino, rutaSRT, duracionTotal) {
  const n = rutasImagenes.length;
  const FADE_DURATION = 0.5;
  const tiempoPorImagen = Math.max(duracionTotal / n, FADE_DURATION * 2 + 1);
  const slots = Math.max(n, Math.ceil((duracionTotal - FADE_DURATION) / (tiempoPorImagen - FADE_DURATION)));
  const imagenesLoop = Array.from({ length: slots }, (_, i) => rutasImagenes[i % n]);
  const args = [];
  for (const ruta of imagenesLoop) args.push('-loop', '1', '-t', tiempoPorImagen.toFixed(3), '-i', ruta);
  args.push('-i', rutaAudio);
  const filterParts = [];
  for (let i = 0; i < slots; i++) {
    filterParts.push(
      `[${i}:v]scale=1080:1920:force_original_aspect_ratio=decrease,` +
      `pad=1080:1920:(ow-iw)/2:(oh-ih)/2:black,setsar=1[v${i}]`
    );
  }
  let lastLabel = 'v0';
  let offset = tiempoPorImagen - FADE_DURATION;
  for (let i = 1; i < slots; i++) {
    const outLabel = i === slots - 1 ? 'vout' : `xf${i}`;
    filterParts.push(`[${lastLabel}][v${i}]xfade=transition=fade:duration=${FADE_DURATION}:offset=${offset.toFixed(3)}[${outLabel}]`);
    lastLabel = outLabel;
    offset += tiempoPorImagen - FADE_DURATION;
  }
  if (slots === 1) filterParts.push(`[v0]null[vout]`);
  const mapaVideo = rutaSRT ? '[vfinal]' : '[vout]';
  if (rutaSRT) {
    const srtEscapado = rutaSRT.replace(/\\/g, '/');
    filterParts.push(
      `[vout]subtitles=filename='${srtEscapado}':force_style='FontName=Arial,FontSize=22,Bold=1,` +
      `PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Shadow=1,` +
      `Alignment=2,MarginV=80'[vfinal]`
    );
  }
  args.push(
    '-filter_complex', filterParts.join(';'), '-map', mapaVideo, '-map', `${slots}:a`,
    '-c:v', 'libx264', '-preset', 'fast', '-crf', '23', '-c:a', 'aac', '-b:a', '192k',
    '-pix_fmt', 'yuv420p', '-shortest', '-movflags', '+faststart', '-y', rutaDestino,
  );
  return args;
}

const imgs = ['C:\\out\\a.png', 'C:\\out\\b.png', 'C:\\out\\c.png'];

test('construirArgsShort: youtube_shorts (explicit, default and unknown) matches the legacy args exactly', () => {
  for (const [srt, dur] of [[null, 45.3], ['C:\\out\\sub.srt', 58.71], ['C:\\out\\sub.srt', 2], [null, 170]]) {
    const esperado = argsLegacy('C:\\out\\a.mp3', imgs, 'C:\\out\\v.mp4', srt, dur);
    for (const plataforma of [undefined, 'youtube_shorts', PLATAFORMAS.youtube_shorts, 'nope']) {
      const { args } = construirArgsShort({ rutaAudio: 'C:\\out\\a.mp3', rutasImagenes: imgs, rutaDestino: 'C:\\out\\v.mp4', rutaSRT: srt, duracionTotal: dur, plataforma });
      assert.deepEqual(args, esperado);
    }
  }
  const uno = construirArgsShort({ rutaAudio: 'a.mp3', rutasImagenes: ['x.png'], rutaDestino: 'v.mp4', duracionTotal: 1.5 });
  assert.deepEqual(uno.args, argsLegacy('a.mp3', ['x.png'], 'v.mp4', null, 1.5));
});

test('construirArgsShort: tiktok/reels change encoding, fps and subtitle margins only', () => {
  const comun = { rutaAudio: 'a.mp3', rutasImagenes: imgs, rutaDestino: 'v.mp4', rutaSRT: 's.srt', duracionTotal: 50 };
  const yt = construirArgsShort(comun).args;
  const tk = construirArgsShort({ ...comun, plataforma: 'tiktok' }).args;
  const at = (a, flag) => a[a.indexOf(flag) + 1];
  assert.equal(at(tk, '-crf'), '21');
  assert.equal(at(tk, '-r'), '30');
  assert.equal(at(tk, '-maxrate'), '10M');
  assert.equal(at(tk, '-ar'), '44100');
  assert.ok(!yt.includes('-r') && !yt.includes('-maxrate') && !yt.includes('-ar'));
  assert.match(at(tk, '-filter_complex'), /MarginV=81,MarginL=22,MarginR=50'/);
  assert.equal(at(tk, '-filter_complex').split(';').length, at(yt, '-filter_complex').split(';').length);
  const rl = construirArgsShort({ ...comun, plataforma: 'instagram_reels' }).args;
  assert.equal(at(rl, '-b:a'), '128k');
  assert.equal(at(rl, '-ar'), '48000');
});

test('estiloSubtitulosShort: margins clear each safe zone (SRT canvas 384x288) and never go below the legacy 80', () => {
  for (const p of Object.values(PLATAFORMAS)) {
    const estilo = estiloSubtitulosShort(p.id);
    const marginV = Number(/MarginV=(\d+)/.exec(estilo)[1]);
    assert.ok(marginV >= 80);
    assert.ok(marginV * p.alto / 288 >= p.safeZone.bottom);
    if (p.subtitulosLaterales) {
      assert.ok(Number(/MarginR=(\d+)/.exec(estilo)[1]) * p.ancho / 384 >= p.safeZone.right);
    }
  }
  assert.doesNotMatch(estiloSubtitulosShort('youtube_shorts'), /MarginL|MarginR/);
});

test('obtenerPlataforma: unknown, missing or foreign objects resolve to canonical frozen profiles', () => {
  assert.equal(obtenerPlataforma(), PLATAFORMAS.youtube_shorts);
  assert.equal(obtenerPlataforma('__proto__'), PLATAFORMAS.youtube_shorts);
  assert.equal(obtenerPlataforma('toString'), PLATAFORMAS.youtube_shorts);
  assert.equal(obtenerPlataforma({ id: 'tiktok', video: { preset: '-evil' } }), PLATAFORMAS.tiktok);
  assert.ok(Object.isFrozen(PLATAFORMAS.tiktok.video));
  assert.deepEqual(argsCodificacion({ id: 'tiktok', video: { crf: 0 } }), argsCodificacion('tiktok'));
});

test('validarPlataformas: dedupes, defaults, max 3 and rejects unknown ids with status 400', () => {
  assert.deepEqual(validarPlataformas(undefined), ['youtube_shorts']);
  assert.deepEqual(validarPlataformas([]), ['youtube_shorts']);
  assert.deepEqual(validarPlataformas('tiktok'), ['tiktok']);
  assert.deepEqual(validarPlataformas(['tiktok', 'tiktok', 'instagram_reels']), ['tiktok', 'instagram_reels']);
  assert.deepEqual(validarPlataformas(['youtube_shorts', 'instagram_reels', 'tiktok', 'tiktok']), ['youtube_shorts', 'instagram_reels', 'tiktok']);
  for (const malo of [['x'], [1], ['__proto__'], { 0: 'tiktok' }, 5, Array(25).fill('tiktok')]) {
    assert.throws(() => validarPlataformas(malo), e => e.status === 400);
  }
});

test('listarPlataformas: public summary of every profile', () => {
  assert.deepEqual(listarPlataformas().map(p => p.id), ['youtube_shorts', 'instagram_reels', 'tiktok']);
  assert.deepEqual(listarPlataformas().map(p => p.duracionMax), [180, 180, 600]);
});

test('argsExportarPlataforma: stream copy when specs match, re-encode otherwise', () => {
  assert.deepEqual(argsExportarPlataforma('in.mp4', 'out.mp4', 'youtube_shorts', 'youtube_shorts'),
    ['-i', 'in.mp4', '-map', '0:v:0', '-map', '0:a:0?', '-c', 'copy', '-movflags', '+faststart', '-y', 'out.mp4']);
  const re = argsExportarPlataforma('in.mp4', 'out.mp4', 'tiktok');
  assert.ok(!re.includes('copy'));
  assert.ok(re.includes('-vf'));
  assert.deepEqual(re.slice(re.indexOf('-c:v'), re.indexOf('-movflags')), argsCodificacion('tiktok'));
  assert.equal(re.at(-1), 'out.mp4');
});

test('exportarPlataforma: rejects unknown ids and same input/output before running ffmpeg', async () => {
  await assert.rejects(exportarPlataforma('in.mp4', 'snapchat', 'out.mp4'), e => e.status === 400);
  await assert.rejects(exportarPlataforma('in.mp4', 'tiktok', './in.mp4'), /distinta/);
});
