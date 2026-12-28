// Multi-task scheduler: task loading/validation, scheduled publication times, long-video ideas
// and automated runs with pipelines, trends and Telegram mocked (no paid API is called).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const ideas = require('../services/ideas');
const scheduler = require('../scheduler');
const pipelineShort = require('../pipelines/short');
const pipelineLargo = require('../pipelines/largo');
const tendencias = require('../services/tendencias');
const telegram = require('../services/telegram');
const costes = require('../services/costes');

costes.configurarArchivoCostes(path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'costes-sched-')), 'costes.json'));
delete process.env.COSTES_MODO;
delete process.env.SCHEDULER_PLATAFORMAS;

const NICHOS = new Set(['motivacion', 'historia', 'salud_ejercicio']);
const LIMITES = { minMinutos: 3, maxMinutos: 30 };

// Mirrors the GET /largo/perfiles contract (services/perfilesLargo.js is mocked)
const PERFILES = [
  { id: 'idiomas', nombre: 'Idiomas', requiereIdioma: true, minutos: { min: 3, max: 30, default: 10 }, formatos: ['monologo', 'dialogo'],
    defaults: { formato: 'monologo', genero: 'masculino', segundosPorImagen: 20, tts: 'google' } },
  { id: 'motivacion', nombre: 'Motivación', requiereIdioma: false, idioma: 'es', minutos: { min: 5, max: 20, default: 10 }, formatos: ['monologo'],
    defaults: { formato: 'monologo', genero: 'femenino', segundosPorImagen: 10, tts: 'google' } },
];

/** Stand-in for pipelines/largo.js construirParams(): applies profile defaults like the real one. */
function construirParamsFalso(llamadas) {
  return (datos) => {
    llamadas.push(datos);
    const perfil = PERFILES.find(p => p.id === (datos.nicho || 'idiomas'));
    if (!perfil) throw new Error('nicho inválido');
    return {
      ...datos, nicho: perfil.id,
      idioma: perfil.requiereIdioma ? datos.idioma : perfil.idioma, nivel: perfil.requiereIdioma ? datos.nivel : null,
      segundosPorImagen: datos.segundosPorImagen ?? perfil.defaults.segundosPorImagen,
    };
  };
}

/** Mocks pipelines/largo.construirParams and services/perfilesLargo for one test. */
function mockLargo(t, perfiles = PERFILES) {
  const original = { construir: pipelineLargo.construirParams, perfiles: scheduler.dependencias.listarPerfilesLargo };
  const llamadas = [];
  pipelineLargo.construirParams = construirParamsFalso(llamadas);
  scheduler.dependencias.listarPerfilesLargo = () => perfiles;
  t.after(() => {
    if (original.construir === undefined) delete pipelineLargo.construirParams;
    else pipelineLargo.construirParams = original.construir;
    scheduler.dependencias.listarPerfilesLargo = original.perfiles;
  });
  return llamadas;
}

