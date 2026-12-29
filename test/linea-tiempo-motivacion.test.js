const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('crypto');
const { construirLineaTiempo, localizarFrase, palabrasSeccion } = require('../services/lineaTiempoLargo');
const { estimarPalabras } = require('../services/alineacion');

const seg = (seccion, texto, inicio, fin, voz = null) => ({ seccion, voz, texto, inicio, fin, palabras: estimarPalabras(texto, inicio, fin) });
const hash = props => crypto.createHash('sha256').update(JSON.stringify({ ...props, tema: undefined })).digest('hex');
const PERFIL_IDIOMAS = { id: 'idiomas', tarjetas: ['puntosClave', 'ejemplos', 'tabla', 'quiz'] };
const PERFIL_MOTIVACION = { id: 'motivacion', tarjetas: ['principio', 'cita', 'frasesClave', 'pregunta', 'puntosClave'] };

// Language lesson whose `visual` also carries the new motivational keys: they must be ignored without a profile.
function entradaIdiomas() {
  const segmentos = [
    seg(0, 'Willkommen zur Lektion über Wechselpräpositionen.', 0, 4, 'F'),
    seg(0, 'Heute lernen wir, wann man den Akkusativ braucht.', 4, 9, 'M'),
    seg(0, 'Ich lege das Buch auf den Tisch.', 9, 12, 'F'),
    seg(0, 'Hier zeigt die Bewegung den Akkusativ.', 12, 16, 'M'),
    seg(0, 'Das Buch liegt auf dem Tisch.', 16, 19, 'F'),
    seg(0, 'Ergänze: Ich hänge das Bild an … Wand.', 25, 29, 'M'),
    ...Array.from({ length: 10 }, (_, k) => seg(0, `Satz Nummer ${k} ohne besonderen Inhalt hier.`, 33 + k * 3, 36 + k * 3, 'F')),
    seg(1, 'Im zweiten Teil geht es um Wohin und Wo.', 63, 68, 'M'),
    ...Array.from({ length: 10 }, (_, k) => seg(1, `Weitere Erklärung ${k} für die Zuschauer.`, 75 + k * 4, 79 + k * 4, 'F')),
  ];
  const secciones = [
    { titulo: 'Bewegung oder Position?', visual: {
      puntosClave: ['Bewegung → Akkusativ', 'Position → Dativ'],
      ejemplos: [{ texto: 'Ich lege das Buch auf den Tisch.', traduccion: 'Pongo el libro sobre la mesa.' }, { texto: 'Das Buch liegt auf dem Tisch.', traduccion: null }],
      tabla: null,
      quiz: { pregunta: 'Completa: Ich hänge das Bild an ___ Wand.', opciones: ['die', 'der'], correcta: 0 },
      frasesClave: ['Ich lege das Buch auf den Tisch'], cita: { texto: 'Hier zeigt die Bewegung den Akkusativ', autor: 'X' },
      principio: { numero: 1, titulo: 'P' }, pregunta: 'Im zweiten Teil?',
    } },
    { titulo: 'Wohin oder Wo?', visual: {
      puntosClave: ['Wohin? → Akkusativ', 'Wo? → Dativ'], ejemplos: [],
      tabla: { titulo: 'Kasus', columnas: ['Frage', 'Kasus'], filas: [['Wohin?', 'Akkusativ'], ['Wo?', 'Dativ']] },
      quiz: null,
    } },
  ];
  const escenas = [
    { inicio: 0, fin: 30, imagen: 'img/escena-001.png', textoPantalla: 'Wechselpräpositionen' },
    { inicio: 30, fin: 63, imagen: 'img/escena-002.png', textoPantalla: 'Satz' },
    { inicio: 63, fin: 115, imagen: 'img/escena-003.png', textoPantalla: 'Wohin? Wo?' },
  ];
  return {
    titulo: 'Wechselpräpositionen', secciones, segmentos, escenas, duracion: 115,
    capitulos: [{ titulo: 'Bewegung oder Position?', inicio: 0 }, { titulo: 'Wohin oder Wo?', inicio: 63 }],
  };
}

