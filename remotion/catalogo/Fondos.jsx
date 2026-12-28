import React from 'react';

// Same units as the characters: floor line at y = 108, feet at 115.6. Each scene is a 240-wide tile that
// repeats, so any of them can scroll. Low contrast on purpose: the character has to stand out.
const ANCHO = 240;
const PISO = 108;
const Rect = ({ x, y, w, h, c, r = 0, o }) => <rect x={x} y={y} width={w} height={h} rx={r} fill={c} opacity={o} />;

const Planta = ({ x, y, k = 1 }) => (
  <g transform={`translate(${x} ${y}) scale(${k})`}>
    <path d="M0 -12C-2 -24 -10 -30 -15 -31C-14 -23 -9 -15 0 -12ZM0 -12C1 -28 7 -36 13 -39C15 -29 10 -17 0 -12ZM0 -12C-4 -26 -2 -38 1 -44C6 -36 5 -22 0 -12Z" fill="#7FB592" />
    <path d="M-7 -13H7L5 0H-5Z" fill="#D08C6A" />
  </g>
);
const Mancuerna = ({ x, y, c }) => <g><Rect x={x} y={y} w={3} h={7} r={1} c={c} /><Rect x={x + 3} y={y + 2.6} w={5} h={1.8} c="#8D98AD" /><Rect x={x + 8} y={y} w={3} h={7} r={1} c={c} /></g>;
const Libros = ({ x, y, alturas }) => alturas.map((h, i) => <Rect key={i} x={x + i * 3.6} y={y - h} w={3} h={h} r={0.4} c={['#D98C7A', '#8FB0C9', '#E3C27E', '#9DBBA0'][i % 4]} />);
const Edificio = ({ x, w, h, c, v }) => (
  <g>
    <Rect x={x} y={PISO - 6 - h} w={w} h={h} c={c} />
    {Array.from({ length: Math.floor((h - 14) / 13) }, (_, f) => Array.from({ length: Math.floor((w - 4) / 10) }, (_, k) => (
      <Rect key={`${f}-${k}`} x={x + 5 + k * 10} y={PISO + 2 - h + f * 13} w={5} h={7} r={0.5} c={v} />
    )))}
  </g>
);
const Arbol = ({ x }) => <g><Rect x={x - 1.4} y={74} w={2.8} h={30} c="#A07C62" /><circle cx={x} cy={62} r={15} fill="#8CBF95" /><circle cx={x - 9} cy={71} r={10} fill="#7FB38A" /><circle cx={x + 9} cy={70} r={11} fill="#9ACBA2" /></g>;

