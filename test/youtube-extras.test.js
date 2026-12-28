// YouTube upload extras, quota registry and thumbnail title layout, with googleapis mocked: no real API calls.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { v4: uuidv4 } = require('uuid');
const { google } = require('googleapis');

const cuota = require('../services/cuotaYoutube');
const yt = require('../services/youtube');
const { partirTitulo, construirFiltro } = require('../services/miniatura');

const dirTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'yt-extras-'));
const canal = `test-${uuidv4().slice(0, 8)}`;
const rutaTokens = path.join(__dirname, '..', `youtube-tokens-${canal}.json`);
fs.writeFileSync(rutaTokens, JSON.stringify({ access_token: 'x', refresh_token: 'y', expiry_date: Date.now() + 3600e3 }));

const archivo = (nombre, bytes = 10) => {
  const ruta = path.join(dirTmp, nombre);
  fs.writeFileSync(ruta, Buffer.alloc(bytes, 1));
  return ruta;
};
const rutaVideo = archivo('video.mp4');
const rutaJpg = archivo('mini.jpg');
const rutaSrt = archivo('subs.srt');

let llamadas = [];
let fallos = {};
const errorApi = (status, reason) => Object.assign(new Error(`HTTP ${status} ${reason}`), {
  status, response: { status, data: { error: { errors: [{ reason }] } } },
});
// Reads the media stream like googleapis would, so no file handle outlives the test
const llamar = async (op, params) => {
  llamadas.push({ op, params });
  if (params.media?.body) for await (const _ of params.media.body);
  if (fallos[op]) throw fallos[op];
  return { data: { id: op === 'videos.insert' ? 'VID123' : 'x' } };
};
const youtubeOriginal = google.youtube;
google.youtube = () => ({
  videos:        { insert: async p => llamar('videos.insert', p) },
  thumbnails:    { set: async p => llamar('thumbnails.set', p) },
  captions:      { insert: async p => llamar('captions.insert', p) },
  playlistItems: { insert: async p => llamar('playlistItems.insert', p) },
});

const rutaCuota = path.join(dirTmp, 'cuota.json');
cuota.establecerArchivoCuota(rutaCuota);

test.beforeEach(() => {
  llamadas = [];
  fallos = {};
  fs.rmSync(rutaCuota, { force: true });
  delete process.env.YOUTUBE_CUOTA_DIARIA;
});

test.after(() => {
  google.youtube = youtubeOriginal;
  cuota.establecerArchivoCuota(null);
  fs.rmSync(rutaTokens, { force: true });
  fs.rmSync(dirTmp, { recursive: true, force: true });
});

const base = { rutaVideo, titulo: 'T', descripcion: 'D', tags: ['a'], canal };

test('subirVideo without new params keeps the old request, plus synthetic-media declaration', async () => {
  const r = await yt.subirVideo(base);
  assert.deepEqual(llamadas.map(l => l.op), ['videos.insert']);
  const { snippet, status } = llamadas[0].params.requestBody;
  assert.equal(status.containsSyntheticMedia, true);
  assert.equal(status.privacyStatus, 'private');
  assert.equal(snippet.categoryId, '27');
  assert.equal('defaultLanguage' in snippet, false);
  assert.deepEqual(r, { videoId: 'VID123', url: 'https://www.youtube.com/watch?v=VID123', avisos: [] });
  assert.equal(yt.estadoCuota().usadas, 1600);
});

test('subirVideo sends language, thumbnail, captions and playlist', async () => {
  const r = await yt.subirVideo({
    ...base, sintetico: false, idioma: 'de', idiomaAudio: 'de',
    miniatura: rutaJpg, subtitulos: rutaSrt, idiomaSubtitulos: 'es', playlist: 'PLabcdefghijklmnop',
  });
  assert.deepEqual(r.avisos, []);
  assert.deepEqual(llamadas.map(l => l.op), ['videos.insert', 'thumbnails.set', 'captions.insert', 'playlistItems.insert']);
  const [ins, thumb, cap, pl] = llamadas.map(l => l.params);
  assert.equal(ins.requestBody.status.containsSyntheticMedia, false);
  assert.equal(ins.requestBody.snippet.defaultLanguage, 'de');
  assert.equal(ins.requestBody.snippet.defaultAudioLanguage, 'de');
  assert.equal(thumb.videoId, 'VID123');
  assert.equal(thumb.media.mimeType, 'image/jpeg');
  assert.deepEqual(cap.requestBody.snippet, { videoId: 'VID123', language: 'es', name: '', isDraft: false });
  assert.deepEqual(pl.requestBody.snippet, { playlistId: 'PLabcdefghijklmnop', resourceId: { kind: 'youtube#video', videoId: 'VID123' } });
  assert.equal(yt.estadoCuota().usadas, 1600 + 50 + 400 + 50);
});

