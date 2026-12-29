// Long-video profiles (idiomas built-in + nichos/<id>/largo/) with axios and paid services mocked: no paid API is called.
process.env.OPENAI_API_KEY = 'test';
delete process.env.OPENAI_MODELO_GUION;
delete process.env.OPENAI_MODELO_LARGO_AUX;

// The pipeline must never write to the real memory of scripts
process.env.MEMORIA_GUIONES_ARCHIVO = require('path').join(require('os').tmpdir(), `memoria-guiones-test-${process.pid}.json`);
process.on('exit', () => require('fs').rmSync(process.env.MEMORIA_GUIONES_ARCHIVO, { force: true }));
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const axios = require('axios');

const llamadas = [];
let responder = () => 'ok';
axios.post = async (url, body) => {
  llamadas.push({ url, body });
  return { data: { choices: [{ message: { content: responder(body) }, finish_reason: 'stop' }] } };
};

const perfiles = require('../services/perfilesLargo');
const guionLargo = require('../services/guionLargo');
const escenasLargo = require('../services/escenasLargo');
const video = require('../services/video');
const videoRemotion = require('../services/videoRemotion');
const yt = require('../services/youtube');
const historial = require('../utils/historial');
const { renderPrompt, leerPromptArchivo } = require('../utils/prompts');
const { LANG_NAMES } = require('../utils/constantes');
const { ErrorValidacion } = require('../lib/opcionesYoutube');
const { DIR_LARGO } = require('../utils/archivos');

const { cargarPerfilLargo, listarPerfilesLargo, normalizarConfig } = perfiles;
const { sanitizarVisual, ajustarVisualAlTexto, describirTarjetas, planificar } = guionLargo;

// The pipeline destructures its services at require time: install the mocks, require it, restore the real ones
const reales = { generarGuionLargo: guionLargo.generarGuionLargo, dirigirArte: escenasLargo.dirigirArte };
const recibido = {};
guionLargo.generarGuionLargo = async (opciones, onSeccion) => {
  recibido.guion = opciones;
  const secciones = [{ titulo: 'S1', texto: 'Hola.', palabras: 1, visual: null, ejemplos: [] }];
  await onSeccion({ tipo: 'esquema', esquema: { titulo: 'T', secciones } });
  return { titulo: 'T', secciones, palabrasTotales: 130, palabrasObjetivo: 130 };
};
historial.guardarEntrada = () => {};
videoRemotion.modoRender = () => 'ffmpeg';
const pipeline = require('../pipelines/largo');
guionLargo.generarGuionLargo = reales.generarGuionLargo;
escenasLargo.dirigirArte = reales.dirigirArte;

fs.mkdirSync(DIR_LARGO, { recursive: true });
function limpiarId(t, id) {
  t.after(() => {
    for (const f of fs.readdirSync(DIR_LARGO)) if (f.startsWith(id)) fs.rmSync(path.join(DIR_LARGO, f), { recursive: true, force: true });
  });
}

// ── Loading / listing / validation ─────────────────────────────────────────

test('listarPerfilesLargo: idiomas first, motivacion listed, public shape only', () => {
  const lista = listarPerfilesLargo();
  assert.equal(lista[0].id, 'idiomas');
  const claves = ['id', 'nombre', 'descripcion', 'requiereIdioma', 'idioma', 'minutos', 'formatos', 'defaults'];
  for (const p of lista) assert.deepEqual(Object.keys(p).sort(), [...claves].sort());
  const m = lista.find(p => p.id === 'motivacion');
  assert.ok(m, 'motivacion profile listed');
  assert.equal(m.requiereIdioma, false);
  assert.equal(m.idioma, 'es');
  assert.deepEqual(m.minutos, { min: 5, max: 20, default: 10 });
  assert.deepEqual(m.formatos, ['monologo']);
  assert.deepEqual(m.defaults, { formato: 'monologo', genero: 'femenino', segundosPorImagen: 10, tts: 'google' });
  // Niches without a largo/ folder are not long-video profiles
  assert.ok(!lista.some(p => p.id === 'curiosidades'));
});