function tmpDir(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sched-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Points the scheduler to a temp dir and mocks external calls; everything is restored after the test. */
function entorno(t) {
  const dir = tmpDir(t);
  const originales = {
    rutas: { ...scheduler.rutas },
    short: pipelineShort.ejecutar, largo: pipelineLargo.ejecutar,
    tendencia: tendencias.obtenerTendencia, texto: telegram.enviarTexto,
  };
  Object.assign(scheduler.rutas, {
    estado: path.join(dir, 'scheduler-estado.json'),
    tareas: path.join(dir, 'scheduler-tareas.json'),
    ideas: { rutaCsv: path.join(dir, 'ideas.csv'), rutaEstado: path.join(dir, 'ideas-estado.json') },
    ideasLargo: { rutaCsv: path.join(dir, 'ideas-largo.csv'), rutaEstado: path.join(dir, 'ideas-largo-estado.json') },
  });
  const avisos = [];
  const llamadas = { short: [], largo: [] };
  tendencias.obtenerTendencia = async () => null;
  telegram.enviarTexto = async (txt) => { avisos.push(txt); };
  pipelineShort.ejecutar = async (p) => { llamadas.short.push(p); return { youtubeUrl: null }; };
  pipelineLargo.ejecutar = async (p) => { llamadas.largo.push(p); return { youtubeUrl: null }; };
  const construidos = mockLargo(t);
  scheduler._reiniciar();
  t.after(() => {
    Object.assign(scheduler.rutas, originales.rutas);
    pipelineShort.ejecutar = originales.short;
    pipelineLargo.ejecutar = originales.largo;
    tendencias.obtenerTendencia = originales.tendencia;
    telegram.enviarTexto = originales.texto;
    scheduler._reiniciar();
  });
  const leerEstado = () => JSON.parse(fs.readFileSync(scheduler.rutas.estado, 'utf-8'));
  return { dir, avisos, llamadas, construidos, leerEstado };
}

// ─── Task loading ───────────────────────────────────────────────────────────

test('cargarTareas: without file -> single legacy short task with SCHEDULER_CRON', (t) => {
  const dir = tmpDir(t);
  const r = scheduler.cargarTareas({ ruta: path.join(dir, 'no.json'), cronDefecto: '15 8 * * *', nichosValidos: NICHOS, limitesLargo: LIMITES });
  assert.equal(r.origen, 'defecto');
  assert.deepEqual(r.errores, []);
  assert.equal(r.tareas.length, 1);
  assert.equal(r.tareas[0].id, scheduler.ID_TAREA_DEFECTO);
  assert.equal(r.tareas[0].tipo, 'short');
  assert.equal(r.tareas[0].cron, '15 8 * * *');
  assert.equal(r.tareas[0].publicarA, null);
});

test('cargarTareas: validates every field and skips invalid tasks without throwing', (t) => {
  const ruta = path.join(tmpDir(t), 'tareas.json');
  const largoOk = { idioma: 'de', nivel: 'B1', minutos: 12, formato: 'dialogo' };
  fs.writeFileSync(ruta, JSON.stringify({ tareas: [
    { id: 'diario', tipo: 'short', cron: '0 9 * * *', canal: 'principal', publicarA: '18:00', nichos: ['historia', 'historia'] },
    { id: 'largo-de', tipo: 'largo', cron: '0 2 * * 6', activo: false, privacidad: 'public', largo: largoOk },
    { id: 'diario', tipo: 'short', cron: '0 10 * * *' },                         // duplicate id
    { id: 'Mal Id', tipo: 'short', cron: '0 9 * * *' },
    { id: '../x', tipo: 'short', cron: '0 9 * * *' },
    { id: 'tipo', tipo: 'curso', cron: '0 9 * * *' },
    { id: 'cron', tipo: 'short', cron: '99 * * * *' },
    { id: 'hora', tipo: 'short', cron: '0 9 * * *', publicarA: '24:00' },
    { id: 'priv', tipo: 'short', cron: '0 9 * * *', privacidad: 'oculto' },
    { id: 'canal', tipo: 'short', cron: '0 9 * * *', canal: '../tokens' },
    { id: 'nicho', tipo: 'short', cron: '0 9 * * *', nichos: ['no_existe'] },
    { id: 'activo', tipo: 'short', cron: '0 9 * * *', activo: 'si' },
    { id: 'sin-largo', tipo: 'largo', cron: '0 9 * * *' },
    { id: 'minutos', tipo: 'largo', cron: '0 9 * * *', largo: { ...largoOk, minutos: 99 } },
    { id: 'idioma', tipo: 'largo', cron: '0 9 * * *', largo: { ...largoOk, idioma: 'xx' } },
    { id: 'formato', tipo: 'largo', cron: '0 9 * * *', largo: { ...largoOk, formato: 'charla' } },
    { id: 'tts', tipo: 'largo', cron: '0 9 * * *', largo: { ...largoOk, tts: 'azure' } },
    'no-objeto',
  ] }));
  const r = scheduler.cargarTareas({ ruta, nichosValidos: NICHOS, limitesLargo: LIMITES, perfilesLargo: PERFILES });
  assert.equal(r.origen, 'archivo');
  assert.deepEqual(r.tareas.map(x => x.id), ['diario', 'largo-de']);
  assert.equal(r.errores.length, 16);
  assert.ok(r.errores.some(e => e.includes('"diario"') && e.includes('duplicado')));
  assert.deepEqual(r.tareas[0].nichos, ['historia']);
  assert.equal(r.tareas[1].activo, false);
  assert.deepEqual(r.tareas[1].largo, { nicho: 'idiomas', ...largoOk, genero: 'masculino', tts: 'google' });
});

test('cargarTareas: long tasks per profile (nicho, language only when required, minutes from the profile)', (t) => {
  const ruta = path.join(tmpDir(t), 'tareas.json');
  const mot = { nicho: 'motivacion', minutos: 15 };
  fs.writeFileSync(ruta, JSON.stringify([
    { id: 'mot', tipo: 'largo', cron: '0 3 * * 0', publicarA: '18:00', largo: mot },
    { id: 'mot-def', tipo: 'largo', cron: '0 3 * * 0', largo: { nicho: 'motivacion', idioma: 'xx', nivel: 'Z9' } },
    { id: 'idiomas-explicito', tipo: 'largo', cron: '0 3 * * 0', largo: { nicho: 'idiomas', idioma: 'en', nivel: 'A2', minutos: 3, formato: 'monologo' } },
    { id: 'nicho-desconocido', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, nicho: 'cocina' } },
    { id: 'nicho-malo', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, nicho: '../x' } },
    { id: 'nicho-tipo', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, nicho: 3 } },
    { id: 'mot-corto', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, minutos: 4 } },
    { id: 'mot-largo', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, minutos: 25 } },
    { id: 'mot-decimal', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, minutos: 10.5 } },
    { id: 'mot-dialogo', tipo: 'largo', cron: '0 3 * * 0', largo: { ...mot, formato: 'dialogo' } },
    { id: 'idiomas-sin-nivel', tipo: 'largo', cron: '0 3 * * 0', largo: { nicho: 'idiomas', idioma: 'de', minutos: 10 } },
  ]));
  const r = scheduler.cargarTareas({ ruta, nichosValidos: NICHOS, limitesLargo: LIMITES, perfilesLargo: PERFILES });
  assert.deepEqual(r.tareas.map(x => x.id), ['mot', 'mot-def', 'idiomas-explicito']);
  assert.deepEqual(r.tareas[0].largo, { nicho: 'motivacion', idioma: null, nivel: null, minutos: 15, formato: 'monologo', genero: 'femenino', tts: 'google' });
  // Profile defaults fill minutes/format/voice; idioma/nivel are ignored for profiles without language
  assert.deepEqual(r.tareas[1].largo, { nicho: 'motivacion', idioma: null, nivel: null, minutos: 10, formato: 'monologo', genero: 'femenino', tts: 'google' });
  assert.equal(r.tareas[2].largo.idioma, 'en');
  const error = id => r.errores.find(e => e.includes(`"${id}"`)) || '';
  assert.match(error('nicho-desconocido'), /largo\.nicho" debe ser idiomas \| motivacion/);
  assert.match(error('nicho-malo'), /largo\.nicho" inválido/);
  assert.match(error('nicho-tipo'), /largo\.nicho" inválido/);
  assert.match(error('mot-corto'), /entre 5 y 20/);
  assert.match(error('mot-largo'), /entre 5 y 20/);
  assert.match(error('mot-decimal'), /entre 5 y 20/);
  assert.match(error('mot-dialogo'), /formato" debe ser monologo$/);
  assert.match(error('idiomas-sin-nivel'), /largo\.nivel/);
  assert.equal(r.errores.length, 8);
});

test('perfilesLargoDisponibles: missing or broken perfilesLargo module -> idiomas only (legacy behaviour)', (t) => {
  const faltante = () => { throw Object.assign(new Error("Cannot find module './services/perfilesLargo'"), { code: 'MODULE_NOT_FOUND' }); };
  const solo = scheduler.perfilesLargoDisponibles(LIMITES, faltante);
  assert.deepEqual(solo.map(p => p.id), ['idiomas']);
  assert.deepEqual(solo[0].minutos, { min: 3, max: 30, default: 10 });
  assert.deepEqual(scheduler.perfilesLargoDisponibles(LIMITES, () => 'no-lista').map(p => p.id), ['idiomas']);
  // Malformed entries are dropped
  const mezcla = scheduler.perfilesLargoDisponibles(LIMITES, () => [PERFILES[1], { id: '../x' }, { id: 'sin-minutos', formatos: ['monologo'], defaults: {} }]);
  assert.deepEqual(mezcla.map(p => p.id), ['motivacion']);

  // Through cargarTareas with the (mocked) module missing, only idiomas tasks are valid
  const original = scheduler.dependencias.listarPerfilesLargo;
  scheduler.dependencias.listarPerfilesLargo = faltante;
  t.after(() => { scheduler.dependencias.listarPerfilesLargo = original; });
  const ruta = path.join(tmpDir(t), 'tareas.json');
  fs.writeFileSync(ruta, JSON.stringify([
    { id: 'de', tipo: 'largo', cron: '0 2 * * 6', largo: { idioma: 'de', nivel: 'B1', minutos: 12, formato: 'dialogo' } },
    { id: 'mot', tipo: 'largo', cron: '0 3 * * 0', largo: { nicho: 'motivacion' } },
  ]));
  const r = scheduler.cargarTareas({ ruta, nichosValidos: NICHOS, limitesLargo: LIMITES });
  assert.deepEqual(r.tareas.map(x => x.id), ['de']);
  assert.match(r.errores[0], /"mot".*debe ser idiomas$/);
});

test('cargarTareas: bad JSON or wrong shape -> no tasks plus error (never falls back to the default task)', (t) => {
  const dir = tmpDir(t);
  const ruta = path.join(dir, 'tareas.json');
  fs.writeFileSync(ruta, '{ nope');
  let r = scheduler.cargarTareas({ ruta, nichosValidos: NICHOS, limitesLargo: LIMITES });
  assert.deepEqual(r.tareas, []);
  assert.equal(r.errores.length, 1);
  fs.writeFileSync(ruta, '{"tareas": 3}');
  r = scheduler.cargarTareas({ ruta, nichosValidos: NICHOS, limitesLargo: LIMITES });
  assert.deepEqual(r.tareas, []);
  // A bare array is accepted too
  fs.writeFileSync(ruta, '[{"id":"a","tipo":"short","cron":"0 9 * * *"}]');
  assert.equal(scheduler.cargarTareas({ ruta, nichosValidos: NICHOS, limitesLargo: LIMITES }).tareas.length, 1);
});

// ─── Scheduled publication ──────────────────────────────────────────────────

test('calcularPublicacion: same day, day rollover by the 30 min margin, and earliest of several times', () => {
  const tz = 'America/Mexico_City'; // UTC-6, no DST
  assert.equal(scheduler.calcularPublicacion('18:00', tz, new Date('2026-11-18T15:00:00Z')), '2026-11-19T00:00:00.000Z');
  // 08:45 local: 09:00 is only 15 min away -> tomorrow
  assert.equal(scheduler.calcularPublicacion('09:00', tz, new Date('2026-11-18T14:45:00Z')), '2026-11-19T15:00:00.000Z');
  // Exactly 30 min ahead is accepted
  assert.equal(scheduler.calcularPublicacion('09:00', tz, new Date('2026-11-18T14:30:00Z')), '2026-11-18T15:00:00.000Z');
  // Local 23:50 -> 00:30 next local day is 40 min ahead
  assert.equal(scheduler.calcularPublicacion('00:30', tz, new Date('2026-11-19T05:50:00Z')), '2026-11-19T06:30:00.000Z');
  assert.equal(scheduler.calcularPublicacion(['20:00', '10:00'], tz, new Date('2026-11-18T15:00:00Z')), '2026-11-18T16:00:00.000Z');
  assert.equal(scheduler.calcularPublicacion(['20:00', '10:00'], tz, new Date('2026-11-18T15:45:00Z')), '2026-11-19T02:00:00.000Z');
  assert.equal(scheduler.calcularPublicacion(['nope'], tz), null);
  assert.equal(scheduler.calcularPublicacion([], tz), null);
});

test('calcularPublicacion: DST transitions (spring-forward gap and fall-back overlap)', () => {
  const ny = 'America/New_York';
  // 2026-03-08: clocks jump 02:00 EST -> 03:00 EDT. 09:00 the next day is EDT (UTC-4)
  assert.equal(scheduler.calcularPublicacion('09:00', ny, new Date('2026-03-07T20:00:00Z')), '2026-03-08T13:00:00.000Z');
  // 09:00 before the change is EST (UTC-5)
  assert.equal(scheduler.calcularPublicacion('09:00', ny, new Date('2026-03-07T10:00:00Z')), '2026-03-07T14:00:00.000Z');
  // 02:30 does not exist that day -> right after the gap (03:30 EDT)
  assert.equal(scheduler.calcularPublicacion('02:30', ny, new Date('2026-03-07T20:00:00Z')), '2026-03-08T07:30:00.000Z');
  // 2026-11-01: 01:30 happens twice -> first occurrence (EDT, UTC-4)
  assert.equal(scheduler.calcularPublicacion('01:30', ny, new Date('2026-10-31T20:00:00Z')), '2026-11-01T05:30:00.000Z');
  // Europe/Madrid, 2026-10-25: 10:00 after the change is CET (UTC+1)
  assert.equal(scheduler.calcularPublicacion('10:00', 'Europe/Madrid', new Date('2026-10-24T20:00:00Z')), '2026-10-25T09:00:00.000Z');
});

test('opcionesYoutube: no channel -> no upload; unknown channel -> no upload plus warning', () => {
  const sin = scheduler.opcionesYoutube({ canal: null, horarios: ['09:00'], tz: 'UTC' });
  assert.equal(sin.opciones.subirYoutube, false);
  assert.equal(sin.aviso, null);
  const mal = scheduler.opcionesYoutube({ canal: '__no_existe__', horarios: ['09:00'], tz: 'UTC' });
  assert.equal(mal.opciones.subirYoutube, false);
  assert.match(mal.aviso, /Se genera sin subir/);
});

// ─── Long-video ideas ───────────────────────────────────────────────────────

test('ideas largo: filter by language/level, priority, rotation and cycle reset; invalid rows skipped', (t) => {
  const dir = tmpDir(t);
  const rutaCsv = path.join(dir, 'ideas-largo.csv');
  const rutaEstado = path.join(dir, 'estado.json');
  fs.writeFileSync(rutaCsv, '﻿idioma,nivel,tema,prioridad,canal\n'
    + 'de,B1,"Tema, con coma",2,\n'
    + 'de,B1,Tema prioritario,1,idiomas\n'
    + 'en,A2,Tema inglés,1,\n'
    + 'xx,B1,Idioma inválido,1,\n'
    + 'de,Z9,Nivel inválido,1,\n'
    + 'de,b1,   ,1,\n'
    + 'DE,b1,Normalizado,3,../mal\n');
  assert.equal(ideas.leerIdeasLargo(rutaCsv).length, 4);
  const opts = { rutaCsv, rutaEstado, idioma: 'de', nivel: 'B1' };

  const primera = ideas.seleccionarIdeaLargo(opts);
  assert.equal(primera.tema, 'Tema prioritario');
  assert.equal(primera.canal, 'idiomas');
  ideas.marcarUsadaLargo(primera, { rutaEstado, fecha: new Date('2026-01-01') });
  const segunda = ideas.seleccionarIdeaLargo(opts);
  assert.equal(segunda.tema, 'Tema, con coma');
  ideas.marcarUsadaLargo(segunda, { rutaEstado, fecha: new Date('2026-01-02') });
  const tercera = ideas.seleccionarIdeaLargo(opts);
  assert.equal(tercera.tema, 'Normalizado');
  assert.equal(tercera.canal, null);
  ideas.marcarUsadaLargo(tercera, { rutaEstado, fecha: new Date('2026-01-03') });

  // The en/A2 idea is untouched by the de/B1 cycle
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, idioma: 'en', nivel: 'A2' }).tema, 'Tema inglés');
  assert.equal(ideas.seleccionarIdeaLargo(opts).tema, 'Tema prioritario');
  assert.equal(ideas.resumenLargo({ rutaCsv, rutaEstado }).ciclo, 2);
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, idioma: 'fr' }), null);
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv: path.join(dir, 'no.csv'), rutaEstado }), null);
  // Legacy layout: every row is idiomas
  assert.ok(ideas.leerIdeasLargo(rutaCsv).every(i => i.nicho === 'idiomas'));
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, nicho: 'idiomas', idioma: 'en' }).tema, 'Tema inglés');
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, nicho: 'motivacion' }), null);
});