test('invalid language/playlist and bad files become avisos, not errors', async () => {
  const grande = archivo('grande.png', 2 * 1024 * 1024 + 1);
  const r = await yt.subirVideo({
    ...base, idioma: 'es; DROP', playlist: '../x', miniatura: grande, subtitulos: path.join(dirTmp, 'no.srt'), idiomaSubtitulos: 'es',
  });
  assert.deepEqual(llamadas.map(l => l.op), ['videos.insert']);
  assert.equal('defaultLanguage' in llamadas[0].params.requestBody.snippet, false);
  assert.equal(r.avisos.length, 4);
  assert.ok(r.avisos.some(a => /idioma ignorado/.test(a)));
  assert.ok(r.avisos.some(a => /Miniatura omitida: supera 2 MB/.test(a)));
  assert.ok(r.avisos.some(a => /Subtítulos omitidos: no existe/.test(a)));
  assert.ok(r.avisos.some(a => /Playlist omitida/.test(a)));
});

test('failing extras (403 thumbnail, missing scope, quotaExceeded) never break the upload', async () => {
  fallos['thumbnails.set'] = errorApi(403, 'forbidden');
  fallos['captions.insert'] = errorApi(403, 'insufficientPermissions');
  fallos['playlistItems.insert'] = errorApi(403, 'quotaExceeded');
  const r = await yt.subirVideo({ ...base, idioma: 'es', miniatura: rutaJpg, subtitulos: rutaSrt, playlist: 'PLabcdefghijklmnop' });
  assert.equal(r.videoId, 'VID123');
  assert.equal(r.avisos.length, 3);
  assert.match(r.avisos[0], /miniatura falló \(thumbnails\.set, 403\): .*verif/);
  assert.match(r.avisos[1], /permisos OAuth insuficientes/);
  assert.match(r.avisos[2], /cuota de YouTube agotada/);
  assert.equal(yt.estadoCuota().restantes, 0);
});

test('quota: the insert is blocked without calling the API; extras skipped when short', async () => {
  process.env.YOUTUBE_CUOTA_DIARIA = '1700';
  cuota.registrarUso('list');
  cuota.registrarUso('list');
  assert.equal(yt.estadoCuota().subidasPosibles, 1);
  const r = await yt.subirVideo({ ...base, idioma: 'es', miniatura: rutaJpg, subtitulos: rutaSrt, playlist: 'PLabcdefghijklmnop' });
  // 1700 - 2 - 1600 = 98 left: thumbnail (50) fits, captions (400) don't, playlist (50) does not after the thumbnail
  assert.deepEqual(llamadas.map(l => l.op), ['videos.insert', 'thumbnails.set']);
  assert.equal(r.avisos.length, 2);
  assert.ok(r.avisos.every(a => /no queda cuota/.test(a)));

  llamadas = [];
  await assert.rejects(yt.subirVideo(base), err => err instanceof yt.ErrorCuota && /insuficiente/.test(err.message));
  assert.equal(llamadas.length, 0);
});

test('quota: quotaExceeded on insert marks the day exhausted and throws ErrorCuota', async () => {
  fallos['videos.insert'] = errorApi(403, 'quotaExceeded');
  await assert.rejects(yt.subirVideo(base), cuota.ErrorCuota);
  const estado = yt.estadoCuota();
  assert.equal(estado.usadas, 10000);
  assert.equal(estado.restantes, 0);
  assert.equal(estado.subidasPosibles, 0);
});

test('quota: other insert errors propagate unchanged and still count', async () => {
  fallos['videos.insert'] = errorApi(400, 'invalidTitle');
  await assert.rejects(yt.subirVideo(base), err => !(err instanceof cuota.ErrorCuota) && /invalidTitle/.test(err.message));
  assert.equal(yt.estadoCuota().usadas, 1600);
});

