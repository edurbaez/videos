const RAD = Math.PI / 180;

/** Reference body: poses are authored for these lengths and retargeted to each character. */
export const REF = { torso: 34, pierna: 24, brazo: 17 };
/** Ankle height when the sole rests on the floor, and the floor itself. */
export const TOBILLO = 112;
export const SUELO = 115.6;
/** Top of the head of a standing character, in scene units. */
export const coronilla = ({ pierna, torso, cabeza }) => TOBILLO - (REF.pierna * 2 - 1) * pierna - REF.torso * torso - 4.6 - 16 * cabeza;

export const lerp = (a, b, k) => a + (b - a) * k;
export const lerpPt = (a, b, k) => [lerp(a[0], b[0], k), lerp(a[1], b[1], k)];
export const suave = k => (1 - Math.cos(k * Math.PI)) / 2;
/** Angles are clock-like: 0 = up, 90 = right, 180 = down. */
export const along = (p, deg, len) => [p[0] + Math.sin(deg * RAD) * len, p[1] - Math.cos(deg * RAD) * len];
export const angulo = (p, q) => Math.atan2(q[0] - p[0], p[1] - q[1]) / RAD;
export const distancia = (p, q) => Math.hypot(q[0] - p[0], q[1] - p[1]);

const pt = p => `${p[0].toFixed(2)} ${p[1].toFixed(2)}`;
export const linea = (...pts) => `M${pts.map(pt).join('L')}`;

/** Open stroke through three points, rounded at the middle one. */
export const arco = (a, b, c) => `M${pt(a)}Q${pt([2 * b[0] - (a[0] + c[0]) / 2, 2 * b[1] - (a[1] + c[1]) / 2])} ${pt(c)}`;

/**
 * Closed Catmull-Rom outline through every point. All outlines wind the same way, otherwise
 * overlapping forms inside one path would cancel out into holes.
 */
export function curva(raw) {
  const area = raw.reduce((n, p, i) => { const q = raw[(i + 1) % raw.length]; return n + p[0] * q[1] - q[0] * p[1]; }, 0);
  const pts = area > 0 ? [...raw].reverse() : raw;
  const n = pts.length;
  const at = i => pts[(i + n) % n];
  return `M${pt(pts[0])}${pts.map((p, i) => {
    const o = at(i - 1), q = at(i + 1), w = at(i + 2);
    return `C${pt([p[0] + (q[0] - o[0]) / 6, p[1] + (q[1] - o[1]) / 6])} ${pt([q[0] - (w[0] - p[0]) / 6, q[1] - (w[1] - p[1]) / 6])} ${pt(q)}`;
  }).join('')}Z`;
}

/** Ellipse through a local frame ([x, y] → world), so it follows the head's rotation. */
export const elipse = (marco, [x, y], rx, ry) => curva(Array.from({ length: 8 }, (_, i) => {
  const a = (i * Math.PI) / 4;
  return marco([x + Math.cos(a) * rx, y + Math.sin(a) * ry]);
}));
export const circulo = (c, r) => elipse(([x, y]) => [c[0] + x, c[1] + y], [0, 0], r, r);

/** Two-bone IK: [origin, joint, end]. `dir` picks the bend side; a fraction foreshortens the bend. */
export function resolver(p, objetivo, largo, dir) {
  let dx = objetivo[0] - p[0], dy = objetivo[1] - p[1];
  const bruto = Math.hypot(dx, dy) || 0.001;
  const d = Math.min(bruto, largo * 2 - 0.05);
  dx /= bruto; dy /= bruto;
  const ang = dir * Math.acos(d / (2 * largo));
  const c = Math.cos(ang), s = Math.sin(ang);
  return [p, [p[0] + largo * (dx * c - dy * s), p[1] + largo * (dx * s + dy * c)], [p[0] + dx * d, p[1] + dy * d]];
}

const LUZ = [0.5, -0.87];
/** Frame of a bone: at(t along it, offset) and `luz`, how much its front faces the light (-1..1). */
export function hueso(p, q, dir) {
  const L = distancia(p, q) || 1;
  const n = [((q[1] - p[1]) / L) * dir, ((p[0] - q[0]) / L) * dir];
  return { at: (t, o) => [lerp(p[0], q[0], t) + n[0] * o, lerp(p[1], q[1], t) + n[1] * o], luz: n[0] * LUZ[0] + n[1] * LUZ[1] };
}
export const luzDe = deg => { const v = along([0, 0], deg, 1); return v[0] * LUZ[0] + v[1] * LUZ[1]; };
/** Local frame: x along `deg`, y towards `deg + 90 * lado`. */
export const local = (o, deg, lado = 1) => ([x, y]) => along(along(o, deg, x), deg + 90 * lado, y);

/** Profile = [t, front offset, back offset] swept over a bone frame. */
export const barrer = (at, perfil) => curva([...perfil.map(([t, a]) => at(t, a)), ...perfil.map(([t, , b]) => at(t, -b)).reverse()]);

function franja(at, perfil, frente, cubre) {
  const t0 = perfil[0][0], t1 = perfil[perfil.length - 1][0];
  const borde = ([t, a, b]) => at(t, frente ? a : -b);
  const interior = ([t, a, b]) => {
    const c = (a + b) * cubre * Math.sqrt(Math.max(0, Math.sin((Math.PI * (t - t0)) / (t1 - t0))));
    return at(t, frente ? a - c : c - b);
  };
  return curva([...perfil.map(borde), ...perfil.map(interior).reverse()]);
}
/** Soft shading: crescents on the side facing away from the light, one highlight on the other. */
export const volumen = formas => [
  ...[0.62, 0.36].map(c => ['sombra', formas.map(([at, perfil, luz]) => franja(at, perfil, luz < 0, c * Math.abs(luz))).join('')]),
  ['brillo', formas.map(([at, perfil, luz]) => franja(at, perfil, luz > 0, 0.3 * Math.abs(luz))).join('')],
];

export const escalarPerfil = (perfil, k) => perfil.map(([t, a, b]) => [t, a * k, b * k]);

/** Garment over a limb: the limb profile up to `hasta`, `holgura` units looser towards the hem. */
export function cubrir(perfil, hasta, holgura) {
  const dentro = perfil.filter(([t]) => t < hasta - 0.04);
  const i = perfil.findIndex(([t]) => t >= hasta);
  if (i > 0) {
    const [p, q] = [perfil[i - 1], perfil[i]];
    const k = (hasta - p[0]) / (q[0] - p[0]);
    dentro.push([hasta, lerp(p[1], q[1], k), lerp(p[2], q[2], k)]);
  }
  const t0 = perfil[0][0];
  return dentro.map(([t, a, b]) => { const h = holgura * lerp(0.6, 1.25, (t - t0) / (hasta - t0)); return [t, a + h, b + h]; });
}

/** Deep numeric interpolation between two poses of the same shape. */
export function mezclar(a, b, k) {
  if (typeof a === 'number') return lerp(a, b, k);
  if (typeof a !== 'object') return a;
  if (Array.isArray(a)) return a.map((v, i) => mezclar(v, b[i], k));
  return Object.fromEntries(Object.keys(a).map(c => [c, mezclar(a[c], b[c], k)]));
}
