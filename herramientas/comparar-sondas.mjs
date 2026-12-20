// node herramientas/comparar-sondas.mjs sin1 con1 sin2 con2 ...
// Cada carpeta contiene P02, P03 y P04, cada una medida en un proceso independiente.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import assert from 'node:assert/strict';

const carpetas = process.argv.slice(2);
assert.ok(carpetas.length && carpetas.length % 2 === 0, 'Se necesitan pares de carpetas sin/con preparación');
function mediana(datos) {
  const orden = datos.slice().sort((a, b) => a - b);
  const mitad = Math.floor(orden.length / 2);
  return +((orden[mitad] + orden[Math.floor((orden.length - 1) / 2)]) / 2).toFixed(1);
}
const resumen = [];
for (const id of ['P02', 'P03', 'P04']) {
  let anterior, equipo;
  const muestras = [[], []];
  for (const [i, carpeta] of carpetas.entries()) {
    const leer = nombre => readFileSync(join(carpeta, id, nombre));
    const { plataforma, escenas } = JSON.parse(leer('resultados.json'));
    assert.deepEqual(plataforma, equipo ??= plataforma, 'Cambió la plataforma de medición');
    const r = escenas[id], con = i % 2;
    assert.ok(r.ok && !r.errores.length && r.precompilado && r.preparacionSondasSolicitada === !!con, carpeta);
    const png = leer(id + '.png');
    if (con) assert.ok(png.equals(anterior), 'Captura distinta en ' + carpeta + '/' + id);
    anterior = png;
    const a = r.arranque, inicio = a.primerosMs[0] + a.primerosMs[1];
    const sondas = a.programasNuevosNombres.flat().filter(k => /,(CUBEMAP_SIZE|TEXTURE_INDEX),/.test(k)).length;
    if (id !== 'P02') assert.equal(sondas, con ? 0 : 8, 'Variantes tardías en ' + carpeta + '/' + id);
    muestras[con].push({ inicio, preparar: r.compilacionShadersMs, suma: inicio + r.compilacionShadersMs, sondas });
  }
  for (const [con, filas] of muestras.entries()) {
    resumen.push({ id, modo: con ? 'con' : 'sin', rondas: filas.length,
      ...Object.fromEntries(Object.keys(filas[0]).map(k => [k, mediana(filas.map(f => f[k]))])) });
  }
}
console.table(resumen);
