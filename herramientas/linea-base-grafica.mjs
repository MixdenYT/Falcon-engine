// Línea base gráfica (GFX-00): mide las escenas patrón en Chromium y compara cada captura con su referencia.
//
//   node herramientas/linea-base-grafica.mjs                 mide y compara; sale con 1 si algo no coincide
//   node herramientas/linea-base-grafica.mjs --actualizar    guarda las capturas como nuevas referencias
//   node herramientas/linea-base-grafica.mjs S02 S03         solo esas escenas
//
// Por defecto mide con el Chromium de Electron: su versión la fija package-lock, así que las capturas no cambian
// cuando se actualiza Chrome, y es el mismo que ejecuta el juego. Las referencias se generaron así.
// Variables: CHROME_PATH (medir con ese Chrome; sus capturas pueden no coincidir con las referencias),
// LINEA_BASE_GPU=1 (GPU real en vez de SwiftShader), LINEA_BASE_SALIDA (carpeta de resultados; por defecto
// pruebas/linea-base/salida).
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

const raiz = resolve(fileURLToPath(new URL('..', import.meta.url)));
const carpeta = join(raiz, 'pruebas/linea-base');
const salida = process.env.LINEA_BASE_SALIDA || join(carpeta, 'salida');
const args = process.argv.slice(2);
const actualizar = args.includes('--actualizar');
// import() necesita una URL file://: en Windows una ruta absoluta (C:\...) se toma como un esquema «c:» y falla.
const { ESCENAS } = await import(pathToFileURL(join(carpeta, 'escenas.js')).href);
const ids = args.filter(a => !a.startsWith('--'));
const lista = ids.length ? ids : Object.keys(ESCENAS);

// playwright-core en CI; playwright si está instalado a nivel global (NODE_PATH).
const requerir = createRequire(import.meta.url);
let chromium, _electron;
for (const m of ['playwright-core', 'playwright']) { try { ({ chromium, _electron } = requerir(m)); break; } catch {} }
if (!chromium) { console.error('Falta playwright-core (npm install --no-save playwright-core).'); process.exit(2); }

const tipos = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.png': 'image/png', '.wasm': 'application/wasm' };
const servidor = createServer(async (req, res) => {
  let archivo;
  try { archivo = resolve(raiz, '.' + decodeURIComponent(new URL(req.url, 'http://x').pathname)); } catch { return res.writeHead(400).end(); }
  if (!archivo.startsWith(raiz + sep)) return res.writeHead(403).end();
  try { res.writeHead(200, { 'content-type': tipos[extname(archivo)] || 'application/octet-stream', 'cache-control': 'no-store' }).end(await readFile(archivo)); }
  catch { res.writeHead(404).end(); }
});
await new Promise(ok => servidor.listen(0, '127.0.0.1', ok));
const base = `http://127.0.0.1:${servidor.address().port}`;

