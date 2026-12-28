import { lerp, mezclar, suave } from '../personajes/geometria.js';

/** Keyframed action: seq = [pose index, seconds to reach it, seconds held], looping. */
function secuencia(poses, seq) {
  const total = seq.reduce((n, [, mover, pausa]) => n + mover + pausa, 0);
  return t => {
    let r = ((t % total) + total) % total;
    let desde = poses[seq[seq.length - 1][0]];
    for (const [i, mover, pausa] of seq) {
      if (r < mover) return mezclar(desde, poses[i], suave(r / mover));
      r -= mover;
      desde = poses[i];
      if (r < pausa) return desde;
      r -= pausa;
    }
    return desde;
  };
}

const dePie = o => ({ h: [100, 65.2], a: 0, n: 0, c: 0, brazos: [[171, 176, 1], [171, 176, 1]], pies: [[106, 112], [94, 112]], ft: [90, 90], mirada: [0, 0], dedo: [0, 0], ...o });

const gestos = secuencia([
  dePie(),
  dePie({ a: 1, n: 3, brazos: [[158, 62, 0.88], [158, 62, 0.88]] }),
  dePie({ a: -1.5, n: -5, brazos: [[152, 28, 0.92], [168, 172, 1]] }),
  dePie({ a: 1.5, n: 4, brazos: [[166, 170, 1], [150, 74, 0.95]] }),
  dePie({ n: 0, brazos: [[164, -52, 0.7], [164, -52, 0.7]] }),
], [[1, 0.5, 0.55], [4, 0.4, 0.35], [2, 0.6, 0.6], [3, 0.5, 0.6], [0, 0.5, 0.3]]);

const CICLO = 1.1;
const APOYO = 0.6;
const ZANCADA = 27;

/** Foot over the walk cycle: on the floor it moves back at constant speed (no sliding), then swings forward. */
function pieCaminar(u) {
  u = ((u % 1) + 1) % 1;
  if (u < APOYO) {
    const k = u / APOYO;
    const talon = Math.max(0, (k - 0.62) / 0.38);
    const punta = Math.max(0, 1 - k / 0.18);
    // Rolling over the ball of the foot carries the ankle up and slightly forward
    return { x: ZANCADA * (0.5 - k) + talon * talon * 2, y: 112 - talon * talon * 5, ft: 90 - punta * 18 + talon * talon * 42 };
  }
  const k = (u - APOYO) / (1 - APOYO);
  return { x: lerp(-ZANCADA / 2 + 2, ZANCADA / 2, suave(k)), y: 112 - 5 * (1 - k) * (1 - k) - Math.sin(Math.PI * k) * 7, ft: lerp(132, 72, suave(Math.min(1, k * 1.15))) };
}

function caminar(t) {
  const u = t / CICLO;
  const [A, B] = [pieCaminar(u), pieCaminar(u + 0.5)];
  // 1 when leg A is in front, -1 when it is behind
  const s = Math.cos(2 * Math.PI * (u - 0.02));
  const brazo = k => [180 - 26 * k, 180 - 26 * k - 24 - 12 * k, 1];
  return {
    h: [100, 65.5 + 0.8 * Math.cos(4 * Math.PI * (u - 0.03))], a: 3, n: 1.5 + Math.cos(4 * Math.PI * u) * 0.8, c: 0,
    brazos: [brazo(-s), brazo(s)], pies: [[100 + A.x, A.y], [100 + B.x, B.y]], ft: [A.ft, B.ft],
  };
}

const sentadilla = secuencia([
  { h: [100, 64.7], a: 1, n: 0, c: 0, brazos: [[150, 98, 1], [153, 100, 1]], pies: [[104, 112], [100, 112]], ft: [90, 90] },
  { h: [81, 91.5], a: 34, n: 16, c: 0.6, brazos: [[98, 80, 1], [100, 82, 1]], pies: [[104, 112], [100, 112]], ft: [90, 90] },
], [[1, 1.15, 0.2], [0, 0.8, 0.3]]);

const EN_CADERA = [146, 222, 0.86];
const senalar = secuencia([
  dePie({ a: -1, n: 4, brazos: [[112, 52, 1], EN_CADERA], dedo: [1, 0], mirada: [0.35, 0.2] }),
  dePie({ a: -2, n: 6, brazos: [[104, 46, 1], EN_CADERA], dedo: [1, 0], mirada: [0.35, 0.3] }),
  dePie({ a: 0, n: -2, brazos: [[116, 60, 1], EN_CADERA], dedo: [1, 0], mirada: [0, 0] }),
], [[1, 0.35, 0.15], [0, 0.35, 0.9], [2, 0.4, 0.8], [0, 0.4, 0.3]]);

const MANO_AL_MENTON = [166, -27, 1.15];
const BRAZO_CRUZADO = [168, -76, 0.92];
const pensar = secuencia([
  dePie({ a: 1, n: 5, brazos: [MANO_AL_MENTON, BRAZO_CRUZADO], mirada: [0.35, 0.45] }),
  dePie({ a: 1.5, n: 7, brazos: [[166, -24, 1.15], BRAZO_CRUZADO], mirada: [0.35, 0.45] }),
  dePie({ a: 0, n: -1, brazos: [MANO_AL_MENTON, BRAZO_CRUZADO], mirada: [-0.4, 0.35] }),
], [[1, 0.5, 0.9], [0, 0.4, 0.5], [2, 0.6, 1.1], [0, 0.6, 0.3]]);

