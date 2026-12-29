// Whole-video shot planning with axios mocked: no paid API is called.
process.env.OPENAI_API_KEY = 'test';
const test = require('node:test');
const assert = require('node:assert/strict');
const axios = require('axios');

let responder;
const prompts = [];
axios.post = async (url, body) => {
  const p = body.messages[0].content;
  prompts.push(p);
  return { data: { choices: [{ message: { content: JSON.stringify(responder(p)) }, finish_reason: 'stop' }] } };
};

const { dirigirArte, componerPrompt } = require('../services/escenasLargo');
const { detectarExcesos, topeMotivo } = require('../services/planVisual');
const { cargarPerfilLargo } = require('../services/perfilesLargo');

const TOTAL = 30;
const crearEscenas = () => Array.from({ length: TOTAL }, (_, i) => ({ n: i + 1, texto: `Frase ${i + 1}.` }));
const ctx = () => ({ titulo: 'T', tema: 't', idioma: 'es', nivel: null, formato: 'monologo', secciones: [{ titulo: 'S', texto: 'Hola.' }], perfil: cargarPerfilLargo('motivacion') });
const plano = (n, extra) => ({ n, sujeto: `a boat number ${n}`, lugar: `harbor ${n}`, momento: 'dawn', encuadre: 'wide', personaje: null, ...extra });
const GUIA = { estilo: 'E', reparto: [{ id: 'ana', descripcion: 'a red-haired fisher' }, { id: 'luis', descripcion: 'an old baker' }] };
const lote = p => ({ escenas: [...p.matchAll(/^Scene (\d+):$/gm)].map(m => ({ n: +m[1], prompt: `P${m[1]}`, texto: '' })) });

test('detectarExcesos caps motifs and places, sparing scenes spread along the video', () => {
  const plan = Array.from({ length: TOTAL }, (_, i) => plano(i + 1, i < 10 ? { sujeto: 'her hands' } : i < 18 ? { lugar: 'Kitchen' } : {}));
  const excesos = detectarExcesos(plan, TOTAL);
  const conMotivo = [...excesos].filter(([, v]) => v.includes('close-ups of hands')).map(([n]) => n);
  assert.equal(conMotivo.length, 10 - topeMotivo(TOTAL));
  assert.ok(!conMotivo.includes(1) && !conMotivo.includes(6), 'survivors are not all at the start');
  assert.ok([...excesos.values()].flat().includes('the place "Kitchen"'));
});

test('motivacion: one plan for all scenes, excess replanned, each batch follows it and each image gets one lead', async () => {
  prompts.length = 0;
  responder = p => {
    if (/"estilo"/.test(p)) return GUIA;
    if (/CORRECTION ROUND/.test(p)) return { plan: Array.from({ length: TOTAL }, (_, i) => plano(i + 1, { sujeto: `a lighthouse ${i + 1}` })) };
    if (/"plan"/.test(p)) return { plan: Array.from({ length: TOTAL }, (_, i) => plano(i + 1, i < 8 ? { sujeto: 'hands on a desk', personaje: 'ana' } : { personaje: 'nadie' })) };
    return lote(p);
  };
  const escenas = crearEscenas();
  const guia = await dirigirArte(escenas, ctx());
  for (const p of prompts) assert.doesNotMatch(p, /\{\{\w+\}\}/);
  assert.equal(prompts.filter(p => /CORRECTION ROUND/.test(p)).length, 1);
  const lotes = prompts.filter(p => /Shot plan: /.test(p) && !/"plan"/.test(p));
  assert.equal(lotes.length, 3);
  const texto = lotes.join('\n');
  assert.equal(texto.match(/Shot plan: hands on a desk/g).length, topeMotivo(TOTAL), 'the cap holds after the correction');
  assert.match(texto, /Keep out of frame: close-ups of hands, desks and tables/);
  assert.equal(escenas[0].personaje, 'ana');
  assert.equal(escenas[20].personaje, undefined, 'unknown cast ids are dropped');

  const conAna = componerPrompt(guia, escenas[0], 'horizontal');
  assert.match(conAna, /red-haired fisher/);
  assert.doesNotMatch(conAna, /old baker/);
  assert.doesNotMatch(componerPrompt(guia, escenas[20], 'horizontal'), /red-haired|old baker/);
});

test('anchored scenes may repeat their place and keep it when a motif has to go', async () => {
  const coro = Array.from({ length: TOTAL }, (_, i) => plano(i + 1, i < 12 ? { lugar: 'Choir room', ancla: true } : {}));
  assert.equal(detectarExcesos(coro, TOTAL).size, 0);
  assert.ok(detectarExcesos(coro.map(p => ({ ...p, ancla: false })), TOTAL).size > 0);

  prompts.length = 0;
  responder = p => {
    if (/"estilo"/.test(p)) return GUIA;
    if (/CORRECTION ROUND/.test(p)) return { plan: coro.map(c => ({ ...c, sujeto: `singing ${c.n}`, lugar: 'Shower' })) };
    if (/"plan"/.test(p)) return { plan: coro.map(c => (c.n <= 6 ? { ...c, sujeto: 'her hands', personaje: 'ana' } : c)) };
    return lote(p);
  };
  await dirigirArte(crearEscenas(), ctx());
  assert.match(prompts.find(p => /CORRECTION ROUND/.test(p)), /ANCHORED: keep the place "Choir room"/);
  const lotes = prompts.filter(p => /Shot plan: /.test(p) && !/"plan"/.test(p)).join('\n');
  assert.match(lotes, /Shot plan: singing \d+; place: Choir room/);
  assert.doesNotMatch(lotes, /Shower/);
});

test('split screens and app screens are replanned, and never reach the image prompt', async () => {
  assert.deepEqual([...detectarExcesos([plano(1, { sujeto: 'A split-screen of two people' }), plano(2, { sujeto: 'a YouTube page' }), plano(3)], TOTAL).keys()], [1, 2]);
  responder = p => {
    if (/"estilo"/.test(p)) return GUIA;
    if (/"plan"/.test(p)) return { plan: Array.from({ length: TOTAL }, (_, i) => plano(i + 1)) };
    const r = lote(p);
    r.escenas[0].prompt = 'A YouTube screen with a subscribe button';
    return r;
  };
  const escenas = crearEscenas();
  await dirigirArte(escenas, ctx());
  assert.equal(escenas[0].prompt, 'a boat number 1. Setting: harbor 1. dawn. wide shot.');
  assert.equal(escenas[1].prompt, 'P2');
});

test('a failed plan falls back to independent batches', async () => {
  responder = p => (/"estilo"/.test(p) ? { estilo: 'E', personajes: 'P' } : /"plan"/.test(p) ? { plan: [] } : lote(p));
  const escenas = crearEscenas();
  const guia = await dirigirArte(escenas, ctx());
  assert.ok(escenas.every(e => /^P\d+$/.test(e.prompt)));
  assert.match(componerPrompt(guia, escenas[0], 'horizontal'), /Recurring characters: P/);
});