test('ideas largo: "nicho" column layout, per-niche filter and rotation; invalid rows skipped', (t) => {
  const dir = tmpDir(t);
  const rutaCsv = path.join(dir, 'ideas-largo.csv');
  const rutaEstado = path.join(dir, 'estado.json');
  fs.writeFileSync(rutaCsv, 'nicho,idioma,nivel,tema,prioridad,canal\r\n'
    + 'idiomas,de,B1,Rutina diaria,1,\r\n'
    + ',de,B1,Nicho vacío es idiomas,2,\r\n'
    + 'idiomas,,,Idiomas sin idioma,1,\r\n'
    + 'Motivacion,,,Disciplina,2,principal\r\n'
    + 'motivacion,,,"Hábitos, pequeños",1,\r\n'
    + 'motivacion,xx,,Idioma inválido,1,\r\n'
    + 'motivacion,es,Z9,Nivel inválido,1,\r\n'
    + '../x,,,Nicho malo,1,\r\n'
    + 'motivacion,,,   ,1,\r\n');
  const todas = ideas.leerIdeasLargo(rutaCsv);
  assert.deepEqual(todas.map(i => i.tema), ['Rutina diaria', 'Nicho vacío es idiomas', 'Disciplina', 'Hábitos, pequeños']);
  assert.deepEqual(todas.map(i => i.nicho), ['idiomas', 'idiomas', 'motivacion', 'motivacion']);
  assert.equal(todas[2].idioma, null);
  assert.equal(todas[2].nivel, null);

  const opts = { rutaCsv, rutaEstado, nicho: 'motivacion' };
  const primera = ideas.seleccionarIdeaLargo(opts);
  assert.equal(primera.tema, 'Hábitos, pequeños');
  ideas.marcarUsadaLargo(primera, { rutaEstado, fecha: new Date('2026-01-01') });
  const segunda = ideas.seleccionarIdeaLargo(opts);
  assert.equal(segunda.tema, 'Disciplina');
  assert.equal(segunda.canal, 'principal');
  ideas.marcarUsadaLargo(segunda, { rutaEstado, fecha: new Date('2026-01-02') });
  // Motivation cycle resets without touching idiomas
  assert.equal(ideas.seleccionarIdeaLargo(opts).tema, 'Hábitos, pequeños');
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, nicho: 'idiomas', idioma: 'de', nivel: 'B1' }).tema, 'Rutina diaria');

  const resumen = ideas.resumenLargo({ rutaCsv, rutaEstado });
  assert.equal(resumen.total, 4);
  assert.deepEqual(resumen.porNicho, { idiomas: { total: 2, usadas: 0 }, motivacion: { total: 2, usadas: 0 } });
  assert.equal(ideas.resumenLargo({ rutaCsv, rutaEstado, nicho: 'motivacion' }).total, 2);
  const estado = JSON.parse(fs.readFileSync(rutaEstado, 'utf-8'));
  assert.ok(estado.usoNicho['nicho:motivacion']);
});

