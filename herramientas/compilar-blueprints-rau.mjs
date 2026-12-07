// Compila el compilador de Blueprints escrito en Rau (src/motor/rau-blueprints/*.rau) a
// src/motor/rau-blueprints/blueprints.wasm. Como nucleo.wasm, ese .wasm va en el repositorio: el motor lo carga sin
// el compilador de Rau (src/motor/blueprints-rau.js).
// Uso: node herramientas/compilar-blueprints-rau.mjs [--comprobar]
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import '../pruebas/dom.js';
import { compiladorRau } from '../src/rau/puente.js';

const carpeta = fileURLToPath(new URL('../src/motor/rau-blueprints/', import.meta.url));
const destino = carpeta + 'blueprints.wasm';

export async function compilarBlueprintsRau() {
  const { compilador } = await compiladorRau();
  const nombres = (await readdir(carpeta)).filter((n) => n.endsWith('.rau')).sort();
  // Sin CR: el .wasm no depende de cómo saque git los finales de línea (CRLF en Windows).
  const archivos = await Promise.all(nombres.map(async (n) => [n, (await readFile(carpeta + n, 'utf8')).replace(/\r\n/g, '\n')]));
  const r = compilador.compilar(archivos);
  if (!r.ok) {
    const e = r.errores[0];
    throw new Error(`${e.archivo}:${e.linea}:${e.columna}: ${e.mensaje}${e.nota ? ` (${e.nota})` : ''}`);
  }
  return r.modulo;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const modulo = await compilarBlueprintsRau();
  if (process.argv.includes('--comprobar')) {
    const guardado = new Uint8Array(await readFile(destino).catch(() => new Uint8Array()));
    if (Buffer.compare(Buffer.from(guardado), Buffer.from(modulo)) !== 0) {
      console.error('src/motor/rau-blueprints/blueprints.wasm no corresponde a los .rau: ejecuta node herramientas/compilar-blueprints-rau.mjs');
      process.exit(1);
    }
    console.log('blueprints.wasm al día');
  } else {
    await writeFile(destino, modulo);
    console.log(`blueprints.wasm: ${modulo.length} bytes`);
  }
}
