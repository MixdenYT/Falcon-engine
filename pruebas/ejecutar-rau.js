import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

// La CLI actual de Windows requiere compilar antes de ejecutar. Cada prueba tiene su propia carpeta.
export function ejecutarRau({ dir, exe }, carpeta, programa) {
  const opciones = { cwd: carpeta, encoding: 'utf8', timeout: 120000 };
  if (process.platform !== 'win32' || existsSync(join(dir, 'crates/rau_wasm/runtime/rau_runtime.wasm'))) {
    return spawnSync(exe, [join(carpeta, programa)], opciones);
  }
  const compilacion = spawnSync(exe, ['compilar', programa, '-o', 'prueba.exe'], opciones);
  if (compilacion.status !== 0) return compilacion;
  return spawnSync(join(carpeta, 'prueba.exe'), [], opciones);
}