export const FONDOS = {
  gimnasio: {
    nombre: 'Gimnasio', pared: '#DCE4F0', piso: '#8590A8',
    contenido: (
      <>
        <Rect x={0} y={PISO - 6} w={ANCHO} h={6} c="#BAC5D8" />
        <Rect x={14} y={6} w={88} h={84} r={2} c="#EDF3FB" />
        <path d="M30 90L62 6H78L46 90ZM56 90L88 6H93L61 90Z" fill="#fff" opacity={0.6} />
        <Rect x={118} y={56} w={62} h={3} r={1} c="#A4AFC4" /><Rect x={118} y={80} w={62} h={3} r={1} c="#A4AFC4" />
        <Rect x={121} y={50} w={3} h={58} c="#98A4BB" /><Rect x={174} y={50} w={3} h={58} c="#98A4BB" />
        {[126, 142, 158].map((x, i) => <g key={x}><Mancuerna x={x} y={49} c={['#D98C7A', '#8FB0C9', '#E3C27E'][i]} /><Mancuerna x={x} y={73} c="#7F8AA2" /></g>)}
        <path d="M210 -200V14" stroke="#A4AFC4" strokeWidth={1.4} /><Rect x={201} y={14} w={18} h={62} r={6} c="#CF8375" /><Rect x={201} y={26} w={18} h={5} c="#fff" o={0.4} />
      </>
    ),
    detallePiso: <path d={`M0 128H${ANCHO}`} stroke="#fff" strokeWidth={1.2} opacity={0.25} />,
  },
  casa: {
    nombre: 'Casa', pared: '#FBE6CF', piso: '#D9A878',
    contenido: (
      <>
        <Rect x={0} y={PISO - 5} w={ANCHO} h={5} c="#FFF6EA" />
        <Rect x={18} y={-14} w={54} h={62} r={2} c="#FFF9F0" /><Rect x={22} y={-10} w={46} h={54} c="#CFE7F2" />
        <path d="M45 -10V44M22 17H68" stroke="#FFF9F0" strokeWidth={2.6} />
        <path d="M12 -18H28C28 6 24 30 14 54H12ZM78 -18H62C62 6 66 30 76 54H78Z" fill="#EFB89B" />
        <Rect x={112} y={-6} w={24} h={30} r={1} c="#C98F6B" /><Rect x={115} y={-3} w={18} h={24} c="#FBF1DF" /><circle cx={124} cy={7} r={5} fill="#EFA98C" /><path d="M115 21V15L121 10L127 16L130 13L133 16V21Z" fill="#9DBBA0" />
        <Rect x={100} y={62} w={74} h={34} r={8} c="#A9C3B4" /><Rect x={94} y={74} w={14} h={30} r={6} c="#98B5A5" /><Rect x={166} y={74} w={14} h={30} r={6} c="#98B5A5" /><Rect x={106} y={82} w={62} h={18} r={4} c="#B8CFC1" />
        <Rect x={203} y={36} w={2} h={70} c="#B08A6C" /><path d="M192 38L198 16H210L216 38Z" fill="#FFD58A" /><Rect x={196} y={104} w={16} h={3} r={1} c="#B08A6C" />
        <Planta x={228} y={108} k={1.1} />
      </>
    ),
    detallePiso: <path d={`M0 121H${ANCHO}M0 136H${ANCHO}M0 153H${ANCHO}M40 108V121M120 108V121M200 108V121M80 121V136M170 121V136`} stroke="#B9855A" strokeWidth={0.7} opacity={0.5} />,
  },
  oficina: {
    nombre: 'Oficina', pared: '#E4E8EF', piso: '#A9B2C3',
    contenido: (
      <>
        <Rect x={0} y={PISO - 5} w={ANCHO} h={5} c="#CDD4E0" />
        <Rect x={10} y={-24} w={96} h={82} r={2} c="#fff" /><Rect x={14} y={-20} w={88} h={74} c="#CFE3F3" />
        <path d="M14 54V26H26V12H38V32H50V2H64V22H76V34H88V16H102V54Z" fill="#B3CCE2" /><path d="M58 -20V54" stroke="#fff" strokeWidth={2.6} />
        <Rect x={128} y={6} w={48} h={2.4} c="#B79A80" /><Rect x={128} y={34} w={48} h={2.4} c="#B79A80" />
        <Libros x={131} y={6} alturas={[14, 17, 13, 16, 15]} /><Libros x={150} y={34} alturas={[16, 13, 17, 14, 16]} /><Planta x={138} y={34} k={0.45} />
        <circle cx={206} cy={4} r={10} fill="#fff" stroke="#A9B2C3" strokeWidth={1.6} /><path d="M206 -2V4L210 7" stroke="#6F7A8F" strokeWidth={1.2} fill="none" />
        <Rect x={122} y={76} w={76} h={4} r={1} c="#C9A483" /><Rect x={127} y={80} w={3} h={28} c="#A98768" /><Rect x={190} y={80} w={3} h={28} c="#A98768" />
        <Rect x={146} y={48} w={34} h={21} r={1.6} c="#66728A" /><Rect x={148} y={50} w={30} h={17} c="#A8C6DE" /><Rect x={161} y={69} w={4} h={6} c="#66728A" /><Rect x={155} y={74.4} w={16} h={1.8} c="#66728A" />
        <Planta x={222} y={108} k={1.15} />
      </>
    ),
    detallePiso: <path d={`M0 126H${ANCHO}`} stroke="#fff" strokeWidth={0.8} opacity={0.35} />,
  },
  calle: {
    nombre: 'Calle', pared: '#CFE8F5', piso: '#C3C8D2',
    contenido: (
      <>
        <path d="M30 -52C30 -60 42 -62 45 -56C50 -60 58 -56 56 -50H26C24 -52 27 -54 30 -52ZM160 -76C160 -84 172 -86 175 -80C180 -84 188 -80 186 -74H156C154 -76 157 -78 160 -76Z" fill="#fff" opacity={0.85} />
        <Edificio x={0} w={44} h={92} c="#E9C4AE" v="#FBEBDD" /><Edificio x={44} w={36} h={122} c="#BFCFE0" v="#E6F0F8" /><Edificio x={80} w={52} h={78} c="#EBD5A6" v="#FBF2DA" />
        <Edificio x={132} w={38} h={110} c="#C9D8C6" v="#EAF3E8" /><Edificio x={170} w={70} h={86} c="#DDBFC5" v="#F6E6E9" />
        <Rect x={0} y={PISO - 6} w={ANCHO} h={6} c="#A9CBA6" />
        <Arbol x={22} /><Arbol x={150} />
        <Rect x={212} y={36} w={1.8} h={70} c="#7F8AA2" /><path d="M213 37C213 31 220 31 224 33" stroke="#7F8AA2" strokeWidth={1.8} fill="none" /><circle cx={225} cy={34.6} r={2.6} fill="#FFE3A0" />
      </>
    ),
    detallePiso: (
      <>
        <path d="M0 108L-6 124M60 108L54 124M120 108L114 124M180 108L174 124" stroke="#A5ACBA" strokeWidth={0.8} />
        <Rect x={0} y={124} w={ANCHO} h={3} c="#E6E9EE" /><Rect x={0} y={127} w={ANCHO} h={200} c="#7F8798" />
        {[8, 88, 168].map(x => <Rect key={x} x={x} y={140} w={36} h={2.6} r={1} c="#F2F4F7" o={0.8} />)}
      </>
    ),
  },
};

/** `x`: scroll in units (time × walking speed). */
export const Fondo = ({ id, x = 0 }) => {
  const f = FONDOS[id];
  const base = -(((x % ANCHO) + ANCHO) % ANCHO);
  return (
    <g>
      <rect x={-240} y={-300} width={960} height={PISO + 300.5} fill={f.pared} />
      <rect x={-240} y={PISO} width={960} height={400} fill={f.piso} />
      {[-1, 0, 1, 2].map(i => <g key={i} transform={`translate(${base + i * ANCHO} 0)`}>{f.contenido}{f.detallePiso}</g>)}
    </g>
  );
};
