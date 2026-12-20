// Compila por separado los módulos Rau del motor y del editor. El juego exportado solo carga el motor.
// Ese .wasm va en el repositorio: el motor lo carga sin necesitar el compilador (los juegos exportados no lo llevan).
// Uso: node herramientas/compilar-nucleo-rau.mjs [--comprobar]
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import '../pruebas/dom.js';
import { compiladorRau } from '../src/rau/puente.js';
import { compilarAtmosfera } from './compilar-atmosfera.mjs';

const ruta = (parte) => fileURLToPath(new URL('../src/' + parte + '/rau/', import.meta.url));

export async function compilarNucleo(parte = 'motor') {
  const carpeta = ruta(parte);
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
  const gpu = new URL('../src/motor/gpu/atmosfera.generado.js', import.meta.url);
  const codigo = await compilarAtmosfera();
  if (process.argv.includes('--comprobar')) {
    if ((await readFile(gpu, 'utf8')).replace(/\r/g, '') !== codigo) throw Error('Vuelve a compilar atmosfera.rau');
    console.log('atmosfera.rau al día');
  } else await writeFile(gpu, codigo);
  for (const [parte, nombre] of [['motor', 'nucleo.wasm'], ['editor', 'editor.wasm']]) {
    const destino = ruta(parte) + nombre;
    const modulo = await compilarNucleo(parte);
    if (process.argv.includes('--comprobar')) {
      const guardado = new Uint8Array(await readFile(destino).catch(() => new Uint8Array()));
      if (Buffer.compare(Buffer.from(guardado), Buffer.from(modulo)) !== 0) {
        console.error(nombre + ' no corresponde a los .rau: ejecuta node herramientas/compilar-nucleo-rau.mjs');
        process.exit(1);
      }
      console.log(nombre + ' al día');
    } else {
      await writeFile(destino, modulo);
      console.log(`${nombre}: ${modulo.length} bytes`);
    }
  }
}
