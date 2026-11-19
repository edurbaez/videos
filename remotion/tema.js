import { interpolate, spring } from 'remotion';

export const C = {
  fondo: '#0B1220',
  panel: 'rgba(11, 18, 32, 0.9)',
  borde: 'rgba(255, 255, 255, 0.08)',
  texto: '#FFFFFF',
  suave: '#AEBBD0',
  acento: '#FFC845',
  turquesa: '#34D3BF',
  violeta: '#A78BFA',
  coral: '#FF7A7A',
  vozF: '#FF8FB1',
  vozM: '#6CC3FF',
};

export const MARGEN = 96;
export const FUENTE = 'Inter, system-ui, sans-serif';

/**
 * Visual theme per video profile (props.tema). Only static CSS: overlays are plain gradients so
 * they cost nothing extra per frame.
 */
export const TEMAS = {
  idiomas: {
    c: C,
    transicion: 0.8,
    zoom: 0.12,
    velo: 'linear-gradient(180deg, rgba(0,0,0,0.28) 0%, rgba(0,0,0,0) 22%, rgba(0,0,0,0) 58%, rgba(0,0,0,0.55) 100%)',
    subtitulos: { fontSize: 52, fontWeight: 600, bottom: 54, maxWidth: 1480, caja: true },
  },
  motivacion: {
    c: {
      ...C,
      fondo: '#0A0806',
      panel: 'rgba(10, 8, 6, 0.88)',
      suave: '#D9CBB5',
      acento: '#F5B841',
      calido: '#FF9F43',
      introFondo: 'linear-gradient(135deg, rgba(10,8,6,0.95) 0%, rgba(10,8,6,0.8) 100%)',
    },
    transicion: 1.4,
    zoom: 0.08,
    // Uniform darkening + vignette so big white type always reads on top of any image
    velo: 'radial-gradient(ellipse at center, rgba(0,0,0,0.18) 0%, rgba(0,0,0,0.42) 62%, rgba(0,0,0,0.78) 100%), linear-gradient(180deg, rgba(0,0,0,0) 55%, rgba(0,0,0,0.55) 100%)',
    subtitulos: { fontSize: 64, fontWeight: 700, bottom: 70, maxWidth: 1500, caja: false },
  },
};

export const temaDe = id => TEMAS[id] || TEMAS.idiomas;

/** Enter (spring) / exit (fade) envelope for an overlay visible in [inicio, fin] seconds. */
export function envolvente(t, inicio, fin, fps, salida = 0.35) {
  const entrada = spring({ frame: Math.max(0, (t - inicio) * fps), fps, config: { damping: 18, stiffness: 120, mass: 0.8 } });
  const fuera = interpolate(t, [fin - salida, fin], [1, 0], { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' });
  return { entrada, opacidad: Math.min(entrada, fuera) };
}

/** Item active at time t in a list sorted by inicio (binary search). */
export function activo(lista, t) {
  let lo = 0;
  let hi = lista.length - 1;
  let res = -1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    if (lista[m].inicio <= t) { res = m; lo = m + 1; } else hi = m - 1;
  }
  return res >= 0 && t < lista[res].fin ? lista[res] : null;
}
