// Las recetas del editor de scripts (src/editor/editor-rau.js) compilan tal cual en Rau, añadidas a un script normal.
import test from 'node:test';
import assert from 'node:assert/strict';
import './dom.js';
import { RECETAS, recetasPara, anadirReceta } from '../src/editor/editor-rau.js';
import { comprobarRau } from '../src/rau/puente.js';

test('cada receta compila añadida al final de un script con su clase', async () => {
  for (const r of RECETAS) {
    const script = anadirReceta(`# prueba\nclase Prueba extiende ${r.base}:\n    exportar velocidad = 1.0\n\n    cuando empieza():\n        pasar\n`, r);
    const errores = await comprobarRau({ 'scripts/prueba.rau': script });
    assert.deepEqual(errores.map((e) => `${e.linea}: ${e.mensaje}`), [], `receta «${r.titulo}»:\n${script}`);
  }
});

test('las recetas se filtran por 2D y 3D, y se añaden con la sangría de la clase', () => {
  assert.ok(recetasPara('2D').every((r) => r.dim !== '3D'));
  assert.ok(recetasPara('3D').some((r) => r.id === 'mover3d') && !recetasPara('3D').some((r) => r.id === 'mover2d'));
  const t = anadirReceta('clase A extiende Nodo:\n    pasar\n\n\n', RECETAS.find((r) => r.id === 'meta'));
  assert.equal(t, 'clase A extiende Nodo:\n    pasar\n\n    cuando toca(otro):\n        si otro.nombre == "Jugador":\n            ganar_partida()\n');
});
