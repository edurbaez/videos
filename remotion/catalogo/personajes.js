import { barrer, curva, hueso, along } from '../personajes/geometria.js';

const COLETA = [[-0.05, 1.2, 1.2], [0.12, 2.2, 2.2], [0.45, 2.9, 2.7], [0.8, 1.9, 1.9], [1.05, 0.4, 0.4]];
/** Ponytail: `deg` is a world angle, so it hangs by gravity; it swings with `vaiven`. */
const coleta = (raiz, deg, largo) => barrer(hueso(raiz, along(raiz, deg, largo), 1).at, COLETA);

const peloColeta = {
  lado: (C, cara) => ({
    detras: coleta(C([-6.6, 3.2]), 196 + (cara.n > 0 ? cara.n * 0.9 : 0) + cara.vaiven * 2.2, 17),
    delante: curva([[5.6, 4.6], [5.4, 7], [1.8, 8.8], [-3.4, 8.2], [-7, 5], [-8, 0.8], [-6.6, -2.8], [-4.2, -3.4], [-2.6, -0.6], [-1.6, 2], [1, 3.6], [3.8, 5]].map(C)),
  }),
  frente: (C, cara) => ({
    detras: coleta(C([-4.6, 1.5]), 190 + cara.vaiven * 2.2, 19),
    delante: curva([[0.6, 9], [4.4, 8], [6.9, 4.4], [6.9, 0.2], [6.1, -0.4], [5.6, 2.6], [3.4, 4.9], [-0.6, 5.8], [-3.6, 4.4], [-5.6, 2.2], [-6.1, -0.4], [-6.9, 0.2], [-6.9, 4.4], [-4.2, 8]].map(C)),
  }),
};

const peloCorto = {
  lado: C => ({
    detras: 'M0 0',
    delante: curva([[5.4, 5], [6.2, 7.6], [2.4, 9.4], [-3.4, 8.6], [-7.2, 5], [-7.9, 0.6], [-6.6, -3], [-4.4, -3.6], [-3.2, -1.2], [-2.2, 1.4], [-0.2, 1.6], [0.6, 3.6], [3, 4.8]].map(C)),
  }),
  frente: C => ({
    detras: 'M0 0',
    delante: curva([[-1, 9.2], [3.6, 9.2], [6.4, 6.4], [6.7, 1.6], [6, 1], [5.4, 3.8], [2.6, 5.2], [-1.6, 4.9], [-4.6, 5.3], [-5.6, 3.4], [-6, 1], [-6.7, 1.6], [-6.5, 5.8], [-4.4, 8.2]].map(C)),
  }),
};

/** cuerpo: factors over the reference body (1 = reference). ropa: this character's colours for each outfit. */
export const PERSONAJES = {
  ana: {
    nombre: 'Ana', uso: 'young woman, ponytail',
    cuerpo: { torso: 0.93, pierna: 0.96, brazo: 0.94, grosor: 0.88, hombros: 0.86, cintura: 0.84, cadera: 0.98, cabeza: 1.3 },
    colores: { piel: '#D99A6C', pelo: '#3B2219' },
    ropa: {
      deportivo: { camiseta: '#F2644E', pantalon: '#27324F', calzado: '#F7F3EA' },
      casual: { camiseta: '#F3B63F', pantalon: '#3F6FA8', calzado: '#F7F3EA' },
      oficina: { camiseta: '#F6F1E7', cuello: '#FFFFFF', pantalon: '#7A3E57', calzado: '#3A2430', suela: '#22151C' },
    },
    pelo: peloColeta,
    desfase: 0.9,
  },
  leo: {
    nombre: 'Leo', uso: 'young man, short hair and beard',
    cuerpo: { torso: 1.06, pierna: 1.08, brazo: 1.08, grosor: 1.1, hombros: 1.14, cintura: 1.1, cadera: 1.02, cabeza: 1.3 },
    colores: { piel: '#8F5B3C', pelo: '#17120F' },
    ropa: {
      deportivo: { camiseta: '#1FA392', pantalon: '#30343D', calzado: '#F0B429' },
      casual: { camiseta: '#D9573F', pantalon: '#2E4468', calzado: '#EFEAE0' },
      oficina: { camiseta: '#8FB8E8', cuello: '#B4D1F2', pantalon: '#333B4D', calzado: '#5A3A26', suela: '#2E1D13' },
    },
    pelo: peloCorto,
    barba: true,
    desfase: 2.1,
  },
};
