// Falcon RTX: lo que el juego le manda al visor nativo (src/motor/rtx.js) y la API de Rau que lo gobierna.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mensajeRTX, MODOS_ESCALADO, CALIDADES_ESCALADO } from '../src/motor/rtx.js';
import { API_MOTOR } from '../src/rau/api-motor.js';

const objeto = (x, extra = {}) => ({ position: { x, y: 0, z: 0 }, quaternion: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 }, visible: true, userData: {}, ...extra });
const malla = (color, emissive) => { const o = objeto(0); o.isMesh = true; o.material = { color, emissive, emissiveIntensity: 2, roughness: 0.5, metalness: 0 }; o.traverse = (f) => f(o); return o; };

test('mensajeRTX manda solo lo que cambia', () => {
  // En el juego los nodos tienen un número; el visor los conoce por el identificador del archivo (idOrigen).
  const nodos = new Map([[1, { idOrigen: 'a', tipo: 'Malla3D', props: { sombras: true } }], [2, { idOrigen: 'l', tipo: 'Luz3D', props: { intensidad: 3 } }]]);
  const a = malla({ r: 1, g: 0.5, b: 0 }, { r: 0.5, g: 0, b: 0 });
  const objetos = new Map([[1, a], [2, objeto(2, { userData: { luz: { color: { r: 1, g: 1, b: 1 } } } })]]);
  const previo = new Map();
  const m1 = mensajeRTX(nodos, objetos, previo);
  assert.deepEqual(m1.t.a, [0, 0, 0, 0, 0, 0, 1, 1, 1, 1]);
  assert.deepEqual(m1.mat.a, [1, 0.5, 0, 0.5, 0, 1, 0, 0]);   // la emisión va multiplicada por su fuerza
  assert.deepEqual(m1.luz.l, [1, 1, 1, 3]);
  assert.equal(m1.sombras.a, true);
  assert.deepEqual(mensajeRTX(nodos, objetos, previo), {}, 'sin cambios no se manda nada');
  a.position.x = 4;
  nodos.get(1).props.sombras = false;
  assert.deepEqual(mensajeRTX(nodos, objetos, previo), { t: { a: [4, 0, 0, 0, 0, 0, 1, 1, 1, 1] }, sombras: { a: false } });
});

test('lo oculto o eliminado sale del trazado de rayos', () => {
  const nodos = new Map([['a', { tipo: 'Malla3D', visible: false, props: { sombras: true } }]]);
  const objetos = new Map([['a', malla({ r: 1, g: 1, b: 1 })]]);
  const previo = new Map();
  const m = mensajeRTX(nodos, objetos, previo);
  assert.equal(m.vis.a, false);
  assert.equal(m.sombras.a, false);
  objetos.delete('a');
  assert.deepEqual(mensajeRTX(nodos, objetos, previo), { vis: { a: false }, sombras: { a: false } });
  assert.deepEqual(mensajeRTX(nodos, objetos, previo), {});
});

test('Rau tiene trazado_rayos, reescalado y las propiedades de sombra y luz propia', () => {
  for (const f of ['trazado_rayos', 'reescalado']) assert.ok(API_MOTOR.funciones[f], f);
  for (const p of ['sombras', 'emision', 'intensidad_emision']) assert.ok(('Nodo.' + p) in API_MOTOR.propiedades, p);
});

test('los modos de reescalado son los que entiende el visor (falcon-rtx/src/enlace.rs)', async () => {
  const rs = await readFile(new URL('../falcon-rtx/src/enlace.rs', import.meta.url), 'utf8');
  for (const k of [...Object.keys(MODOS_ESCALADO), ...Object.keys(CALIDADES_ESCALADO)]) assert.ok(rs.includes(`"${k}"`), k);
});

// ---- Un script de Rau de verdad gobierna el trazado de rayos, el reescalado, la sombra y la luz propia ----
import { Mundo, NodoVivo } from '../src/motor/mundo.js';
import { TIPOS } from '../src/motor/tipos.js';
import './dom.js';

function nodoDe(tipo, nombre, props = {}, extra = {}) {
  const defecto = {};
  for (const p of TIPOS[tipo].props) defecto[p.clave] = Array.isArray(p.defecto) ? p.defecto.slice() : p.defecto;
  return { id: 'n' + nombre, tipo, nombre, props: { ...defecto, ...props }, hijos: [], ...extra };
}

test('desde Rau: reescalado, trazado_rayos, sombras y emision', async () => {
  const salida = [];
  const m = new Mundo({ proyecto: { datos: { nombre: 'Prueba' } }, lienzo: {}, alMostrar: (t) => salida.push(t) });
  const raiz = nodoDe('Nodo3D', 'Escena');
  raiz.hijos.push(nodoDe('Malla3D', 'Farol', {}, { script: 'scripts/farol.rau' }));
  m.raiz = new NodoVivo(m, raiz, null);
  m.indiceSucio = true;
  m.textos = new Map([['scripts/farol.rau', `clase Farol extiende Malla3D:
    cuando empieza():
        sombras = falso
        emision = "#FF8800"
        intensidad_emision = 3.0
        imprimir(reescalado("DLSS", "equilibrado"))
        imprimir(texto(trazado_rayos()))
`]]);
  m.audio = { sonar() {}, pararNodo() {}, reproducirNodo() {} };
  await m.compilarRau();
  m.iniciarScripts(m.raiz);
  const farol = m.buscarPorNombre('Farol');
  assert.equal(farol.props.sombras, false);
  assert.equal(farol.props.emision, '#FF8800');
  assert.equal(farol.props.intensidad_emision, 3);
  assert.deepEqual(m.escalado, { modo: 'dlss', calidad: 'equilibrado' });
  assert.deepEqual(salida, ['dlss', 'falso']);
  assert.throws(() => m.interp.globales.vars.get('reescalado')('turbo'), /no es un modo de reescalado/);
});
