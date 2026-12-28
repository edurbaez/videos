import {
  REF, TOBILLO, SUELO, along, angulo, arco, barrer, circulo, cubrir, curva, elipse, escalarPerfil, hueso, lerp, lerpPt, linea, local, luzDe, mezclar, resolver, volumen,
} from './geometria.js';

// Limb profiles: [t along the bone, front offset, back offset]
const FORMA = {
  muslo: [[-0.12, 3.6, 4.2], [0, 5, 5.6], [0.2, 5.6, 5.5], [0.45, 5.2, 4.7], [0.7, 4.2, 3.7], [0.88, 3.5, 3.1], [1.04, 2.9, 2.5]],
  gemelo: [[-0.06, 2.8, 2.5], [0.06, 3.3, 3.1], [0.2, 2.7, 4.1], [0.36, 2.5, 4.2], [0.55, 2.3, 3.2], [0.78, 1.9, 2], [1.04, 1.9, 1.9]],
  brazo: [[-0.14, 2.4, 2.6], [0.04, 3.8, 3.7], [0.25, 3.7, 3.6], [0.5, 3.4, 3.5], [0.75, 2.8, 2.9], [1.03, 2.2, 2.3]],
  antebrazo: [[-0.05, 2.2, 2.2], [0.12, 2.9, 2.6], [0.32, 2.8, 2.6], [0.6, 2.1, 2], [0.85, 1.6, 1.6], [1.05, 1.5, 1.5]],
  torso: [[-0.04, 5.4, 6.2], [0.12, 5.6, 5.9], [0.3, 5.3, 4.8], [0.46, 5.4, 4.8], [0.62, 6.3, 5.9], [0.78, 7.1, 6.8], [0.9, 6.2, 6.6], [1.02, 3.6, 4.6], [1.09, 1.8, 2.8]],
  cadera: [[-0.13, 3.4, 4], [-0.04, 5.2, 6.4], [0.04, 5, 5.6], [0.12, 4, 4.4]],
};
// Front view: [t, outer offset, inner offset]
const FRENTE = {
  muslo: [[-0.1, 3.4, 3], [0.04, 4.9, 3.8], [0.25, 5.1, 4.2], [0.5, 4.5, 3.9], [0.75, 3.6, 3.4], [1.04, 2.8, 2.8]],
  gemelo: [[-0.05, 2.8, 2.8], [0.08, 3, 3], [0.28, 3.7, 3.6], [0.5, 3, 2.8], [0.78, 1.9, 1.9], [1.04, 1.9, 1.9]],
  torso: [[-0.05, 7, 7], [0.12, 6.7, 6.7], [0.38, 6, 6], [0.6, 6.9, 6.9], [0.8, 8, 8], [0.94, 7.6, 7.6], [1.03, 4.6, 4.6], [1.08, 2.4, 2.4]],
  cadera: [[-0.1, 5, 5], [-0.03, 7, 7], [0.05, 6, 6], [0.12, 4.6, 4.6]],
};

const NADA = 'M0 0';

/** Per-character torso silhouette: hip, waist and shoulder factors blended along the spine. */
function siluetaTorso(perfil, { cadera, cintura, hombros }) {
  const factor = t => (t <= 0.38 ? lerp(cadera, cintura, Math.max(0, t) / 0.38) : lerp(cintura, hombros, Math.min(1, (t - 0.38) / 0.42)));
  return perfil.map(([t, a, b]) => [t, a * factor(t), b * factor(t)]);
}

const PUNTAS = [52, 108.5];
/** Straight body pivoting on the toes with the shoulders `alto` upper arms above the hands. */
function cuerpoTendido(L, alto) {
  const total = L.pierna * 1.996 + L.torso;
  const angulo = k => 90 - (Math.asin((PUNTAS[1] - (SUELO - 2.4 - k * L.brazo)) / total) * 180) / Math.PI;
  const a = angulo(alto);
  // Hands are planted under the shoulders of the highest position, so they do not slide
  return { a, h: along(PUNTAS, a, L.pierna * 1.996), manoX: along(PUNTAS, angulo(1.9), total)[0] + 1 };
}

