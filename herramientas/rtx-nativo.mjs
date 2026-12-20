// Compila examples/native-rtx (trazado de rayos por hardware desde un ejecutable hecho solo con Rau).
// Deja examples/native-rtx/build/falcon-rayos.exe. Con --proyecto=carpeta (y --escena=escenas/x.fscn si no es la
// principal), la lógica de ese proyecto (scripts de Rau y Blueprints) va dentro del ejecutable.
//
// Variables: RAU_DIR (el repositorio de Rau; por defecto ../ara o ../ara-etapa5/ara junto a este), RAU (su rau.exe)
// y GLSLANG (glslang.exe de Khronos). GLSLANG solo hace falta si se cambia rayos.comp: el SPIR-V ya compilado va
// versionado en rayos_spv.rau, como el nucleo.wasm del motor.
//
// El exportador del editor (src/principal/exportar.js) usa `compilarJuegoNativo3d` para la plataforma «100 % Rau».
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync, copyFileSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { generarLogica3d } from './logica-nativa-3d.mjs';

const falcon = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const ejemplo = join(falcon, 'examples/native-rtx');

/** El repositorio de Rau y su rau.exe, o null. */
export function compiladorRau() {
  const dir = [process.env.RAU_DIR, resolve(falcon, '../rau'), resolve(falcon, '../ara'), resolve(falcon, '../ara-etapa5/ara')].find((d) => d && existsSync(join(d, 'compilador/rau.rau')));
  if (!dir) return null;
  const exe = [
    process.env.RAU,
    join(dir, 'target/rau-propio', process.platform === 'win32' ? 'rau.exe' : 'rau'),
    join(dir, 'target/release/rau.exe'),
    join(dir, 'target/x86_64-pc-windows-msvc/release/rau.exe'),
  ].find(e => e && existsSync(e));
  return exe ? { dir: resolve(dir), exe: resolve(exe) } : null;
}

/**
 * Compila el visor (con la lógica del proyecto, si se da) a `salida`. Los fuentes se juntan en `build`.
 * Devuelve `{ salida, bytes, logica: { nodos, clases, avisos } }`; lanza un Error con el mensaje del compilador si falla.
 */
export async function compilarJuegoNativo3d({ proyecto, escena, salida, build = join(ejemplo, 'build') } = {}) {
  const rau = compiladorRau();
  if (!rau) throw new Error('Falta el compilador de Rau para Windows x64 (RAU_DIR / RAU).');
  salida ||= join(build, 'falcon-rayos.exe');
  mkdirSync(join(build, 'nativo'), { recursive: true });
  for (const f of ['rayos.rau', 'rayos_spv.rau', 'fsr_spv.rau', 'json.rau', 'formas.rau', 'escena.rau', 'rotulos.rau', 'glb.rau', 'imagen.rau', 'entrada.rau', 'dlss.rau', 'fsr3_spv.rau']) copyFileSync(join(ejemplo, f), join(build, f));
  copyFileSync(join(rau.dir, 'ejemplos/nativo/bufer.rau'), join(build, 'nativo/bufer.rau'));
  // La física es la del motor: los mismos fuentes que Falcon compila a nucleo.wasm, y los cuerpos rígidos.
  for (const f of ['espacio3d.rau', 'fisica3d.rau', 'movimiento3d.rau', 'rigidos3d.rau', 'vehiculo3d.rau', 'humedad.rau']) copyFileSync(join(falcon, 'src/motor/rau', f), join(build, f));
  // La lógica del juego: el anfitrión 3D en Rau, la API del motor y lo generado desde el proyecto. Sin proyecto, una
  // escena vacía: el visor solo dibuja.
  copyFileSync(join(falcon, 'src/motor/nativo/anfitrion3d.rau'), join(build, 'anfitrion3d.rau'));
  copyFileSync(join(falcon, 'src/rau/motor.rau'), join(build, 'motor.rau'));
  copyFileSync(join(falcon, 'src/motor/nativo/navegacion3d.rau'), join(build, 'navegacion3d.rau'));
  const logica = await generarLogica3d(proyecto, escena);
  for (const [nombre, texto] of logica.archivos) writeFileSync(join(build, nombre), texto);
  // El compilador separa sus órdenes por espacios: corre dentro de `build` con nombres relativos (el runtime se copia
  // ahí), y el .exe se copia después a `salida`. Así ninguna ruta (la del juego, la de los datos del editor) estorba.
  const runtime = join(rau.dir, 'crates/rau_wasm/runtime/rau_runtime_sistema.wasm');
  if (existsSync(runtime)) copyFileSync(runtime, join(build, 'runtime.wasm'));
  const wasm = join(build, 'rayos.wasm'), exe = join(build, 'falcon-rayos.exe');
  // Si no compila, que no quede nada de antes: ni el ejecutable ni el WebAssembly del que sale.
  for (const f of [salida, exe, wasm]) rmSync(f, { force: true });
  // Desde Rau 0.4 el compilador incluye el runtime y admite compilación cruzada.
  const r = !existsSync(runtime)
    ? spawnSync(rau.exe, ['compilar', 'rayos.rau', '-o', 'falcon-rayos.exe'], { cwd: build, encoding: 'utf8' })
    : spawnSync(rau.exe, [join(rau.dir, 'compilador/rau.rau')], { cwd: build, input: 'runtime runtime.wasm\nwasm rayos.rau rayos.wasm\nnativo rayos.wasm runtime.wasm falcon-rayos.exe\n', encoding: 'utf8' });
  if (r.error) throw r.error;
  // El compilador escrito en Rau da los mensajes de error como listas de bytes: se pasan a texto.
  const texto = (r.stdout + r.stderr).replace(/^=== fin\r?\n/gm, '').replace(/^hecho\r?\n/gm, '').trim()
    .replace(/\[(\d+(?:, \d+)*)\]/g, (_, n) => Buffer.from(n.split(', ').map(Number)).toString('utf8'));
  if (r.status !== 0 || !existsSync(exe)) throw new Error(texto || 'El compilador de Rau no ha dejado el ejecutable.');
  if (salida !== exe) {
    mkdirSync(dirname(salida), { recursive: true });
    copyFileSync(exe, salida);
  }
  return { salida, bytes: readFileSync(salida).length, mensajes: texto, logica: { nodos: logica.nodos, clases: logica.clases, avisos: logica.avisos } };
}

