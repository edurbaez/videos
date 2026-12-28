/** ojo: opening; ceja: height; pena: inner brow up (+) or down (-); sonrisa: mouth corners (-1..1); boca: minimum mouth opening. */
export const EXPRESIONES = {
  neutral: { ojo: 1, ceja: 0, pena: 0, sonrisa: 0.25 },
  alegre: { ojo: 0.95, ceja: 0.4, pena: 0, sonrisa: 1 },
  preocupado: { ojo: 0.95, ceja: 0.2, pena: 1, sonrisa: -0.8 },
  sorprendido: { ojo: 1.25, ceja: 0.9, pena: 0.1, sonrisa: 0, boca: 0.7 },
};
