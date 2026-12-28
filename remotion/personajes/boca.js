const RE_VOCALES = /[aeiouyáéíóúüàèìòùâêîôûäöãõ]+/gi;
const ABIERTAS = /[aeoáéóàèòâêôäöãõ]/i;

/**
 * Mouth opening (0..1) at time t from the word timings: one open-close per syllable, wider on open vowels,
 * closed between words. `palabras`: [{ t: text, i: start, f: end }] sorted by time (seconds).
 */
export function aperturaBoca(palabras, t) {
  let lo = 0, hi = palabras.length - 1, k = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (palabras[m].i <= t) { k = m; lo = m + 1; } else hi = m - 1;
  }
  const p = palabras[k];
  if (!p || t >= p.f || p.f <= p.i) return 0;
  const silabas = p.t.match(RE_VOCALES) || ['e'];
  // More than ~8 openings per second reads as flicker
  const n = Math.max(1, Math.min(silabas.length, Math.round((p.f - p.i) * 8)));
  const x = ((t - p.i) / (p.f - p.i)) * n;
  const s = Math.min(n - 1, Math.floor(x));
  const fuerza = ABIERTAS.test(silabas[Math.floor((s * silabas.length) / n)]) ? 0.95 : 0.55;
  return Math.sin(Math.PI * (x - s)) * fuerza;
}