// Output of construirLineaTiempo(entradaIdiomas()) captured before profiles existed (without the new `tema` key)
const HASH_IDIOMAS = 'a94f52de8a75b6c59ed61455d2afddd3332572c51560cfed66b1ce46fa69fbb4';

function entradaMotivacion(perfil = PERFIL_MOTIVACION, visual0 = {}) {
  const segmentos = [
    seg(0, 'Hoy vamos a hablar de por qué empezar importa más que esperar.', 0, 6),
    seg(0, 'Durante años creí que necesitaba sentirme preparado.', 10, 15),
    seg(0, 'Mark Twain lo dijo así: el secreto para salir adelante es empezar.', 15, 21),
    seg(0, 'Y es verdad, porque la acción crea la motivación.', 21, 26),
    seg(0, 'Recuerda esto: la disciplina vence al talento cuando el talento no trabaja.', 30, 36),
    ...Array.from({ length: 6 }, (_, k) => seg(0, `Idea de relleno número ${k} sobre el camino.`, 36 + k * 3, 39 + k * 3)),
    seg(0, '¿Qué estás esperando para empezar hoy mismo?', 55, 59),
    seg(1, 'El segundo principio es la constancia diaria.', 60, 65),
    ...Array.from({ length: 10 }, (_, k) => seg(1, `Pequeños pasos ${k} construyen grandes resultados.`, 65 + k * 5, 70 + k * 5)),
  ];
  const secciones = [
    { titulo: 'Empieza antes de estar listo', visual: {
      principio: { numero: 1, titulo: 'Empieza antes de estar listo' },
      cita: { texto: 'El secreto para salir adelante es empezar', autor: 'Mark Twain' },
      frasesClave: ['La disciplina vence al talento', 'Esta frase nunca aparece en el audio'],
      pregunta: '¿Qué estás esperando para empezar hoy?',
      puntosClave: ['Empieza imperfecto', 'La acción crea motivación'],
      ...visual0,
    } },
    { titulo: 'Constancia', visual: {
      principio: { numero: 2, titulo: 'Constancia' },
      cita: null,
      frasesClave: ['pequeños pasos 3 construyen grandes resultados'],
      pregunta: '¿Cuál es tu pequeño paso de mañana?',
    } },
  ];
  return {
    titulo: 'Empieza hoy', secciones, segmentos, duracion: 120, perfil,
    capitulos: [{ titulo: 'Empieza antes de estar listo', inicio: 0 }, { titulo: 'Constancia', inicio: 60 }],
    escenas: [
      { inicio: 0, fin: 40, imagen: 'img/escena-001.png', textoPantalla: 'Empieza ya' },
      { inicio: 40, fin: 120, imagen: 'img/escena-002.png', textoPantalla: 'Constancia' },
    ],
  };
}

const sinSolapes = tarjetas => {
  const orden = [...tarjetas].sort((a, b) => a.inicio - b.inicio);
  for (let i = 1; i < orden.length; i++) assert.ok(orden[i].inicio >= orden[i - 1].fin, `overlap ${orden[i - 1].tipo}/${orden[i].tipo}`);
};

test('without profile (or with the language profile) the output is identical to the pre-profile output', () => {
  const sin = construirLineaTiempo(entradaIdiomas());
  const con = construirLineaTiempo({ ...entradaIdiomas(), perfil: PERFIL_IDIOMAS });
  assert.equal(hash(sin), HASH_IDIOMAS);
  assert.deepEqual(con, sin);
  assert.equal(sin.tema, 'idiomas');
  assert.ok(!('ocultarSubtitulos' in sin));
  assert.ok(sin.tarjetas.every(t => ['ejemplo', 'tabla', 'puntos', 'quiz'].includes(t.tipo)));
});

