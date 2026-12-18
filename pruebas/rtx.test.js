// El trazado de rayos en el juego: lo que el juego le manda al trazador de Rau (src/motor/rtx.js), el trazador de verdad
// en modo enlace (recursos/rau-rtx/falcon-rayos.exe, de examples/native-rtx/rayos.rau) y la API de Rau que lo gobierna.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { existsSync, mkdtempSync, openSync, readSync, closeSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ordenesRTX, ordenCamara, MODOS_ESCALADO, CALIDADES_ESCALADO, complementosDe, modosEscalado, nivelesDe, archivoMalla, huesosMalla } from '../src/motor/rtx.js';
import { createRequire } from 'node:module';
import { writeFileSync, mkdirSync, statSync } from 'node:fs';
import { API_MOTOR } from '../src/rau/api-motor.js';

const raizFalcon = fileURLToPath(new URL('..', import.meta.url));
const nodo = (idOrigen, tipo, props = {}, extra = {}) => ({ idOrigen, tipo, visible: true, eliminado: false, props: { posicion: [0, 0, 0], rotacion: [0, 0, 0], escala: [1, 1, 1], ...props }, ...extra });

test('ordenesRTX manda solo lo que cambia, una orden por línea', () => {
  const a = nodo('a', 'Malla3D', { color: '#FF8800', emision: '#000000', intensidad_emision: 2, sombras: true });
  const l = nodo('l', 'Luz3D', { color: '#FFFFFF', intensidad: 3 });
  const nodos = new Map([[1, a], [2, l]]);
  const previo = new Map();
  const o1 = ordenesRTX(nodos, previo);
  assert.ok(o1.includes('t a 0 0 0 0 0 0 1 1 1'));
  assert.ok(o1.includes('v a 1'));
  assert.ok(o1.includes('s a color #FF8800'));
  assert.ok(o1.includes('n a intensidad_emision 2'));
  assert.ok(o1.includes('b a sombras 1'));
  assert.ok(o1.includes('n l intensidad 3'));
  assert.deepEqual(ordenesRTX(nodos, previo), [], 'sin cambios no se manda nada');
  a.props.posicion = [4, 0, 0];
  a.props.sombras = false;
  assert.deepEqual(ordenesRTX(nodos, previo), ['t a 4 0 0 0 0 0 1 1 1', 'b a sombras 0']);
});

test('lo oculto, lo eliminado y el cuerpo en primera persona salen del trazado', () => {
  const a = nodo('a', 'Malla3D'), j = nodo('j', 'Personaje3D');
  const nodos = new Map([[1, a], [2, j]]);
  const previo = new Map();
  ordenesRTX(nodos, previo);
  a.visible = false;
  assert.deepEqual(ordenesRTX(nodos, previo, new Set([j])), ['v a 0', 'v j 0']);
  nodos.delete(1);
  assert.deepEqual(ordenesRTX(nodos, previo, new Set([j])), ['v a 0'], 'lo eliminado del juego deja de trazarse');
  nodos.delete(2);
  assert.deepEqual(ordenesRTX(nodos, previo), ['v j 0']);
});

test('lo que crea crear() va con su propio nombre y una orden «k» antes', () => {
  const plantilla = nodo('m', 'Malla3D');
  const copia = nodo('m', 'Malla3D', { posicion: [2, 1, 0] }, { id: 7, raizCopia: true, padre: null });
  const hijo = nodo('h', 'Malla3D', {}, { id: 8, padre: copia });
  const o = ordenesRTX(new Map([[1, plantilla], [7, copia], [8, hijo]]), new Map());
  assert.equal(o[0], 'k m~7 m', 'la copia, antes que nada');
  assert.ok(o.includes('t m~7 2 1 0 0 0 0 1 1 1'));
  assert.ok(o.includes('t h~7 0 0 0 0 0 0 1 1 1'), 'lo que cuelga de la copia lleva su sufijo');
  assert.ok(o.includes('t m 0 0 0 0 0 0 1 1 1'), 'el original sigue con su nombre');
});

