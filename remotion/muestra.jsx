import React from 'react';
import { AbsoluteFill, Composition, Sequence, registerRoot, useCurrentFrame, useVideoConfig } from 'remotion';
import { Personaje } from './personajes/Personaje';
import { PERSONAJES } from './catalogo/personajes.js';
import { VESTUARIOS } from './catalogo/vestuarios.js';
import { EXPRESIONES } from './catalogo/expresiones.js';
import { ACCIONES } from './catalogo/acciones.js';
import { ESCENARIOS } from './catalogo/escenarios.js';
import { Fondo } from './catalogo/Fondos';
import { Icono } from './catalogo/Iconos.jsx';
import { ICONOS } from './catalogo/iconos.js';
import { Short } from './Short';

// Separate entry point: the production bundle (index.jsx) does not include any of this
const FPS = 25;
const SEGUNDOS = 2.4;
const FUENTE = 'Inter, "Segoe UI", system-ui, sans-serif';

/** Placeholder for the real audio-driven mouth: syllable-like opening with short pauses. */
const hablar = t => (t % 1.9 > 1.6 ? 0 : Math.max(0, 0.4 + Math.sin(t * 21) * 0.4 + Math.sin(t * 13.3) * 0.2));

const ESCENAS = [
  { id: 'ana', vestuario: 'oficina', accion: 'explicar', expresion: 'alegre', fondo: 'oficina', habla: true },
  { id: 'leo', vestuario: 'casual', accion: 'caminar', expresion: 'neutral', fondo: 'calle' },
  { id: 'ana', vestuario: 'casual', accion: 'pensar', expresion: 'neutral', fondo: 'casa' },
  { id: 'leo', vestuario: 'deportivo', accion: 'flexion', expresion: 'neutral', fondo: 'gimnasio' },
  { id: 'leo', vestuario: 'oficina', accion: 'senalar', expresion: 'sorprendido', fondo: 'oficina' },
  { id: 'ana', vestuario: 'deportivo', accion: 'cansado', expresion: 'preocupado', fondo: 'gimnasio' },
  { id: 'leo', vestuario: 'casual', accion: 'sentado', expresion: 'alegre', fondo: 'casa', habla: true },
  { id: 'ana', vestuario: 'deportivo', accion: 'plancha', expresion: 'neutral', fondo: 'casa' },
  { id: 'leo', vestuario: 'deportivo', accion: 'sentadilla', expresion: 'neutral', fondo: 'gimnasio' },
  { id: 'ana', vestuario: 'casual', accion: 'celebrar', expresion: 'alegre', fondo: 'calle' },
];

const TUMBADAS = new Set(['flexion', 'plancha']);
const vistaDe = accion => (TUMBADAS.has(accion) ? '38 -78 128 227.6' : '48 -40 104 184.9');

const Cuadro = ({ e, t, vista }) => {
  const { velocidad = 0 } = ACCIONES[e.accion];
  return (
    <svg viewBox={vista || vistaDe(e.accion)} width="100%" height="100%" preserveAspectRatio="xMidYMid slice" style={{ display: 'block' }}>
      <Fondo id={e.fondo} x={t * velocidad * PERSONAJES[e.id].cuerpo.pierna} />
      <Personaje id={e.id} vestuario={e.vestuario} accion={e.accion} expresion={e.expresion} t={t} boca={e.habla ? hablar(t) : 0} />
    </svg>
  );
};

const Escena = ({ e }) => <Cuadro e={e} t={useCurrentFrame() / FPS} />;
const Muestra = () => (
  <AbsoluteFill>
    {ESCENAS.map((e, i) => <Sequence key={i} from={i * SEGUNDOS * FPS} durationInFrames={SEGUNDOS * FPS}><Escena e={e} /></Sequence>)}
  </AbsoluteFill>
);

const Celda = ({ x, y, w, h, etiqueta, children }) => (
  <div style={{ position: 'absolute', left: x, top: y, width: w, height: h, overflow: 'hidden' }}>
    {children}
    <div style={{ position: 'absolute', left: 8, top: 4, fontFamily: FUENTE, fontSize: 17, fontWeight: 600, color: '#3A4458' }}>{etiqueta}</div>
  </div>
);
const Hoja = ({ hoja }) => {
  const { celdas, columnas, proporcion } = HOJAS[hoja];
  const { width } = useVideoConfig();
  const w = width / columnas;
  return (
    <AbsoluteFill style={{ background: '#E9EDF5' }}>
      {celdas.map((c, i) => <Celda key={i} x={(i % columnas) * w} y={Math.floor(i / columnas) * w * proporcion} w={w} h={w * proporcion} etiqueta={c.etiqueta}>{c.nodo}</Celda>)}
    </AbsoluteFill>
  );
};
const Suelta = ({ vista, ...p }) => <svg viewBox={vista} width="100%" height="100%"><path d="M0 115.6H200" stroke="#B7C0D3" strokeWidth={0.6} /><Personaje {...p} /></svg>;