/**
 * Joint positions of a character in a pose. Poses use the reference body: hips and feet scale with
 * the leg length around the floor, arms are angles, so any action fits any proportions.
 * pose: { h, a, n, c, brazos: [[upperDeg, foreDeg, foreLength]…], pies, ft, mirada?, dedo? }; in front view arm angles open outwards.
 *   manos: 'rodillas' (side view) → hands rest on the knees, whatever the proportions.
 *   tendido: shoulder height over the floor in upper-arm lengths → straight body from toes to head
 *            (h, a and pies are derived); with manos: 'suelo' the hands stay planted, otherwise `brazos` apply.
 */
export function esqueleto(personaje, pose, vista) {
  const { cuerpo } = personaje;
  const deFrente = vista === 'frente';
  const L = { torso: REF.torso * cuerpo.torso, pierna: REF.pierna * cuerpo.pierna, brazo: REF.brazo * cuerpo.brazo };
  const ajustar = ([x, y]) => [100 + (x - 100) * cuerpo.pierna, TOBILLO - (TOBILLO - y) * cuerpo.pierna];
  const lado = i => (deFrente ? (i ? -1 : 1) : 0);
  const tumbado = pose.tendido == null ? null : cuerpoTendido(L, pose.tendido);
  const a = tumbado ? tumbado.a : pose.a;
  const h = tumbado ? tumbado.h : ajustar(pose.h);
  const s = along(h, a, L.torso);
  const medio = along(lerpPt(h, s, 0.5), a - 90, pose.c * 1.6);
  const columna = t => lerpPt(lerpPt(h, medio, t), lerpPt(medio, s, t), t);
  const tronco = (t, off) => along(columna(t), a + 90, off);

  const piernas = [0, 1].map(i => {
    const p = along(h, a + 90, lado(i) * 4 * cuerpo.cadera);
    const pie = tumbado ? [PUNTAS[0] - i * 1.5, PUNTAS[1]] : ajustar(pose.pies[i]);
    // Seen from the front, an almost straight knee bends towards the viewer, not outwards
    const abre = Math.min(1, Math.max(0.1, (L.pierna * 2 - Math.hypot(pie[0] - p[0], pie[1] - p[1])) / 7));
    const j = resolver(p, pie, L.pierna, deFrente ? -lado(i) * abre : -1);
    return [...j, along(j[2], pose.ft[i], 6.5)];
  });
  const brazos = [0, 1].map(i => {
    if (pose.manos) {
      const rodilla = piernas[i][1];
      const destino = pose.manos === 'suelo' ? [tumbado.manoX - i * 2, SUELO - 2.4] : [rodilla[0] + 0.5, rodilla[1] - 4];
      return resolver(s, destino, L.brazo, 1);
    }
    const [sup, inf, k] = pose.brazos[i];
    const signo = deFrente ? lado(i) : 1;
    const p = along(along(s, a + 90, lado(i) * 6.5 * cuerpo.hombros), a + 180, deFrente ? 1.5 : 0);
    const q = along(p, sup * signo, L.brazo);
    return [p, q, along(q, inf * signo, L.brazo * k)];
  });
  return { h, s, a, n: pose.n + (tumbado ? a : 0), dedo: pose.dedo || [0, 0], mirada: pose.mirada || [0, 0], tronco, brazos, piernas, largos: L };
}

function contacto({ h, piernas, brazos }, deFrente) {
  const xs = piernas.flatMap(l => (deFrente ? [l[2]] : [l[2], l[3]])).concat(brazos.map(b => b[2])).filter(p => p[1] > 100).map(p => p[0]);
  const base = xs.length ? xs : [h[0]];
  const cx = (Math.min(...base) + Math.max(...base)) / 2;
  return elipse(([x, y]) => [cx + x, SUELO + y], [0, 0], (Math.max(...base) - Math.min(...base)) / 2 + 8, 1.8);
}