test('cargarPerfilLargo idiomas: historical limits, cards and prompts from prompts/largo and prompts/curso', () => {
  const p = cargarPerfilLargo('idiomas');
  assert.equal(p.requiereIdioma, true);
  assert.equal(p.idioma, null);
  assert.deepEqual(p.minutos, { min: 3, max: parseInt(process.env.LARGO_MAX_MINUTOS) || 30, default: 10 });
  assert.deepEqual(p.formatos, ['monologo', 'dialogo']);
  assert.equal(p.palabrasPorMinuto, 140);
  assert.deepEqual(p.tarjetas, ['puntosClave', 'ejemplos', 'tabla', 'quiz']);
  assert.equal(p.render, null);
  assert.equal(p.youtube.categoria, '27');
  assert.equal(p.prompts.esquema, leerPromptArchivo('largo', 'esquema.txt'));
  assert.equal(p.prompts.directorEscenas, leerPromptArchivo('largo', 'director-escenas.txt'));
  assert.equal(p.prompts.youtubeTitulo, leerPromptArchivo('curso', 'youtube-titulo.txt'));
  assert.deepEqual(pipeline.LIMITES, pipeline.limitesDe(p));
});

test('cargarPerfilLargo motivacion: own prompts, fallbacks to prompts/largo, niche language', () => {
  const p = cargarPerfilLargo('motivacion');
  assert.equal(p.idioma, 'es');
  assert.equal(p.nombreNicho, 'Motivación');
  assert.equal(p.render, 'remotion');
  assert.equal(p.musica, true);
  assert.equal(p.palabrasPorMinuto, 130);
  assert.equal(p.youtube.categoria, '22');
  assert.deepEqual(p.tarjetas, ['frasesClave', 'cita', 'principio', 'pregunta']);
  assert.ok(p.ttsInstrucciones && p.ttsInstrucciones.length > 20);
  const propio = f => fs.readFileSync(path.join(__dirname, '..', 'nichos', 'motivacion', 'largo', f), 'utf-8');
  assert.equal(p.prompts.esquema, propio('esquema.txt'));
  assert.equal(p.prompts.youtubeTitulo, propio('youtube-titulo.txt'));
  assert.equal(p.prompts.formatoDialogo, leerPromptArchivo('largo', 'formato-dialogo.txt'), 'missing prompt falls back');
  assert.match(p.textos.reglaFinal, /subscribe/);
  assert.equal(p.textos.tipoFormato.dialogo, 'two-voice dialogue', 'missing per-format text falls back to idiomas');
});

test('cargarPerfilLargo: rejects path traversal, unknown ids and niches without largo/', () => {
  for (const id of ['../idiomas', '..', 'a/b', 'a\\b', 'motivacion/../x', '', 'x'.repeat(65), null, 42, {}]) {
    assert.throws(() => cargarPerfilLargo(id), /inválido/, String(id));
  }
  assert.throws(() => cargarPerfilLargo('no_existe_nunca'), /no encontrado/);
  assert.throws(() => cargarPerfilLargo('curiosidades'), /no encontrado/);
});

test('cargarPerfilLargo returns an independent copy', () => {
  const a = cargarPerfilLargo('motivacion');
  a.tarjetas.push('quiz');
  a.prompts.esquema = 'x';
  const b = cargarPerfilLargo('motivacion');
  assert.deepEqual(b.tarjetas, ['frasesClave', 'cita', 'principio', 'pregunta']);
  assert.notEqual(b.prompts.esquema, 'x');
});

