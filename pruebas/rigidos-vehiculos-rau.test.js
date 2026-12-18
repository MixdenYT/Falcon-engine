// La física 3D escrita en Rau: cuerpos rígidos (src/motor/rau/rigidos3d.rau) y vehículos (vehiculo3d.rau).
// Sus comprobaciones están en Rau (pruebas/rau/prueba_*.rau) y aquí se ejecutan con el compilador de Rau.
// Sin él (RAU_DIR / RAU), se saltan.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, copyFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const dir = [process.env.RAU_DIR, resolve(raiz, '../ara'), resolve(raiz, '../ara-etapa5/ara')].find((d) => d && existsSync(join(d, 'compilador/rau.rau')));
const exe = dir && [process.env.RAU, join(dir, 'target/release/rau.exe'), join(dir, 'target/x86_64-pc-windows-msvc/release/rau.exe')].find((e) => e && existsSync(e));
const saltar = !exe && 'falta el compilador de Rau (RAU_DIR / RAU)';

// El programa de prueba importa los módulos: van todos juntos a una carpeta temporal.
function ejecutar(programa) {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-fisica-'));
  try {
    for (const m of ['rigidos3d.rau', 'vehiculo3d.rau', 'fisica3d.rau']) copyFileSync(join(raiz, 'src/motor/rau', m), join(tmp, m));
    copyFileSync(join(raiz, 'pruebas/rau', programa), join(tmp, programa));
    const r = spawnSync(exe, [join(tmp, programa)], { encoding: 'utf8', timeout: 120000 });
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.ok(r.stdout.includes('todo bien'), r.stdout);
    assert.ok(!r.stdout.includes('MAL'), r.stdout);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
}

test('rigidos3d.rau: reposo, torres, rebotes, choques, rodadura, sueño y determinismo', { skip: saltar }, () => ejecutar('prueba_rigidos3d.rau'));
test('vehiculo3d.rau: suspensión, aceleración y marchas, frenada, giro, freno de mano, aerodinámica, aparcado en un peralte y determinismo', { skip: saltar }, () => ejecutar('prueba_vehiculo3d.rau'));
test('fisica3d.rau nativa: franjas, impulsos y contactos de pared, suelo y techo', { skip: saltar }, () => ejecutar('prueba_fisica3d.rau'));
