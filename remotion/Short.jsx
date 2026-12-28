import React from 'react';
import { AbsoluteFill, Sequence, interpolate, spring, useCurrentFrame, useVideoConfig } from 'remotion';
import { FUENTE, activo } from './tema';
import { Personaje } from './personajes/Personaje.jsx';
import { aperturaBoca } from './personajes/boca.js';
import { coronilla } from './personajes/geometria.js';
import { PERSONAJES } from './catalogo/personajes.js';
import { ACCIONES } from './catalogo/acciones.js';
import { Fondo } from './catalogo/Fondos.jsx';
import { Icono } from './catalogo/Iconos.jsx';
import { RADIO_ICONO, sitioIcono } from './catalogo/iconos.js';

const ACENTO = '#FFC845';
const BORDE = '#141824';
const ACERCAMIENTO = 0.05;
const CENTRO = { senalar: 107, flexion: 103, plancha: 103, sentado: 97, cansado: 104, sentadilla: 104 };

/**
 * Camera for a scene: 'medio' (from the knees up) or 'entero' (feet at 68 % of the height, above the subtitles).
 * A slow push-in keeps static poses alive.
 */
function encuadre({ personaje, accion, plano, texto }, p, proporcion) {
  const tumbado = accion === 'flexion' || accion === 'plancha';
  // With a label on top, standing characters are framed wider so their head stays below it
  const conRotulo = texto && !tumbado ? (116 - coronilla(PERSONAJES[personaje].cuerpo)) / (0.48 * (1 - ACERCAMIENTO)) : 0;
  const alto = (plano === 'medio' ? 138 : tumbado ? 236 : Math.max(214, conRotulo)) * (1 - ACERCAMIENTO * p);
  const ancho = alto * proporcion;
  const y = plano === 'medio' ? coronilla(PERSONAJES[personaje].cuerpo) - alto * 0.24 : 116 - alto * 0.68;
  return `${(CENTRO[accion] || 100) - ancho / 2} ${y} ${ancho} ${alto}`;
}

const IconoEscena = ({ e, t }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const { x, y, radio } = sitioIcono({ cuerpo: PERSONAJES[e.personaje].cuerpo, accion: e.accion, plano: e.plano });
  // No bounce: the free spot is barely larger than the disc
  const salida = spring({ frame: frame - 6, fps, config: { damping: 200 } });
  return <g transform={`translate(${x} ${y}) scale(${radio / RADIO_ICONO})`}><Icono id={e.icono} t={t} salida={salida} /></g>;
};

const Escena = ({ e, palabras, largo }) => {
  const frame = useCurrentFrame();
  const { fps, width, height } = useVideoConfig();
  const t = frame / fps;
  const { velocidad = 0 } = ACCIONES[e.accion];
  return (
    <svg viewBox={encuadre(e, Math.min(1, frame / Math.max(1, largo)), width / height)} width={width} height={height}>
      <Fondo id={e.fondo} x={t * velocidad * PERSONAJES[e.personaje].cuerpo.pierna} />
      {e.icono ? <IconoEscena e={e} t={t} /> : null}
      <Personaje id={e.personaje} vestuario={e.vestuario} accion={e.accion} expresion={e.expresion} t={t} boca={e.habla ? aperturaBoca(palabras, e.inicio + t) : 0} />
    </svg>
  );
};

const contorno = px => ({ WebkitTextStroke: `${px}px ${BORDE}`, paintOrder: 'stroke fill' });

const Rotulo = ({ texto, arriba }) => {
  const frame = useCurrentFrame();
  const { fps } = useVideoConfig();
  const k = spring({ frame: frame - 3, fps, config: { damping: 14, stiffness: 160, mass: 0.7 } });
  return (
    <div style={{ position: 'absolute', top: arriba, left: 70, right: 70, display: 'flex', justifyContent: 'center' }}>
      <div style={{
        padding: '18px 40px 22px', borderRadius: 26, background: BORDE, color: '#FFFFFF', fontFamily: FUENTE, fontWeight: 800, textAlign: 'center',
        fontSize: texto.length > 18 ? 58 : 72, lineHeight: 1.12, letterSpacing: -1, opacity: Math.min(1, k * 1.5), transform: `scale(${0.8 + 0.2 * k})`,
      }}>{texto}</div>
    </div>
  );
};

const Subtitulo = ({ frases, t, zona }) => {
  const { width } = useVideoConfig();
  const f = activo(frases, t);
  if (!f) return null;
  // One line always (a second one would climb over the character's feet): long phrases shrink instead
  const letras = f.palabras.reduce((n, p) => n + p.t.length, 0);
  const fontSize = Math.min(84, (width - zona.left - zona.right - 30 * f.palabras.length) / (0.62 * letras));
  return (
    <div style={{ position: 'absolute', left: zona.left, right: zona.right, bottom: zona.bottom + 60, textAlign: 'center', fontFamily: FUENTE, fontWeight: 900, fontSize, whiteSpace: 'nowrap', lineHeight: 1.15, letterSpacing: -1, ...contorno(16) }}>
      {f.palabras.map((p, i) => {
        const actual = t >= p.i && t < (f.palabras[i + 1]?.i ?? f.fin);
        const k = actual ? interpolate(t, [p.i, p.i + 0.1], [0, 1], { extrapolateRight: 'clamp' }) : 0;
        return <span key={i} style={{ display: 'inline-block', margin: '0 15px', color: actual ? ACENTO : '#FFFFFF', transform: `scale(${1 + 0.06 * k})` }}>{p.t}</span>;
      })}
    </div>
  );
};

/** Animated short: catalogue scenes over the narration. Every time in the props is in seconds. */
export const Short = ({ escenas, frases, zona }) => {
  const frame = useCurrentFrame();
  const { fps, durationInFrames } = useVideoConfig();
  const palabras = frases.flatMap(f => f.palabras);
  return (
    <AbsoluteFill style={{ backgroundColor: '#DCE4F0' }}>
      {escenas.map((e, i) => {
        const desde = Math.round(e.inicio * fps);
        const hasta = i === escenas.length - 1 ? durationInFrames : Math.round(e.fin * fps);
        if (hasta <= desde) return null;
        return (
          <Sequence key={i} from={desde} durationInFrames={hasta - desde}>
            <Escena e={e} palabras={palabras} largo={hasta - desde} />
            {e.texto ? <Rotulo texto={e.texto} arriba={zona.top + 40} /> : null}
          </Sequence>
        );
      })}
      <Subtitulo frases={frases} t={frame / fps} zona={zona} />
    </AbsoluteFill>
  );
};