test('normalizarConfig: clamps and filters untrusted config values', () => {
  const previo = process.env.LARGO_MAX_MINUTOS;
  delete process.env.LARGO_MAX_MINUTOS;
  try {
    const c = normalizarConfig({
      minutos: { min: 4, max: 50, default: 99 }, formatos: ['dialogo', 'rap'], tarjetas: ['cita', 'evil', 'cita', '__proto__'],
      defaults: { formato: 'monologo', genero: 'robot', tts: 'x', segundosPorImagen: 500 }, palabrasPorMinuto: 9999,
      render: 'blender', musica: false, youtube: { categoria: '1; DROP' }, ttsInstrucciones: 'y'.repeat(5000),
    }, 'demo', { nicho: { nombre: 'Demo', idioma: 'fr', youtube: { categoria: '24' } } });
    assert.deepEqual(c.minutos, { min: 4, max: 50, default: 50 });
    assert.deepEqual(c.formatos, ['dialogo']);
    assert.equal(c.defaults.formato, 'dialogo');
    assert.equal(c.defaults.genero, 'masculino');
    assert.equal(c.defaults.tts, 'google');
    assert.equal(c.defaults.segundosPorImagen, 120);
    assert.deepEqual(c.tarjetas, ['cita']);
    assert.equal(c.palabrasPorMinuto, 140);
    assert.equal(c.render, null);
    assert.equal(c.musica, false);
    assert.equal(c.youtube.categoria, '24', 'invalid profile category falls back to the niche one');
    assert.equal(c.idioma, 'fr');
    assert.equal(c.ttsInstrucciones.length, 1000);
    assert.equal(c.pausas, null);
    assert.deepEqual(normalizarConfig({ pausas: { parrafo: 99, frase: 'x', pregunta: 0 } }, 'x').pausas, { parrafo: 2.5, frase: 0.8, pregunta: 0, suspenso: 1.4 });
    assert.throws(() => normalizarConfig({ minutos: { min: 10, max: 5 } }, 'demo'), /mayor/);
    process.env.LARGO_MAX_MINUTOS = '12';
    assert.equal(normalizarConfig({ minutos: { max: 20 } }, 'demo').minutos.max, 12, 'global cap applies');
  } finally {
    if (previo === undefined) delete process.env.LARGO_MAX_MINUTOS; else process.env.LARGO_MAX_MINUTOS = previo;
  }
});

// ── visual per profile ─────────────────────────────────────────────────────

test('sanitizarVisual keeps only the profile cards', () => {
  const crudo = {
    puntosClave: ['p'], ejemplos: ['e'], tabla: null, quiz: null,
    frasesClave: ['Empieza hoy.'], cita: { texto: 'c', autor: 'a' }, principio: { numero: 1, titulo: 't' }, pregunta: '¿Y tú?',
  };
  assert.deepEqual(Object.keys(sanitizarVisual(crudo)), ['puntosClave', 'ejemplos', 'tabla', 'quiz'], 'default = idiomas');
  const m = sanitizarVisual(crudo, cargarPerfilLargo('motivacion').tarjetas);
  assert.deepEqual(m, { frasesClave: ['Empieza hoy.'], cita: { texto: 'c', autor: 'a' }, principio: { numero: 1, titulo: 't' }, pregunta: '¿Y tú?' });
  assert.equal(sanitizarVisual({ puntosClave: ['solo idiomas'] }, ['frasesClave', 'cita']), null);
});

test('sanitizarVisual: motivational cards are type-checked and size-capped', () => {
  const T = ['frasesClave', 'cita', 'principio', 'pregunta'];
  const trece = Array.from({ length: 13 }, (_, i) => `p${i}`).join(' ');
  const v = sanitizarVisual({
    frasesClave: ['  Uno  ', trece, 5, '', { a: 1 }, 'Dos', 'Tres', 'Cuatro'],
    cita: { texto: 'Sin autor' },
    principio: { numero: 2, titulo: 'uno dos tres cuatro cinco seis siete ocho' },
    pregunta: Array.from({ length: 16 }, () => 'q').join(' '),
  }, T);
  assert.deepEqual(v.frasesClave, ['Uno', '5', 'Dos'], 'max 3, ≤12 words, strings only');
  assert.equal(v.cita, null, 'author is mandatory');
  assert.equal(v.principio.titulo, 'uno dos tres cuatro cinco seis');
  assert.equal(v.pregunta, null, '>15 words');
  assert.equal(sanitizarVisual({ principio: { numero: '1', titulo: 't' } }, T), null);
  assert.equal(sanitizarVisual({ principio: { numero: 0, titulo: 't' } }, T), null);
  assert.equal(sanitizarVisual({ cita: { texto: 'x\ny', autor: ' Séneca ' } }, T).cita.texto, 'x y');
  assert.equal(sanitizarVisual({ pregunta: { x: 1 } }, T), null);
});