test('ideas largo: state written with the legacy layout stays valid after adding the "nicho" column', (t) => {
  const dir = tmpDir(t);
  const rutaCsv = path.join(dir, 'ideas-largo.csv');
  const rutaEstado = path.join(dir, 'estado.json');
  fs.writeFileSync(rutaCsv, 'idioma,nivel,tema,prioridad\nde,B1,Tema A,1\nde,B1,Tema B,2\n');
  const usada = ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, idioma: 'de', nivel: 'B1' });
  ideas.marcarUsadaLargo(usada, { rutaEstado, fecha: new Date('2026-01-01') });
  const claveAntigua = usada.clave;

  fs.writeFileSync(rutaCsv, 'nicho,idioma,nivel,tema,prioridad\nidiomas,de,B1,Tema A,1\nidiomas,de,B1,Tema B,2\nmotivacion,,,Tema A,1\n');
  const nuevas = ideas.leerIdeasLargo(rutaCsv);
  assert.equal(nuevas[0].clave, claveAntigua);
  assert.notEqual(nuevas[2].clave, claveAntigua); // same topic in another niche is a different idea
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, nicho: 'idiomas', idioma: 'de', nivel: 'B1' }).tema, 'Tema B');
  assert.equal(ideas.seleccionarIdeaLargo({ rutaCsv, rutaEstado, nicho: 'motivacion' }).tema, 'Tema A');
  const r = ideas.resumenLargo({ rutaCsv, rutaEstado });
  assert.equal(r.usadas, 1);
  assert.equal(r.ciclo, 1);
  assert.deepEqual(JSON.parse(fs.readFileSync(rutaEstado, 'utf-8')).usoNicho, { 'de-B1': '2026-01-01T00:00:00.000Z' });
});