const celebrar = secuencia([
  dePie({ h: [100, 69], brazos: [[58, 26, 1], [58, 26, 1]] }),
  dePie({ h: [100, 57], n: 3, brazos: [[36, 10, 1], [36, 10, 1]], pies: [[108, 103.5], [92, 103.5]] }),
  dePie({ h: [100, 65.4], n: -4, a: -2, brazos: [[44, 4, 1], [50, 24, 1]] }),
  dePie({ h: [100, 65.4], n: 4, a: 2, brazos: [[50, 24, 1], [44, 4, 1]] }),
], [[1, 0.28, 0.03], [0, 0.26, 0.03], [1, 0.28, 0.03], [0, 0.26, 0.03], [2, 0.3, 0.1], [3, 0.3, 0.1], [2, 0.3, 0.1], [0, 0.3, 0.02]]);

const cansado = secuencia([
  { h: [90, 73.5], a: 63, n: 70, c: 0.6, brazos: [[180, 180, 1], [180, 180, 1]], pies: [[105, 112], [100, 112]], ft: [90, 90], manos: 'rodillas' },
  { h: [90, 72.3], a: 59, n: 58, c: 1.2, brazos: [[180, 180, 1], [180, 180, 1]], pies: [[105, 112], [100, 112]], ft: [90, 90], manos: 'rodillas' },
], [[1, 0.6, 0.1], [0, 0.75, 0.15]]);

const enSilla = o => ({ h: [86, 89.5], a: -3, n: 0, c: 0, brazos: [[164, 108, 1], [166, 110, 1]], pies: [[111, 112], [106, 112]], ft: [90, 90], ...o });
const sentado = secuencia([
  enSilla(),
  enSilla({ a: 2, n: 5, brazos: [[150, 66, 1], [166, 110, 1]] }),
  enSilla({ a: 0, n: -2, brazos: [[156, 84, 1], [152, 72, 1]] }),
], [[1, 0.5, 0.7], [2, 0.5, 0.6], [0, 0.5, 0.6]]);

const enSuelo = o => ({ tendido: 1.9, n: -10, c: 0, brazos: [[180, 90, 1], [180, 90, 1]], ft: [160, 160], ...o });
const flexion = secuencia([enSuelo({ manos: 'suelo' }), enSuelo({ manos: 'suelo', tendido: 0.86, n: -16 })], [[1, 1.05, 0.12], [0, 0.75, 0.3]]);
const plancha = t => enSuelo({ tendido: 1.02 + Math.sin(t * 2.2) * 0.012, n: -6 + Math.sin(t * 1.3) * 1.5 });

const respirar = (pose, t) => ({ ...pose, h: [pose.h[0], pose.h[1] + Math.sin(t * 1.9) * 0.22] });

/**
 * vista: 'frente' | 'lado' (side actions look right). pose(t) → pose on the reference body.
 * uso: hint for the AI director; habla: false when the mouth must stay still.
 * objeto: piece of furniture the action needs (Objetos.jsx).
 * velocidad: units/s (reference body) the scenery must move for the feet not to slide.
 */
export const ACCIONES = {
  explicar: { nombre: 'Explicar', uso: 'talks to the camera with hand gestures', vista: 'frente', pose: t => respirar(gestos(t), t) },
  caminar: { nombre: 'Caminar', uso: 'walks along: progress, routine, moving on', vista: 'lado', pose: caminar, velocidad: ZANCADA / (APOYO * CICLO), vaiven: t => 3 + 3 * Math.sin((4 * Math.PI * t) / CICLO) },
  senalar: { nombre: 'Señalar', uso: 'points up at the on-screen label: key fact', vista: 'frente', pose: t => respirar(senalar(t), t) },
  pensar: { nombre: 'Pensar', uso: 'hand on chin: question, doubt, reflection', vista: 'frente', pose: t => respirar(pensar(t), t) },
  celebrar: { nombre: 'Celebrar', uso: 'jumps with arms up: success, result', vista: 'frente', pose: celebrar },
  cansado: { nombre: 'Cansado', uso: 'bent over with hands on knees: fatigue, problem', habla: false, vista: 'lado', pose: cansado },
  sentado: { nombre: 'Sentado', uso: 'sits on a chair and talks: calm, work, conversation', vista: 'lado', pose: sentado, objeto: 'silla' },
  flexion: { nombre: 'Flexión', uso: 'does push-ups', habla: false, vista: 'lado', pose: flexion },
  plancha: { nombre: 'Plancha', uso: 'holds a forearm plank', habla: false, vista: 'lado', pose: plancha },
  sentadilla: { nombre: 'Sentadilla', uso: 'does squats', habla: false, vista: 'lado', pose: sentadilla },
};