test('ajustarVisualAlTexto drops cards that are not spoken literally', () => {
  const visual = {
    frasesClave: ['El fuego no eligió.', 'Nunca dicha'], cita: { texto: 'El genio es trabajo', autor: 'X' },
    principio: { numero: 1, titulo: 'Empieza' }, pregunta: '¿Qué harías tú?',
  };
  const r = ajustarVisualAlTexto(visual, 'Esa noche… ¡el FUEGO no eligió! Y entonces: ¿qué harías tú? Ella sabía que el genio es trabajo.');
  assert.deepEqual(r.frasesClave, ['El fuego no eligió.']);
  assert.deepEqual(r.cita, visual.cita);
  assert.equal(r.pregunta, '¿Qué harías tú?');
  assert.deepEqual(visual.frasesClave.length, 2, 'input not mutated');
  assert.equal(ajustarVisualAlTexto({ frasesClave: ['nada'], cita: null, principio: null, pregunta: null }, 'otra cosa'), null);
  assert.equal(ajustarVisualAlTexto({ frasesClave: ['ego'], principio: { numero: 1, titulo: 't' } }, 'el fuego').frasesClave.length, 0, 'whole words only');
});

test('describirTarjetas lists exactly the profile cards', () => {
  const d = describirTarjetas(['frasesClave', 'pregunta']);
  assert.match(d, /"frasesClave"/);
  assert.match(d, /"pregunta"/);
  assert.doesNotMatch(d, /"quiz"|"cita"/);
});

test('planificar per profile: words per minute and section bounds', () => {
  const m = cargarPerfilLargo('motivacion');
  assert.deepEqual(planificar(10), { numSecciones: 5, palabrasPorSeccion: 280, palabrasTotales: 1400 });
  assert.equal(planificar(10, m).palabrasTotales, 1300);
  assert.equal(planificar(5, m).numSecciones, 5, 'min sections');
  assert.equal(planificar(20, m).numSecciones, 7, 'max sections');
});

// ── Idiomas prompts identical to the pre-profile render ────────────────────

const legado = (carpeta, archivo, vars) => renderPrompt(leerPromptArchivo(carpeta, archivo), vars).replace(/\s+$/, '');
const lineaLista = items => (items.length ? items.map(e => `"${e}"`).join(' | ') : '(none)');

const ESQUEMA_MOCK = {
  titulo: 'Lektion',
  secciones: [
    { titulo: 'Eins', contenido: 'a', visual: { puntosClave: ['p1'], ejemplos: [{ texto: 'Ich lerne.', traduccion: 'Aprendo.' }], tabla: { titulo: 'T', columnas: ['a', 'b'], filas: [['1', '2']] }, quiz: { pregunta: 'q?', opciones: ['x', 'y'], correcta: 1 } } },
    { titulo: 'Zwei', contenido: 'b', visual: null },
    { titulo: 'Drei', contenido: 'c', visual: null },
  ],
};

async function promptsGuion(opciones) {
  llamadas.length = 0;
  responder = body => (body.response_format ? JSON.stringify(ESQUEMA_MOCK) : 'Wort '.repeat(200) + '\n###EJEMPLOS###\nBeispiel.');
  await guionLargo.generarGuionLargo(opciones);
  return llamadas.map(l => l.body.messages[0].content);
}

test('idiomas: outline and section prompts are identical to the legacy render (with and without explicit profile)', async () => {
  for (const formato of ['monologo', 'dialogo']) {
    const base = { tema: 'Dativ', idioma: 'de', nivel: 'B1', minutos: 4, formato, palabras: 'trotzdem, obwohl' };
    const sinPerfil = await promptsGuion(base);
    const conPerfil = await promptsGuion({ ...base, perfil: cargarPerfilLargo('idiomas') });
    assert.deepEqual(conPerfil, sinPerfil);

    const esquema = legado('largo', 'esquema.txt', {
      tema: 'Dativ', nivel: 'B1', minutos: 4, idioma_nombre: LANG_NAMES.de,
      tipo_formato: formato === 'dialogo' ? 'two-voice dialogue' : 'single-narrator',
      palabras_linea: '\nThese words/phrases must be taught across the lesson (distribute them among sections): trotzdem, obwohl\n',
      num_secciones: 3, minutos_por_seccion: 1.3,
    });
    assert.equal(sinPerfil[0], esquema);

    const s = ESQUEMA_MOCK.secciones[0];
    const seccion1 = legado('largo', 'seccion.txt', {
      tema: 'Dativ', nivel: 'B1', total: 3, numero: 1, idioma_nombre: LANG_NAMES.de, titulo_leccion: 'Lektion',
      indice: '1. Eins  ← CURRENT\n2. Zwei\n3. Drei', titulo_seccion: 'Eins', contenido: 'a',
      puntos_clave: lineaLista(['p1']), ejemplos_obligatorios: lineaLista(['Ich lerne.']),
      tabla_quiz: 'A table is shown on screen ("T": a / b); explain its content (do not describe its columns or layout).\n'
        + 'Include this quiz as a pattern interrupt (ask it, give a moment to think, then the answer): q? Options: x / y. Correct: y.\n',
      ejemplos_usados: '', contexto: '',
      reglas_formato: legado('largo', formato === 'dialogo' ? 'formato-dialogo.txt' : 'formato-monologo.txt', {}),
      palabras_objetivo: 187, palabras_min: 168, palabras_max: 206,
      regla_inicio: 'Opening: the very first 1-2 sentences are a concrete hook (a common mistake, a surprising contrast, a real-life situation or exactly what the viewer will be able to say after this video). Never start with a welcome or "today we will learn". After the hook, at most one short welcome sentence, then a roadmap in one or two sentences.',
      regla_final: 'Do NOT say goodbye or conclude the lesson; end with a natural one-sentence transition to the next section.',
    });
    assert.equal(sinPerfil[1], seccion1);
    assert.match(sinPerfil[2], /Example sentences already used in previous sections \(do NOT reuse them\): "Ich lerne\." \| "Beispiel\."/);
    assert.match(sinPerfil[3], /except briefly in the final recap/);
    assert.match(sinPerfil[3], /Close the lesson with a fast recap/);
  }
});

