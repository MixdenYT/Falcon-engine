// Pruebas de las texturas a escala real de las formas básicas (UV por cara).
import { Escena3D, geometriaPrimitiva } from '../src/motor/escena3d.js';

let ok = 0, mal = 0;
async function prueba(nombre, fn) {
  try { await fn(); ok++; } catch (e) { mal++; console.log('✗', nombre, '\n   ', e.message); }
}
function igual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`esperaba ${JSON.stringify(b)}\n    obtuve   ${JSON.stringify(a)}`); }

// Repeticiones (ancho × alto) de las caras +X, +Y y +Z de un cubo.
function repeticiones(malla) {
  const uv = malla.geometry.attributes.uv;
  return [0, 2, 4].map((f) => {
    const us = [], vs = [];
    for (let i = f * 4; i < f * 4 + 4; i++) { us.push(uv.getX(i)); vs.push(uv.getY(i)); }
    return [+(Math.max(...us) - Math.min(...us)).toFixed(2), +(Math.max(...vs) - Math.min(...vs)).toFixed(2)];
  });
}
const muro = (id, escala, escala_textura) => ({ id, tipo: 'Malla3D', nombre: id, hijos: [], props: { malla: 'cubo', escala, escala_textura } });

await prueba('cada muro tiene sus propias UV aunque compartan forma', async () => {
  const es = new Escena3D({}, {});
  const a = muro('a', [24, 11, 1], 2), b = muro('b', [1, 11, 24], 2), c = muro('c', [1.4, 3, 1.4], 2);
  const [ga, gb, gc] = [await es.crear(a), await es.crear(b), await es.crear(c)];
  igual(repeticiones(ga.userData.malla), [[0.5, 5.5], [12, 0.5], [12, 5.5]]);
  igual(repeticiones(gb.userData.malla), [[12, 5.5], [0.5, 12], [0.5, 5.5]]);
  igual(repeticiones(gc.userData.malla), [[0.7, 1.5], [0.7, 0.7], [0.7, 1.5]]);
  igual(geometriaPrimitiva('cubo').attributes.uv.getX(1), 1);
  igual(Object.keys(geometriaPrimitiva('cubo').userData), []);
});

await prueba('al escalar o cambiar el tamaño de textura se recalcula sin reconstruir', async () => {
  const es = new Escena3D({}, {});
  const n = muro('m', [1, 1, 1]);
  const g = await es.crear(n);
  n.props.escala = [0.3, 4, 20];
  await es.actualizarNodo(n, 'escala');
  igual(repeticiones(g.userData.malla), [[10, 2], [0.15, 10], [0.15, 2]]);
  n.props.escala_textura = 1;
  await es.actualizarNodo(n, 'escala_textura');
  igual(repeticiones(g.userData.malla), [[20, 4], [0.3, 20], [0.3, 4]]);
  igual(es.objetos.get('m'), g);
});

await prueba('las mallas del mismo color comparten material y se separan al cambiar una', async () => {
  const es = new Escena3D({}, {});
  const bola = (id, color) => ({ id, tipo: 'Malla3D', nombre: id, hijos: [], props: { malla: 'esfera', color, rugosidad: 0.5, metalico: 0 } });
  const a = bola('a', '#C0392B'), b = bola('b', '#C0392B'), c = bola('c', '#2E86DE');
  for (const n of [a, b, c]) { es.nodos.set(n.id, n); es.objetos.set(n.id, await es.crear(n)); }
  const mat = (id) => es.objetos.get(id).userData.malla.material;
  igual(mat('a') === mat('b'), true);
  igual(mat('a') === mat('c'), false);
  mat('a').userData.lumbre = true;   // como si Lumbre ya lo hubiera preparado
  a.props.color = '#00FF00';
  await es.actualizarNodo(a, 'color');
  igual(mat('a') === mat('b'), false);
  igual('#' + mat('a').color.getHexString(), '#00ff00');
  igual('#' + mat('b').color.getHexString(), '#c0392b');
  igual([mat('a').userData.comun, mat('a').userData.lumbre, mat('a').hasOwnProperty('onBeforeCompile')], [undefined, true, true]);
  // Un material propio (como el clon de un espejo) no se vuelve a copiar.
  const propio = mat('a');
  a.props.color = '#0000FF';
  await es.actualizarNodo(a, 'color');
  igual(mat('a') === propio, true);
  // Al destruir la escena se liberan también los comunes que ya no usa nadie.
  const comun = mat('b');
  let liberado = false;
  comun.addEventListener('dispose', () => { liberado = true; });
  await es.destruir();
  igual([liberado, es.materialesComunes.size], [true, 0]);
});

await prueba('lo recortado por el alfa de su propia textura no usa alphaMap (three.js lo leería del verde)', async () => {
  const THREE = await import('three');
  const { construirMaterial } = await import('../src/motor/materiales.js');
  const cargar = (archivo) => Object.assign(new THREE.Texture(), { name: archivo });
  const grafo = (alfa) => ({ nodos: [{ id: 'salida', tipo: 'salida' }, { id: 'tex', tipo: 'textura', archivo: 't/reja.png' }, { id: 'mascara', tipo: 'textura', archivo: 't/mascara.png' }],
    conexiones: [{ de: 'tex', salida: 'color', a: 'salida', entrada: 'color_base' }, { de: alfa, salida: 'alfa', a: 'salida', entrada: 'opacidad' }] });
  const misma = construirMaterial(THREE, { superficie: 'recortada', grafo: grafo('tex') }, cargar);
  const otra = construirMaterial(THREE, { superficie: 'recortada', grafo: grafo('mascara') }, cargar);
  igual([misma.map?.name, misma.alphaMap, misma.alphaTest], ['t/reja.png', null, 0.5]);
  igual(otra.alphaMap?.name, 't/mascara.png');
});

console.log(`Texturas: ${ok} pruebas correctas, ${mal} fallidas`);
if (mal) process.exitCode = 1;
