import { coronilla } from '../personajes/geometria.js';

/** Pictures shown next to the character, one per scene at most (drawn in Iconos.jsx). `uso` is read by the AI director. */
export const ICONOS = {
  cerebro: { nombre: 'Cerebro', uso: 'brain: mind, thinking, neuroscience, memory, willpower' },
  corazon: { nombre: 'Corazón', uso: 'heart: health, love, emotions, gratitude' },
  mancuerna: { nombre: 'Mancuerna', uso: 'dumbbell: strength, muscles, workout' },
  llama: { nombre: 'Llama', uso: 'flame: energy, calories, passion, inflammation, danger' },
  luna: { nombre: 'Luna', uso: 'moon: sleep, rest, night, tiredness, dreams' },
  reloj: { nombre: 'Reloj', uso: 'clock: time, hours, waiting, routine, age' },
  manzana: { nombre: 'Manzana', uso: 'apple: healthy food, fruit, nutrition' },
  hamburguesa: { nombre: 'Hamburguesa', uso: 'burger: junk food, bad diet, hunger, temptation' },
  agua: { nombre: 'Agua', uso: 'glass of water: hydration, thirst, sea, purity' },
  perro: { nombre: 'Perro', uso: 'dog: pets, animals, loyalty, instinct' },
  personas: { nombre: 'Personas', uso: 'group of people: society, family, friends, empathy' },
  mundo: { nombre: 'Mundo', uso: 'globe: planet, countries, travel, ocean, humanity' },
  bombilla: { nombre: 'Bombilla', uso: 'light bulb: idea, solution, tip, discovery' },
  lupa: { nombre: 'Lupa', uso: 'magnifying glass: research, clue, mystery, science' },
  libro: { nombre: 'Libro', uso: 'open book: study, history, knowledge, story' },
  robot: { nombre: 'Robot', uso: 'robot: artificial intelligence, automation, future' },
  movil: { nombre: 'Móvil', uso: 'smartphone: apps, social media, distraction, screen time' },
  grafico: { nombre: 'Gráfico', uso: 'rising chart: growth, progress, data, improvement' },
  diana: { nombre: 'Diana', uso: 'target with an arrow: goal, focus, precision, purpose' },
  escudo: { nombre: 'Escudo', uso: 'shield with crossed swords: war, defense, protection, empire' },
};

export const RADIO_ICONO = 14;
// Free spot per action, measured against both characters, with and without label, on the three platforms.
// They depend on the poses and on the camera (`CENTRO` and `encuadre` in Short.jsx).
export const POSICION_ICONO = {
  explicar: [68, 90], caminar: [67, 50], senalar: [131, 72], pensar: [68, 48], celebrar: [67, 58],
  cansado: [80, 42], sentado: [120, 36], flexion: [100, 45], plancha: [100, 50], sentadilla: [68, 45],
};
// Close-ups: same size on screen; y is relative to the top of the head
export const ICONO_MEDIO = { x: 77, dy: 11, radio: 9 };

/** Centre and radius of the icon's disc in a scene, in scene units. */
export function sitioIcono({ cuerpo, accion, plano }) {
  if (plano === 'medio') return { x: ICONO_MEDIO.x, y: coronilla(cuerpo) + ICONO_MEDIO.dy, radio: ICONO_MEDIO.radio };
  const [x, y] = POSICION_ICONO[accion];
  return { x, y, radio: RADIO_ICONO };
}