test('idiomas: art director prompts are identical to the legacy render', async () => {
  llamadas.length = 0;
  responder = body => {
    const p = body.messages[0].content;
    return /Return JSON: \{"estilo"/.test(p) ? JSON.stringify({ estilo: 'flat', personajes: 'P' }) : JSON.stringify({ escenas: [] });
  };
  const escenas = [{ n: 1, texto: 'F: Hallo. M: Hi.' }];
  await escenasLargo.dirigirArte(escenas, { titulo: 'L', tema: 'Dativ', idioma: 'de', nivel: 'B1', formato: 'dialogo', secciones: [{ titulo: 'Eins' }] });
  const estilo = renderPrompt(leerPromptArchivo('largo', 'director-estilo.txt'), {
    titulo: 'L', tema: 'Dativ', nivel: 'B1', idioma: LANG_NAMES.de, formato: 'two-voice dialogue', secciones: '1. Eins',
    personajes: 'two recurring characters that appear in most scenes: "F", a female teacher who explains, and "M", a male learner who asks and practices. Describe both precisely (age, hair, clothing, colors) so they look identical in every image.',
  });
  const lote = renderPrompt(leerPromptArchivo('largo', 'director-escenas.txt'), {
    titulo: 'L', idioma: LANG_NAMES.de, guia: 'flat\nRecurring characters: P', cantidad: 1,
    formatoNota: 'F = female teacher, M = male learner', escenas: 'Scene 1:\n"""F: Hallo. M: Hi."""',
  });
  assert.equal(llamadas[0].body.messages[0].content, estilo);
  assert.equal(llamadas[1].body.messages[0].content, lote);
  assert.equal(escenas[0].prompt, 'A scene illustrating this part of the lesson: F: Hallo. M: Hi.');
});

// ── Motivation profile prompts ─────────────────────────────────────────────

test('motivacion: prompts render without leftovers, cards are enforced against the spoken text', async () => {
  const perfil = cargarPerfilLargo('motivacion');
  llamadas.length = 0;
  responder = body => (body.response_format
    ? JSON.stringify({ titulo: 'T', secciones: [
      { titulo: 'A', contenido: 'x', visual: { frasesClave: ['El fuego no eligió.'], pregunta: '¿Qué harías tú?', puntosClave: ['no'] } },
      ...[1, 2, 3].map(n => ({ titulo: `P${n}`, contenido: 'x', visual: { principio: { numero: n, titulo: `Principio ${n}` }, cita: { texto: 'Nunca dicha', autor: 'Séneca' } } })),
      { titulo: 'Z', contenido: 'x', visual: null },
    ] })
    : 'El fuego no eligió. ' + 'palabra '.repeat(260) + '\n###EJEMPLOS###\nEdison');
  const guion = await guionLargo.generarGuionLargo({ tema: 'Volver a empezar', idioma: 'es', nivel: null, minutos: 10, formato: 'monologo', perfil });
  const prompts = llamadas.map(l => l.body.messages[0].content);
  assert.equal(prompts.length, 6);
  for (const p of prompts) assert.ok(!/\{\{\w+\}\}/.test(p), 'no unrendered placeholders');
  assert.match(prompts[0], /"frasesClave"/);
  assert.doesNotMatch(prompts[0], /"puntosClave"/);
  assert.match(prompts[0], /EXACTLY 5 sections/);
  assert.match(prompts[2], /principle number 1: "Principio 1"/);
  assert.match(prompts[2], /Stories, people and examples already used/);
  assert.match(prompts[5], /subscribe/);
  assert.deepEqual(guion.secciones[0].visual, { frasesClave: ['El fuego no eligió.'], cita: null, principio: null, pregunta: null });
  assert.equal(guion.secciones[1].visual.cita, null, 'unspoken quote removed');
  assert.deepEqual(guion.secciones[1].visual.principio, { numero: 1, titulo: 'Principio 1' });
  assert.equal(guion.secciones[4].visual, null);
});

test('generarMetadatosLargo uses the profile YouTube prompts', async () => {
  const perfil = cargarPerfilLargo('motivacion');
  llamadas.length = 0;
  responder = body => (/tags/i.test(body.messages[0].content.split('\n')[0]) ? '#motivación, disciplina, , hábitos' : '"Título"');
  const r = await yt.generarMetadatosLargo('Volver a empezar', 'extracto', perfil);
  assert.equal(r.titulo, 'Título');
  assert.deepEqual(r.tags, ['motivación', 'disciplina', 'hábitos']);
  const prompts = llamadas.map(l => l.body.messages[0].content);
  assert.ok(prompts.some(p => /Max 70 characters/.test(p) && /Volver a empezar/.test(p)));
  for (const p of prompts) assert.ok(!/\{\{\w+\}\}/.test(p));
});

test('motivacion: title and thumbnail see the whole script; the thumbnail answer is validated', async () => {
  const perfil = cargarPerfilLargo('motivacion');
  const guion = `${'x '.repeat(400)}FINAL_DEL_GUION`;
  llamadas.length = 0;
  responder = () => 'ok';
  await yt.generarMetadatosLargo('t', guion, perfil);
  assert.ok(llamadas.every(l => l.body.messages[0].content.includes('FINAL_DEL_GUION')));

  const escenas = [{ n: 3, prompt: 'una' }, { n: 7, prompt: 'dos' }];
  const pedir = async r => { responder = () => JSON.stringify(r); return yt.elegirPortada('T', guion, escenas, perfil); };
  assert.deepEqual(await pedir({ texto: '«Empieza  cansado»', escena: 7 }), { texto: 'Empieza cansado', escena: 7 });
  assert.deepEqual(await pedir({ texto: 'uno dos tres cuatro cinco', escena: 99 }), { texto: null, escena: null });
  const prompt = llamadas.at(-1).body.messages[0].content;
  assert.match(prompt, /7\. dos/);
  assert.ok(!/\{\{\w+\}\}/.test(prompt));
  assert.equal(cargarPerfilLargo('idiomas').prompts.youtubeMiniatura, undefined);
  assert.equal(await yt.elegirPortada('T', guion, escenas, cargarPerfilLargo('idiomas')), null);
});

// ── Music per profile ──────────────────────────────────────────────────────

test('elegirMusicaPerfil: profile folder first, then assets/musica, false when disabled', (t) => {
  const previo = process.env.LARGO_MUSICA;
  delete process.env.LARGO_MUSICA;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'musica-'));
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true });
    if (previo !== undefined) process.env.LARGO_MUSICA = previo;
  });
  fs.writeFileSync(path.join(dir, 'general.mp3'), 'x');
  assert.equal(video.elegirMusicaPerfil({ id: 'motivacion', musica: true }, 's', dir), path.join(dir, 'general.mp3'));
  fs.mkdirSync(path.join(dir, 'motivacion'));
  fs.writeFileSync(path.join(dir, 'motivacion', 'epica.mp3'), 'x');
  assert.equal(video.elegirMusicaPerfil({ id: 'motivacion', musica: true }, 's', dir), path.join(dir, 'motivacion', 'epica.mp3'));
  assert.equal(video.elegirMusicaPerfil({ id: 'idiomas', musica: true }, 's', dir), path.join(dir, 'general.mp3'));
  assert.equal(video.elegirMusicaPerfil({ id: '../motivacion', musica: true }, 's', dir), path.join(dir, 'general.mp3'));
  assert.equal(video.elegirMusicaPerfil({ id: 'motivacion', musica: false }, 's', dir), false);
});

