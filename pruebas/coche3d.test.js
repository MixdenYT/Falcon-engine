// Los coches del juego (nodos Coche3D): la física de Rau (src/motor/rau/vehiculo3d.rau, que tiene sus propias
// pruebas en pruebas/rau/prueba_vehiculo3d.rau) conectada a los nodos por src/motor/vehiculos3d.js, sobre las dos
// escenas de la plantilla «Circuito y túnel de viento» y con sus scripts de verdad.
import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { Mundo, NodoVivo } from '../src/motor/mundo.js';
import { Mundo3D } from '../src/motor/mundo3d.js';
import { aplicarTransformacion } from '../src/motor/escena3d.js';
import { nucleoRau } from '../src/motor/nucleo-rau.js';
import { plantillaCircuito, OVALO, COCHES, BOXES } from '../src/motor/circuito.js';
import './dom.js';

// Lo que el juego guarda entre partidas (aquí, el coche elegido en los boxes).
const guardado = new Map();
globalThis.localStorage = { getItem: (k) => guardado.has(k) ? guardado.get(k) : null, setItem: (k, v) => { guardado.set(k, String(v)); } };
const nucleo = await nucleoRau();
const plantilla = await plantillaCircuito('Circuito');

/** El mundo de una escena de la plantilla, con un objeto de three.js por nodo (un cubo por cada Malla3D) y sin dibujar. */
async function mundo(escena, preparar = () => {}) {
  const m = new Mundo({ proyecto: { datos: plantilla.datos }, lienzo: {} });
  const raiz = structuredClone(plantilla.archivos[escena].raiz);
  preparar(raiz);
  m.raiz = new NodoVivo(m, raiz, null); m.indiceSucio = true;
  m.textos = new Map(Object.entries(plantilla.archivos).filter(([ruta]) => ruta.endsWith('.rau')));
  m.audio = { sonar() {} }; m.nucleo = nucleo; m.d3 = new Mundo3D(m);
  for (const n of m.todos()) {
    const g = new THREE.Group();
    if (Array.isArray(n.props.posicion) && n.props.posicion.length === 3) aplicarTransformacion(g, n.props);
    if (n.tipo === 'Malla3D') { g.userData.malla = new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()); g.add(g.userData.malla); }
    m.d3.escena.objetos.set(n.id, g); m.d3.escena.nodos.set(n.id, n);
    (n.padre ? m.d3.obj(n.padre) : m.d3.escena.scene).add(g);
  }
  await m.compilarRau(); m.iniciarScripts(m.raiz);
  return m;
}
/** `segundos` de juego: los scripts y la física, a 60 fotogramas por segundo. `antes` se llama en cada fotograma. */
function jugar(m, segundos, antes = () => {}) {
  for (let i = 0; i < Math.round(segundos * 60); i++) {
    antes();
    m.tiempo += 1 / 60;
    for (const n of m.todos()) m.emitirNodo(n, 'se_actualiza', [1 / 60]);
    m.d3.fisica(1 / 60);
  }
}
// A cuántos metros del borde de dentro de la recta de meta está el coche.
const enRecta = (c) => c.props.posicion[0] - OVALO.radio;

