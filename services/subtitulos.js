const axios = require('axios');
const fs = require('fs');
const FormData = require('form-data');
const { ts } = require('../utils/log');
const { registrarCoste, segundosPorTamano } = require('./costes');

/** End time (s) of the last SRT cue, or 0 if none: Whisper bills by audio length. */
function duracionSrt(srt) {
  const tiempos = [...String(srt || '').matchAll(/--> (\d+):(\d{2}):(\d{2})[,.](\d{1,3})/g)];
  const u = tiempos[tiempos.length - 1];
  return u ? Number(u[1]) * 3600 + Number(u[2]) * 60 + Number(u[3]) + Number(u[4].padEnd(3, '0')) / 1000 : 0;
}

/**
 * Genera un archivo SRT de subtítulos a partir de un MP3 usando Whisper API.
 *
 * @param {string} rutaAudio    - Ruta absoluta del archivo MP3
 * @param {string} rutaDestino  - Ruta absoluta donde guardar el archivo .srt
 * @param {string} idioma       - Código ISO-639-1 del audio (idioma del nicho)
 * @returns {string} - Ruta del archivo SRT guardado
 */
async function generarSubtitulos(rutaAudio, rutaDestino, idioma = 'es') {
  console.log(`[${ts()}] Subtitulos: enviando audio a Whisper API...`);

  const form = new FormData();
  form.append('file', fs.createReadStream(rutaAudio));
  form.append('model', 'whisper-1');
  form.append('language', /^[a-z]{2}$/.test(idioma) ? idioma : 'es');
  form.append('response_format', 'srt');

  const resp = await axios.post(
    'https://api.openai.com/v1/audio/transcriptions',
    form,
    {
      headers: {
        Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
        ...form.getHeaders(),
      },
      maxContentLength: Infinity,
      maxBodyLength: Infinity,
      timeout: 180_000,
    }
  );

  const duracion = duracionSrt(resp.data);
  registrarCoste({
    servicio: 'whisper', modelo: 'whisper-1',
    unidades: duracion ? { segundos: duracion } : { segundos: segundosPorTamano(rutaAudio), estimado: true },
    detalle: 'subtitulos',
  });
  fs.writeFileSync(rutaDestino, resp.data, 'utf-8');
  console.log(`[${ts()}] Subtitulos: SRT guardado en ${rutaDestino}`);
  return rutaDestino;
}

module.exports = { generarSubtitulos, duracionSrt };