// ── construirParams ────────────────────────────────────────────────────────

test('construirParams idiomas: same defaults as the historical route', () => {
  const p = pipeline.construirParams({ tema: '  Dativ  ', idioma: 'de', nivel: 'B1' });
  assert.match(p.id, /^largo-[0-9a-f-]{36}$/);
  assert.deepEqual({ ...p, id: undefined }, {
    id: undefined, nicho: 'idiomas', tema: 'Dativ', idioma: 'de', nivel: 'B1', formato: 'monologo', genero: 'masculino',
    tts: 'google', modo: 'video', palabras: '', minutos: 10, segundosPorImagen: pipeline.LIMITES.segundosPorImagen,
    apiImagen: 'google', modeloImagen: 'gemini-2.5-flash-image',
    youtube: { subirYoutube: false, canalYoutube: null, privacidadYoutube: 'private', publicarYoutubeEn: null },
  });
  const q = pipeline.construirParams({
    nicho: 'idiomas', tema: 't', idioma: 'fr', nivel: 'C1', formato: 'dialogo', genero: 'femenino', tts: 'openai',
    minutos: '999', segundosPorImagen: 1, modo: 'guion', palabras: ' a, b ', apiImagen: 'google',
  });
  assert.equal(q.formato, 'dialogo');
  assert.equal(q.minutos, pipeline.LIMITES.maxMinutos);
  assert.equal(q.segundosPorImagen, 10);
  assert.equal(q.modo, 'guion');
  assert.equal(q.palabras, 'a, b');
  assert.equal(q.apiImagen, 'google');
});

