import React from 'react';
import { RADIO_ICONO } from './iconos.js';

// Every drawing is centred on (0, 0) and fits in a circle of radius 11, also while it moves.
const trazo = (stroke, strokeWidth) => ({ fill: 'none', stroke, strokeWidth, strokeLinecap: 'round', strokeLinejoin: 'round' });
const SOMBRA = { fill: '#000', opacity: 0.1 };
const BRILLO = { fill: '#fff', opacity: 0.25 };

/** Two quick beats and a rest, 0..1. */
function latido(t) {
  const u = (t % 1.1) / 1.1;
  const golpe = (centro, fuerza) => fuerza * Math.exp(-(((u - centro) / 0.07) ** 2));
  return golpe(0.2, 1) + golpe(0.42, 0.6);
}
const estrella = (x, y, r) => `M${x} ${y - r}Q${x} ${y} ${x + r} ${y}Q${x} ${y} ${x} ${y + r}Q${x} ${y} ${x - r} ${y}Q${x} ${y} ${x} ${y - r}Z`;

/** Icon id → drawing at `t` seconds. */
export const DIBUJOS = {
  cerebro: () => (
    <>
      <path d="M1.6 4L3 8.8" {...trazo('#C95F74', 3)} />
      <ellipse cx={5.4} cy={4.9} rx={4} ry={2.9} fill="#D9748A" />
      <g fill="#F08A9B">
        <circle cx={-5.9} cy={-0.4} r={4.4} /><circle cx={-3.4} cy={-4.6} r={4.5} /><circle cx={2} cy={-5.8} r={4.6} />
        <circle cx={6.2} cy={-2.2} r={4.3} /><circle cx={-2.6} cy={2.4} r={3.7} /><circle cx={3} cy={0.4} r={3.8} /><circle cx={0} cy={-1.4} r={3} />
      </g>
      <path d="M-5.98 3.9A3.7 3.7 0 0 0 0.78 3.9C-1.4 5 -4 5 -5.98 3.9Z" {...SOMBRA} />
      <g {...trazo('#C95F74', 1.3)}>
        <path d="M-7.2 1C-4.6 1.6 -2.6 0.6 -1.6 -1.2C-0.6 -2.8 1.6 -3 3.2 -2" />
        <path d="M-5.6 -5.2C-4 -5.4 -3 -4.4 -3.2 -2.8" /><path d="M1 -8.2C0.4 -6.8 1.2 -5.6 2.8 -5.6" /><path d="M7.4 -4C6 -3.2 5.8 -1.4 7 -0.2" />
      </g>
      <ellipse cx={-1.8} cy={-7.6} rx={2} ry={0.8} transform="rotate(-18 -1.8 -7.6)" {...BRILLO} />
    </>
  ),
  corazon: t => (
    <g transform={`scale(${0.88 + 0.07 * latido(t)})`}>
      <path d="M0 9.6C-3.4 6.8 -10 2 -10 -3.4C-10 -6.8 -7.6 -8.8 -4.9 -8.8C-2.8 -8.8 -1 -7.7 0 -5.9C1 -7.7 2.8 -8.8 4.9 -8.8C7.6 -8.8 10 -6.8 10 -3.4C10 2 3.4 6.8 0 9.6Z" fill="#E5484D" />
      <path d="M8.6 -7C9.5 -6.1 10 -4.9 10 -3.4C10 2 3.4 6.8 0 9.6C-1 8.8 -2.3 7.8 -3.6 6.6C3.4 5.2 9 0.4 8.6 -7Z" {...SOMBRA} />
      <ellipse cx={-5.6} cy={-4.9} rx={2.6} ry={1.6} transform="rotate(-40 -5.6 -4.9)" {...BRILLO} />
    </g>
  ),
  luna: () => (
    <>
      <path d="M2.5 -7.6A9 9 0 1 0 7.4 3.3A6.6 6.6 0 1 1 2.5 -7.6Z" fill="#F2C14E" />
      <path d="M-8.6 5.6A9 9 0 0 0 7.4 3.3C3.6 7.6 -3.4 8.6 -8.6 5.6Z" {...SOMBRA} />
      <ellipse cx={-7.4} cy={-1.8} rx={0.9} ry={2.6} transform="rotate(18 -7.4 -1.8)" {...BRILLO} />
      <path d={estrella(5, -3, 3.6) + estrella(1.2, 2.2, 2.3)} fill="#5B6CB0" />
    </>
  ),
  reloj: t => (
    <>
      <circle r={10.6} fill="#3E63C4" /><circle r={8.3} fill="#F4F7FC" />
      <path d="M7.5 -7.5A10.6 10.6 0 0 1 -7.5 7.5A10.6 10.6 0 0 0 7.5 -7.5Z" {...SOMBRA} />
      <path d="M0 -6.8V-5.6M6.8 0H5.6M0 6.8V5.6M-6.8 0H-5.6" {...trazo('#8D98AD', 1.3)} />
      <path d="M0 0V-3.8" transform={`rotate(${-58 + t * 7.5})`} {...trazo('#1E2A44', 2)} />
      <path d="M0 0V-5.6" transform={`rotate(${55 + t * 90})`} {...trazo('#1E2A44', 1.4)} />
      <circle r={1.3} fill="#1E2A44" />
    </>
  ),
  perro: () => (
    <>
      <path d="M0 -8.6C4.6 -8.6 7 -5.6 7 -1.4C7 4.6 4.6 8.4 0 8.4C-4.6 8.4 -7 4.6 -7 -1.4C-7 -5.6 -4.6 -8.6 0 -8.6Z" fill="#C98B57" />
      <path d="M-1.6 -8.5C-0.7 -5 -1.3 -1.8 -2.2 1H2.2C1.3 -1.8 0.7 -5 1.6 -8.5Z" fill="#F3E0C8" />
      <path d="M-1.9 6.4H1.9V8.4C1.9 11 -1.9 11 -1.9 8.4Z" fill="#E8697A" />
      <path d="M0 0.4C3 0.4 5 2.2 5 4.4C5 6.8 2.6 7.6 0 7.2C-2.6 7.6 -5 6.8 -5 4.4C-5 2.2 -3 0.4 0 0.4Z" fill="#F3E0C8" />
      <path d="M0 3.4V5.2M-2.8 5.4C-1.8 6.6 -0.5 6.2 0 5.2C0.5 6.2 1.8 6.6 2.8 5.4" {...trazo('#2A1C15', 1.2)} />
      <path d="M0 3.8C-1.2 3.4 -2.1 2.4 -1.9 1.6C-1.6 0.8 1.6 0.8 1.9 1.6C2.1 2.4 1.2 3.4 0 3.8Z" fill="#2A1C15" />
      <circle cx={-3.6} cy={-2} r={1.35} fill="#2A1C15" /><circle cx={3.6} cy={-2} r={1.35} fill="#2A1C15" />
      <circle cx={-3.2} cy={-2.5} r={0.45} fill="#fff" /><circle cx={4} cy={-2.5} r={0.45} fill="#fff" />
      <path d="M-3 -8.4C-6.4 -9.4 -9 -6.6 -9.9 -2.6C-10.7 1.2 -9.6 4.6 -7.8 4.4C-5.9 4.2 -6.6 -0.6 -5.6 -3.6C-5 -5.4 -3.4 -6.6 -3 -8.4ZM3 -8.4C6.4 -9.4 9 -6.6 9.9 -2.6C10.7 1.2 9.6 4.6 7.8 4.4C5.9 4.2 6.6 -0.6 5.6 -3.6C5 -5.4 3.4 -6.6 3 -8.4Z" fill="#8A5A36" />
    </>
  ),
  robot: () => (
    <>
      <path d="M0 -5V-8" {...trazo('#6E8DA6', 1.6)} /><circle cy={-8.7} r={2} fill="#F26B3A" />
      <rect x={-10.4} y={-0.6} width={4} height={5.4} rx={1.6} fill="#6E8DA6" /><rect x={6.4} y={-0.6} width={4} height={5.4} rx={1.6} fill="#6E8DA6" />
      <rect x={-8.4} y={-5.4} width={16.8} height={14} rx={4.2} fill="#8FB0C9" />
      <path d="M8.4 2V4.4A4.2 4.2 0 0 1 4.2 8.6H-4.2A4.2 4.2 0 0 1 -8.2 5.6C-3 7.4 5 6.6 8.4 2Z" {...SOMBRA} />
      <rect x={-6.4} y={-2.9} width={12.8} height={6.4} rx={3.2} fill="#1E2A44" />
      <circle cx={-3} cy={0.3} r={1.6} fill="#5FE0D0" /><circle cx={3} cy={0.3} r={1.6} fill="#5FE0D0" />
      <path d="M-2.4 6H2.4" {...trazo('#1E2A44', 1.3)} />
      <path d="M-5.4 -4.3H-1" {...trazo('#fff', 0.9)} opacity={0.45} />
    </>
  ),
  mancuerna: () => (
    <g transform="rotate(-25)">
      <path d="M-9.8 0H9.8" {...trazo('#8D98AD', 2)} />
      <rect x={-6.4} y={-6.2} width={3.2} height={12.4} rx={1.3} fill="#3B4256" /><rect x={3.2} y={-6.2} width={3.2} height={12.4} rx={1.3} fill="#3B4256" />
      <rect x={-9.2} y={-4.4} width={2.6} height={8.8} rx={1.2} fill="#F0B429" /><rect x={6.6} y={-4.4} width={2.6} height={8.8} rx={1.2} fill="#F0B429" />
      <path d="M-9.2 1.6H-6.6V3.2A1.2 1.2 0 0 1 -9.2 3.2ZM6.6 1.6H9.2V3.2A1.2 1.2 0 0 1 6.6 3.2Z" {...SOMBRA} />
      <path d="M-4.8 -4.6V-1.6M4.8 -4.6V-1.6" {...trazo('#fff', 1.2)} opacity={0.25} />
    </g>
  ),
  llama: t => {
    const k = 0.5 + 0.3 * Math.sin(t * 9) + 0.2 * Math.sin(t * 14.3);
    return (
      <g transform="translate(0 10)">
        <g transform={`scale(${0.97 + 0.03 * (1 - k)} ${0.93 + 0.07 * k})`}>
          <path d="M0.6 -20.4C1.4 -16 7.6 -13.4 7.6 -6.6C7.6 -2.2 4.2 0 0 0C-4.2 0 -7.6 -2.4 -7.6 -6.8C-7.6 -10 -5.8 -12 -4.8 -14.2C-3.8 -13.4 -3.2 -12.4 -3 -11.2C-0.8 -13.4 0.4 -16.6 0.6 -20.4Z" fill="#F26B3A" />
          <path d="M6.2 -11.4C7.1 -10 7.6 -8.5 7.6 -6.6C7.6 -2.2 4.2 0 0 0C-1.6 0 -3.1 -0.4 -4.4 -1C2.6 -1 6.8 -5 6.2 -11.4Z" {...SOMBRA} />
          <g transform={`scale(1 ${0.88 + 0.12 * k})`}><path d="M0.4 -11.4C1 -8.8 4 -7.4 4 -4.2C4 -1.8 2.2 -0.9 0 -0.9C-2.2 -0.9 -4 -2 -4 -4.4C-4 -7.2 -0.4 -8.2 0.4 -11.4Z" fill="#FFC845" /></g>
        </g>
      </g>
    );
  },
  manzana: () => (
    <>
      <path d="M0 -4.6C2.4 -6.6 9.2 -6.4 9.2 0.6C9.2 5.8 5.8 9.8 3 9.8C1.6 9.8 1.2 9.2 0 9.2C-1.2 9.2 -1.6 9.8 -3 9.8C-5.8 9.8 -9.2 5.8 -9.2 0.6C-9.2 -6.4 -2.4 -6.6 0 -4.6Z" fill="#D9423F" />
      <path d="M8 -3.6C8.8 -2.5 9.2 -1.1 9.2 0.6C9.2 5.8 5.8 9.8 3 9.8C1.6 9.8 1.2 9.2 0 9.2C-0.8 9.2 -1.3 9.5 -2 9.7C4.4 8 8.6 3 8 -3.6Z" {...SOMBRA} />
      <path d="M0 -3.8C-0.2 -6 -0.8 -7.6 -1.8 -9" {...trazo('#7A5237', 1.6)} />
      <path d="M0.4 -5.6C0.6 -8.8 3.4 -10.4 6.8 -8.4C5.8 -5.6 3 -4.4 0.4 -5.6Z" fill="#5FA463" />
      <ellipse cx={-5.8} cy={-1.2} rx={1.5} ry={2.8} transform="rotate(22 -5.8 -1.2)" {...BRILLO} />
    </>
  ),
  hamburguesa: () => (
    <>
      <path d="M-8.6 5H8.6V5.4A3 3 0 0 1 5.6 8.4H-5.6A3 3 0 0 1 -8.6 5.4Z" fill="#E0A050" />
      <path d="M-8.6 6.4H8.6A3 3 0 0 1 5.6 8.4H-5.6A3 3 0 0 1 -8.6 6.4Z" {...SOMBRA} />
      <rect x={-9.4} y={1.6} width={18.8} height={3.8} rx={1.9} fill="#7A4630" />
      <path d="M-9 0.4H9L5 0.8L2.2 3.8L-0.8 0.8Z" fill="#FFC845" />
      <path d="M-9 -1C-8 1.6 -6.4 1.6 -5.4 0C-4.4 1.6 -2.8 1.6 -1.8 0C-0.8 1.6 0.8 1.6 1.8 0C2.8 1.6 4.4 1.6 5.4 0C6.4 1.6 8 1.6 9 -1Z" fill="#6DB36B" stroke="#6DB36B" strokeWidth={1.2} strokeLinejoin="round" />
      <path d="M-9 -1.4C-9 -6 -5.2 -8.8 0 -8.8C5.2 -8.8 9 -6 9 -1.4Z" fill="#E0A050" />
      <path d="M-4.4 -4.4L-3.6 -4.8M-0.4 -6.4H0.4M3.6 -4.8L4.4 -4.4M-0.6 -3.4H0.2" {...trazo('#FFF1D6', 1.2)} />
    </>
  ),
  agua: () => (
    <>
      <path d="M-7 -8.4H7L5.4 8A1.8 1.8 0 0 1 3.6 9.6H-3.6A1.8 1.8 0 0 1 -5.4 8Z" fill="#CFE6F7" />
      <path d="M-6.4 -2.4C-4.2 -3.8 -2 -3.6 0 -2.6C2 -1.6 4.2 -1.6 6.4 -2.8L5.4 8A1.8 1.8 0 0 1 3.6 9.6H-3.6A1.8 1.8 0 0 1 -5.4 8Z" fill="#4FA3E0" />
      <path d="M6.4 -2.8L5.4 8A1.8 1.8 0 0 1 3.6 9.6H-0.4C2.6 8 3.6 3 3.4 -1.9C4.4 -1.9 5.4 -2.2 6.4 -2.8Z" {...SOMBRA} />
      <circle cx={-1.2} cy={4.4} r={1.3} fill="#CFE6F7" /><circle cx={1.4} cy={1} r={1} fill="#CFE6F7" />
      <path d="M-4.9 -6L-3.9 5.4" {...trazo('#fff', 1.4)} opacity={0.6} />
    </>
  ),
  personas: () => (
    <g transform="scale(0.92)">
      <circle cx={-6.2} cy={-3} r={2.8} fill="#1FA392" /><path d="M-10.2 6C-10.2 2.4 -8.8 0.6 -6.2 0.6C-3.6 0.6 -2 2.4 -2 6Z" fill="#1FA392" />
      <circle cx={6.2} cy={-3} r={2.8} fill="#D9573F" /><path d="M2 6C2 2.4 3.6 0.6 6.2 0.6C8.8 0.6 10.2 2.4 10.2 4V6Z" fill="#D9573F" />
      <g stroke="#fff" strokeWidth={1.4} style={{ paintOrder: 'stroke' }} fill="#3E63C4">
        <circle cy={-4} r={3.7} /><path d="M-5.8 8.6C-5.8 3.6 -3.8 1 0 1C3.8 1 5.8 3.6 5.8 8.6Z" />
      </g>
      <path d="M4.2 3.2C5.3 4.5 5.8 6.4 5.8 8.6H-1C2.4 8 4.2 6 4.2 3.2Z" {...SOMBRA} />
      <ellipse cx={-1.3} cy={-5.4} rx={1.2} ry={0.9} {...BRILLO} />
    </g>
  ),
  mundo: () => (
    <>
      <circle r={10.4} fill="#4FA3E0" />
      <g fill="#6DB36B">
        <path d="M-8.6 -5.8C-6.6 -8.6 -3.6 -10 -0.6 -10.2C0.6 -8.6 -0.6 -7.4 -2 -6.8C-1 -5.4 -2.2 -4 -3.8 -3.8C-4.6 -2.6 -5.2 -2 -6.4 -2.6C-7.6 -3.2 -8.8 -4.2 -8.6 -5.8Z" />
        <path d="M-4.6 -0.6C-2.4 -1.4 0.4 0.2 0.8 2C0.6 4.2 -1.2 5 -1.8 7C-2.2 8.4 -3.4 8.6 -3.8 7.2C-4 5 -5.8 2.6 -5.6 0.8Z" />
        <path d="M3 -6.6C4.8 -8 6.4 -7.8 7.4 -7.2C9.2 -5.4 10.2 -3 10.4 -0.4C9.8 1.4 8.8 1.8 8.4 3.4C7.6 5.4 5.8 5.2 5.4 3.2C5.2 1.4 3.4 1.2 2.8 -0.6C2.2 -2.6 3.8 -3.4 4.2 -4.4C3.6 -5 2.8 -5.6 3 -6.6Z" />
      </g>
      <path d="M7.35 -7.35A10.4 10.4 0 0 1 -7.35 7.35A10.4 10.4 0 0 0 7.35 -7.35Z" {...SOMBRA} />
      <ellipse cx={-5.6} cy={-5.6} rx={2.6} ry={1.4} transform="rotate(-45 -5.6 -5.6)" {...BRILLO} />
    </>
  ),
  bombilla: t => {
    const k = 0.5 + 0.5 * Math.sin(t * 4);
    return (
      <>
        <path d="M-8.6 -1.2H-9.8M8.6 -1.2H9.8M-6 -6.8L-6.9 -7.7M6 -6.8L6.9 -7.7M0 -9.6V-10.3" {...trazo('#F0B429', 1.4)} opacity={0.45 + 0.55 * k} />
        <path d="M-2.6 5.6C-2.6 3.4 -6.2 2 -6.2 -1.8A6.2 6.2 0 0 1 6.2 -1.8C6.2 2 2.6 3.4 2.6 5.6Z" fill="#FFD45C" />
        <path d="M5.4 -4.8A6.2 6.2 0 0 1 6.2 -1.8C6.2 2 2.6 3.4 2.6 5.6H0C1 2.6 5.4 1 5.4 -4.8Z" {...SOMBRA} />
        <path d="M-1 5V1.4L-2.4 -0.8L0 0.4L2.4 -0.8L1 1.4V5" {...trazo('#E09A1F', 1.2)} />
        <rect x={-2.9} y={5.4} width={5.8} height={3.6} rx={1} fill="#8D98AD" /><path d="M-1.2 9.7H1.2" {...trazo('#6B7488', 1.4)} />
        <path d="M-2.6 7.2H2.6" {...trazo('#6B7488', 0.9)} />
        <circle cy={-1.6} r={5.2} fill="#fff" opacity={0.28 * k} />
        <ellipse cx={-3.2} cy={-4.2} rx={1.7} ry={1} transform="rotate(-45 -3.2 -4.2)" fill="#fff" opacity={0.55} />
      </>
    );
  },
  lupa: () => (
    <g transform="scale(0.9) translate(-0.9 -0.9)">
      <path d="M3.4 3.4L7.8 7.8" {...trazo('#C98B57', 3.6)} /><path d="M2.4 2.4L3.8 3.8" {...trazo('#3B4256', 2.4)} />
      <circle cx={-2.4} cy={-2.4} r={7.4} fill="#3B4256" /><circle cx={-2.4} cy={-2.4} r={5.4} fill="#CFE6F7" />
      <path d="M1.42 -6.22A5.4 5.4 0 0 1 -6.22 1.42A5.4 5.4 0 0 0 1.42 -6.22Z" {...SOMBRA} />
      <path d="M-5.8 -2.6C-5.8 -4.4 -4.4 -5.8 -2.6 -5.8" {...trazo('#fff', 1.4)} />
    </g>
  ),
  libro: () => (
    <g transform="scale(0.93)">
      <path d="M0 -4.6C-2.8 -6.6 -6.4 -6.8 -9.4 -5.8V5.4C-6.4 4.8 -2.8 5.4 0 7.4C2.8 5.4 6.4 4.8 9.4 5.4V-5.8C6.4 -6.8 2.8 -6.6 0 -4.6Z" fill="#B5533C" stroke="#B5533C" strokeWidth={1.4} strokeLinejoin="round" />
      <path d="M0 -5C-2.4 -7.2 -5.4 -7.6 -8 -7V3.6C-5.4 3 -2.4 3.6 0 5.6C2.4 3.6 5.4 3 8 3.6V-7C5.4 -7.6 2.4 -7.2 0 -5Z" fill="#F7F1E3" />
      <path d="M0 -5C0.9 -5.8 1.8 -6.4 2.8 -6.7V3.8C1.8 4.2 0.9 4.8 0 5.6Z" {...SOMBRA} />
      <path d="M-6.4 -4.4C-4.8 -4.6 -3.2 -4.2 -1.8 -3.2M-6.4 -1.8C-4.8 -2 -3.2 -1.6 -1.8 -0.6M-6.4 0.8C-4.8 0.6 -3.2 1 -1.8 2M6.4 -4.4C4.8 -4.6 3.2 -4.2 1.8 -3.2M6.4 -1.8C4.8 -2 3.2 -1.6 1.8 -0.6M6.4 0.8C4.8 0.6 3.2 1 1.8 2" {...trazo('#C9BFA8', 1.2)} />
    </g>
  ),
  movil: () => (
    <>
      <rect x={-5.6} y={-9.2} width={11.2} height={18.4} rx={2.2} fill="#1E2A44" /><rect x={-4.3} y={-7.4} width={8.6} height={13.6} rx={0.8} fill="#4FA3E0" />
      <path d="M-1 7.7H1" {...trazo('#8D98AD', 1.2)} />
      <rect x={-3.2} y={-3} width={2.8} height={2.8} rx={0.8} fill="#FFC845" /><rect x={0.4} y={-3} width={2.8} height={2.8} rx={0.8} fill="#F7F1E3" />
      <rect x={-3.2} y={0.8} width={2.8} height={2.8} rx={0.8} fill="#6DB36B" /><rect x={0.4} y={0.8} width={2.8} height={2.8} rx={0.8} fill="#F26B3A" />
      <path d="M-4.3 -6.6A0.8 0.8 0 0 1 -3.5 -7.4H1L-4.3 -1Z" {...BRILLO} />
      <circle cx={5.2} cy={-6.6} r={3.1} fill="#fff" /><circle cx={5.2} cy={-6.6} r={2.4} fill="#E5484D" />
    </>
  ),
  grafico: () => (
    <>
      <g fill="#1FA392">
        <rect x={-8.2} y={3.6} width={3.4} height={3.8} rx={0.8} /><rect x={-3.8} y={1.4} width={3.4} height={6} rx={0.8} />
        <rect x={0.6} y={-0.8} width={3.4} height={8.2} rx={0.8} /><rect x={5} y={-3} width={3.4} height={10.4} rx={0.8} />
      </g>
      <path d="M-6.5 3.6H-4.8V7.4H-6.5ZM-2.1 1.4H-0.4V7.4H-2.1ZM2.3 -0.8H4V7.4H2.3ZM6.7 -3H8.4V7.4H6.7Z" {...SOMBRA} />
      <path d="M-7.4 0.4L-2.6 -3L0.4 -2.2L5.8 -7.2M2.6 -7.6L6.2 -7.6L6 -4.2" {...trazo('#F26B3A', 1.8)} />
    </>
  ),
  diana: () => (
    <g transform="scale(0.9)">
      <g transform="translate(-1.2 1.2)">
        <circle r={9} fill="#E5484D" /><circle r={6.7} fill="#fff" /><circle r={4.5} fill="#E5484D" /><circle r={2.2} fill="#fff" />
        <path d="M6.36 -6.36A9 9 0 0 1 -6.36 6.36A9 9 0 0 0 6.36 -6.36Z" {...SOMBRA} />
      </g>
      <path d="M-1.2 1.2L6.4 -6.4" {...trazo('#3B4256', 1.6)} />
      <path d="M5 -5L5.2 -8L7.4 -9.6L7.6 -7.6L9.6 -7.4L8 -5.2Z" fill="#3B4256" stroke="#3B4256" strokeWidth={0.6} strokeLinejoin="round" />
    </g>
  ),
  escudo: () => (
    <>
      {[1, -1].map(k => (
        <g key={k} transform={`scale(${k} 1) rotate(45)`}>
          <path d="M-1.3 6.6V-8.8L0 -10.6L1.3 -8.8V6.6Z" fill="#A4AFC4" stroke="#A4AFC4" strokeWidth={0.4} strokeLinejoin="round" />
          <path d="M-2.9 6.6H2.9" {...trazo('#3B4256', 1.6)} /><path d="M0 7.4V9.7" {...trazo('#7A5237', 1.8)} />
        </g>
      ))}
      <path d="M0 -5.6C1.5 -4.6 3.1 -4.1 4.6 -4.1V0C4.6 3 2.7 5.2 0 6.4C-2.7 5.2 -4.6 3 -4.6 0V-4.1C-3.1 -4.1 -1.5 -4.6 0 -5.6Z" fill="#3E63C4" stroke="#fff" strokeWidth={1.2} style={{ paintOrder: 'stroke' }} strokeLinejoin="round" />
      <path d="M-4.6 -1.4H4.6V0C4.6 0.4 4.6 0.7 4.5 1.1H-4.5C-4.6 0.7 -4.6 0.4 -4.6 0Z" fill="#FFC845" />
      <path d="M0 -5.6C1.5 -4.6 3.1 -4.1 4.6 -4.1V0C4.6 3 2.7 5.2 0 6.4Z" {...SOMBRA} />
    </>
  ),
};

/**
 * Icon on its white disc (radius RADIO_ICONO), centred on (0, 0); null when the id has no drawing.
 * `salida`: entrance progress (0..1). `t` in seconds.
 */
export const Icono = ({ id, t, salida = 1 }) => {
  if (!Object.hasOwn(DIBUJOS, id)) return null;
  return (
    <g transform={`translate(0 ${0.6 * Math.sin(t * 1.8)}) scale(${salida})`}>
      <circle cy={0.8} r={RADIO_ICONO} fill="#000" opacity={0.12} />
      <circle r={RADIO_ICONO} fill="#FFFFFF" />
      {DIBUJOS[id](t)}
    </g>
  );
};