const PERNERA = [[-0.06, 3.5, 3.5], [0.1, 3.6, 3.7], [0.36, 3.7, 4.2], [0.6, 3.3, 3.7], [0.95, 2.8, 2.9], [1.04, 2.8, 2.9]];
const ropaPierna = (v, T, S, muslo, grosor) => {
  const largo = v.pierna > 1;
  // Trousers fall straight: no narrowing at the knee, no calf outline
  const m = cubrir(largo ? muslo.map(([t, a, b]) => [t, Math.max(a, 3.5 * grosor), Math.max(b, 3.5 * grosor)]) : muslo, Math.min(1.04, v.pierna), v.holguraPierna);
  const g = largo ? cubrir(escalarPerfil(PERNERA, grosor), v.pierna - 1, v.holguraPierna) : null;
  return { d: barrer(T.at, m) + (g ? circulo(S.at(0, 0), 3.5 * grosor + v.holguraPierna) + barrer(S.at, g) : ''), formas: [[T.at, m, T.luz], ...(g ? [[S.at, g, S.luz]] : [])] };
};
const ropaBrazo = (v, U, F, brazo, antebrazo) => {
  const m = cubrir(brazo, Math.min(1.03, v.manga), v.holguraManga);
  const g = v.manga > 1 ? cubrir(antebrazo, v.manga - 1, v.holguraManga) : null;
  return { d: barrer(U.at, m) + (g ? circulo(F.at(0, 0), antebrazo[0][1] + 0.3 + v.holguraManga) + barrer(F.at, g) : ''), formas: [[U.at, m, U.luz], ...(g ? [[F.at, g, F.luz]] : [])] };
};

/** Head centre + local frame ([sideways/forward, up]) scaled by the character's head size. */
function marcoCabeza({ s, n }, k) {
  const centro = along(s, n, 4.6 + 7.6 * k);
  const Q = local(centro, n);
  return ([x, y]) => Q([y * k, x * k]);
}

// Same number of points, so one blends into the other
const MANO = [[-1.4, -1.6], [1.2, -2.1], [3.8, -1.7], [6.4, -0.9], [7.3, 0.4], [6.2, 1.6], [3.2, 2.1], [0.4, 2.1], [-1.5, 1.6]];
const MANO_DEDO = [[-1.4, -1.6], [1.2, -2.2], [3.6, -2.1], [8.8, -1.9], [8.9, -0.7], [4.2, -0.3], [3.8, 1.8], [0.4, 2.2], [-1.5, 1.6]];
/** Front view: which edge the thumb is on (-1..1). Inwards when the arm hangs, upwards when it is raised. */
function giroMano(deg) {
  if (deg >= 100) return Math.max(-1, Math.min(1, (deg - 125) / 25));
  return Math.max(-1, Math.min(1, 1 - deg / 10));
}

function brazoDe([p, q, w], i, E, per, ves, deFrente) {
  const dir = deFrente && i ? -1 : 1;
  const g = per.cuerpo.grosor;
  const bz = escalarPerfil(FORMA.brazo, g), ab = escalarPerfil(FORMA.antebrazo, g);
  const U = hueso(p, q, dir), F = hueso(q, w, dir);
  // Side view: the palm goes flat when the hand reaches the floor
  const apoyo = deFrente ? 0 : Math.min(1, Math.max(0, (w[1] - 106) / 4));
  const H = local(w, lerp(angulo(q, w), 90, apoyo), dir);
  const giro = deFrente ? giroMano(angulo(q, w) * dir) : 1;
  const mano = curva(mezclar(MANO, MANO_DEDO, E.dedo[i]).map(([x, y]) => H([x, y * (E.dedo[i] ? -giro : 1)])));
  // Side view: thumb towards the viewer; front view: thumb on the inner/upper edge
  const pulgar = curva((deFrente ? [[0.2, 1], [1.6, 2.4], [3.6, 3.7], [4.4, 3.1], [3.2, 1.4]].map(([x, y]) => [x, y * giro]) : [[0.4, -0.4], [2.2, -0.1], [4.2, 1.3], [4.4, 2.3], [3, 2.2], [1, 1.2]]).map(H));
  const ropa = ropaBrazo(ves, U, F, bz, ab);
  return {
    piel: barrer(U.at, bz) + circulo(q, 2.3 * g) + barrer(F.at, ab) + mano + (deFrente ? pulgar : ''), pulgar,
    volumen: volumen([[U.at, bz, U.luz], [F.at, ab, F.luz]]), ropa: ropa.d,
    // No shading over the shoulder cap: the sleeve has to blend into the shirt
    ropaVolumen: volumen(ropa.formas.map(([at, perfil, luz], j) => [at, j ? perfil : perfil.filter(([t]) => t > 0.1), luz])),
  };
}