test('construirParams motivacion: profile defaults and limits, language from the niche', () => {
  const p = pipeline.construirParams({ nicho: 'motivacion', tema: 'Disciplina', idioma: 'de', nivel: 'A1', formato: 'dialogo', minutos: 2 });
  assert.equal(p.nicho, 'motivacion');
  assert.equal(p.idioma, 'es');
  assert.equal(p.nivel, null);
  assert.equal(p.formato, 'monologo', 'format not offered by the profile');
  assert.equal(p.genero, 'femenino');
  assert.equal(p.minutos, 5);
  assert.equal(p.segundosPorImagen, 10);
  assert.equal(pipeline.construirParams({ nicho: 'motivacion', tema: 't' }).minutos, 10);
  assert.equal(pipeline.construirParams({ nicho: 'motivacion', tema: 't', minutos: 45 }).minutos, 20);
});

test('construirParams: validation errors are ErrorValidacion', () => {
  const casos = [
    { nicho: 'no_existe', tema: 't' },
    { nicho: '../idiomas', tema: 't' },
    { nicho: 'curiosidades', tema: 't' },
    { tema: 't' },
    { tema: 't', idioma: 'de' },
    { tema: 't', idioma: 'xx', nivel: 'B1' },
    { tema: 't', idioma: 'de', nivel: 'Z9' },
    { nicho: 'motivacion', tema: '   ' },
    { nicho: 'motivacion', tema: 't', id: '../../x' },
  ];
  for (const datos of casos) assert.throws(() => pipeline.construirParams(datos), e => e instanceof ErrorValidacion, JSON.stringify(datos));
});

// ── Checkpoint compatibility ───────────────────────────────────────────────

test('pipeline: params without nicho run as idiomas; a state without nicho resumes as idiomas', async (t) => {
  const id = 'largo-' + require('crypto').randomUUID();
  limpiarId(t, id);
  const base = pipeline.construirParams({ id, tema: 'T', idioma: 'de', nivel: 'B1', modo: 'guion' });
  delete base.nicho;
  await pipeline.ejecutarSinCola(base, () => {});
  assert.equal(recibido.guion.perfil.id, 'idiomas');
  const estado = pipeline.cargarEstado(id);
  assert.equal(estado.params.nicho, 'idiomas');

  // Simulate a checkpoint written before profiles existed, with a pending stage
  delete estado.params.nicho;
  estado.etapas = [];
  fs.writeFileSync(path.join(DIR_LARGO, `${id}-estado.json`), JSON.stringify(estado));
  const item = pipeline.listarArchivos().find(a => a.id === id);
  assert.equal(item.nicho, 'idiomas');
  assert.equal(item.reanudable, true);
  recibido.guion = null;
  await pipeline.reanudar(id, () => {});
  assert.equal(recibido.guion.perfil.id, 'idiomas');
  assert.equal(pipeline.cargarEstado(id).params.nicho, 'idiomas');
});