test('ideas largo: missing required columns -> error in resumen, not a crash', (t) => {
  const dir = tmpDir(t);
  const rutaCsv = path.join(dir, 'ideas-largo.csv');
  fs.writeFileSync(rutaCsv, 'idioma,tema\nde,x\n');
  assert.throws(() => ideas.leerIdeasLargo(rutaCsv), /columnas/);
  assert.match(ideas.resumenLargo({ rutaCsv, rutaEstado: path.join(dir, 'e.json') }).error, /columnas/);
  fs.writeFileSync(rutaCsv, 'nicho,idioma,nivel\nmotivacion,,\n');
  assert.throws(() => ideas.leerIdeasLargo(rutaCsv), /"nicho", "tema"/);
});

// ─── Runs ───────────────────────────────────────────────────────────────────

test('compat: without scheduler-tareas.json, ejecutarAhora runs the legacy short and keeps top-level state keys', async (t) => {
  const { avisos, llamadas, leerEstado } = entorno(t);
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,imperios olvidados,1\n');

  const r = await scheduler.ejecutarAhora('manual');
  assert.equal(r.ok, true);
  assert.equal(llamadas.short.length, 1);
  const p = llamadas.short[0];
  assert.equal(p.tema, 'imperios olvidados');
  assert.equal(p.nicho, 'historia');
  assert.equal(p.youtube.subirYoutube, false);

  const e = leerEstado();
  assert.equal(e.ultimoIntento.origen, 'manual');
  assert.equal(e.ultimaEjecucion.ok, true);
  assert.equal(e.ultimaEjecucion.tema, 'imperios olvidados');
  assert.equal(e.tareas, undefined);
  assert.equal(ideas.resumen(scheduler.rutas.ideas).usadas, 1);
  assert.match(avisos[0], /short · tarea diario/);
  assert.match(avisos[0], /Sin subida a YouTube/);

  const est = scheduler.estado();
  assert.equal(est.tareasOrigen, 'defecto');
  assert.deepEqual(est.tareas.map(x => x.id), ['diario']);
  assert.equal(est.tareas[0].ultimaEjecucion.ok, true);
  assert.equal(est.ultimaEjecucion.ok, true);
});