// Desde la consola.
// --salida=x.exe y --build=carpeta: dónde dejar el ejecutable y sus fuentes (el exportador los pone fuera del motor).
if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  const opcion = (n) => process.argv.find(a => a.startsWith(`--${n}=`))?.slice(n.length + 3);
  const build = opcion('build') || join(ejemplo, 'build');
  // El shader: de GLSL a SPIR-V, y de ahí a un módulo de Rau con sus palabras de 32 bits.
  if (process.env.GLSLANG) {
    const spv = join(build, 'rayos.spv');
    mkdirSync(build, { recursive: true });
    const r = spawnSync(process.env.GLSLANG, ['-V', '--target-env', 'vulkan1.2', join(ejemplo, 'rayos.comp'), '-o', spv], { encoding: 'utf8' });
    if (r.status !== 0) { console.error(r.stdout + r.stderr); process.exit(1); }
    const b = readFileSync(spv), palabras = [];
    for (let i = 0; i < b.length; i += 4) palabras.push(b.readUInt32LE(i));
    const lineas = [];
    for (let i = 0; i < palabras.length; i += 16) lineas.push('        ' + palabras.slice(i, i + 16).join(', '));
    writeFileSync(join(ejemplo, 'rayos_spv.rau'), `# Generado desde rayos.comp con \`node herramientas/rtx-nativo.mjs\` (GLSLANG=…) · no editar a mano.\n# El shader compilado (SPIR-V), en palabras de 32 bits.\nfunc codigo() -> lista[entero]:\n    devolver [\n${lineas.join(',\n')}\n    ]\n`);
    console.log(`rayos_spv.rau: ${palabras.length} palabras`);
  }
  if (process.env.GLSLANG && !process.argv.includes('--solo-rayos')) {
    // FSR 1 (AMD): EASU y RCAS, con los encabezados del FidelityFX SDK de examples/native-rtx/ffx.
    const funciones = [];
    // Y el resplandor (resplandor_h.comp y resplandor_v.comp), con el mismo esquema de descriptores.
    for (const [nombre, archivo] of [['easu', 'fsr_easu.comp'], ['rcas', 'fsr_rcas.comp'], ['resplandor_h', 'resplandor_h.comp'], ['resplandor_v', 'resplandor_v.comp'], ['taa', 'taa.comp'], ['taa_copia', 'taa_copia.comp'], ['dlss_final', 'dlss_final.comp'], ['piel', 'piel.comp']]) {
      const destino = join(build, nombre + '.spv');
      const c = spawnSync(process.env.GLSLANG, ['-V', '--target-env', 'vulkan1.2', join(ejemplo, archivo), '-o', destino], { encoding: 'utf8' });
      if (c.status !== 0) { console.error(c.stdout + c.stderr); process.exit(1); }
      const bin = readFileSync(destino), p = [];
      for (let i = 0; i < bin.length; i += 4) p.push(bin.readUInt32LE(i));
      const filas = [];
      for (let i = 0; i < p.length; i += 16) filas.push('        ' + p.slice(i, i + 16).join(', '));
      funciones.push(`func ${nombre}() -> lista[entero]:\n    devolver [\n${filas.join(',\n')}\n    ]\n`);
    }
    writeFileSync(join(ejemplo, 'fsr_spv.rau'), `# Generado desde fsr_easu.comp, fsr_rcas.comp, resplandor_h.comp, resplandor_v.comp, taa.comp, taa_copia.comp, dlss_final.comp y piel.comp con \`node herramientas/rtx-nativo.mjs\` (GLSLANG=…) · no editar a mano.\n# FSR 1 de AMD (FidelityFX SDK, licencia MIT: ffx/LICENSE.txt) , el resplandor y el TAA compilados a SPIR-V, en palabras de 32 bits.\n${funciones.join('\n')}`);
    console.log('fsr_spv.rau: EASU y RCAS');
    // FSR 3 (AMD): sus ocho pases, con sus enlaces (herramientas/fsr3-shaders.mjs).
    const { compilarFsr3 } = await import('./fsr3-shaders.mjs');
    console.log(`fsr3_spv.rau: ${compilarFsr3({ glslang: process.env.GLSLANG, ejemplo, build }).length} pases de FSR 3`);
  }
  try {
    const c = await compilarJuegoNativo3d({ proyecto: opcion('proyecto'), escena: opcion('escena'), salida: opcion('salida'), build });
    if (opcion('proyecto')) console.log(`lógica: ${c.logica.nodos} nodos, clases ${c.logica.clases.join(', ') || '(ninguna)'}`);
    for (const a of c.logica.avisos) console.log('aviso:', a);
    if (c.mensajes) console.log(c.mensajes);
    console.log(`${c.salida} (${c.bytes} bytes)`);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