test('pipeline: motivacion job passes its profile and persists nicho', async (t) => {
  const id = 'largo-' + require('crypto').randomUUID();
  limpiarId(t, id);
  const eventos = [];
  const meta = await pipeline.ejecutarSinCola(
    pipeline.construirParams({ id, nicho: 'motivacion', tema: 'T', modo: 'guion' }),
    (ev, datos) => eventos.push({ ev, datos }),
  );
  assert.equal(recibido.guion.perfil.id, 'motivacion');
  assert.equal(recibido.guion.idioma, 'es');
  assert.equal(meta.nicho, 'motivacion');
  assert.equal(eventos.find(e => e.ev === 'guion_listo').datos.minutosEstimados, 1, '130 words / 130 wpm');
  assert.equal(pipeline.cargarEstado(id).params.nicho, 'motivacion');
});

test('pipeline: an unknown nicho fails before writing a checkpoint', async (t) => {
  const id = 'largo-' + require('crypto').randomUUID();
  limpiarId(t, id);
  const eventos = [];
  await assert.rejects(pipeline.ejecutarSinCola({ ...pipeline.construirParams({ id, tema: 'T', idioma: 'de', nivel: 'B1' }), nicho: '../x' }, ev => eventos.push(ev)));
  assert.deepEqual(eventos, ['pipeline_error']);
  assert.equal(pipeline.cargarEstado(id), null);
});

// ── Routes ─────────────────────────────────────────────────────────────────

test('routes: GET /largo/perfiles and POST /largo/generar validation', async (t) => {
  const express = require('express');
  const app = express();
  app.use(express.json());
  app.use(require('../routes/largo'));
  const server = app.listen(0, '127.0.0.1');
  await new Promise(r => server.once('listening', r));
  t.after(() => server.close());
  const base = `http://127.0.0.1:${server.address().port}`;

  const perfilesHttp = await (await fetch(`${base}/largo/perfiles`)).json();
  assert.deepEqual(perfilesHttp.map(p => p.id), listarPerfilesLargo().map(p => p.id));
  assert.deepEqual(await (await fetch(`${base}/largo/config`)).json(), pipeline.LIMITES);

  const post = body => fetch(`${base}/largo/generar`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  assert.equal((await post({ nicho: '../x', tema: 't' })).status, 400);
  assert.equal((await post({ nicho: 'curiosidades', tema: 't' })).status, 400);
  assert.equal((await post({ nicho: 'motivacion' })).status, 400);
});

test('thumbnail: the model looks at the shortlisted images before choosing', async () => {
  const perfil = cargarPerfilLargo('motivacion');
  const escenas = [{ n: 3, prompt: 'una' }, { n: 7, prompt: 'dos' }, { n: 9, prompt: 'tres' }];
  const vistas = [];
  const verImagen = async e => { vistas.push(e.n); return Buffer.from('jpg'); };
  let eleccion = { escena: 9 };
  responder = body => {
    const c = body.messages[0].content;
    if (typeof c === 'string') return JSON.stringify({ texto: 'Vuelve hoy', escenas: [7, 9, 99, 7] });
    assert.equal(c.filter(x => x.type === 'image_url').length, 2);
    assert.match(c[0].text, /scene 7, scene 9/);
    assert.doesNotMatch(c[0].text, /\{\{\w+\}\}/);
    return JSON.stringify(eleccion);
  };
  assert.deepEqual(await yt.elegirPortada('T', 'g', escenas, perfil, verImagen), { texto: 'Vuelve hoy', escena: 9 });
  assert.deepEqual(vistas, [7, 9]);
  eleccion = { escena: 3 };
  assert.equal((await yt.elegirPortada('T', 'g', escenas, perfil, verImagen)).escena, 7, 'an answer outside the shortlist is ignored');
  const falla = async () => { throw new Error('no ffmpeg'); };
  assert.equal((await yt.elegirPortada('T', 'g', escenas, perfil, falla)).escena, 7);
});
