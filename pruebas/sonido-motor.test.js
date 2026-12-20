// El sonido del motor (src/motor/rau/motor_sonido.rau, con los motores de src/motor/motores.js): con el pedal suelto
// (al ralentí, con el coche parado) no lleva nada de ruido, y cada motor suena distinto.
import test from 'node:test';
import assert from 'node:assert/strict';
import { nucleoRau } from '../src/motor/nucleo-rau.js';
import { MOTORES, prepararMotor } from '../src/motor/motores.js';
import './dom.js';

const nucleo = await nucleoRau(), S = nucleo.sonidoMotor;
// A 12.000 pasos por segundo y 900 rpm, un ciclo del motor (dos vueltas) son 1.600 muestras justas.
const PASOS = 12000, RPM = 900, CICLO = PASOS * 120 / RPM;

/** Dos ciclos seguidos del motor, ya asentado: cuánto suena (eficaz) y cuánto se diferencia el segundo del primero (dB). */
function dosCiclos(motor, gas) {
  prepararMotor(S, motor, PASOS);
  S.mandos(RPM, gas, false);
  S.generar(3 * PASOS);
  S.generar(2 * CICLO);
  const x = Float64Array.from({ length: 2 * CICLO }, (_, i) => S.muestra(i));
  let energia = 0, diferencia = 0;
  for (let i = 0; i < CICLO; i++) { energia += x[i] * x[i]; diferencia += (x[i] - x[i + CICLO]) ** 2; }
  return { x, eficaz: Math.sqrt(energia / CICLO), distintoDb: 10 * Math.log10(diferencia / energia + 1e-15) };
}

test('El motor al ralentí, con el pedal suelto, suena limpio: cada ciclo es igual al anterior (ni soplo ni explosiones desiguales)', () => {
  for (const [nombre, motor] of Object.entries(MOTORES)) {
    const r = dosCiclos(motor, 0);
    assert.equal(nucleo.error(), null);
    assert.ok(r.eficaz > 0.001 && r.x.every(Number.isFinite), `${nombre} suena: ${r.eficaz}`);
    assert.ok(r.distintoDb < -60, `${nombre}: el ciclo siguiente se diferencia en ${r.distintoDb.toFixed(1)} dB`);
  }
});

test('Con el pedal pisado, el motor lleva su soplo de aire y sus explosiones desiguales; y cada motor tiene su sonido', () => {
  const formas = [];
  for (const [nombre, motor] of Object.entries(MOTORES)) {
    const r = dosCiclos(motor, 1);
    assert.ok(r.distintoDb > -40 && r.distintoDb < -8, `${nombre}: de un ciclo al siguiente cambia ${r.distintoDb.toFixed(1)} dB (algo, pero el tono manda)`);
    assert.ok(r.eficaz > 3 * dosCiclos(motor, 0).eficaz, nombre + ': a fondo suena mucho más que al ralentí');
    formas.push(r.x);
  }
  // Ningún motor da la misma onda que otro.
  for (let a = 0; a < formas.length; a++) for (let b = a + 1; b < formas.length; b++) {
    let dif = 0, e = 0;
    for (let i = 0; i < CICLO; i++) { dif += (formas[a][i] - formas[b][i]) ** 2; e += formas[a][i] ** 2; }
    assert.ok(dif / e > 0.1, 'dos motores con la misma onda');
  }
});