const ids = Object.keys;
const celdasAcciones = ids(ACCIONES).flatMap((accion, k) => ids(PERSONAJES).flatMap(id => [0.05, 0.45, 1.1, 1.75].map((t, i) => ({
  etiqueta: i ? '' : `${id} · ${accion}`,
  nodo: <Suelta vista="34 -14 132 136" id={id} accion={accion} vestuario={ids(VESTUARIOS)[k % 3]} t={t} />,
}))));
const celdasVestuario = [
  ...ids(PERSONAJES).flatMap(id => ids(VESTUARIOS).flatMap(vestuario => ['explicar', 'caminar'].map(accion => ({
    etiqueta: `${id} · ${vestuario}`, nodo: <Suelta vista="52 -12 96 134" id={id} vestuario={vestuario} accion={accion} t={0.8} />,
  })))),
  ...ids(PERSONAJES).flatMap(id => ['explicar', 'sentadilla'].flatMap(accion => ids(EXPRESIONES).map(expresion => ({
    etiqueta: `${id} · ${expresion}`, nodo: <Suelta vista={accion === 'explicar' ? '82 -6 36 50' : '84 -8 36 50'} id={id} accion={accion} expresion={expresion} t={0} />,
  })))),
];
const celdasFondos = [
  ...ESCENAS.map(e => ({ etiqueta: '', nodo: <Cuadro e={e} t={0.9} /> })),
  ...ids(ESCENARIOS).map(id => ({ etiqueta: '', nodo: <svg viewBox="0 -100 142 252" width="100%" height="100%"><Fondo id={id} x={100} /></svg> })),
];

// Loose icons, large and at the size they have on a phone
const celdasIconos = ids(ICONOS).map(id => ({
  etiqueta: id,
  nodo: (
    <svg viewBox="-20 -18 60 34" width="100%" height="100%" style={{ background: '#DCE4F0' }}>
      <Icono id={id} t={0} />
      <g transform="translate(28 4) scale(0.5)"><Icono id={id} t={0} /></g>
    </svg>
  ),
}));

// The real Short at the end of a scene (closest camera), with the largest margins of the three platforms
const ZONA = { top: 250, bottom: 440, left: 60, right: 140 };
const FIN_ESCENA = 99;
const FRASE = { inicio: 0, fin: 9, palabras: ['Tu', 'cerebro', 'necesita', 'descanso'].map((t, i) => ({ t, i: i * 0.3, f: i * 0.3 + 0.3 })) };
const CuadroShort = ({ e, ancho }) => (
  <div style={{ width: 1080, height: 1920, transform: `scale(${ancho / 1080})`, transformOrigin: '0 0' }}>
    <Sequence width={1080} height={1920} durationInFrames={FIN_ESCENA + 1} freeze={FIN_ESCENA}>
      <Short escenas={[{ ...e, inicio: 0, fin: 4 }]} frases={[FRASE]} zona={ZONA} />
    </Sequence>
  </div>
);
const COLUMNAS_ESCENAS = 6;
const celdasIconosEscena = [...ids(ACCIONES).map(accion => [accion, 'entero']), ['explicar', 'medio'], ['pensar', 'medio']]
  .flatMap(([accion, plano]) => ids(PERSONAJES).map(personaje => ({ accion, plano, personaje })))
  .map((e, i) => ({
    etiqueta: `${e.accion} · ${e.plano}`,
    nodo: (
      <CuadroShort
        ancho={1800 / COLUMNAS_ESCENAS}
        e={{ ...e, icono: ids(ICONOS)[i % ids(ICONOS).length], vestuario: ids(VESTUARIOS)[i % 3], expresion: 'neutral', fondo: ids(ESCENARIOS)[(i >> 1) % 4], texto: 'Mejora memoria, humor y ánimo ya', habla: false }}
      />
    ),
  }));

const HOJAS = {
  Acciones: { celdas: celdasAcciones, columnas: 8, proporcion: 1.03 },
  Vestuario: { celdas: celdasVestuario, columnas: 7, proporcion: 1.4 },
  Fondos: { celdas: celdasFondos, columnas: 7, proporcion: 16 / 9 },
  Iconos: { celdas: celdasIconos, columnas: 5, proporcion: 34 / 60 },
  IconosEscena: { celdas: celdasIconosEscena, columnas: COLUMNAS_ESCENAS, proporcion: 16 / 9 },
};

registerRoot(() => (
  <>
    <Composition id="Muestra" component={Muestra} width={1080} height={1920} fps={FPS} durationInFrames={ESCENAS.length * SEGUNDOS * FPS} />
    {ids(HOJAS).map(n => {
      const h = HOJAS[n];
      return <Composition key={n} id={n} component={Hoja} defaultProps={{ hoja: n }} width={1800} height={Math.round((1800 / h.columnas) * h.proporcion * Math.ceil(h.celdas.length / h.columnas))} fps={FPS} durationInFrames={FIN_ESCENA + 1} />;
    })}
  </>
));