const gpuReal = process.env.LINEA_BASE_GPU === '1';
// LINEA_BASE_RESOLUCION=1920x1080: medir a esa resolución (por defecto, 384×216, la de las capturas de referencia).
const resolucion = /^(\d+)x(\d+)$/.exec(process.env.LINEA_BASE_RESOLUCION || '');
// Con GPU real o con otra resolución las capturas no pueden coincidir con las referencias (hechas con SwiftShader a
// 384×216): solo se mide. Una escena falla si da errores, no por sus píxeles.
const soloMedir = gpuReal || !!resolucion;
if (process.env.LINEA_BASE_EFECTOS && !soloMedir) {
  console.error('Los efectos de prueba requieren GPU real o una resolución de medición para proteger las referencias.');
  process.exit(2);
}
if (soloMedir && actualizar) { console.error('--actualizar solo vale con SwiftShader y la resolución por defecto.'); process.exit(2); }
// Rasterizado de texto fijo en Linux (ver linea-base-fuentes.conf); en otros sistemas no se usa fontconfig.
const entorno = { ...process.env, ...(process.platform === 'linux' ? { FONTCONFIG_FILE: join(raiz, 'herramientas/linea-base-fuentes.conf') } : {}) };
// Paquete de medición sin Node: el propio Electron ejecuta este script (ELECTRON_RUN_AS_NODE=1). El Electron que abre
// las ventanas es el mismo ejecutable, y no debe heredar esa variable o arrancaría también como Node.
delete entorno.ELECTRON_RUN_AS_NODE;
const ejecutableElectron = () => process.versions.electron ? process.execPath : requerir('electron');
let navegador, version, nuevaPagina;
const avisosGPU = [];
if (process.env.CHROME_PATH) {
  navegador = await chromium.launch({
    executablePath: process.env.CHROME_PATH, env: entorno,
    args: ['--no-sandbox', '--ignore-gpu-blocklist', '--disable-accelerated-2d-canvas', '--disable-gpu-watchdog', '--disable-gpu-shader-disk-cache', '--disable-gpu-program-cache', '--enable-webgl', ...(gpuReal ? [] : ['--use-gl=angle', '--use-angle=swiftshader']),
      '--enable-features=WebGLDraftExtensions', '--enable-privileged-webgl-extensions', '--force-device-scale-factor=1'],
  });
  version = `Chrome ${navegador.version()}`;
  nuevaPagina = () => navegador.newPage({ deviceScaleFactor: 1 });
} else {
  // --disable-gpu-shader-disk-cache y --disable-gpu-program-cache: cada medición arranca con la caché de shaders vacía,
  // como la primera vez que se abre un juego. Si no, la segunda ejecución sale mucho más rápida y el A/B engaña.
  // --disable-gpu-watchdog: en CI (ejecutor lento, GPU por software) S06 perdió el contexto WebGL dos veces; el watchdog
  // mata el proceso de GPU si un fotograma tarda demasiado. Aquí se mide, no se juega: mejor esperar.
  // Los interruptores van en la línea de órdenes: puestos desde el proceso principal llegan tarde al sandbox y a la GPU.
  navegador = await _electron.launch({ executablePath: ejecutableElectron(), env: entorno, args: ['--no-sandbox', '--ignore-gpu-blocklist', '--disable-accelerated-2d-canvas', '--disable-gpu-watchdog', '--disable-gpu-shader-disk-cache', '--disable-gpu-program-cache', '--enable-unsafe-swiftshader', '--force-device-scale-factor=1',
    ...(gpuReal ? [] : ['--use-gl=angle', '--use-angle=swiftshader']), ...(process.platform === 'linux' ? ['--ozone-platform=headless'] : []), join(raiz, 'herramientas/linea-base-electron.cjs')] });
  version = await navegador.evaluate(() => `Electron ${process.versions.electron} (Chromium ${process.versions.chrome})`);
  // Mensajes del proceso de GPU (watchdog, contexto perdido): se imprimen al final si alguna escena falla.
  navegador.process().stderr?.on('data', d => { for (const l of String(d).split('\n')) if (/gpu|watchdog|hung|context lost|lost context/i.test(l)) avisosGPU.push(l.trim()); });
  // Ventana visible y sin frenado en segundo plano: una oculta puede dejar de recibir requestAnimationFrame.
  nuevaPagina = async () => (await Promise.all([navegador.waitForEvent('window'), navegador.evaluate(({ BrowserWindow }) => {
    new BrowserWindow({ width: 640, height: 400, webPreferences: { backgroundThrottling: false } }).loadURL('about:blank');
  })]))[0];
}

async function ejecutar(id, extra = '') {
  const pagina = await nuevaPagina();
  const fallos = [];
  pagina.on('pageerror', e => fallos.push(e.message));
  pagina.on('console', m => { if (m.type() === 'error') fallos.push(m.text()); });
  const ref = actualizar || soloMedir ? '' : `&referencia=/pruebas/linea-base/referencias/${id}.png`;
  if (resolucion) extra += `&ancho=${resolucion[1]}&alto=${resolucion[2]}`;
  if (process.env.LINEA_BASE_SIN_PRECOMPILAR === '1') extra += '&sinPrecompilar=1';
  if (process.env.LINEA_BASE_SIN_SONDAS === '1') extra += '&sinPrepararSondas=1';
  if (process.env.LINEA_BASE_EFECTOS) extra += '&efectos=' + encodeURIComponent(process.env.LINEA_BASE_EFECTOS);
  if (process.env.LINEA_BASE_USADOS) extra += '&usados=1';
  // Más fotogramas medidos: con GPU real y poca carga, 60 fotogramas (1 s) dependen demasiado de los relojes de la GPU.
  if (/^\d+$/.test(process.env.LINEA_BASE_CUADROS || '')) extra += `&cuadros=${process.env.LINEA_BASE_CUADROS}`;
  await pagina.goto(`${base}/pruebas/linea-base/pagina.html?escena=${id}${ref}${extra}`);
  await pagina.waitForFunction(() => window.__LINEA_BASE__, null, { timeout: 180000 });
  const r = await pagina.evaluate(() => window.__LINEA_BASE__);
  await pagina.close();
  if (fallos.length) r.errores.push(...fallos);
  return r;
}

