import React from 'react';
import { AbsoluteFill, Composition, Sequence, registerRoot, useCurrentFrame, useVideoConfig } from 'remotion';
import { Personaje } from './personajes/Personaje';
import { PERSONAJES } from './catalogo/personajes.js';
import { ACCIONES } from './catalogo/acciones.js';

// Separate entry point: the production bundle (index.jsx) does not include any of this
const FPS = 30;
const SEGUNDOS = 3.5;
const FUENTE = 'Inter, "Segoe UI", system-ui, sans-serif';

/** Placeholder for the real audio-driven mouth: syllable-like opening with short pauses. */
const hablar = t => (t % 1.9 > 1.6 ? 0 : Math.max(0, 0.4 + Math.sin(t * 21) * 0.4 + Math.sin(t * 13.3) * 0.2));

const Decorado = ({ color, suelo, x = 0 }) => (
  <g>
    <rect x={-100} y={-200} width={500} height={600} fill={color} />
    <circle cx={100} cy={52} r={62} fill="#fff" opacity={0.28} />
    <rect x={-100} y={110} width={500} height={300} fill={suelo} />
    {x ? Array.from({ length: 14 }, (_, i) => (
      <rect key={i} x={((((i * 30 - x) % 420) + 420) % 420) - 100} y={122} width={14} height={2.4} rx={1.2} fill="#fff" opacity={0.6} />
    )) : null}
  </g>
);

const Escena = ({ titulo, vista, children }) => {
  const t = useCurrentFrame() / FPS;
  return (
    <AbsoluteFill>
      <svg viewBox={vista} width="100%" height="100%" preserveAspectRatio="xMidYMid slice">{children(t)}</svg>
      <div style={{ position: 'absolute', top: 170, width: '100%', textAlign: 'center', fontFamily: FUENTE, fontSize: 76, fontWeight: 800, color: '#1D2433' }}>{titulo}</div>
    </AbsoluteFill>
  );
};

const Muestra = () => {
  const d = SEGUNDOS * FPS;
  return (
    <AbsoluteFill>
      <Sequence durationInFrames={d}>
        <Escena titulo="Ana explica" vista="50 -36 100 178">
          {t => <><Decorado color="#FFE3C2" suelo="#F4C48C" /><Personaje id="ana" accion="explicar" expresion="alegre" t={t} boca={hablar(t)} /></>}
        </Escena>
      </Sequence>
      <Sequence from={d} durationInFrames={d}>
        <Escena titulo="Leo camina" vista="45 -42 110 196">
          {t => <><Decorado color="#CDEBE6" suelo="#8CCFC4" x={1 + t * ACCIONES.caminar.velocidad * PERSONAJES.leo.cuerpo.pierna} /><Personaje id="leo" accion="caminar" t={t} /></>}
        </Escena>
      </Sequence>
      <Sequence from={d * 2} durationInFrames={d}>
        <Escena titulo="Misma sentadilla" vista="30 -60 140 249">
          {t => (
            <>
              <Decorado color="#DCE3FA" suelo="#A9B8EC" />
              <g transform="translate(-28 -2)"><Personaje id="leo" accion="sentadilla" t={t} /></g>
              <g transform="translate(32 6)"><Personaje id="ana" accion="sentadilla" expresion="alegre" t={t} /></g>
            </>
          )}
        </Escena>
      </Sequence>
    </AbsoluteFill>
  );
};

/** Contact sheet: every character × action at several instants. */
const Lamina = () => {
  const { width } = useVideoConfig();
  const tiempos = [0.1, 0.45, 0.8, 1.15, 1.6, 2.6];
  const filas = Object.keys(ACCIONES).flatMap(accion => Object.keys(PERSONAJES).map(id => ({ id, accion })));
  const w = width / tiempos.length;
  return (
    <AbsoluteFill style={{ background: '#E9EDF5' }}>
      {filas.map((f, y) => tiempos.map((t, x) => (
        <svg key={`${y}-${x}`} viewBox="50 -14 100 134" style={{ position: 'absolute', left: x * w, top: y * w * 1.34, width: w, height: w * 1.34 }}>
          <path d="M50 115.6H150" stroke="#B7C0D3" strokeWidth={0.6} />
          <Personaje {...f} t={t} expresion={x % 2 ? 'alegre' : 'neutral'} boca={x % 3 === 1 ? 0.8 : 0} />
        </svg>
      )))}
    </AbsoluteFill>
  );
};

registerRoot(() => (
  <>
    <Composition id="Muestra" component={Muestra} width={1080} height={1920} fps={FPS} durationInFrames={SEGUNDOS * FPS * 3} />
    <Composition id="Lamina" component={Lamina} width={1800} height={Math.round(300 * 1.34 * 6)} fps={FPS} durationInFrames={1} />
  </>
));