function figuraLado(E, per, ves, cara) {
  const { cuerpo } = per;
  const g = cuerpo.grosor;
  const muslo = escalarPerfil(FORMA.muslo, g), gemelo = escalarPerfil(FORMA.gemelo, g);
  const torso = siluetaTorso(FORMA.torso, cuerpo), cadera = escalarPerfil(FORMA.cadera, cuerpo.cadera);
  const piernaDe = ([p, q, w, punta]) => {
    const T = hueso(p, q, 1), S = hueso(q, w, 1);
    const deg = angulo(w, punta), X = local(w, deg);
    // Heel up with the toes on the floor: the shoe folds at the ball of the foot
    const bola = X([5, 1.2]);
    const Y = local(bola, deg > 100 && deg < 175 && bola[1] > 108 ? lerp(deg, 90, Math.min(1, (deg - 100) / 15)) : deg);
    const empeine = curva([[-2.4, -2.6], [0.2, -2.9], [2.3, -2.3], [4.6, -0.7]].map(X).concat([[2.2, -1], [4.2, 0.3], [4.3, 1.9], [1, 2.1]].map(Y), [[2, 2.9], [-2.8, 2.9], [-3.7, 1.2], [-3.3, -0.8]].map(X)));
    const suela = curva([[-3.7, 2], [1, 2.4], [4.4, 2.2]].map(X).concat([[1.6, 1.2], [4.6, 1.1], [4.5, 2.3], [0.6, 2.4]].map(Y), [[1.5, 3.5], [-3.4, 3.5]].map(X)));
    const ropa = ropaPierna(ves, T, S, muslo, g);
    return {
      piel: barrer(T.at, muslo) + circulo(q, 3 * g) + barrer(S.at, gemelo), volumen: volumen([[T.at, muslo, T.luz], [S.at, gemelo, S.luz]]),
      empeine, suela, ropa: ropa.d, ropaVolumen: volumen(ropa.formas),
    };
  };
  const [Bc, Bl] = E.brazos.map((b, i) => brazoDe(b, i, E, per, ves, false));
  const [Pc, Pl] = E.piernas.map(piernaDe);
  const cuello = { at: (t, o) => along(along(E.s, E.n, t * 10 - 1), E.n + 90, o) };
  const C = marcoCabeza(E, cuerpo.cabeza);
  const pelo = per.pelo.lado(C, cara);
  const ojo = Math.max(0.12, cara.ojo);
  return [
    ['contacto', contacto(E)],
    ['piel lejos', Bl.piel], ...Bl.volumen, ['camiseta lejos', Bl.ropa],
    ['piel lejos', Pl.piel], ...Pl.volumen, ['suela', Pl.suela], ['calzado lejos', Pl.empeine], ['pantalon lejos', Pl.ropa],
    ['pelo', pelo.detras],
    ['piel', barrer(cuello.at, [[0, 3.2, 4.4], [0.3, 2.7, 3.4], [0.6, 2.7, 3.6], [1, 3, 4.6], [1.3, 2, 4.6]])],
    ['piel', Pc.piel], ...Pc.volumen, ['suela', Pc.suela], ['calzado', Pc.empeine],
    ['pantalon', barrer(E.tronco, cadera) + Pc.ropa], ...Pc.ropaVolumen,
    ['camiseta', barrer(E.tronco, torso)], ...volumen([[E.tronco, torso, luzDe(E.a + 90)]]),
    ['cuello', ves.camisa ? curva([[1.09, -3], [1.05, 1.5], [0.99, 4.6], [0.92, 5], [0.97, 1], [1.02, -4.4]].map(([t, o]) => E.tronco(t, o))) : NADA],
    ['piel', curva([[4.4, 6], [6.3, 3.4], [6.5, 1.6], [7.4, 0.1], [8.3, -1.4], [7, -2.3], [7.2, -3.3], [6.8, -4.2], [6.8, -5.8], [5.4, -7.2], [3, -6.6], [-0.6, -4.6], [-3.4, -5.4], [-6.2, -3], [-7, 1], [-5.4, 5.2], [-1, 7.4]].map(C))],
    ['barba', per.barba ? curva([[6.7, -4.7], [6.9, -6], [5.4, -7.6], [2.8, -7], [-0.6, -4.8], [-1.6, -1.6], [-0.4, -1.8], [1.6, -4], [4.6, -5]].map(C)) : NADA],
    ['pelo', pelo.delante],
    ['piel', curva([[-1.8, 1.2], [-0.4, 1.4], [0.2, 0.2], [-0.5, -1.4], [-1.5, -2], [-2.2, -0.6]].map(C))], ['pliegue', linea(...[[-1.4, 0.6], [-0.6, 0.3], [-1.1, -1]].map(C))],
    ['blanco', elipse(C, [4.7, 0.6], 1.15, 1.6 * ojo)], ['pupila', elipse(C, [5.1, 0.6], 0.72, 1.05 * ojo)],
    ['ceja', arco(...[[3.3, 2.9 + cara.ceja - cara.pena * 0.2], [4.6, 3.4 + cara.ceja], [5.9, 3 + cara.ceja + cara.pena * 0.7]].map(C))],
    ['boca', curva([[7, -3.3 + cara.boca * 0.1], [5.6, -3.5], [4.5, -3.8 + cara.sonrisa * 0.7], [5.4, -4 - cara.boca * 1.3], [6.8, -3.7 - cara.boca * 1.5]].map(C))],
    ['piel', Bc.piel], ...Bc.volumen, ['piel', Bc.pulgar],
    ['camiseta', Bc.ropa], ...Bc.ropaVolumen,
  ];
}