test('Coche3D en el circuito: se apoya en el peralte, acelera, el aire lo frena con v² y los scripts leen sus mandos', async () => {
  const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Stock');
  jugar(m, 3);
  assert.deepEqual(m.errores, []);
  // Parado en la recta peraltada: sobre sus cuatro ruedas, tumbado como la pista y sin resbalar hacia dentro.
  const peso = c.aguilaObtener('peso_delante') + c.aguilaObtener('peso_detras');
  assert.ok(Math.abs(peso - 1400 * 9.81 * Math.cos(OVALO.peralteRecta * Math.PI / 180)) < 150, 'las ruedas cargan el peso: ' + peso);
  assert.ok(Math.abs(c.props.rotacion[2] - OVALO.peralteRecta) < 2, 'tumbado como la pista: ' + c.props.rotacion[2]);
  const quieto = c.props.posicion.slice();
  jugar(m, 3);
  assert.ok(Math.hypot(c.props.posicion[0] - quieto[0], c.props.posicion[2] - quieto[2]) < 0.01, 'no resbala por el peralte');
  assert.ok(Math.abs(c.aguilaObtener('velocidad_kmh')) < 0.05, 'parado');
  // A fondo, corrigiendo con el volante para no bajar por el peralte (como hace el teclado: controles «coche»).
  const rueda = c.hijo('RuedaTI'), vuelta = rueda.props.rotacion[0];
  jugar(m, 6, () => { c.aguilaAsignar('acelerador', 1); c.aguilaAsignar('volante', (4.5 - enRecta(c)) * 0.03 + c.props.rotacion[1] * 0.03); });
  const kmh = c.aguilaObtener('velocidad_kmh'), v = kmh / 3.6;
  assert.ok(kmh > 95 && kmh < 140, 'en 6 s va a ' + kmh + ' km/h');
  assert.ok(c.props.posicion[2] < quieto[2] - 80 && Math.abs(enRecta(c) - 4.5) < 2, 'avanza por la recta, hacia −z');
  assert.ok(c.aguilaObtener('marcha') >= 2 && c.aguilaObtener('rpm') > 2000);
  // El aire, con los números del coche de la plantilla: ½ · 1,225 · Cx · área · v² (y lo mismo con Cz para la carga).
  const p = c.props, empuje = 0.5 * 1.225 * p.area_frontal * v * v;
  assert.ok(Math.abs(c.aguilaObtener('resistencia_aire') - empuje * p.cx) < 0.02 * empuje * p.cx, 'resistencia: ' + c.aguilaObtener('resistencia_aire'));
  assert.ok(Math.abs(c.aguilaObtener('carga_aerodinamica') - empuje * (p.cz_delante + p.cz_detras)) < 0.02 * empuje, 'carga: ' + c.aguilaObtener('carga_aerodinamica'));
  // Las ruedas son nodos que el motor mueve: giran y cuelgan de su muelle.
  assert.notEqual(rueda.props.rotacion[0], vuelta);
  assert.ok(Math.abs(rueda.props.posicion[1] + 0.12) < 0.08, 'la rueda cuelga de su muelle: ' + rueda.props.posicion[1]);
  // Lo que marca el coche solo se lee; el salpicadero (un script de Rau) lo enseña.
  assert.equal(c.aguilaAsignar('rpm', 1), false);
  // (El script va antes que la física en cada fotograma: enseña la velocidad del fotograma anterior.)
  assert.ok(Math.abs(parseInt(m.buscarPorNombre('Velocidad').props.texto) - kmh) < 2 && / km\/h$/.test(m.buscarPorNombre('Velocidad').props.texto), m.buscarPorNombre('Velocidad').props.texto);
  assert.deepEqual(m.errores, []);
  assert.ok(m.nucleo, 'la física siguió en el núcleo de Rau');
});

test('Coche3D contra el muro: choca, pierde velocidad y no lo atraviesa', async () => {
  const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Stock');
  jugar(m, 4, () => { c.aguilaAsignar('acelerador', 1); c.aguilaAsignar('volante', (4.5 - enRecta(c)) * 0.03 + c.props.rotacion[1] * 0.03); });
  const antes = c.aguilaObtener('velocidad_kmh');
  let fuera = 0, minima = antes;
  jugar(m, 4, () => { c.aguilaAsignar('volante', 0.25); fuera = Math.max(fuera, enRecta(c)); minima = Math.min(minima, c.aguilaObtener('velocidad_kmh')); });
  assert.ok(antes > 70, 'llega al muro a ' + antes + ' km/h');
  assert.ok(fuera > 11.5 && fuera < OVALO.ancho, 'el muro lo para a ' + fuera + ' m del borde de dentro');
  assert.ok(minima < antes - 20, 'el golpe le quita velocidad: de ' + antes + ' a ' + minima);
  assert.deepEqual(m.errores, []);
});