test('compat: no ideas -> warning, failed state, nothing marked', async (t) => {
  const { avisos, llamadas, leerEstado } = entorno(t);
  const r = await scheduler.ejecutarAhora('cron');
  assert.equal(r.ok, false);
  assert.equal(llamadas.short.length, 0);
  assert.equal(leerEstado().ultimaEjecucion.error, 'Sin ideas');
  assert.match(avisos[0], /ideas\.csv/);
});

test('tasks: short restricted to niches and long task with per-task state; failures keep the idea', async (t) => {
  const { avisos, llamadas, construidos, leerEstado } = entorno(t);
  fs.writeFileSync(scheduler.rutas.tareas, JSON.stringify({ tareas: [
    { id: 'salud', tipo: 'short', cron: '0 9 * * *', nichos: ['salud_ejercicio'] },
    { id: 'largo-de', tipo: 'largo', cron: '0 2 * * 6', publicarA: '10:00', largo: { idioma: 'de', nivel: 'B1', minutos: 12, formato: 'dialogo', genero: 'femenino' } },
  ] }));
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,no elegida,1\nsalud_ejercicio,ejercicio en ayunas,2\n');
  fs.writeFileSync(scheduler.rutas.ideasLargo.rutaCsv, 'idioma,nivel,tema,prioridad\nen,B1,otro idioma,1\nde,B1,Rutina diaria,1\nde,B1,Segundo tema,2\n');

  assert.deepEqual(scheduler.listarTareas().map(x => x.id), ['salud', 'largo-de']);
  assert.equal((await scheduler.ejecutarAhora('manual')).ok, true);
  assert.equal(llamadas.short[0].tema, 'ejercicio en ayunas');

  const r = await scheduler.ejecutarAhora('manual', 'largo-de');
  assert.equal(r.ok, true);
  const p = llamadas.largo[0];
  assert.match(p.id, /^largo-[0-9a-f-]{36}$/);
  assert.equal(construidos.length, 1);
  assert.equal(construidos[0].nicho, 'idiomas');
  assert.equal(p.nicho, 'idiomas');
  assert.equal(p.tema, 'Rutina diaria');
  assert.equal(p.idioma, 'de');
  assert.equal(p.nivel, 'B1');
  assert.equal(p.modo, 'video');
  assert.equal(p.minutos, 12);
  assert.equal(p.formato, 'dialogo');
  assert.equal(p.genero, 'femenino');
  assert.equal(p.tts, 'google');
  assert.equal(p.apiImagen, 'google');
  assert.equal(p.segundosPorImagen, 20);
  assert.equal(p.youtube.subirYoutube, false); // no channel configured
  assert.ok(avisos.some(a => /largo · tarea largo-de/.test(a) && /Rutina diaria/.test(a)));

  const e = leerEstado();
  assert.equal(e.ultimoIntento, undefined);
  assert.equal(e.tareas.salud.ultimaEjecucion.ok, true);
  assert.equal(e.tareas['largo-de'].ultimaEjecucion.tema, 'Rutina diaria');
  assert.equal(e.tareas['largo-de'].ultimaEjecucion.nicho, 'idiomas');
  assert.equal(ideas.resumenLargo(scheduler.rutas.ideasLargo).usadas, 1);

  // Failure: state records the error and the idea stays unused
  pipelineLargo.ejecutar = async () => { throw new Error('render roto'); };
  const fallo = await scheduler.ejecutarAhora('manual', 'largo-de');
  assert.equal(fallo.ok, false);
  assert.equal(leerEstado().tareas['largo-de'].ultimaEjecucion.error, 'render roto');
  assert.equal(ideas.resumenLargo(scheduler.rutas.ideasLargo).usadas, 1);
  assert.match(avisos.at(-1), /render roto/);

  assert.equal((await scheduler.ejecutarAhora('manual', 'no-existe')).ok, false);
  const est = scheduler.estado();
  assert.equal(est.tareasOrigen, 'archivo');
  assert.equal(est.tareas.find(x => x.id === 'largo-de').ultimaEjecucion.ok, false);
});

