const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const path = require('node:path');

const cargar = async () => {
  const [motor, geo, p, v, e, a] = await Promise.all([
    import('../remotion/personajes/motor.js'), import('../remotion/personajes/geometria.js'), import('../remotion/catalogo/personajes.js'),
    import('../remotion/catalogo/vestuarios.js'), import('../remotion/catalogo/expresiones.js'), import('../remotion/catalogo/acciones.js'),
  ]);
  return { ...motor, ...geo, ...p, ...v, ...e, ...a };
};
const TIEMPOS = Array.from({ length: 80 }, (_, i) => i * 0.07);

function comprobar(m, piezas, t) {
  const partes = m.dibujar({ ...piezas, t, boca: 0.5 });
  for (const [clase, d] of partes) assert.ok(d.startsWith('M') && !/NaN|undefined|Infinity/.test(d), `${piezas.accion.nombre} ${clase} t=${t}`);
  return partes.map(([c]) => c).join();
}

test('cada personaje × acción dibuja trazados válidos con capas estables', async () => {
  const m = await cargar();
  const [vestuario, expresion] = [m.VESTUARIOS.oficina, m.EXPRESIONES.alegre];
  for (const personaje of Object.values(m.PERSONAJES)) for (const accion of Object.values(m.ACCIONES)) {
    assert.equal(new Set(TIEMPOS.map(t => comprobar(m, { personaje, vestuario, accion, expresion }, t))).size, 1);
  }
});

test('todas las combinaciones del catálogo se dibujan', async () => {
  const m = await cargar();
  for (const personaje of Object.values(m.PERSONAJES)) for (const accion of Object.values(m.ACCIONES)) {
    for (const vestuario of Object.values(m.VESTUARIOS)) for (const expresion of Object.values(m.EXPRESIONES)) comprobar(m, { personaje, vestuario, accion, expresion }, 0.6);
  }
});

