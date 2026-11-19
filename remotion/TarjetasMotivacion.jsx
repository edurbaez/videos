import React from 'react';
import { AbsoluteFill, interpolate } from 'remotion';
import { FUENTE, envolvente } from './tema';

export const CENTRADAS = new Set(['principio', 'cita', 'frase', 'pregunta']);

const CLAMP = { extrapolateLeft: 'clamp', extrapolateRight: 'clamp' };
const fundido = (t, inicio, fin, d = 0.5) => interpolate(t, [inicio, inicio + d, fin - d, fin], [0, 1, 1, 0], CLAMP);

const Velo = ({ opacidad, intensidad, children }) => (
  <AbsoluteFill style={{ justifyContent: 'center', alignItems: 'center', fontFamily: FUENTE }}>
    <AbsoluteFill style={{ background: `rgba(0,0,0,${intensidad})`, opacity: opacidad }} />
    {children}
  </AbsoluteFill>
);

/** Cinematic chapter card: "PRINCIPIO N" + title, slow push-in. */
const Principio = ({ tarjeta, etiquetas, t, fps, C }) => {
  const { entrada, opacidad } = envolvente(t, tarjeta.inicio, tarjeta.fin, fps, 0.6);
  const escala = interpolate(t, [tarjeta.inicio, tarjeta.fin], [1.06, 1], CLAMP);
  const largo = tarjeta.titulo.length;
  return (
    <Velo opacidad={opacidad} intensidad={0.72}>
      <div style={{ maxWidth: 1560, textAlign: 'center', opacity: opacidad, transform: `scale(${escala})` }}>
        <div style={{ fontSize: 44, fontWeight: 800, letterSpacing: 16, textTransform: 'uppercase', color: C.acento, transform: `translateY(${(1 - entrada) * 20}px)` }}>
          {etiquetas.principio || ''} {tarjeta.numero}
        </div>
        <div style={{ width: 220 * entrada, height: 4, borderRadius: 2, background: C.acento, margin: '34px auto 38px' }} />
        <div style={{ fontSize: largo > 40 ? 88 : largo > 24 ? 108 : 128, fontWeight: 900, lineHeight: 1.05, letterSpacing: -2, color: C.texto }}>
          {tarjeta.titulo}
        </div>
      </div>
    </Velo>
  );
};

const Cita = ({ tarjeta, t, C }) => {
  const o = fundido(t, tarjeta.inicio, tarjeta.fin, 0.6);
  const largo = tarjeta.texto.length;
  return (
    <Velo opacidad={o} intensidad={0.6}>
      <div style={{ maxWidth: 1420, textAlign: 'center', opacity: o, transform: `translateY(${(1 - o) * 16}px)` }}>
        <div style={{ fontSize: 260, fontWeight: 900, lineHeight: 0.6, height: 120, color: C.acento }}>“</div>
        <div style={{ fontSize: largo > 140 ? 52 : largo > 80 ? 62 : 76, fontWeight: 700, lineHeight: 1.22, letterSpacing: -0.5, color: C.texto }}>
          {tarjeta.texto}
        </div>
        {tarjeta.autor ? (
          <div style={{ marginTop: 36, fontSize: 40, fontWeight: 600, letterSpacing: 1, color: C.acento }}>— {tarjeta.autor}</div>
        ) : null}
      </div>
    </Velo>
  );
};

/** Kinetic typography: each word pops in at the moment it is spoken; the current one is highlighted. */
const Frase = ({ tarjeta, t, C }) => {
  const o = fundido(t, tarjeta.inicio, tarjeta.fin, 0.3);
  const chars = tarjeta.texto.length;
  const fontSize = chars <= 24 ? 128 : chars <= 45 ? 106 : chars <= 70 ? 88 : 74;
  const { palabras } = tarjeta;
  return (
    <Velo opacidad={o} intensidad={0.5}>
      <div style={{
        maxWidth: 1600, display: 'flex', flexWrap: 'wrap', justifyContent: 'center', columnGap: fontSize * 0.28, rowGap: 6,
        fontSize, fontWeight: 900, lineHeight: 1.08, letterSpacing: -1.5, textTransform: 'uppercase', opacity: o,
      }}>
        {palabras.map((w, k) => {
          const a = interpolate(t, [w.i - 0.08, w.i + 0.14], [0, 1], CLAMP);
          const hasta = Math.max(w.f, palabras[k + 1]?.i ?? w.f + 0.3);
          const actual = t >= w.i && t < hasta;
          return (
            <span key={k} style={{
              display: 'inline-block', opacity: a, color: actual ? C.acento : C.texto,
              transform: `translateY(${(1 - a) * 30}px) scale(${1.14 - 0.14 * a})`,
            }}>{w.t}</span>
          );
        })}
      </div>
    </Velo>
  );
};

const Pregunta = ({ tarjeta, etiquetas, t, C }) => {
  const o = fundido(t, tarjeta.inicio, tarjeta.fin, 0.6);
  return (
    <Velo opacidad={o} intensidad={0.55}>
      <div style={{ maxWidth: 1320, textAlign: 'center', opacity: o, transform: `translateY(${(1 - o) * 14}px)` }}>
        <div style={{ fontSize: 30, fontWeight: 700, letterSpacing: 8, textTransform: 'uppercase', color: C.acento }}>{etiquetas.pregunta || ''}</div>
        <div style={{ width: 120, height: 2, background: C.acento, margin: '26px auto 34px', opacity: 0.8 }} />
        <div style={{ fontSize: tarjeta.texto.length > 90 ? 56 : 68, fontWeight: 600, lineHeight: 1.25, color: C.texto }}>{tarjeta.texto}</div>
      </div>
    </Velo>
  );
};

const CUERPOS = { principio: Principio, cita: Cita, frase: Frase, pregunta: Pregunta };

export const TarjetaCentrada = ({ tarjeta, etiquetas, t, fps, C }) => {
  const Cuerpo = CUERPOS[tarjeta.tipo];
  return Cuerpo ? <Cuerpo tarjeta={tarjeta} etiquetas={etiquetas} t={t} fps={fps} C={C} /> : null;
};
