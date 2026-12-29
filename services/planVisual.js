const { chat } = require('./guionLargo');
const { renderPrompt } = require('../utils/prompts');

const FRACCION_MOTIVO = 0.08;
const FRACCION_LUGAR = 0.15;
const RONDAS_CORRECCION = 2;
const TOKENS_POR_ESCENA = 130;
// gpt-4o rejects requests above 16384 output tokens
const MAX_TOKENS_PLAN = 16000;
const MAX_CHARS_ESCENA = 260;
const MAX_CHARS_CAMPO = 200;

/** Motifs the art director falls back to; each one is capped across the whole video. */
const MOTIVOS = {
  'close-ups of hands': /\b(hands?|fingers?|palms?|fists?)\b/i,
  'desks and tables': /\b(desks?|tables?|workbench(es)?)\b/i,
  'writing or drawing': /\b(writ(es?|ing|ten)|draw(s|ing|n)?|sketch(es|ing)?|pens?|pencils?)\b/i,
  'notebooks and books': /\b(notebooks?|sketchbooks?|journals?|diary|diaries|books?|papers?)\b/i,
  'calendars and clocks': /\b(calendars?|clocks?|hourglass(es)?|watch face)\b/i,
  'stairs': /\b(stairs?|stairways?|staircases?|stairwells?)\b/i,
  'windows': /\bwindows?\b/i,
  'seedlings and sprouts': /\b(seedlings?|sprouts?|saplings?)\b/i,
};

/** Shots an image model never solves well, or that break the film look; rejected wherever they appear. */
const PROHIBIDO = /\b(split[- ]?screens?|collages?|montages?|side[- ]by[- ]side|youtube|subscribe|user interface|app interface|web ?(site|page)s?)\b/i;
const MOTIVO_PROHIBIDO = 'split screens, collages, websites or app screens';
const esProhibido = texto => PROHIBIDO.test(texto);

const topeMotivo = total => Math.max(2, Math.round(total * FRACCION_MOTIVO));
const topeLugar = total => Math.max(3, Math.round(total * FRACCION_LUGAR));

const campo = v => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, MAX_CHARS_CAMPO) : '');
const claveLugar = l => l.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

function motivosDe(plano) {
  const texto = `${plano.sujeto} ${plano.lugar}`;
  return Object.keys(MOTIVOS).filter(m => MOTIVOS[m].test(texto));
}

/** Items to drop so that only `tope` remain, keeping survivors spread along the video. */
function sobrantes(lista, tope) {
  if (lista.length <= tope) return [];
  const conservar = new Set(Array.from({ length: tope }, (_, i) => lista[Math.floor(i * lista.length / tope)]));
  return lista.filter(x => !conservar.has(x));
}

/** Scenes over a motif or place cap: Map(n -> [what to avoid]). */
function detectarExcesos(plan, total) {
  const excesos = new Map();
  const marcar = (planos, tope, evitar) => {
    for (const p of sobrantes(planos, tope)) excesos.set(p.n, [...(excesos.get(p.n) || []), evitar]);
  };
  for (const m of Object.keys(MOTIVOS)) marcar(plan.filter(p => motivosDe(p).includes(m)), topeMotivo(total), m);
  for (const p of plan) if (esProhibido(`${p.sujeto} ${p.lugar}`)) excesos.set(p.n, [...(excesos.get(p.n) || []), MOTIVO_PROHIBIDO]);
  // A story told in one place needs that place: only free shots count towards the place cap
  const porLugar = new Map();
  for (const p of plan.filter(x => !x.ancla)) {
    const k = claveLugar(p.lugar);
    if (k) porLugar.set(k, [...(porLugar.get(k) || []), p]);
  }
  for (const planos of porLugar.values()) marcar(planos, topeLugar(total), `the place "${planos[0].lugar}"`);
  return excesos;
}

function sanitizarPlan(respuesta, validos) {
  const vistos = new Set();
  return (Array.isArray(respuesta?.plan) ? respuesta.plan : []).map(p => ({
    n: Number(p?.n), sujeto: campo(p?.sujeto), lugar: campo(p?.lugar), momento: campo(p?.momento),
    encuadre: campo(p?.encuadre), personaje: campo(p?.personaje) || null, ancla: p?.ancla === true,
  })).filter(p => validos.has(p.n) && p.sujeto && !vistos.has(p.n) && vistos.add(p.n));
}

const lineaEscena = e => `Scene ${e.n}: ${e.texto.slice(0, MAX_CHARS_ESCENA)}`;
const lineaPlano = p => `${p.n}. ${p.sujeto} | ${p.lugar} | ${p.momento} | ${p.encuadre}${p.ancla ? ' | anchored' : ''}`;