test('tasks: a task cannot run twice at the same time, different tasks can', async (t) => {
  const { llamadas } = entorno(t);
  fs.writeFileSync(scheduler.rutas.tareas, JSON.stringify([
    { id: 'a', tipo: 'short', cron: '0 9 * * *' },
    { id: 'b', tipo: 'short', cron: '0 10 * * *' },
  ]));
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,uno,1\nmotivacion,dos,1\n');
  let soltar;
  const bloqueo = new Promise(r => { soltar = r; });
  pipelineShort.ejecutar = async (p) => { llamadas.short.push(p); await bloqueo; return {}; };

  const primera = scheduler.ejecutarAhora('manual', 'a');
  await new Promise(r => setImmediate(r));
  assert.equal(scheduler.tareaEnCurso('a'), true);
  const repetida = await scheduler.ejecutarAhora('manual', 'a');
  assert.equal(repetida.ok, false);
  assert.match(repetida.motivo, /en curso/);
  const otra = scheduler.ejecutarAhora('manual', 'b');
  await new Promise(r => setImmediate(r));
  assert.equal(scheduler.tareaEnCurso('b'), true);
  soltar();
  assert.equal((await primera).ok, true);
  assert.equal((await otra).ok, true);
  assert.equal(scheduler.tareaEnCurso('a'), false);
});

test('tasks: motivation long task without language uses its niche ideas and profile defaults', async (t) => {
  const { avisos, llamadas, construidos, leerEstado } = entorno(t);
  fs.writeFileSync(scheduler.rutas.tareas, JSON.stringify([
    { id: 'largo-mot', tipo: 'largo', cron: '0 3 * * 0', publicarA: '18:00', largo: { nicho: 'motivacion' } },
  ]));
  fs.writeFileSync(scheduler.rutas.ideasLargo.rutaCsv, 'nicho,idioma,nivel,tema,prioridad\n'
    + 'idiomas,de,B1,No elegida,1\nmotivacion,,,  Disciplina diaria  ,2\n');

  const r = await scheduler.ejecutarAhora('manual', 'largo-mot');
  assert.equal(r.ok, true);
  const datos = construidos[0];
  assert.equal(datos.nicho, 'motivacion');
  assert.equal(datos.tema, 'Disciplina diaria');
  assert.equal('idioma' in datos, false);
  assert.equal('nivel' in datos, false);
  assert.equal(datos.minutos, 10);
  assert.equal(datos.formato, 'monologo');
  assert.equal(datos.genero, 'femenino');
  assert.equal(datos.modo, 'video');
  assert.match(datos.id, /^largo-[0-9a-f-]{36}$/);
  assert.equal(llamadas.largo[0].segundosPorImagen, 10);

  const ult = leerEstado().tareas['largo-mot'].ultimaEjecucion;
  assert.equal(ult.ok, true);
  assert.equal(ult.nicho, 'motivacion');
  assert.equal(ult.idioma, undefined);
  assert.ok(avisos.some(a => /largo · tarea largo-mot · motivacion, 10 min/.test(a)));
  const resumen = ideas.resumenLargo(scheduler.rutas.ideasLargo);
  assert.deepEqual(resumen.porNicho.motivacion, { total: 1, usadas: 1 });
  assert.equal(resumen.porNicho.idiomas.usadas, 0);

  // No ideas for the niche -> warning naming it
  fs.writeFileSync(scheduler.rutas.ideasLargo.rutaCsv, 'idioma,nivel,tema\nde,B1,Solo idiomas\n');
  const sin = await scheduler.ejecutarAhora('manual', 'largo-mot');
  assert.equal(sin.ok, false);
  assert.match(avisos.at(-1), /nicho motivacion/);
});

test('construirParamsLargo delegates to pipelines/largo construirParams and fails clearly without it', (t) => {
  const construidos = mockLargo(t);
  const p = scheduler.construirParamsLargo({
    id: 'largo-x', idea: { tema: '  Tema  ', idioma: 'fr', nivel: 'A2' },
    largo: { nicho: 'idiomas', idioma: 'fr', nivel: 'A2', minutos: 12, formato: 'monologo', genero: 'masculino', tts: 'openai' },
    youtube: { subirYoutube: false },
  });
  assert.equal(p.id, 'largo-x');
  assert.equal(p.tema, 'Tema');
  assert.equal(p.idioma, 'fr');
  assert.equal(p.tts, 'openai');
  assert.equal(construidos[0].apiImagen, 'google');

  delete pipelineLargo.construirParams;
  assert.throws(
    () => scheduler.construirParamsLargo({ idea: { tema: 'x' }, largo: { nicho: 'idiomas' }, youtube: {} }),
    /no exporta construirParams/,
  );
});

