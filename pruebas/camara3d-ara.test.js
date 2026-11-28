// Cámara 3D en Ara (ControladorCamara3D, src/motor/ara/camara3d.ara) vista desde el puente de nucleo-ara.js,
// con la misma secuencia que Control3D: iniciar → preparar → finalizar en cada fotograma.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nucleoAra } from '../src/motor/nucleo-ara.js';

const nucleo = await nucleoAra();
const C = nucleo.camara3d;
const LECTURAS = ['yaw', 'pitch', 'distancia', 'distanciaActual', 'deseada', 'zoom', 'pivoteX', 'pivoteY', 'pivoteZ',
  'dirX', 'dirY', 'dirZ', 'camX', 'camY', 'camZ', 'roll', 'fov', 'fovBase', 'sinRaton', 'fase', 'bob', 'golpe',
  'caidaMax', 'inclinacion', 'ads', 'retroceso'];

// Un fotograma con los mismos argumentos que Control3D.camara (control3d.js).
function fotograma({ fp = false, mx = 0, my = 0, libre = 99, dt = 1 / 60, apuntando = false, tactico = false, capturado = true } = {}) {
  C.preparar(0, 0, 0, 1.8, fp, 1, false, tactico, apuntando, 0, 0, mx, my, 0, capturado, 0, 0, 5, false, true, 0, dt, false, false);
  C.finalizar(libre, 1, dt, fp, tactico, apuntando, false);
  assert.equal(nucleo.error(), null);
}
const iniciar = (fp = false) => { C.iniciar(0, 2.8, 5.5, 0, 0, true, 0, 0, 0, 1.8, fp, 65); assert.equal(nucleo.error(), null); };

test('la cámara de Ara expone todas las lecturas que usa Control3D y son números finitos', () => {
  iniciar();
  for (let i = 0; i < 10; i++) fotograma();
  for (const k of LECTURAS) assert.ok(Number.isFinite(C[k]()), `${k} = ${C[k]()}`);
  // Los booleanos cruzan la frontera de WebAssembly como 0 o 1.
  assert.ok([0, 1, false, true].includes(C.enSueloAntes()));
  assert.ok([0, 1, false, true].includes(C.ocultar()));
});

test('el ratón gira la cámara como el código JS original (yaw -= mx · 0,0024 · sensibilidad)', () => {
  // El filtro de puntero capturado está en el manejador de eventos de Control3D, no en Ara.
  iniciar();
  fotograma();
  const yaw0 = C.yaw();
  fotograma({ mx: 200 });
  assert.ok(Math.abs(C.yaw() - (yaw0 - 200 * 0.0024)) < 1e-9, `yaw ${C.yaw()} esperaba ${yaw0 - 0.48}`);
});

test('el pitch queda limitado en primera y en tercera persona', () => {
  for (const fp of [false, true]) {
    iniciar(fp);
    for (let i = 0; i < 30; i++) fotograma({ fp, my: 5000 });
    const abajo = C.pitch();
    for (let i = 0; i < 30; i++) fotograma({ fp, my: -5000 });
    const arriba = C.pitch();
    assert.ok(Math.abs(abajo) <= 1.5 && Math.abs(arriba) <= 1.5, `fp=${fp}: ${abajo}, ${arriba}`);
    assert.ok(abajo !== arriba, `fp=${fp}: el ratón vertical mueve el pitch`);
  }
});

test('en tercera persona un obstáculo acerca la cámara y al quitarlo vuelve a alejarse', () => {
  iniciar();
  for (let i = 0; i < 120; i++) fotograma();
  const lejos = C.distanciaActual();
  for (let i = 0; i < 120; i++) fotograma({ libre: 1 });
  const cerca = C.distanciaActual();
  assert.ok(cerca < lejos && cerca <= 1.05, `con muro a 1 m: ${cerca} (sin muro ${lejos})`);
  for (let i = 0; i < 240; i++) fotograma();
  assert.ok(C.distanciaActual() > cerca + 0.5, 'sin muro se aleja otra vez');
});