function promptCorreccion(plan, excesos, escenas) {
  const porN = new Map(plan.map(p => [p.n, p]));
  const lista = escenas.filter(e => excesos.has(e.n)).map(e => {
    const { ancla, lugar } = porN.get(e.n);
    return `${lineaEscena(e)}\n  Must NOT show: ${excesos.get(e.n).join('; ')}`
      + (ancla ? `\n  ANCHORED: keep the place "${lugar}" and what the narration says is happening; change only the framing, the angle or what is in the foreground.` : '');
  }).join('\n');
  return `

CORRECTION ROUND. This is the current plan (subject | place | time | framing):
${plan.map(lineaPlano).join('\n')}

These scenes break a rule. Replan ONLY them. Except for the anchored ones, give them a different subject and place, but one that belongs to the life of the person being talked about and still fits what is said at that moment; an unrelated place is worse than a repeated one:
${lista}

Return the same JSON shape with only those ${excesos.size} scenes.`;
}

/**
 * Plans every shot of the video in a single call so repeated motifs can be capped, then has the
 * scenes over a cap replanned. Returns Map(n -> { sujeto, lugar, momento, encuadre, personaje, evitar }).
 */
async function planificarVideo(escenas, textoGuia, { titulo, perfil }) {
  const total = escenas.length;
  const base = renderPrompt(perfil.prompts.directorPlan, {
    nombre_nicho: perfil.nombreNicho, titulo, guia: textoGuia, cantidad: total,
    escenas: escenas.map(lineaEscena).join('\n'),
    max_motivo: topeMotivo(total), max_lugar: topeLugar(total),
    min_lugares: Math.max(3, Math.round(total / 5)),
    motivos: Object.keys(MOTIVOS).join(', '),
  });
  const pedir = async (prompt, n) => JSON.parse(await chat(prompt, {
    maxTokens: Math.min(MAX_TOKENS_PLAN, 300 + TOKENS_POR_ESCENA * n), temperature: 0.8, json: true,
  }));

  let plan = sanitizarPlan(await pedir(base, total), new Set(escenas.map(e => e.n)));
  if (!plan.length) throw new Error('el plan visual llegó vacío');

  let excesos = detectarExcesos(plan, total);
  for (let ronda = 0; ronda < RONDAS_CORRECCION && excesos.size; ronda++) {
    try {
      const nuevos = new Map(sanitizarPlan(await pedir(base + promptCorreccion(plan, excesos, escenas), excesos.size), new Set(excesos.keys())).map(p => [p.n, p]));
      plan = plan.map(p => {
        const nuevo = nuevos.get(p.n);
        if (!nuevo) return p;
        return p.ancla ? { ...nuevo, lugar: p.lugar, personaje: p.personaje, ancla: true } : { ...nuevo, ancla: false };
      });
    } catch (err) {
      console.warn(`[planVisual] corrección ${ronda + 1} omitida: ${err.message}`);
      break;
    }
    excesos = detectarExcesos(plan, total);
  }
  if (excesos.size) console.warn(`[planVisual] ${excesos.size} de ${total} escenas siguen por encima del tope de repetición`);

  // Motifs already at their cap must not sneak back in when the final prompts are written
  const agotados = Object.keys(MOTIVOS).filter(m => plan.filter(p => motivosDe(p).includes(m)).length >= topeMotivo(total));
  return new Map(plan.map(p => [p.n, { ...p, evitar: agotados.filter(m => !motivosDe(p).includes(m)) }]));
}

/** Plain image prompt straight from the plan, for when the art director's own text cannot be used. */
function promptDePlano(p) {
  return [p.sujeto, p.lugar && `Setting: ${p.lugar}`, p.momento, p.encuadre && `${p.encuadre} shot`].filter(Boolean).join('. ') + '.';
}

/** Shot line added under each scene of the art director's prompt. */
function describirPlano(p) {
  if (!p) return '';
  const partes = [p.sujeto, p.lugar && `place: ${p.lugar}`, p.momento && `time: ${p.momento}`,
    p.encuadre && `framing: ${p.encuadre}`, `character: ${p.personaje || 'none'}`].filter(Boolean);
  return `\nShot plan: ${partes.join('; ')}${p.evitar.length ? `\nKeep out of frame: ${p.evitar.join(', ')}` : ''}`;
}

module.exports = { planificarVideo, describirPlano, promptDePlano, esProhibido, detectarExcesos, motivosDe, topeMotivo, topeLugar };