test('localizarFrase: fuzzy, in-order, timed with the spoken words', () => {
  const palabras = palabrasSeccion([seg(0, 'Recuerda esto: la disciplina, vence al talento cuando trabaja.', 10, 16)]);
  const m = localizarFrase(palabras, 'La disciplina vence al talento', 0.8);
  assert.ok(m);
  assert.deepEqual(m.palabras.map(w => w.t), ['La', 'disciplina', 'vence', 'al', 'talento']);
  const disciplina = palabras.find(p => p.norm === 'disciplina');
  assert.equal(m.palabras[1].i, Math.round(disciplina.inicio * 100) / 100);
  for (let k = 1; k < m.palabras.length; k++) assert.ok(m.palabras[k].i >= m.palabras[k - 1].i);
  // One word off is still found; a different sentence is not
  assert.ok(localizarFrase(palabras, 'La disciplina siempre vence al talento', 0.8));
  assert.equal(localizarFrase(palabras, 'El talento vence a la disciplina', 0.8), null);
});

test('motivation: principle, quote, key phrase and question are placed where spoken', () => {
  const p = construirLineaTiempo(entradaMotivacion());
  assert.equal(p.tema, 'motivacion');
  assert.equal(p.etiquetas.principio, 'Principio');
  const de = (tipo, s) => p.tarjetas.filter(t => t.tipo === tipo && t.seccion === s);

  // Principle cards: section 0 right after the intro, section 1 replaces the chapter card
  const [pr0] = de('principio', 0);
  assert.equal(pr0.inicio, p.intro.fin);
  assert.ok(pr0.fin - pr0.inicio >= 4 && pr0.fin - pr0.inicio <= 5);
  const [pr1] = de('principio', 1);
  assert.deepEqual([pr1.inicio, pr1.numero, pr1.titulo], [60, 2, 'Constancia']);
  assert.equal(p.capitulos[1].oculto, true);
  assert.ok(!p.capitulos[0].oculto);

  const [cita] = de('cita', 0);
  assert.equal(cita.autor, 'Mark Twain');
  assert.ok(cita.inicio >= 15 && cita.inicio <= 19, `quote when spoken (${cita.inicio})`);
  assert.ok(cita.fin - cita.inicio >= 4);

  const frases = de('frase', 0);
  assert.equal(frases.length, 1, 'unspoken key phrase is skipped');
  const [frase] = frases;
  assert.deepEqual(frase.palabras.map(w => w.t), ['La', 'disciplina', 'vence', 'al', 'talento']);
  assert.ok(frase.inicio <= frase.palabras[0].i && frase.fin >= frase.palabras.at(-1).f, 'card covers every spoken word');
  assert.ok(frase.inicio >= 30 && frase.inicio < 32);

  const [preg] = de('pregunta', 0);
  assert.ok(preg.inicio >= 54 && preg.inicio <= 56.5, `spoken question (${preg.inicio})`);
  const [preg1] = de('pregunta', 1);
  assert.ok(preg1.inicio >= 60 + 60 * 0.8 && preg1.fin <= 119.7, `unspoken question in last 20% (${preg1.inicio})`);

  assert.ok(de('frase', 1).length === 1);
  sinSolapes(p.tarjetas);
  for (const t of p.tarjetas) assert.ok(t.inicio >= p.intro.fin);
});

test('motivation: captions are hidden while key phrases or quotes are on screen and while the question is spoken', () => {
  const p = construirLineaTiempo(entradaMotivacion());
  const conTexto = p.tarjetas.filter(t => t.tipo === 'frase' || t.tipo === 'cita');
  assert.ok(conTexto.some(t => t.tipo === 'frase') && conTexto.some(t => t.tipo === 'cita'));
  const preguntas = p.tarjetas.filter(t => t.tipo === 'pregunta' && t.dicha);
  assert.ok(preguntas.length);
  assert.equal(p.ocultarSubtitulos.length, conTexto.length + preguntas.length);
  for (const t of conTexto) assert.ok(p.ocultarSubtitulos.some(o => o.inicio === t.inicio && o.fin === t.fin));
  for (const t of preguntas) {
    const o = p.ocultarSubtitulos.find(x => x.fin === Math.min(t.fin, t.dicha.fin));
    assert.ok(o && o.inicio <= t.inicio && o.inicio <= t.dicha.inicio, 'no caption flashes before the card');
    assert.ok(o.fin <= t.dicha.fin, 'captions come back once the question has been said');
  }
});

