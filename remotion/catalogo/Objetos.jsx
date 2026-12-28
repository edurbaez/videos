import React from 'react';

const OBJETOS = {
  silla: (
    <g strokeLinecap="round" fill="none">
      <path d="M73 98L71 115M97 98L99 115" stroke="#7A5237" strokeWidth={2.6} />
      <path d="M73 97C71 84 70 72 69 62" stroke="#8E6244" strokeWidth={3.4} />
      <path d="M72 97.5H99" stroke="#A97650" strokeWidth={4} />
    </g>
  ),
};

/** Furniture in reference units, scaled with the character's legs so it always fits. */
export const Objeto = ({ id, escala }) => <g transform={`translate(100 112) scale(${escala}) translate(-100 -112)`}>{OBJETOS[id]}</g>;