// ─── Integration: budget, platforms, QA notice, resumed ideas ──────────────

function conEnv(t, vars) {
  const previos = {};
  for (const [k, v] of Object.entries(vars)) { previos[k] = process.env[k]; process.env[k] = v; }
  t.after(() => { for (const [k, v] of Object.entries(previos)) { if (v === undefined) delete process.env[k]; else process.env[k] = v; } });
}

test('budget cap: the daily run is skipped, the idea is not marked and Telegram is notified', async (t) => {
  const { avisos, llamadas, leerEstado } = entorno(t);
  conEnv(t, { COSTES_MODO: 'cap', COSTES_TOPE_DIARIO_USD: '1000', COSTES_TOPE_TRABAJO_USD: '0.0001' });
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,imperios olvidados,1\n');
  const r = await scheduler.ejecutarAhora('cron');
  assert.equal(r.ok, false);
  assert.match(r.motivo, /Presupuesto/);
  assert.equal(llamadas.short.length, 0);
  assert.equal(ideas.resumen(scheduler.rutas.ideas).usadas, 0);
  assert.match(leerEstado().ultimaEjecucion.error, /^Presupuesto: tope por trabajo/);
  assert.match(avisos[0], /omitido por presupuesto/);
  assert.match(avisos[0], /no se marcó/);
});

test('SCHEDULER_PLATAFORMAS: validated list reaches the short params with the idea; invalid → failure notice', async (t) => {
  const { avisos, llamadas } = entorno(t);
  conEnv(t, { SCHEDULER_PLATAFORMAS: 'youtube_shorts, tiktok' });
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,imperios olvidados,1\n');
  assert.equal((await scheduler.ejecutarAhora('manual')).ok, true);
  const p = llamadas.short[0];
  assert.deepEqual(p.plataformas, ['youtube_shorts', 'tiktok']);
  assert.equal(p.ideaScheduler.nicho, 'historia');
  assert.match(p.ideaScheduler.clave, /^[0-9a-f]{16}$/);

  assert.deepEqual(scheduler.plataformasScheduler(''), ['youtube_shorts']);
  assert.throws(() => scheduler.plataformasScheduler('vine'), /SCHEDULER_PLATAFORMAS inválido/);
  process.env.SCHEDULER_PLATAFORMAS = 'vine';
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,otra idea,1\n');
  const r = await scheduler.ejecutarAhora('manual');
  assert.equal(r.ok, false);
  assert.equal(llamadas.short.length, 1);
  assert.ok(avisos.some(a => /SCHEDULER_PLATAFORMAS/.test(a)));
});

test('a QA block is reported to Telegram as such and keeps the idea', async (t) => {
  const { avisos } = entorno(t);
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,imperios olvidados,1\n');
  pipelineShort.ejecutar = async () => { throw Object.assign(new Error('QA del video bloqueó la entrega: Audio en silencio'), { code: 'QA_VIDEO' }); };
  const r = await scheduler.ejecutarAhora('cron');
  assert.equal(r.ok, false);
  assert.equal(ideas.resumen(scheduler.rutas.ideas).usadas, 0);
  assert.match(avisos.at(-1), /el QA bloqueó el video automático/);
  assert.match(avisos.at(-1), /Audio en silencio/);
});

test('a scheduled short finished through an HTTP resume marks its idea; fresh runs and foreign shorts do not', (t) => {
  entorno(t);
  fs.writeFileSync(scheduler.rutas.ideas.rutaCsv, 'nicho,idea_base,prioridad\nhistoria,imperios olvidados,1\n');
  const idea = ideas.seleccionarIdea(scheduler.rutas.ideas);
  const params = { id: 'x', ideaScheduler: { clave: idea.clave, nicho: idea.nicho } };
  assert.equal(scheduler.marcarIdeaReanudada({}, { params, reanudado: false }), false);
  assert.equal(scheduler.marcarIdeaReanudada({}, { params: { id: 'y' }, reanudado: true }), false);
  assert.equal(ideas.resumen(scheduler.rutas.ideas).usadas, 0);
  assert.equal(scheduler.marcarIdeaReanudada({}, { params, reanudado: true }), true);
  assert.equal(ideas.resumen(scheduler.rutas.ideas).usadas, 1);
});

test('GET /scheduler/estado exposes costs (mode, caps, spend of the day)', (t) => {
  entorno(t);
  conEnv(t, { COSTES_MODO: 'warn', COSTES_TOPE_DIARIO_USD: '7', COSTES_TOPE_TRABAJO_USD: '1.5' });
  const { costes: c } = scheduler.estado();
  assert.equal(c.modo, 'warn');
  assert.equal(c.topeDiarioUsd, 7);
  assert.equal(c.topeTrabajoUsd, 1.5);
  assert.equal(typeof c.gastoDelDia, 'number');
});