const resultados = { fecha: new Date().toISOString(), commit: null, plataforma: { so: `${os.type()} ${os.release()} ${os.arch()}`, cpu: os.cpus()[0]?.model, nucleos: os.cpus().length, node: process.version, navegador: version, rasterizador: gpuReal ? 'GPU del sistema' : 'SwiftShader (CPU)', resolucion: resolucion ? `${resolucion[1]}x${resolucion[2]}` : '384x216', soloMedir }, escenas: {} };
try { resultados.commit = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: raiz, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); }
// Fuera de un repositorio (paquete de medición en ZIP), el commit viene en COMMIT.txt.
catch { try { resultados.commit = (await readFile(join(raiz, 'COMMIT.txt'), 'utf8')).trim(); } catch {} }
let fallidas = 0;
await mkdir(salida, { recursive: true });
try {
  for (const id of lista) {
    const r = await ejecutar(id);
    // Si la escena falló antes de capturar no hay imagen: se anota como fallo y se sigue con las demás.
    const png = r.captura ? Buffer.from(r.captura.split(',')[1], 'base64') : null;
    delete r.captura;
    if (png) await writeFile(join(salida, `${id}.png`), png);
    const bien = !!png && r.ok && !r.errores.length && (actualizar || soloMedir || r.comparacion?.estado === 'IGUAL');
    // Una escena con errores no se convierte en referencia.
    if (actualizar && bien) await writeFile(join(carpeta, 'referencias', `${id}.png`), png);
    if (!bien) fallidas++;
    resultados.escenas[id] = r;
    console.log(`${bien ? 'ok' : 'FALLO'} ${id} ${r.nombre}: CPU media ${r.cpuMs?.media} ms, p95 ${r.cpuMs?.p95}, p99 ${r.cpuMs?.p99}; GPU ${typeof r.gpuMs === 'string' ? r.gpuMs : r.gpuMs?.media + ' ms'}; dibujos ${r.render?.llamadasDibujo} (máx. ${r.render?.llamadasDibujoMax ?? '—'}); ${r.comparacion ? r.comparacion.estado + ' (' + r.comparacion.pixelesDistintos + ' px' + (r.comparacion.estado === 'DISTINTA' ? `, dif. media ${r.comparacion.difMedia}, máx. ${r.comparacion.difMax}` : '') + ')' : soloMedir ? 'sin comparar' : 'referencia guardada'}`);
    if (r.capacidades && !resultados.plataforma.capacidades) {
      const c = resultados.plataforma.capacidades = r.capacidades;
      const si = (v) => v ? 'sí' : 'no';
      console.log(`${c.backend}: ${c.gpu} · textura máx. ${c.texturaMax ?? 'NO SOPORTADO'} · MSAA ${c.muestrasMSAA ?? 'NO SOPORTADO'} · coma flotante ${si(c.destinoFlotante)} · tiempo GPU ${si(c.tiempoGPU)} · compilación paralela ${si(c.compilacionParalela)} · GI ${si(c.iluminacionGlobal)}`);
    }
    if (r.errores.length) console.log(r.errores.join('\n'));
  }
  // Un cambio deliberado de material tiene que notarse; si no, la comparación no sirve.
  if (soloMedir) console.log('Solo medición (GPU real u otra resolución): las capturas no se comparan con las referencias.');
  else if (!actualizar && lista.includes('S02')) {
    const r = await ejecutar('S02', '&alterar=1');
    const detectado = r.comparacion?.estado === 'DISTINTA';
    if (!detectado) fallidas++;
    resultados.cambioDeliberado = { escena: 'S02', detectado, comparacion: r.comparacion };
    console.log(`${detectado ? 'ok' : 'FALLO'} cambio deliberado de material en S02: ${r.comparacion?.estado} (${r.comparacion?.pixelesDistintos} px)`);
  }
} finally {
  await navegador.close();
  servidor.close();
}
if (avisosGPU.length) resultados.avisosGPU = avisosGPU.slice(0, 50);
if (fallidas && avisosGPU.length) console.log('Avisos del proceso de GPU:\n' + avisosGPU.slice(0, 20).join('\n'));
await writeFile(join(salida, 'resultados.json'), JSON.stringify(resultados, null, 2));
console.log(`Resultados en ${join(salida, 'resultados.json')}`);
assert.equal(fallidas, 0, `${fallidas} comprobaciones de la línea base fallaron`);
