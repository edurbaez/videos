// Renders the character catalogue sample: node scripts/muestra-animada.js [lamina [sheet name prefix]|video] [--reusar] [--rapido]
const fs = require('fs');
const os = require('os');
const path = require('path');
const { bundle } = require('@remotion/bundler');
const { selectComposition, renderMedia, renderStill } = require('@remotion/renderer');

const RAIZ = path.join(__dirname, '..');
const SALIDA = path.join(RAIZ, 'output', 'videos');

(async () => {
  const args = process.argv.slice(2);
  // Not the pipeline's folder: a running server may be rendering from it
  const outDir = path.join(os.tmpdir(), 'videos-remotion-muestra');
  const serveUrl = args.includes('--reusar') && fs.existsSync(path.join(outDir, 'index.html')) ? outDir : await bundle({
    entryPoint: path.join(RAIZ, 'remotion', 'muestra.jsx'), rootDir: RAIZ,
    outDir,
  });
  const comun = { serveUrl, logLevel: 'error', chromiumOptions: { gl: process.platform === 'win32' ? 'angle' : null } };
  if (!args.includes('video')) {
    const filtro = args.slice(args.indexOf('lamina') + 1).find(a => !a.startsWith('--')) || '';
    await Promise.all(['Acciones', 'Vestuario', 'Fondos', 'Iconos', 'IconosEscena'].filter(id => id.startsWith(filtro)).map(async id => {
      const composition = await selectComposition({ ...comun, id });
      await renderStill({ ...comun, composition, output: path.join(SALIDA, `muestra-${id.toLowerCase()}.png`) });
    }));
  }
  if (args.includes('lamina')) return;
  const composition = await selectComposition({ ...comun, id: 'Muestra' });
  const t0 = Date.now();
  await renderMedia({
    ...comun, composition, scale: args.includes('--rapido') ? 0.5 : 1, codec: 'h264', muted: true, crf: 20, pixelFormat: 'yuv420p', colorSpace: 'bt709',
    outputLocation: path.join(SALIDA, 'muestra-animada.mp4'), concurrency: os.cpus().length,
  });
  const seg = (Date.now() - t0) / 1000;
  const dur = composition.durationInFrames / composition.fps;
  console.log(`Render: ${seg.toFixed(1)}s para ${dur}s de video (${(seg / dur).toFixed(2)}x)`);
})().catch(err => { console.error(err); process.exit(1); });
