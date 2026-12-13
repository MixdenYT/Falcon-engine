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
import { plantillaCircuito, OVALO } from '../src/motor/circuito.js';
import './dom.js';

const nucleo = await nucleoRau();
const plantilla = await plantillaCircuito('Circuito');

/** El mundo de una escena de la plantilla, con un objeto de three.js por nodo (un cubo por cada Malla3D) y sin dibujar. */
async function mundo(escena) {
  const m = new Mundo({ proyecto: { datos: plantilla.datos }, lienzo: {} });
  m.raiz = new NodoVivo(m, plantilla.archivos[escena].raiz, null); m.indiceSucio = true;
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
  const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Coche');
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
  const m = await mundo('escenas/circuito.fscn'), c = m.buscarPorNombre('Coche');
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
  const m = await mundo('escenas/tunel.fscn'), c = m.buscarPorNombre('Coche'), panel = m.buscarPorNombre('Panel');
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