function figuraFrente(E, per, ves, cara) {
  const { cuerpo } = per;
  const g = cuerpo.grosor;
  const muslo = escalarPerfil(FRENTE.muslo, g), gemelo = escalarPerfil(FRENTE.gemelo, g);
  const torso = siluetaTorso(FRENTE.torso, cuerpo), cadera = escalarPerfil(FRENTE.cadera, cuerpo.cadera);
  const piernas = E.piernas.map(([p, q, w], i) => {
    const sd = i ? -1 : 1, T = hueso(p, q, sd), S = hueso(q, w, sd);
    const X = ([x, y]) => [w[0] + x * sd, w[1] + y];
    const ropa = ropaPierna(ves, T, S, muslo, g);
    return [
      ['piel', barrer(T.at, muslo) + circulo(q, 2.8 * g) + barrer(S.at, gemelo)], ...volumen([[T.at, muslo, T.luz], [S.at, gemelo, S.luz]]),
      ['suela', curva([[-2.6, 2], [1, 2.3], [4.9, 2], [4.6, 3.5], [1, 3.7], [-2.3, 3.5]].map(X))],
      ['calzado', curva([[-2.2, -2.6], [2.2, -2.6], [3.4, 0.2], [4.8, 2], [4.2, 3], [-1.8, 3], [-2.8, 1.4]].map(X))],
      ['pantalon', ropa.d], ...volumen(ropa.formas),
    ];
  });
  const brazos = E.brazos.map((b, i) => brazoDe(b, i, E, per, ves, true))
    .flatMap(b => [['piel', b.piel], ...b.volumen, ['camiseta', b.ropa], ...b.ropaVolumen]);
  const C = marcoCabeza(E, cuerpo.cabeza);
  const par = f => f(1) + f(-1);
  const espejo = pts => curva([...pts, ...pts.map(([x, y]) => [-x, y]).reverse()].map(C));
  const pelo = per.pelo.frente(C, cara);
  const ojo = Math.max(0.1, cara.ojo);
  const [cx, cy] = [2.1 + cara.sonrisa * 0.4 - cara.boca * 0.35, -4.1 + cara.sonrisa * 0.75];
  const cuelloBase = along(E.s, E.n, -2);
  return [
    ['contacto', contacto(E, true)], ['pelo', pelo.detras],
    ...piernas.flat(), ['pantalon', barrer(E.tronco, cadera)],
    ['camiseta', barrer(E.tronco, torso)], ...volumen([[E.tronco, torso, luzDe(E.a + 90)]]),
    ['piel', barrer(hueso(cuelloBase, along(E.s, E.n, 10), 1).at, [[-0.12, 1.6, 1.6], [0.05, 3.8, 3.8], [0.35, 3.1, 3.1], [1, 3, 3]])],
    ['sombra', barrer(hueso(along(E.s, E.n, 3), along(E.s, E.n, 9), 1).at, [[0, 2.2, 2.2], [0.5, 3, 3], [1, 3, 3]])],
    ['cuello', ves.camisa ? par(k => curva([[1.09, 3.7], [1.03, 5], [0.9, 4.4], [0.87, 2.8], [0.95, 0.5], [1, 2.2]].map(([t, o]) => E.tronco(t, o * k)))) : NADA],
    ['pliegue', ves.camisa ? linea(E.tronco(0.93, 0), E.tronco(0.5, 0), E.tronco(-0.02, 0)) : NADA],
    ['piel', par(k => elipse(C, [6.1 * k, -0.4], 1.2, 1.7))],
    ['piel', espejo([[1.6, 7.3], [4.4, 5.9], [6, 3], [6.2, -0.4], [5.5, -3.8], [3.6, -6.5], [1.3, -7.6]])],
    ['barba', per.barba ? curva([[-6.1, -0.8], [-5.7, -3.9], [-3.8, -6.8], [0, -8], [3.8, -6.8], [5.7, -3.9], [6.1, -0.8], [5, -2], [3.4, -2.9], [0, -2.6], [-3.4, -2.9], [-5, -2]].map(C)) : NADA],
    ['pelo', pelo.delante],
    ['rubor', par(k => elipse(C, [3.9 * k, -2.1], 1.2, 0.8))],
    ['blanco', par(k => elipse(C, [2.45 * k, 0.3], 1.35, 1.65 * ojo))], ['pupila', par(k => elipse(C, [2.45 * k + E.mirada[0], 0.25 + E.mirada[1]], 0.85, 1.1 * ojo))],
    ['ceja', par(k => arco(...[[1.2 * k, 2.9 + cara.ceja + cara.pena * 0.8], [2.6 * k, 3.4 + cara.ceja], [4 * k, 2.8 + cara.ceja - cara.pena * 0.4]].map(C)))],
    ['pliegue', linea(...[[0.2, -0.3], [0.8, -1.7], [-0.4, -1.9]].map(C))],
    ['boca', curva([[-cx, cy], [0, -4.1 + cara.boca * 0.25], [cx, cy], [cx * 0.6, -4.25 - cara.boca * 1.5 + cara.sonrisa * 0.2], [0, -4.4 - cara.boca * 2.1], [-cx * 0.6, -4.25 - cara.boca * 1.5 + cara.sonrisa * 0.2]].map(C))],
    ...brazos,
  ];
}

/** 1 = open, 0 = closed: one deterministic blink every few seconds. */
export function parpadeo(t, desfase = 0) {
  const x = (((t + desfase) % 3.3) + 3.3) % 3.3;
  return x < 0.16 ? Math.abs(x / 0.08 - 1) : 1;
}

/**
 * Ordered list of [class, path]; the order is the z-order and never changes between frames.
 * @param {object} o - { personaje, vestuario, accion, expresion, t (seconds), boca (0..1) }
 */
export function dibujar({ personaje, vestuario, accion, expresion, t, boca: habla = 0 }) {
  const boca = Math.max(habla, expresion.boca || 0);
  const pose = accion.pose(t);
  const E = esqueleto(personaje, pose, accion.vista);
  // Loose hair trails the head
  const vaiven = accion.pose(t - 0.12).n - pose.n + (accion.vaiven ? accion.vaiven(t) : 0);
  const cara = { ...expresion, ojo: expresion.ojo * parpadeo(t, personaje.desfase), boca, vaiven, n: E.n };
  return (accion.vista === 'frente' ? figuraFrente : figuraLado)(E, personaje, vestuario, cara);
}