test('motivation: callouts never share the screen with centered cards', () => {
  const p = construirLineaTiempo(entradaMotivacion());
  const centradas = p.tarjetas.filter(t => ['principio', 'cita', 'frase', 'pregunta'].includes(t.tipo));
  for (const c of p.callouts) for (const t of centradas) assert.ok(c.fin <= t.inicio || c.inicio >= t.fin, `callout ${c.texto} vs ${t.tipo}`);
});

test('motivation: priorities principio > cita > frase > pregunta when they compete for the same moment', () => {
  // Quote, key phrase and question all spoken in the same sentence: only the quote survives there
  const mismo = 'El secreto para salir adelante es empezar';
  const p = construirLineaTiempo(entradaMotivacion(PERFIL_MOTIVACION, {
    frasesClave: ['salir adelante es empezar'], pregunta: '¿El secreto para salir adelante es empezar?',
  }));
  const s0 = p.tarjetas.filter(t => t.seccion === 0);
  assert.ok(s0.some(t => t.tipo === 'cita' && t.texto === mismo));
  assert.ok(!s0.some(t => t.tipo === 'frase'), 'key phrase loses against the quote');
  const preg = s0.find(t => t.tipo === 'pregunta');
  const cita = s0.find(t => t.tipo === 'cita');
  assert.ok(!preg || preg.inicio >= cita.fin || preg.fin <= cita.inicio);
  sinSolapes(p.tarjetas);

  // A key phrase spoken during the principle card is dropped (it cannot be shown in sync); after it, it is kept
  const durante = entradaMotivacion(PERFIL_MOTIVACION, { frasesClave: ['La paciencia también es una forma de acción', 'necesitaba sentirme preparado'] });
  durante.segmentos.splice(1, 0, seg(0, 'La paciencia también es una forma de acción.', 6.2, 9.6));
  const q = construirLineaTiempo(durante);
  const pr = q.tarjetas.find(t => t.tipo === 'principio' && t.seccion === 0);
  assert.ok(pr.inicio < 6.2 && pr.fin > 6.2);
  const frasesQ = q.tarjetas.filter(t => t.tipo === 'frase' && t.seccion === 0);
  assert.ok(!frasesQ.some(t => t.texto.startsWith('La paciencia')));
  assert.ok(frasesQ.some(t => t.texto === 'necesitaba sentirme preparado' && t.inicio >= pr.fin));
  sinSolapes(q.tarjetas);
});

test('motivation: only the keys listed in perfil.tarjetas are rendered', () => {
  const p = construirLineaTiempo(entradaMotivacion({ id: 'motivacion', tarjetas: ['frasesClave'] }));
  assert.deepEqual([...new Set(p.tarjetas.map(t => t.tipo))], ['frase']);
  assert.ok(!p.capitulos.some(c => c.oculto), 'generic chapter card kept without principle cards');
  const q = construirLineaTiempo(entradaMotivacion({ id: '../x', tarjetas: [] }));
  assert.equal(q.tema, 'idiomas', 'invalid theme id falls back');
  assert.equal(q.tarjetas.length, 0);
});

test('motivation: untrusted text is capped and principle number sanitized', () => {
  const p = construirLineaTiempo(entradaMotivacion(PERFIL_MOTIVACION, {
    principio: { numero: 'x', titulo: 'T'.repeat(300) },
    cita: { texto: 'El secreto para salir adelante es empezar', autor: 'A'.repeat(300) },
  }));
  const pr = p.tarjetas.find(t => t.tipo === 'principio' && t.seccion === 0);
  assert.equal(pr.numero, 1);
  assert.ok(pr.titulo.length <= 70);
  assert.ok(p.tarjetas.find(t => t.tipo === 'cita').autor.length <= 60);
});