test('quota: the day resets at midnight Pacific, not UTC', () => {
  // DST began 2026-03-08: 06:59 UTC = 23:59 PDT of the previous day, 07:00 UTC = 00:00 PDT
  const antes = new Date('2026-03-10T06:59:00Z');
  const despues = new Date('2026-03-10T07:00:00Z');
  assert.equal(cuota.diaPacifico(antes), '2026-03-09');
  assert.equal(cuota.diaPacifico(despues), '2026-03-10');
  cuota.registrarUso('videos.insert', antes);
  cuota.registrarUso('thumbnails.set', antes);
  assert.equal(cuota.estadoCuota(antes).usadas, 1650);
  assert.deepEqual(cuota.estadoCuota(despues), { dia: '2026-03-10', usadas: 0, limite: 10000, restantes: 10000, subidasPosibles: 6 });
  // Winter (PST, UTC-8)
  assert.equal(cuota.diaPacifico(new Date('2026-01-15T07:30:00Z')), '2026-01-14');
});

test('quota: invalid YOUTUBE_CUOTA_DIARIA falls back to 10000; corrupt file starts fresh', () => {
  process.env.YOUTUBE_CUOTA_DIARIA = 'abc';
  fs.writeFileSync(rutaCuota, '{corrupt');
  assert.equal(cuota.estadoCuota().limite, 10000);
  assert.equal(cuota.estadoCuota().usadas, 0);
});

test('validators', () => {
  assert.ok(['es', 'de', 'en', 'en-US', 'zh-Hans', 'pt-BR'].every(yt.esIdiomaValido));
  assert.ok(!['', 'e', 'español', 'es_ES', 'es;x', null].some(yt.esIdiomaValido));
  assert.ok(yt.esPlaylistValida('PLabcdefghijklmnop_-12'));
  assert.ok(!['short', '../../etc/passwd', 'PL abc def ghijk', null].some(yt.esPlaylistValida));
});

test('partirTitulo: balanced lines, max 3, strips hashtags/emoji, truncates', () => {
  assert.deepEqual(partirTitulo('Roma'), ['Roma']);
  assert.deepEqual(partirTitulo('La caída de Roma #Shorts 🔥'), ['La caída de', 'Roma']);
  assert.deepEqual(partirTitulo('Los 5 secretos más oscuros del Imperio Romano'), ['Los 5 secretos', 'más oscuros del', 'Imperio Romano']);
  const largo = partirTitulo('Esta es una frase muy larga que no cabe de ninguna manera en tres líneas de miniatura');
  assert.equal(largo.length, 3);
  assert.ok(largo.every(l => l.length <= 24));
  assert.match(largo[2], /…$/);
  assert.deepEqual(partirTitulo('Supercalifragilisticoespialidoso'), ['Supercalifragilisticoes…']);
  assert.deepEqual(partirTitulo('#Shorts 🔥'), []);
  assert.deepEqual(partirTitulo('a\u0000b\nc'), ['a b c']);
});

test('construirFiltro: short text is bigger and leaves the duration badge corner free', () => {
  const lineas = ['VUELVE SIN', 'CASTIGO'];
  const normal = construirFiltro({ ancho: 1280, alto: 720, lineas, conFuente: true });
  const corto = construirFiltro({ ancho: 1280, alto: 720, lineas, conFuente: true, destacado: true });
  const tamano = f => Number(/fontsize=(\d+)/.exec(f)[1]);
  assert.ok(tamano(corto) > tamano(normal));
  assert.match(corto, /x=64:/);
  assert.match(normal, /x=\(w-text_w\)\/2/);
});

test('construirFiltro never embeds the title text in the filtergraph', () => {
  const filtro = construirFiltro({ ancho: 1280, alto: 720, lineas: ["it's: [x];%{pts}", 'b'], conFuente: true });
  assert.doesNotMatch(filtro, /it's|%\{pts\}/);
  assert.match(filtro, /textfile=linea1\.txt/);
  assert.match(filtro, /textfile=linea2\.txt/);
  assert.match(filtro, /expansion=none/);
  assert.match(filtro, /fontfile=fuente\.ttf/);
});
