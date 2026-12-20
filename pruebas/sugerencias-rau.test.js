// «¿Quisiste decir…?» en los errores de Rau del editor (src/editor/sugerencias-rau.js), con el compilador de verdad.
import test from 'node:test';
import assert from 'node:assert/strict';
import './dom.js';
import { comprobarRau } from '../src/rau/puente.js';
import { simbolosRau } from '../src/editor/rau.js';
import { sugerirRau, distancia } from '../src/editor/sugerencias-rau.js';

/** El primer error del script con esa línea dentro de `cuando se_actualiza`, y lo que se sugiere. */
async function sugerencia(cuerpo, cabecera = '    cuando se_actualiza(delta):') {
  const texto = `clase Prueba extiende Nodo3D:\n    exportar velocidad = 2.0\n${cabecera}\n        ${cuerpo}\n`;
  const [e] = await comprobarRau({ 'scripts/prueba.rau': texto });
  assert.ok(e, `«${cuerpo}» debería dar un error`);
  const s = sugerirRau(e, texto, simbolosRau(texto).simbolos);
  if (!s?.arreglo) return { s, texto };
  // Se aplica el arreglo como lo hace el editor y el script tiene que compilar.
  const lineas = texto.split('\n');
  for (const c of s.arreglo.cambios) lineas[c.linea - 1] = lineas[c.linea - 1].slice(0, c.desde) + c.texto + lineas[c.linea - 1].slice(c.hasta);
  return { s, texto, arreglado: lineas.join('\n') };
}

test('erratas y tildes: sugiere el nombre bueno y el arreglo deja el script compilando', async () => {
  for (const [cuerpo, bueno] of [
    ['yo.rotacion_yy += 1.0', 'rotacion_y'],
    ['yo.posición = [0.0, 0.0, 0.0]', 'posicion'],
    ['yo.eliminr()', 'eliminar'],
    ['ganar_partda()', 'ganar_partida'],
    ['imprimr("hola")', 'imprimir'],
    ['yo.x += velocidd * delta', 'velocidad'],
    ['yo.x += veloicdad * delta', 'velocidad'],
  ]) {
    const { s, arreglado } = await sugerencia(cuerpo);
    assert.ok(s && s.explicacion.includes(`«${bueno}»`), `«${cuerpo}»: ${s?.explicacion}`);
    assert.deepEqual(await comprobarRau({ 'scripts/prueba.rau': arreglado }), [], `«${cuerpo}» arreglado:\n${arreglado}`);
  }
  const { s } = await sugerencia('yo.posición = [0.0, 0.0, 0.0]');
  assert.match(s.explicacion, /sin tildes/);
});

test('eventos mal escritos y nombres sin parecido', async () => {
  const { s, arreglado } = await sugerencia('pasar', '    cuando se_actualisa(delta):');
  assert.match(s.explicacion, /«se_actualiza»/);
  assert.deepEqual(await comprobarRau({ 'scripts/prueba.rau': arreglado }), []);
  // Nada parecido: no se inventa una sugerencia; para una variable, se explica cómo declararla.
  const lejos = await sugerencia('yo.x += zanahoria * delta');
  assert.equal(lejos.s.arreglo, null);
  assert.match(lejos.s.explicacion, /declárala arriba en la clase/);
  assert.equal(distancia('ab', 'ba'), 1);
});