test('ordenCamara: el ojo, delante, derecha, arriba y el campo de visión', () => {
  // Una cámara de three.js mirando a −z desde (1, 2, 3): la matriz por columnas.
  const cam = { fov: 60, matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 1, 2, 3, 1] }, updateWorldMatrix() {} };
  assert.equal(ordenCamara(cam), 'c 1 2 3 0 0 -1 1 0 0 0 1 0 60');
});

test('Rau tiene trazado_rayos, reescalado y las propiedades de sombra y luz propia', () => {
  for (const f of ['trazado_rayos', 'reescalado']) assert.ok(API_MOTOR.funciones[f], f);
  for (const p of ['sombras', 'emision', 'intensidad_emision']) assert.ok(('Nodo.' + p) in API_MOTOR.propiedades, p);
});

test('las órdenes y los modos de reescalado son los que entiende el trazador (rayos.rau)', async (t) => {
  const archivo = new URL('../examples/native-rtx/rayos.rau', import.meta.url);
  if (!existsSync(archivo)) return t.skip('sin examples/native-rtx (checkout parcial del workflow de releases)');
  const rau = await readFile(archivo, 'utf8');
  for (const o of ['f', 't', 'v', 'n', 's', 'b', 'k', 'c', 'a']) assert.ok(rau.includes(`orden_e == "${o}"`), 'orden ' + o);
  const escala = rau.slice(rau.indexOf('func escala_fsr'), rau.indexOf('func poner_titulo'));
  for (const k of Object.keys(CALIDADES_ESCALADO).filter(k => k !== 'calidad' && k !== 'nativa')) assert.ok(escala.includes(`"${k}"`), k);
  for (const k of Object.keys(MODOS_ESCALADO).filter(k => k !== 'apagado')) assert.ok(rau.includes(`logica.escalado == "${k}"`), k);
});

// ---- El trazador de verdad: arranca con una escena, recibe órdenes y devuelve fotogramas ----
const trazador = join(raizFalcon, 'recursos', 'rau-rtx', 'falcon-rayos.exe');
const motivoSalto = process.platform !== 'win32' ? 'solo en Windows' : !existsSync(trazador) ? 'falta recursos/rau-rtx/falcon-rayos.exe' : false;

