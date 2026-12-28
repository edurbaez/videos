import React from 'react';
import { dibujar } from './motor.js';
import { PERSONAJES } from '../catalogo/personajes.js';
import { VESTUARIOS } from '../catalogo/vestuarios.js';
import { EXPRESIONES } from '../catalogo/expresiones.js';
import { ACCIONES } from '../catalogo/acciones.js';
import { Objeto } from '../catalogo/Objetos.jsx';

const oscurecer = (hex, k) => `#${[1, 3, 5].map(i => Math.round(parseInt(hex.slice(i, i + 2), 16) * k).toString(16).padStart(2, '0')).join('')}`;
const trazo = (stroke, strokeWidth, opacity = 1) => ({ fill: 'none', stroke, strokeWidth, opacity, strokeLinecap: 'round', strokeLinejoin: 'round' });

const FIJOS = {
  contacto: { fill: '#000', opacity: 0.16 },
  sombra: { fill: '#000', opacity: 0.1 },
  brillo: { fill: '#fff', opacity: 0.12 },
  pliegue: trazo('#000', 0.5, 0.28),
  blanco: { fill: '#FFFFFF' },
  pupila: { fill: '#1E1512' },
  boca: { fill: '#6B1F22', stroke: '#6B1F22', strokeWidth: 0.55, strokeLinejoin: 'round' },
  rubor: { fill: '#FF6B5E', opacity: 0.16 },
};

function estiloDe(clase, c) {
  const [base, lejos] = clase.split(' ');
  if (FIJOS[base]) return FIJOS[base];
  if (base === 'suela') return { fill: c.suela || '#FFFFFF', stroke: 'rgba(0,0,0,0.25)', strokeWidth: 0.3 };
  if (base === 'cuello') return { fill: c.cuello || c.camiseta, stroke: 'rgba(0,0,0,0.18)', strokeWidth: 0.3 };
  if (base === 'ceja') return trazo(c.pelo, 0.95);
  if (base === 'barba') return { fill: c.pelo, opacity: 0.92 };
  return { fill: lejos ? oscurecer(c[base], 0.8) : c[base] };
}

/**
 * Character as an SVG group in reference units (floor at y ≈ 115.6, x centred on 100).
 * Every piece is a catalogue id; `t` is in seconds, so any frame can be rendered on its own.
 */
export const Personaje = ({ id, vestuario = 'deportivo', accion, expresion = 'neutral', t, boca = 0 }) => {
  const personaje = PERSONAJES[id];
  const partes = dibujar({ personaje, vestuario: VESTUARIOS[vestuario], accion: ACCIONES[accion], expresion: EXPRESIONES[expresion], t, boca });
  const colores = { ...personaje.colores, ...personaje.ropa[vestuario] };
  return (
    <g>
      {ACCIONES[accion].objeto ? <Objeto id={ACCIONES[accion].objeto} escala={personaje.cuerpo.pierna} /> : null}
      {partes.map(([clase, d], i) => <path key={i} d={d} {...estiloDe(clase, colores)} />)}
    </g>
  );
};
