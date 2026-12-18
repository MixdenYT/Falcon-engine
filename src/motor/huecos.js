// Huecos: una Malla3D en modo «hueco» resta su forma a las mallas sólidas que toca (puertas,
// ventanas, pasos). La geometría se recorta con CSG (three-bvh-csg) y la colisión se parte en cajas.
import * as THREE from 'three';
import { nucleoRau } from './nucleo-rau.js';

// Formas cerradas que se pueden recortar (el plano y el terreno no tienen interior).
export const RECORTABLES = ['cubo', 'esfera', 'cilindro', 'capsula', 'cono'];
const EPS = 1e-4;

// La librería pesa ~450 KB: solo se carga si la escena tiene huecos.
let csg = null, cargando = null;
export function cargarCSG() {
  if (!cargando) cargando = import('../../node_modules/three-bvh-csg/build/index.module.js').then((m) => {
    const ev = new m.Evaluator();
    ev.useGroups = false;
    ev.attributes = ['position', 'uv', 'normal'];
    csg = { m, ev };
    return csg;
  });
  return cargando;
}
export const csgListo = () => !!csg;

// Una copia preparada (con su BVH) por forma básica, reutilizada en cada recorte.
const preparadas = new WeakMap();
function geometriaPreparada(geo) {
  let g = preparadas.get(geo);
  if (!g) {
    g = geo.clone();
    g.userData = {};
    for (const k of Object.keys(g.attributes)) if (!['position', 'uv', 'normal'].includes(k)) g.deleteAttribute(k);
    preparadas.set(geo, g);
  }
  return g;
}

const _inv = new THREE.Matrix4();
/**
 * Resta los huecos a una geometría, en el espacio local de la malla sólida.
 * base: geometría de la forma; matrizSolido: matrixWorld de la malla sólida;
 * huecos: [{ geo, matriz }] con la geometría y la matrixWorld de cada hueco.
 */
export function recortar(base, matrizSolido, huecos) {
  const { m, ev } = csg;
  _inv.copy(matrizSolido).invert();
  let a = new m.Brush(geometriaPreparada(base));
  a.updateMatrixWorld();
  for (const h of huecos) {
    const b = new m.Brush(geometriaPreparada(h.geo));
    b.matrixAutoUpdate = false;
    b.matrix.multiplyMatrices(_inv, h.matriz);
    b.updateMatrixWorld(true);
    a = ev.evaluate(a, b, m.SUBTRACTION);
  }
  const r = a.geometry;
  for (const k of Object.keys(r.attributes)) if (!['position', 'uv', 'normal'].includes(k)) r.deleteAttribute(k);
  r.computeBoundingBox();
  r.computeBoundingSphere();
  return r;
}

// El recorte de colisiones se comparte con el editor. Three.js recibe
// solamente las cajas finales para construir la escena y los objetos físicos.
const { recorte } = await nucleoRau();

export function solapan(a, b, eps = EPS) {
  return !!recorte.solapan(a.min.x, a.min.y, a.min.z, a.max.x, a.max.y, a.max.z,
    b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, eps);
}

export function restarCajas(caja, huecos) {
  recorte.iniciar(caja.min.x, caja.min.y, caja.min.z, caja.max.x, caja.max.y, caja.max.z);
  for (const h of huecos) recorte.descontar(h.min.x, h.min.y, h.min.z, h.max.x, h.max.y, h.max.z);
  const c = recorte.coordenada;
  return Array.from({ length: recorte.cantidad() }, (_, i) => new THREE.Box3(
    new THREE.Vector3(c(i, 0), c(i, 1), c(i, 2)), new THREE.Vector3(c(i, 3), c(i, 4), c(i, 5))));
}
