// La física 3D escrita en Rau: cuerpos rígidos (src/motor/rau/rigidos3d.rau) y vehículos (vehiculo3d.rau).
// Sus comprobaciones están en Rau (pruebas/rau/prueba_*.rau) y aquí se ejecutan con el compilador de Rau.
// Sin él (RAU_DIR / RAU), se saltan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { ejecutarRau } from './ejecutar-rau.js';
import { compiladorRau } from '../herramientas/rtx-nativo.mjs';
import { mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const rau = compiladorRau();
const saltar = !rau && 'falta el compilador de Rau (RAU_DIR / RAU)';

// El programa de prueba importa los módulos: van todos juntos a una carpeta temporal.
function ejecutar(programa) {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-fisica-'));
  try {
    for (const m of ['rigidos3d.rau', 'vehiculo3d.rau', 'fisica3d.rau']) copyFileSync(join(raiz, 'src/motor/rau', m), join(tmp, m));
    if (programa === 'prueba_navegacion3d.rau') {
      copyFileSync(join(raiz, 'src/motor/rau/espacio3d.rau'), join(tmp, 'espacio3d.rau'));
      copyFileSync(join(raiz, 'src/motor/nativo/navegacion3d.rau'), join(tmp, 'navegacion3d.rau'));
    }
    copyFileSync(join(raiz, 'pruebas/rau', programa), join(tmp, programa));
    const r = ejecutarRau(rau, tmp, programa);
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('todo bien'), r.stdout);
    assert.ok(!r.stdout.includes('MAL'), r.stdout);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

test('rigidos3d.rau: reposo, torres, rebotes, choques, rodadura, sueño y determinismo', { skip: saltar }, () => ejecutar('prueba_rigidos3d.rau'));
test('vehiculo3d.rau: suspensión, aceleración y marchas, frenada, giro, freno de mano, aerodinámica, aparcado en un peralte y determinismo', { skip: saltar }, () => ejecutar('prueba_vehiculo3d.rau'));
test('fisica3d.rau nativa: franjas, impulsos y contactos de pared, suelo y techo', { skip: saltar }, () => ejecutar('prueba_fisica3d.rau'));
test('navegacion3d.rau: dos agentes conservan sus rutas y respetan las paredes', { skip: saltar }, () => ejecutar('prueba_navegacion3d.rau'));