test('Túnel de viento: con el doble de viento, cuatro veces más resistencia y carga; el panel da los coeficientes y el humo rodea el coche', async () => {
  const m = await mundo('escenas/tunel.fscn'), c = m.buscarPorNombre('Stock'), panel = m.buscarPorNombre('Panel');
  const medir = (kmh) => { panel.aguilaAsignar('viento_kmh', kmh); jugar(m, 2); return { resistencia: c.aguilaObtener('resistencia_aire'), carga: c.aguilaObtener('carga_aerodinamica'), detras: c.aguilaObtener('peso_detras') }; };
  const calma = medir(0), a150 = medir(150), a300 = medir(300), p = c.props;
  assert.deepEqual(m.errores, []);
  assert.equal(calma.resistencia, 0);
  const empuje = 0.5 * 1.225 * p.area_frontal * (150 / 3.6) ** 2;
  assert.ok(Math.abs(a150.resistencia - empuje * p.cx) < 1, 'resistencia a 150 km/h: ' + a150.resistencia);
  assert.ok(Math.abs(a300.resistencia / a150.resistencia - 4) < 0.01 && Math.abs(a300.carga / a150.carga - 4) < 0.01, 'crecen con v²');
  // La carga llega al suelo por la suspensión: el eje de detrás aprieta más (su parte de la carga del aire).
  assert.ok(Math.abs(a300.detras - calma.detras - 4 * empuje * p.cz_detras) < 0.05 * a300.detras, 'el eje de detrás carga ' + (a300.detras - calma.detras) + ' N más');
  assert.ok(Math.hypot(c.props.posicion[0], c.props.posicion[2]) < 0.001, 'sujeto a la balanza no se mueve');
  assert.match(m.buscarPorNombre('Viento').props.texto, /^Viento: 300 km\/h/);
  assert.match(m.buscarPorNombre('Resistencia').props.texto, new RegExp(`^Resistencia: ${Math.round(a300.resistencia)} N · Cx ${p.cx}$`));
  assert.match(m.buscarPorNombre('Carga').props.texto, new RegExp(`· Cz ${p.cz_delante + p.cz_detras} `));
  // El humo: todos los trazos siguen en el túnel, por encima del suelo y fuera del elipsoide que hace de coche.
  jugar(m, 5);
  const humo = m.buscarPorNombre('Humo'), s = humo.scripts[0];
  for (const b of humo.hijos) {
    const [x, y, z] = b.props.posicion;
    assert.ok(y > 0 && Math.abs(z) <= 13.01 && Math.abs(x) < 4, `${b.nombre} en el túnel: ${x}, ${y}, ${z}`);
    assert.ok((x / s.obtener('medio_ancho')) ** 2 + (y / s.obtener('alto')) ** 2 + (z / s.obtener('medio_largo')) ** 2 > 0.98, b.nombre + ' fuera del coche');
  }
  // Los hilos del centro pasan por encima del techo y el aire se acelera ahí (trazos rojos).
  const encima = humo.hijos.filter(b => Math.abs(b.props.posicion[2]) < 0.5 && b.props.posicion[0] === 0);
  assert.ok(encima.length >= 3 && encima.every(b => b.props.posicion[1] > 1.45), 'por encima del coche: ' + encima.map(b => b.props.posicion[1]));
  assert.ok(encima.some(b => /^#f/i.test(b.props.color) && b.props.color.toLowerCase() !== '#f4f6f8'), 'el aire acelerado se pinta de rojo');
  assert.deepEqual(m.errores, []);
});

test('El coche se dibuja entre dos pasos de la física: avanza lo mismo en cada fotograma, vaya la pantalla a 60, 144 o 240', async () => {
  for (const fps of [60, 144, 240]) {
    const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Stock'), dt = 1 / fps;
    const avances = [];
    let antes = null;
    for (let i = 0; i < 5 * fps; i++) {
      c.aguilaAsignar('acelerador', 1); c.aguilaAsignar('volante', (4.5 - enRecta(c)) * 0.03 + c.props.rotacion[1] * 0.03);
      m.tiempo += dt;
      m.d3.fisica(dt);
      const p = c.props.posicion.slice(), v = c.aguilaObtener('velocidad_kmh') / 3.6;
      if (antes && v > 20) avances.push(Math.hypot(p[0] - antes[0], p[2] - antes[2]) / (v * dt));
      antes = p;
    }
    // La física da 120 pasos por segundo: sin dibujar entre pasos, a 240 el coche avanzaría el doble un fotograma y
    // nada el siguiente (0 y 2 veces lo esperado).
    assert.ok(Math.min(...avances) > 0.9 && Math.max(...avances) < 1.1, `a ${fps}: de ${Math.min(...avances)} a ${Math.max(...avances)} veces lo esperado`);
  }
});

test('La cámara del coche: va detrás, gira a su alrededor con el ratón, vuelve sola y se acerca si una pared la tapa', async () => {
  const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Stock'), cc = m.d3.camaraCoche, nodoCam = m.buscarPorNombre('Camara');
  assert.equal(cc.buscar(m.todos()), c, 'el coche que se conduce lleva la cámara');
  const quieto = { x: 0, y: 0, rueda: 0 };
  const fotograma = (raton = quieto, antes = () => {}) => { antes(); m.tiempo += 1 / 60; m.d3.fisica(1 / 60); return cc.actualizar(c, nodoCam, 1 / 60, { ...raton }); };
  let cam;
  for (let i = 0; i < 60; i++) cam = fotograma();
  // Detrás (el coche mira hacia −z), a su distancia y por encima.
  const de = () => [cam.position.x - c.props.posicion[0], cam.position.y - c.props.posicion[1], cam.position.z - c.props.posicion[2]];
  let [dx, dy, dz] = de();
  assert.ok(Math.abs(dx) < 0.3 && dz > 6.5 && dz < 8 && dy > 1.5 && dy < 4, `detrás del coche: ${dx}, ${dy}, ${dz}`);
  assert.equal(cam.fov, 68, 'con el campo de visión de la Camara3D de la escena');
  // El ratón la lleva alrededor del coche; hacia abajo del todo, lo mira desde arriba.
  for (let i = 0; i < 20; i++) cam = fotograma({ x: -32, y: 0, rueda: 0 });
  [dx, dy, dz] = de();
  assert.ok(Math.abs(cc.giro - 20 * 32 * 0.0024) < 0.001 && dx > 6 && Math.abs(dz) < 1.5, `a su derecha: giro ${cc.giro}, ${dx}, ${dz}`);
  for (let i = 0; i < 40; i++) cam = fotograma({ x: 0, y: 40, rueda: 0 });
  [dx, dy, dz] = de();
  assert.ok(cc.elevacion > 1.4 && dy > 6.5 && Math.hypot(dx, dz) < 1.5, `desde arriba: ${dx}, ${dy}, ${dz}`);
  // Parado se queda donde la deja el jugador; corriendo y sin tocarla, vuelve detrás.
  for (let i = 0; i < 240; i++) cam = fotograma();
  assert.ok(cc.elevacion > 1.4, 'parado, no se mueve sola');
  for (let i = 0; i < 420; i++) cam = fotograma(quieto, () => { c.aguilaAsignar('acelerador', 1); c.aguilaAsignar('volante', (4.5 - enRecta(c)) * 0.03 + c.props.rotacion[1] * 0.03); });
  [dx, dy, dz] = de();
  assert.ok(Math.abs(cc.giro) < 0.05 && cc.elevacion < 0.3 && dz > 6.5, `corriendo vuelve detrás: giro ${cc.giro}, elevación ${cc.elevacion}`);
  // No se queda atrás ni tiembla: a 120 km/h sigue a su distancia.
  assert.ok(Math.abs(Math.hypot(dx, dy, dz) - 7.5) < 0.3, 'a su distancia: ' + Math.hypot(dx, dy, dz));
  assert.deepEqual(m.errores, []);
});

test('La cámara del coche no se queda detrás de una pared ni bajo el suelo, y en el túnel manda la de la escena', async () => {
  const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Stock'), cc = m.d3.camaraCoche, nodoCam = m.buscarPorNombre('Camara');
  const quieto = { x: 0, y: 0, rueda: 0 };
  const fotograma = (raton = quieto) => { m.tiempo += 1 / 60; m.d3.fisica(1 / 60); return cc.actualizar(c, nodoCam, 1 / 60, { ...raton }); };
  let cam;
  for (let i = 0; i < 30; i++) cam = fotograma();
  // Lejos (la rueda la aleja al doble), a ras del coche y hacia el muro de fuera, que está a unos 9 m: se queda delante
  // de él. (Más alta pasa por encima del muro, que mide un metro: desde ahí no tapa nada.)
  for (let i = 0; i < 6; i++) cam = fotograma({ x: 0, y: 0, rueda: 1 });
  cc.giro = Math.PI / 2; cc.elevacion = 0.02;
  for (let i = 0; i < 30; i++) cam = fotograma();
  const muro = OVALO.radio + OVALO.ancho * Math.cos(OVALO.peralteRecta * Math.PI / 180);
  assert.ok(cc.zoom > 1.9 && cc.distancia < 10.5 && cc.distancia > 7, `se acerca ante el muro: a ${cc.distancia} m`);
  assert.ok(cam.position.x < muro, `y queda por dentro del muro: x ${cam.position.x} (el muro, en ${muro})`);
  // Hacia el otro lado no hay nada: se aleja otra vez, poco a poco.
  cc.giro = -Math.PI / 2; cc.elevacion = 0.23;
  cam = fotograma();
  const alGirar = cc.distancia;
  for (let i = 0; i < 180; i++) cam = fotograma();
  assert.ok(alGirar < 11 && cc.distancia > 14, `se aleja poco a poco: de ${alGirar} a ${cc.distancia}`);
  // Lo más baja que puede ir (el ratón no la deja bajar más) y lo más lejos: sigue por encima del asfalto, que está
  // 0,45 m por debajo del centro del coche.
  cc.giro = 0; cc.elevacion = -1;
  for (let i = 0; i < 30; i++) cam = fotograma();
  assert.ok(cc.elevacion >= -0.08 && cam.position.y > c.props.posicion[1] - 0.45 + 0.1, `no baja de la pista: y ${cam.position.y}, elevación ${cc.elevacion}`);
  // En el túnel de viento el coche no se conduce: no lleva cámara.
  const t = await mundo('escenas/tunel.fscn');
  assert.equal(t.d3.camaraCoche.buscar(t.todos()), null);
  // Y un coche con «Cámara: la de la escena» tampoco.
  c.props.camara = 'ninguna';
  assert.equal(cc.buscar(m.todos()), null);
});

test('Boxes: tres coches distintos; dentro de los boxes y parado, 1, 2 y 3 pasan los mandos, la cámara y el motor de uno a otro', async () => {
  guardado.clear();
  // El coche de la salida, dentro de la explanada de boxes (lejos de las plazas).
  const m = await mundo('escenas/circuito.fscn', (raiz) => { Object.assign(raiz.hijos.find(h => h.nombre === 'Stock').props, { posicion: [BOXES.plaza + 8, 0.6, 40], rotacion: [0, 0, 0] }); });
  const [stock, turismo, gt] = COCHES.map(c => m.buscarPorNombre(c.nombre)), texto = (n) => m.buscarPorNombre(n).props.texto;
  const pulsar = (accion) => { for (const n of m.todos()) m.emitirNodo(n, 'se_pulsa', [accion]); };
  const conducido = () => [stock, turismo, gt].filter(c => c.props.controles === 'coche');
  assert.deepEqual([stock, turismo, gt].map(c => c.props.motor), ['v8', 'l4', 'v12'], 'cada coche, con su motor');
  assert.equal(new Set(COCHES.map(c => JSON.stringify([c.props.masa, c.props.par_motor, c.props.cx]))).size, 3, 'y con sus números');
  jugar(m, 2);
  assert.deepEqual(m.errores, []);
  assert.deepEqual(conducido(), [stock]);
  assert.equal(texto('Modelo'), 'Stock V8');
  assert.match(texto('Aviso'), /^Boxes · 1 Stock V8 · 2 Turismo 2.0 · 3 GT V12$/);
  // Los que esperan no se mueven de su plaza.
  assert.ok(Math.hypot(gt.props.posicion[0] - BOXES.plaza, gt.props.posicion[2] - BOXES.plazas[2]) < 0.05 && Math.abs(gt.aguilaObtener('velocidad_kmh')) < 0.1, 'el GT espera en su plaza: ' + gt.props.posicion);
  pulsar('coche_3');
  assert.deepEqual(conducido(), [gt]);
  assert.equal(stock.aguilaObtener('freno_mano'), 1, 'el que se deja queda con el freno de mano');
  assert.equal(m.d3.camaraCoche.buscar(m.todos()), gt, 'la cámara pasa al coche que se conduce');
  assert.equal(m.d3.sonidoMotor.buscar(m.todos()), gt, 'y el motor que suena es el suyo');
  assert.equal(texto('Modelo'), 'GT V12');
  assert.equal(JSON.parse(guardado.get([...guardado.keys()].find(k => k.endsWith('coche_elegido')))), 2, 'el coche elegido se recuerda');
  // En marcha no se cambia de coche, y fuera de los boxes tampoco.
  jugar(m, 2, () => gt.aguilaAsignar('acelerador', 1));
  assert.ok(gt.aguilaObtener('velocidad_kmh') > 30 && gt.props.posicion[0] > BOXES.plaza + 10, 'el GT sale de su plaza: ' + gt.props.posicion);
  if (gt.props.posicion[0] < OVALO.radio) assert.match(texto('Aviso'), /para el coche/);
  pulsar('coche_1');
  assert.deepEqual(conducido(), [gt]);
  jugar(m, 4, () => { gt.aguilaAsignar('acelerador', 0); gt.aguilaAsignar('freno', 1); });
  assert.ok(gt.props.posicion[0] > OVALO.radio && Math.abs(gt.aguilaObtener('velocidad_kmh')) < 1, 'parado en la pista: ' + gt.props.posicion);
  assert.equal(texto('Aviso'), '');
  pulsar('coche_1');
  assert.deepEqual(conducido(), [gt], 'fuera de los boxes no se cambia');
  assert.deepEqual(m.errores, []);

  // Al volver a empezar, el elegido sale de la línea de meta (donde la escena tiene al primero) y el primero, de su plaza.
  const otra = await mundo('escenas/circuito.fscn'), salida = plantilla.archivos['escenas/circuito.fscn'].raiz.hijos.find(h => h.nombre === 'Stock').props.posicion;
  jugar(otra, 2);
  const gt2 = otra.buscarPorNombre('GT'), stock2 = otra.buscarPorNombre('Stock');
  assert.equal(gt2.props.controles, 'coche');
  assert.ok(Math.hypot(gt2.props.posicion[0] - salida[0], gt2.props.posicion[2] - salida[2]) < 0.3 && Math.abs(gt2.props.rotacion[2] - OVALO.peralteRecta) < 2, 'el GT, en la salida: ' + gt2.props.posicion);
  assert.ok(Math.hypot(stock2.props.posicion[0] - BOXES.plaza, stock2.props.posicion[2] - BOXES.plazas[0]) < 0.3 && Math.abs(stock2.aguilaObtener('velocidad_kmh')) < 0.5, 'el primero, en su plaza: ' + stock2.props.posicion);
  assert.deepEqual(otra.errores, []);

  // Y es el que está en la balanza del túnel, que mide sus coeficientes; con 1 se vuelve al primero.
  const t = await mundo('escenas/tunel.fscn'), gt3 = t.buscarPorNombre('GT');
  t.buscarPorNombre('Panel').aguilaAsignar('viento_kmh', 200);
  jugar(t, 3);
  assert.deepEqual(t.errores, []);
  assert.ok(gt3.props.sujeto && !t.buscarPorNombre('Stock').props.sujeto && Math.hypot(gt3.props.posicion[0], gt3.props.posicion[2]) < 0.001, 'el GT, en la balanza: ' + gt3.props.posicion);
  assert.match(t.buscarPorNombre('Resistencia').props.texto, new RegExp(`· Cx ${COCHES[2].props.cx}$`));
  assert.match(t.buscarPorNombre('Modelo').props.texto, /^GT V12/);
  assert.ok(Math.abs(t.buscarPorNombre('Stock').aguilaObtener('resistencia_aire')) < 1e-6, 'a los que esperan no les da el viento');
  assert.ok(t.buscarPorNombre('Humo').hijos.some(b => b.props.posicion[2] !== -13), 'el humo sigue al viento del coche de la balanza');
  let reinicios = 0;
  t.reiniciarNivel = () => { reinicios++; };
  for (const n of t.todos()) t.emitirNodo(n, 'se_pulsa', ['coche_1']);
  assert.equal(JSON.parse(guardado.get([...guardado.keys()].find(k => k.endsWith('coche_elegido')))), 0);
  guardado.clear();
});

test('La grada es un solo modelo (hecho en Blender) con su público dentro: personajes 2D recortados por su textura', async () => {
  const escena = plantilla.archivos['escenas/circuito.fscn'].raiz, grada = escena.hijos.filter(h => /grada|publico/i.test(h.nombre));
  assert.equal(grada.length, 1, 'un solo nodo');
  assert.deepEqual([grada[0].tipo, grada[0].props.malla, grada[0].hijos.length], ['Malla3D', 'modelos/grada.glb', 0]);
  assert.ok(!Object.keys(plantilla.archivos).some(r => /publico/.test(r)), 'sin script, material ni textura aparte');
  // El .glb: su material «Publico» recorta por la transparencia de su textura (que va dentro) y no da sombra.
  const glb = plantilla.archivos['modelos/grada.glb'], v = new DataView(glb.buffer, glb.byteOffset, glb.byteLength);
  assert.deepEqual([v.getUint32(0, true), v.getUint32(4, true), v.getUint32(8, true)], [0x46546c67, 2, glb.length], 'un .glb entero');
  const j = JSON.parse(new TextDecoder().decode(glb.subarray(20, 20 + v.getUint32(12, true))));
  const publico = j.materials.find(m => m.name === 'Publico');
  assert.deepEqual([publico.alphaMode, publico.alphaCutoff, !!publico.doubleSided], ['MASK', 0.5, false]);
  assert.ok(publico.pbrMetallicRoughness.baseColorTexture && j.images.length === 1 && j.images[0].bufferView >= 0, 'con su textura dentro');
  assert.equal(j.nodes.find(n => n.name === 'Publico').extras.sombras, false);
  // Mide lo que la plantilla espera: de x = 0 (el borde de delante) hacia atrás, sobre el suelo y a lo largo de la recta.
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  let triangulos = 0;
  for (const m of j.meshes) for (const pr of m.primitives) {
    const a = j.accessors[pr.attributes.POSITION];
    a.min.forEach((x, k) => { min[k] = Math.min(min[k], x); }); a.max.forEach((x, k) => { max[k] = Math.max(max[k], x); });
    triangulos += j.accessors[pr.indices].count / 3;
  }
  assert.ok(min[0] > -0.5 && max[0] > 9 && max[0] < 12 && Math.abs(min[1]) < 0.01 && max[1] > 10 && min[2] < -80 && max[2] > 80, `medidas: ${min} · ${max}`);
  assert.ok(triangulos > 1000 && triangulos < 20000, 'triángulos: ' + triangulos);
  // Y la escena sigue funcionando con ella (es un obstáculo más, detrás del muro).
  const m = await mundo('escenas/circuito.fscn');
  jugar(m, 2);
  assert.deepEqual(m.errores, []);
});