test('cada personaje tiene colores para todos los vestuarios', async () => {
  const m = await cargar();
  for (const p of Object.values(m.PERSONAJES)) for (const v of Object.keys(m.VESTUARIOS)) {
    for (const prenda of ['camiseta', 'pantalon', 'calzado']) assert.match(p.ropa[v]?.[prenda] || '', /^#[0-9A-F]{6}$/i, `${p.nombre} ${v} ${prenda}`);
  }
});

test('en la flexión las manos no se mueven y el pecho no atraviesa el suelo', async () => {
  const m = await cargar();
  for (const p of Object.values(m.PERSONAJES)) {
    const poses = TIEMPOS.map(t => m.esqueleto(p, m.ACCIONES.flexion.pose(t), 'lado'));
    for (const E of poses) {
      assert.ok(m.distancia(E.brazos[0][2], poses[0].brazos[0][2]) < 0.3);
      assert.ok(E.tronco(0.8, 8)[1] < m.SUELO);
    }
  }
});

test('los huesos conservan su longitud y los pies no atraviesan el suelo', async () => {
  const m = await cargar();
  for (const personaje of Object.values(m.PERSONAJES)) for (const accion of Object.values(m.ACCIONES)) for (const t of TIEMPOS) {
    const E = m.esqueleto(personaje, accion.pose(t), accion.vista);
    for (const [cadera, rodilla, tobillo] of E.piernas) {
      assert.ok(Math.abs(m.distancia(cadera, rodilla) - E.largos.pierna) < 0.01);
      if (accion.vista === 'lado') assert.ok(Math.abs(m.distancia(rodilla, tobillo) - E.largos.pierna) < 0.01);
      assert.ok(tobillo[1] <= m.TOBILLO + 0.01, `${accion.nombre} t=${t}`);
    }
    for (const [hombro, codo] of E.brazos) assert.ok(Math.abs(m.distancia(hombro, codo) - E.largos.brazo) < 0.01);
  }
});

test('las acciones no dan saltos entre fotogramas', async () => {
  const m = await cargar();
  for (const accion of Object.values(m.ACCIONES)) for (let t = 0; t < 7; t += 1 / 30) {
    const [A, B] = [t, t + 1 / 30].map(x => m.esqueleto(m.PERSONAJES.leo, accion.pose(x), accion.vista));
    for (const g of ['brazos', 'piernas']) A[g].forEach((l, i) => l.forEach((p, j) => {
      assert.ok(m.distancia(p, B[g][i][j]) < 7, `${accion.nombre} ${g} t=${t.toFixed(2)}: ${m.distancia(p, B[g][i][j]).toFixed(1)}`);
    }));
  }
});

test('al caminar, el pie apoyado retrocede a la velocidad del suelo (no patina)', async () => {
  const { ACCIONES: { caminar } } = await cargar();
  const dt = 0.01;
  for (let t = 0.12; t < 0.36; t += dt) {
    const v = (caminar.pose(t).pies[0][0] - caminar.pose(t + dt).pies[0][0]) / dt;
    assert.ok(Math.abs(v - caminar.velocidad) < 0.5, `t=${t.toFixed(2)} v=${v}`);
  }
});

const PASOS = [1, 2, 3, 4, 5, 6].map(k => k / 6);
/** Calls visitar(x, y) along a path of absolute M L C Q commands (curves are sampled, not just their vertices). */
function recorrer(d, visitar) {
  let x = 0, y = 0;
  for (const [, orden, resto] of d.matchAll(/([A-Z])([^A-Z]*)/g)) {
    if (orden === 'Z') continue;
    const n = (resto.match(/-?[\d.]+/g) || []).map(Number);
    const paso = { M: 2, L: 2, Q: 4, C: 6 }[orden];
    assert.ok(paso, `path command ${orden}`);
    for (let i = 0; i < n.length; i += paso) {
      const [a, b, c, e] = n.slice(i, i + 4);
      const [fx, fy] = [n[i + paso - 2], n[i + paso - 1]];
      for (const k of orden === 'M' ? [1] : PASOS) {
        const j = 1 - k;
        if (paso === 6) visitar(j ** 3 * x + 3 * j * j * k * a + 3 * j * k * k * c + k ** 3 * fx, j ** 3 * y + 3 * j * j * k * b + 3 * j * k * k * e + k ** 3 * fy);
        else if (paso === 4) visitar(j * j * x + 2 * j * k * a + k * k * fx, j * j * y + 2 * j * k * b + k * k * fy);
        else if (orden === 'M') visitar(fx, fy);
        else visitar(j * x + k * fx, j * y + k * fy);
      }
      [x, y] = [fx, fy];
    }
  }
}

test('cada icono tiene nombre, uso y dibujo, y cada acción un sitio para él', async () => {
  const [m, i] = await Promise.all([cargar(), import('../remotion/catalogo/iconos.js')]);
  // Node cannot load .jsx, so the drawings are checked as text
  const jsx = fs.readFileSync(path.join(__dirname, '../remotion/catalogo/Iconos.jsx'), 'utf8');
  for (const [id, v] of Object.entries(i.ICONOS)) {
    assert.ok(v.nombre && v.uso, id);
    assert.match(jsx, new RegExp(`^  ${id}: `, 'm'));
  }
  assert.deepEqual(Object.keys(i.POSICION_ICONO).sort(), Object.keys(m.ACCIONES).sort());
});

test('el disco del icono no toca al personaje en ninguna acción', async () => {
  const [m, { sitioIcono }] = await Promise.all([cargar(), import('../remotion/catalogo/iconos.js')]);
  const casos = [...Object.keys(m.ACCIONES).map(a => [a, 'entero']), ['explicar', 'medio'], ['pensar', 'medio']];
  for (const [id, personaje] of Object.entries(m.PERSONAJES)) for (const [accion, plano] of casos) {
    const { x, y, radio } = sitioIcono({ cuerpo: personaje.cuerpo, accion, plano });
    let minimo = Infinity;
    for (let t = 0; t < 8; t += 0.2) {
      const partes = m.dibujar({ personaje, vestuario: m.VESTUARIOS.oficina, accion: m.ACCIONES[accion], expresion: m.EXPRESIONES.neutral, t });
      for (const [clase, d] of partes) {
        // The floor shadow does not count; shading lies inside the silhouettes; hidden pieces are drawn at the origin
        if (!['contacto', 'sombra', 'brillo'].includes(clase)) recorrer(d, (px, py) => { if (px >= 5) minimo = Math.min(minimo, Math.hypot(px - x, py - y)); });
      }
    }
    assert.ok(minimo > radio + 1, `${id} ${accion} ${plano}: ${(minimo - radio).toFixed(1)}`);
  }
});
