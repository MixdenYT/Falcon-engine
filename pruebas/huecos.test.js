// Pruebas de los huecos: recorte de mallas (CSG) y colisión partida en cajas.
import * as THREE from 'three';
import { Escena3D } from '../src/motor/escena3d.js';
import { restarCajas } from '../src/motor/huecos.js';

let ok = 0, mal = 0;
async function prueba(nombre, fn) {
  try { await fn(); ok++; } catch (e) { mal++; console.log('✗', nombre, '\n   ', e.message); }
}
function igual(a, b) { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`esperaba ${JSON.stringify(b)}\n    obtuve   ${JSON.stringify(a)}`); }
function cierto(v, msg) { if (!v) throw new Error(msg); }

const caja = (a, b) => new THREE.Box3(new THREE.Vector3(...a), new THREE.Vector3(...b));
const lista = (cajas) => cajas.map(c => [...c.min.toArray(), ...c.max.toArray()].map(v => +v.toFixed(3))).sort((x, y) => { for (let i = 0; i < 6; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; });
const nodo = (id, props, extra = {}) => ({ id, tipo: 'Malla3D', nombre: id, hijos: [], props: { malla: 'cubo', posicion: [0, 0, 0], rotacion: [0, 0, 0], escala: [1, 1, 1], ...props }, ...extra });

// Un rayo que atraviesa el muro por el punto (x, y): ¿choca con la malla?
function choca(malla, x, y) {
  const r = new THREE.Raycaster(new THREE.Vector3(x, y, 5), new THREE.Vector3(0, 0, -1));
  return r.intersectObject(malla, false).length > 0;
}

await prueba('muro con puerta: la caja de colisión se parte en tres trozos', () => {
  // Muro de 10 × 4 × 0,4 y puerta de 1,2 × 2,2 en el centro que lo atraviesa.
  const trozos = restarCajas(caja([-5, 0, -0.2], [5, 4, 0.2]), [caja([-0.6, 0, -0.5], [0.6, 2.2, 0.5])]);
  igual(lista(trozos), [[-5, 0, -0.2, -0.6, 4, 0.2], [-0.6, 2.2, -0.2, 0.6, 4, 0.2], [0.6, 0, -0.2, 5, 4, 0.2]]);
});

await prueba('un hueco que no toca la caja la deja igual', () => {
  igual(lista(restarCajas(caja([0, 0, 0], [1, 1, 1]), [caja([2, 2, 2], [3, 3, 3])])), [[0, 0, 0, 1, 1, 1]]);
});

await prueba('el hueco recorta la malla del muro y se rehace al moverlo', async () => {
  const es = new Escena3D({}, {});
  es.aplicarEntorno = () => {};   // sin document en Node
  const raiz = { id: 'raiz', tipo: 'Nodo3D', nombre: 'raiz', hijos: [], props: {} };
  const muro = nodo('muro', { posicion: [0, 2, 0], escala: [10, 4, 0.4] });
  const puerta = nodo('puerta', { modo: 'hueco', posicion: [0, 1.1, 0], escala: [1.2, 2.2, 1] });
  raiz.hijos.push(muro, puerta);
  await es.construir(raiz);
  const m = es.objetos.get('muro').userData.malla;
  cierto(!choca(m, 0, 1), 'el rayo debería pasar por la puerta');
  cierto(choca(m, 3, 1), 'el rayo debería chocar con el muro junto a la puerta');
  cierto(choca(m, 0, 3), 'el rayo debería chocar con el dintel');
  cierto(!es.objetos.get('puerta').userData.malla.visible, 'el hueco no se dibuja en el juego');
  // Se mueve la puerta a la derecha: el recorte la sigue.
  puerta.props.posicion = [3, 1.1, 0];
  es.actualizarNodo(puerta, 'posicion');
  cierto(es.revisarHuecos(), 'debería rehacer el recorte');
  cierto(choca(m, 0, 1) && !choca(m, 3, 1), 'el hueco debería estar ahora en x = 3');
  cierto(!es.revisarHuecos(), 'sin cambios no se rehace nada');
  // Oculto deja de recortar.
  puerta.visible = false;
  es.revisarHuecos();
  cierto(choca(m, 3, 1), 'un hueco oculto no recorta');
});

await prueba('un hueco solo recorta las mallas de su capa y, en el juego, solo lo que ya tocaba al empezar', async () => {
  // Un muro con su puerta (capa 1), una silla en el vano (capa 2) y un coche que empieza lejos y luego se mete en el vano.
  const montar = async (op) => {
    const es = new Escena3D({}, op);
    es.aplicarEntorno = () => {};
    const raiz = { id: 'raiz', tipo: 'Nodo3D', nombre: 'raiz', hijos: [], props: {} };
    const muro = nodo('muro', { posicion: [0, 2, 0], escala: [10, 4, 0.4] });
    const puerta = nodo('puerta', { modo: 'hueco', posicion: [0, 1.1, 0], escala: [1.2, 2.2, 1] });
    const silla = nodo('silla', { posicion: [0, 0.5, 0], escala: [0.5, 1, 0.5], capa_hueco: 2 });
    const coche = nodo('coche', { posicion: [8, 3, 3], escala: [0.8, 0.6, 0.8] });
    raiz.hijos.push(muro, puerta, silla, coche);
    await es.construir(raiz);
    const malla = (id) => es.objetos.get(id).userData.malla;
    return { es, coche, malla };
  };
  const juego = await montar({});
  cierto(!choca(juego.malla('muro'), 0.4, 1.8), 'la puerta abre el muro');
  cierto(choca(juego.malla('silla'), 0, 0.5), 'la silla, en otra capa, sigue entera dentro del hueco');
  igual(juego.malla('muro').userData.huecosNodos.map(n => n.id), ['puerta']);
  igual(juego.malla('silla').userData.huecosNodos.map(n => n.id), []);
  // El coche entra en el vano después de empezar: no se rompe (ni se le dice al trazado que lo recorte).
  juego.coche.props.posicion = [0.3, 1.7, 0];
  juego.es.actualizarNodo(juego.coche, 'posicion');
  juego.es.revisarHuecos();
  // (En el juego, revisar los huecos solo pone al día las mallas que alguno recorta: el resto, quien las dibuja.)
  juego.es.scene.updateMatrixWorld();
  cierto(choca(juego.malla('coche'), 0.3, 1.7), 'lo que entra después en un hueco no se recorta');
  // Y un hueco que se mueve en el juego sigue recortando al muro donde esté (y sin tocar al coche).
  const puerta = juego.es.nodos.get('puerta');
  puerta.props.posicion = [3, 1.1, 0];
  juego.es.actualizarNodo(puerta, 'posicion');
  juego.es.revisarHuecos();
  juego.es.scene.updateMatrixWorld();
  cierto(choca(juego.malla('muro'), 0.4, 1.8) && !choca(juego.malla('muro'), 3, 1.8), 'la puerta, al moverse, cierra donde estaba y abre donde está');
  puerta.props.posicion = [0, 1.1, 0];
  juego.es.actualizarNodo(puerta, 'posicion');
  juego.es.revisarHuecos();
  juego.es.scene.updateMatrixWorld();
  cierto(!choca(juego.malla('muro'), 0.4, 1.8), 'y al volver, vuelve a abrir');
  igual(juego.malla('coche').userData.huecosNodos.map(n => n.id), []);
  // En el editor el hueco recorta lo que toque en cada momento (de su capa), para verlo al colocarlo.
  const editor = await montar({ editor: true });
  editor.coche.props.posicion = [0.3, 1.7, 0];
  editor.es.actualizarNodo(editor.coche, 'posicion');
  editor.es.revisarHuecos();
  cierto(!choca(editor.malla('coche'), 0.3, 1.7), 'en el editor sí recorta lo que se le acerca');
  cierto(choca(editor.malla('silla'), 0, 0.5), 'pero no lo de otra capa');
});

console.log(`Huecos: ${ok} pruebas correctas, ${mal} fallidas`);
if (mal) process.exitCode = 1;