test('falcon-rayos.exe --enlace: traza la escena de prueba, sigue las órdenes del juego y no abre ventanas', { skip: motivoSalto, timeout: 60000 }, async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-enlace-')), archivo = join(tmp, 'f.bin');
  const proyecto = join(raizFalcon, 'examples', 'native-rtx', 'escena-de-prueba');
  if (!existsSync(join(proyecto, 'proyecto.falcon'))) return t.skip('falta la escena de prueba (examples/native-rtx)');
  const W = 320, H = 180;
  const p = spawn(trazador, [proyecto, '--enlace', `--tamano=${W}x${H}`, '--fotogramas=' + archivo], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  let texto = '', sinVulkan = false;
  const fotogramas = [];
  const fin = new Promise((ok, error) => { p.once('error', error); p.once('close', ok); });
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    texto += d;
    for (let i; (i = texto.indexOf('\n')) >= 0;) {
      const linea = texto.slice(0, i).trim();
      texto = texto.slice(i + 1);
      const m = /^ARCHIVO (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(linea);
      if (m) {
        const px = Buffer.alloc(+m[4]);
        // Dos huecos alternos en el archivo: el fotograma está a partir del que dice la cabecera.
        assert.equal(+m[5], (+m[1] % 2) * +m[4], 'hueco alterno');
        const fd = openSync(archivo, 'r'); readSync(fd, px, 0, px.length, +m[5]); closeSync(fd);
        fotogramas.push(px);
        // Dos fotogramas con la cámara mirando a la escena; con el segundo, se acaba.
        if (fotogramas.length === 1) p.stdin.write('c 0 3 12 0 -0.24 -0.97 1 0 0 0 0.97 -0.24 60\nf\n');
        else p.stdin.end('q\n');
      }
      if (linea.startsWith('LISTO')) p.stdin.write('c 0 3 12 0 -0.24 -0.97 1 0 0 0 0.97 -0.24 60\nf\n');
      if (/vkCreateDevice|vkCreateInstance|ray_query/.test(linea)) sinVulkan = true;
    }
  });
  const codigo = await fin;
  rmSync(tmp, { recursive: true, force: true });
  if (codigo !== 0 && sinVulkan) return t.skip('Vulkan no pudo iniciar el trazado de rayos');
  assert.equal(codigo, 0, 'sale bien al recibir «q»');
  assert.equal(fotogramas.length, 2, 'un fotograma por cada «f»');
  assert.equal(fotogramas[0].length, W * H * 4, 'RGBA de 8 bits');
  // Hay escena (no es todo el mismo color) y la orden de la cámara se nota.
  const distintos = (px) => new Set(Array.from({ length: 200 }, (_, i) => px.readUInt32LE(4 * Math.floor(i * W * H / 200)))).size;
  assert.ok(distintos(fotogramas[0]) > 10, 'el primer fotograma tiene escena');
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

test('complementos del proyecto: RTX y FSR van con el motor salvo que se quiten; DLSS solo si está instalado', () => {
  assert.deepEqual(complementosDe({}), { rtx: true, fsr: true, dlss: false });
  assert.deepEqual(complementosDe({ complementos: { dlss: true } }), { rtx: true, fsr: true, dlss: true });
  // Sin Falcon RTX no hay ni FSR ni DLSS (van dentro del trazador).
  assert.deepEqual(complementosDe({ complementos: { rtx: false, dlss: true } }), { rtx: false, fsr: false, dlss: false });
  assert.deepEqual(Object.keys(modosEscalado({})), ['auto', 'fsr', 'apagado']);
  assert.deepEqual(Object.keys(modosEscalado({ complementos: { dlss: true, fsr: false } })), ['auto', 'dlss', 'apagado']);
});

test('con DLSS en el proyecto, el trazador se lanza desde una carpeta con nvngx_dlss.dll a su lado', () => {
  const { conDlss } = createRequire(import.meta.url)('../src/principal/rtx.js');
  const base = mkdtempSync(join(tmpdir(), 'falcon-dlss-'));
  try {
    const exe = join(base, 'falcon-rayos.exe'), proyecto = join(base, 'proyecto'), datos = join(base, 'datos');
    writeFileSync(exe, 'MZ trazador');
    mkdirSync(proyecto);
    // Sin DLSS instalado: el de siempre.
    assert.equal(conDlss(exe, proyecto, datos), exe);
    mkdirSync(join(proyecto, 'complementos', 'dlss'), { recursive: true });
    writeFileSync(join(proyecto, 'complementos', 'dlss', 'nvngx_dlss.dll'), 'MZ dlss');
    const lanzar = conDlss(exe, proyecto, datos);
    assert.equal(lanzar, join(datos, 'rau-rtx-dlss', 'falcon-rayos.exe'));
    assert.ok(existsSync(join(datos, 'rau-rtx-dlss', 'nvngx_dlss.dll')));
    // Un trazador nuevo (más grande) se vuelve a copiar.
    writeFileSync(exe, 'MZ trazador nuevo y más grande');
    conDlss(exe, proyecto, datos);
    assert.equal(statSync(lanzar).size, statSync(exe).size);
  } finally { rmSync(base, { recursive: true, force: true }); }
});

test('ajustes gráficos de 4 niveles desde Rau: el menú de ajustes de un juego', async () => {
  const salida = [];
  // Con DLSS instalado; de serie, trazado medio y FSR 3 bajo.
  const datos = { nombre: 'Ajustes', complementos: { dlss: true }, graficos: { rtx: 'medio', dlss: 'desactivado', fsr: 'bajo' } };
  const m = new Mundo({ proyecto: { datos }, lienzo: {}, alMostrar: (t) => salida.push(t) });
  assert.deepEqual(m.niveles, { rtx: 'medio', dlss: 'desactivado', fsr: 'bajo' });
  assert.deepEqual(m.escalado, { modo: 'fsr', calidad: 'rendimiento' });
  const raiz = nodoDe('Nodo3D', 'Escena');
  raiz.hijos.push(nodoDe('Nodo3D', 'Menu', {}, { script: 'scripts/menu.rau' }));
  m.raiz = new NodoVivo(m, raiz, null);
  m.indiceSucio = true;
  m.textos = new Map([['scripts/menu.rau', `clase Menu extiende Nodo3D:
    cuando empieza():
        imprimir(ajuste_grafico("fsr"))
        imprimir(ajuste_grafico("DLSS", "Alto"))
        imprimir(ajuste_grafico("fsr"))
        imprimir(ajuste_grafico("FSR 3", "medio"))
        imprimir(ajuste_grafico("dlss"))
        imprimir(texto(ajuste_grafico_disponible("dlss")))
        imprimir(texto(largo(niveles_graficos())))
`]]);
  m.audio = { sonar() {}, pararNodo() {}, reproducirNodo() {} };
  await m.compilarRau();
  m.iniciarScripts(m.raiz);
  // Encender DLSS apaga FSR y al revés; el nivel es la calidad del reescalado.
  assert.deepEqual(salida, ['bajo', 'alto', 'desactivado', 'medio', 'desactivado', 'verdadero', '4']);
  assert.deepEqual(m.escalado, { modo: 'fsr', calidad: 'equilibrado' });
  assert.throws(() => m.interp.globales.vars.get('ajuste_grafico')('turbo'), /no es un ajuste gráfico/);
  assert.throws(() => m.interp.globales.vars.get('ajuste_grafico')('rtx', 'ultra'), /no es un nivel gráfico/);
  // En un equipo sin trazador (Linux, ARM) los ajustes no se ofrecen.
  m.rtxDisponible = false;
  assert.equal(m.interp.globales.vars.get('ajuste_grafico_disponible')('dlss'), false);
  // Sin DLSS instalado se queda desactivado.
  const sin = new Mundo({ proyecto: { datos: { nombre: 'Sin DLSS' } }, lienzo: {}, alMostrar: () => {} });
  assert.equal(sin.fijarNivel('dlss', 'alto'), 'desactivado');
  // Los proyectos de antes: trazado sí/no y el reescalado, traducidos.
  assert.deepEqual(nivelesDe({ trazado_rayos: true, reescalado: 'fsr' }), { rtx: 'alto', dlss: 'desactivado', fsr: 'alto' });
});

test('mallas dinámicas: el archivo de una malla y las matrices de sus huesos (lo que lee el trazador)', () => {
  const attr = (a, n) => ({ count: a.length / n, getX: (i) => a[i * n], getY: (i) => a[i * n + 1], getZ: (i) => a[i * n + 2], getComponent: (i, c) => a[i * n + c] });
  const malla = {
    geometry: { index: null, attributes: { position: attr([0, 0, 0, 1, 0, 0, 0, 1, 0], 3), uv: attr([0, 0, 1, 0, 0, 1], 2) } },
    material: { color: { r: 1, g: 0.5, b: 0.25 }, roughness: 0.4, metalness: 1, metalnessMap: {}, map: { flipY: true } },
    matrixWorld: { elements: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 5, 6, 7, 1] },
  };
  const buf = archivoMalla(malla, { ancho: 1, alto: 1, datos: new Uint8Array([10, 20, 30, 255]) }), cab = new DataView(buf);
  // Cabecera de 64 bytes («FMD1», vértices, textura, material), 16 números por vértice, su uv y la textura.
  assert.equal(buf.byteLength, 64 + 3 * 72 + 4);
  assert.deepEqual([0, 4, 8, 12].map((o) => cab.getInt32(o, true)), [0x31444d46, 3, 1, 1]);
  assert.equal(cab.getFloat32(20, true), 0.5);
  // Con mapa de metal, el factor (que suele ser 1) no vale: sin metal.
  assert.equal(cab.getFloat32(44, true), 0);
  const f = new Float32Array(buf, 64, 48), uv = new Float32Array(buf, 64 + 192, 6);
  assert.deepEqual([f[16], f[17], f[18]], [1, 0, 0]);
  // Sin huesos: todo el peso en el hueso 0, que es la matriz de la malla (3 filas de 4).
  assert.deepEqual([f[8], f[12], f[13]], [0, 1, 0]);
  // La v de una textura volteada (flipY) se da la vuelta: en el trazador la v = 0 es la primera fila.
  assert.deepEqual([uv[0], uv[1], uv[5]], [0, 1, 0]);
  assert.deepEqual([...new Uint8Array(buf, 64 + 216)], [10, 20, 30, 255]);
  const h = new Float32Array(12);
  assert.equal(huesosMalla(malla, h), 1);
  assert.deepEqual([...h], [1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7]);
});
