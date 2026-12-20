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
import { ordenesRTX, ordenesHuecos, ordenCamara, MODOS_ESCALADO, CALIDADES_ESCALADO, complementosDe, modosEscalado, nivelesDe, archivoMalla, huesosMalla } from '../src/motor/rtx.js';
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
  let texto = '';
  const fotogramas = [];
  const fin = new Promise((ok) => p.on('exit', ok));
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
      if (/vkCreateDevice|vkCreateInstance|ray_query/.test(linea)) t.skip('esta gráfica no tiene trazado de rayos por hardware');
    }
  });
  const codigo = await fin;
  rmSync(tmp, { recursive: true, force: true });
  if (t.skipped) return;
  assert.equal(codigo, 0, 'sale bien al recibir «q»');
  assert.equal(fotogramas.length, 2, 'un fotograma por cada «f»');
  assert.equal(fotogramas[0].length, W * H * 4, 'RGBA de 8 bits');
  // Hay escena (no es todo el mismo color) y la orden de la cámara se nota.
  const distintos = (px) => new Set(Array.from({ length: 200 }, (_, i) => px.readUInt32LE(4 * Math.floor(i * W * H / 200)))).size;
  assert.ok(distintos(fotogramas[0]) > 10, 'el primer fotograma tiene escena');
});

test('falcon-rayos.exe --enlace --compartir: la imagen va a texturas compartidas cuando el juego lo pide, y el archivo sigue de respaldo', { skip: motivoSalto, timeout: 60000 }, async (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-compartida-')), archivo = join(tmp, 'f.bin');
  const proyecto = join(raizFalcon, 'examples', 'native-rtx', 'escena-de-prueba');
  if (!existsSync(join(proyecto, 'proyecto.falcon'))) return t.skip('falta la escena de prueba (examples/native-rtx)');
  // El «juego» es esta prueba: el trazador deja los manejadores de sus texturas en este proceso.
  const p = spawn(trazador, [proyecto, '--enlace', '--tamano=320x180', '--fotogramas=' + archivo, '--compartir=' + process.pid], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const lineas = [];
  let texto = '', compartida = null, sin = '';
  const fin = new Promise((ok) => p.on('exit', ok));
  // Por el archivo, la comprobación (los dos caminos a la vez), por las texturas, y de vuelta al archivo.
  const guion = ['f', 'C 2\nf', 'f', 'f', 'C 0\nf'];
  const seguir = () => { const o = guion.shift(); if (o) p.stdin.write(o + '\n'); else p.stdin.end('q\n'); };
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    texto += d;
    for (let i; (i = texto.indexOf('\n')) >= 0;) {
      const linea = texto.slice(0, i).trim();
      texto = texto.slice(i + 1);
      if (/^COMPARTIDA /.test(linea)) compartida = linea.split(' ').slice(1).map(Number);
      if (/^compartida: no/.test(linea)) sin = linea;
      if (/vkCreateDevice|vkCreateInstance|ray_query/.test(linea)) t.skip('esta gráfica no tiene trazado de rayos por hardware');
      if (linea.startsWith('LISTO')) { if (compartida) seguir(); else p.stdin.end('q\n'); }
      const f = /^(ARCHIVO|TEXTURA) (\d+) /.exec(linea);
      if (!f) continue;
      lineas.push(linea.split(' ').slice(0, 2).join(' '));
      // El fotograma de la comprobación da dos líneas: se sigue con la segunda.
      if (!(f[1] === 'ARCHIVO' && +f[2] === 2)) seguir();
    }
  });
  const codigo = await fin;
  rmSync(tmp, { recursive: true, force: true });
  if (t.skipped) return;
  if (!compartida) return t.skip('esta gráfica no comparte texturas con Direct3D: ' + sin);
  assert.equal(codigo, 0, 'sale bien al recibir «q»');
  // «COMPARTIDA ancho alto» y cuatro manejadores, distintos y válidos en este proceso.
  assert.deepEqual(compartida.slice(0, 2), [320, 180]);
  assert.equal(new Set(compartida.slice(2)).size, 4, 'cuatro texturas');
  assert.ok(compartida.slice(2).every(h => Number.isInteger(h) && h > 0));
  assert.deepEqual(lineas, ['ARCHIVO 1', 'ARCHIVO 2', 'TEXTURA 2', 'TEXTURA 3', 'TEXTURA 4', 'ARCHIVO 5']);
});

test('falcon-rayos.exe --enlace: una malla en modo «hueco» abre el sólido que toca, y si se aparta, se cierra', { skip: motivoSalto, timeout: 60000 }, async (t) => {
  // Un muro gris delante de una pantalla roja que brilla, visto de frente; en el centro del muro, un hueco que lo atraviesa.
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-huecos-')), archivo = join(tmp, 'f.bin');
  const nodo = (id, tipo, props, hijos = []) => ({ id, nombre: id, tipo, props, hijos, visible: true });
  const malla = (id, posicion, escala, extra) => nodo(id, 'Malla3D', { posicion, rotacion: [0, 0, 0], escala, malla: 'cubo', color: '#808080', ...extra });
  mkdirSync(join(tmp, 'escenas'));
  writeFileSync(join(tmp, 'proyecto.falcon'), JSON.stringify({ formato: 'falcon-proyecto', nombre: 'Huecos', escena_principal: 'escenas/e.fscn' }));
  writeFileSync(join(tmp, 'escenas', 'e.fscn'), JSON.stringify({ formato: 'falcon-escena', version: 1, tipo: '3D', raiz: nodo('raiz', 'Nodo3D', { posicion: [0, 0, 0], rotacion: [0, 0, 0], escala: [1, 1, 1] }, [
    nodo('entorno', 'Entorno', { cielo: '#000000', horizonte: '#000000', ambiente: 0.2, exposicion_automatica: false, resplandor: false }),
    nodo('sol', 'Luz3D', { posicion: [0, 5, 10], rotacion: [-20, 0, 0], escala: [1, 1, 1], tipo_luz: 'sol', intensidad: 2, color: '#FFFFFF' }),
    malla('muro', [0, 0, 0], [8, 8, 0.5], {}),
    malla('pantalla', [0, 0, -3], [8, 8, 0.2], { color: '#FF0000', emision: '#FF0000', intensidad_emision: 3 }),
    malla('hueco', [0, 0, 0], [1.5, 1.5, 2], { modo: 'hueco' }),
    // Otro hueco, oculto: no recorta.
    { ...malla('oculto', [2.5, 0, 0], [1, 1, 2], { modo: 'hueco' }), visible: false },
  ]) }));
  const W = 320, H = 180;
  const p = spawn(trazador, [tmp, '--enlace', `--tamano=${W}x${H}`, '--fotogramas=' + archivo], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  // Mirando al muro desde z = 6: ojo, delante, derecha, arriba y campo de visión.
  const camara = 'c 0 0 6 0 0 -1 1 0 0 0 1 0 60\n';
  // Sin que el juego diga qué recorta el hueco (no recorta nada: lo que solo pasa por él queda entero); cuando lo
  // dice («x»); con el hueco apartado a un lado (se abre allí y se cierra en el centro) y oculto.
  const pasos = ['', 'x muro hueco oculto\n', 't hueco 2.5 0 0 0 0 0 1.5 1.5 2\n', 'v hueco 0\n'];
  const fotos = [];
  let texto = '', salto = '';
  const fin = new Promise((ok) => p.on('exit', ok));
  // El color (r, g, b) de un punto de la imagen, en fracciones de su ancho y su alto.
  const punto = (px, fx, fy) => { const o = 4 * (Math.floor(fy * H) * W + Math.floor(fx * W)); return [px[o], px[o + 1], px[o + 2]]; };
  const pedir = () => { const orden = pasos.shift(); if (orden === undefined) p.stdin.end('q\n'); else p.stdin.write(orden + camara + 'f\n' + 'f\n' + 'f\n'); };
  let pendientes = 0;
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    texto += d;
    for (let i; (i = texto.indexOf('\n')) >= 0;) {
      const linea = texto.slice(0, i).trim();
      texto = texto.slice(i + 1);
      if (/vkCreateDevice|vkCreateInstance|ray_query/.test(linea)) salto = 'esta gráfica no tiene trazado de rayos por hardware';
      if (linea.startsWith('LISTO')) { pendientes = 3; pedir(); }
      const m = /^ARCHIVO (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(linea);
      if (!m) continue;
      // De cada paso, el tercer fotograma (los dos primeros dejan asentarse lo acumulado).
      if (--pendientes > 0) continue;
      const px = Buffer.alloc(+m[4]), fd = openSync(archivo, 'r');
      readSync(fd, px, 0, px.length, +m[5]); closeSync(fd);
      fotos.push(px);
      pendientes = 3;
      pedir();
    }
  });
  const codigo = await fin;
  rmSync(tmp, { recursive: true, force: true });
  if (salto) return t.skip(salto);
  assert.equal(codigo, 0, 'sale bien al recibir «q»');
  assert.equal(fotos.length, 4);
  const [sinPareja] = fotos.splice(0, 1);
  assert.ok(!(punto(sinPareja, 0.5, 0.5)[0] > 150 && punto(sinPareja, 0.5, 0.5)[1] < 80), 'un hueco no recorta lo que el juego no le ha dado: ' + punto(sinPareja, 0.5, 0.5));
  const rojo = ([r, g, b]) => r > 150 && g < 80 && b < 80, gris = ([r, g, b]) => r > 40 && Math.abs(r - g) < 25 && Math.abs(g - b) < 25;
  // El centro del muro, el punto donde queda el hueco al apartarlo (x = 2,5 m) y una esquina.
  const centro = fotos.map(f => punto(f, 0.5, 0.5)), lado = fotos.map(f => punto(f, 0.7, 0.5)), esquina = fotos.map(f => punto(f, 0.2, 0.2));
  assert.ok(rojo(centro[0]), 'por el hueco se ve la pantalla de detrás: ' + centro[0]);
  assert.ok(gris(lado[0]) && gris(esquina[0]), `el resto del muro sigue ahí (y el hueco oculto no recorta): ${lado[0]} · ${esquina[0]}`);
  assert.ok(gris(centro[1]) && rojo(lado[1]), `al apartar el hueco, se cierra donde estaba y se abre donde está: ${centro[1]} · ${lado[1]}`);
  assert.ok(gris(centro[2]) && gris(lado[2]), `oculto, deja de recortar: ${centro[2]} · ${lado[2]}`);
});

test('falcon-rayos.exe --enlace: un modelo que manda el juego se recorta por la transparencia de su textura', { skip: motivoSalto, timeout: 60000 }, async (t) => {
  // Una pantalla roja que brilla y, delante, un plano que manda el juego (orden «M») con una textura de dos píxeles:
  // el de la izquierda, verde; el de la derecha, transparente. Primero recortado por su textura y luego sin recortar.
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-recorte-')), archivo = join(tmp, 'f.bin');
  const nodo = (id, tipo, props, hijos = []) => ({ id, nombre: id, tipo, props, hijos, visible: true });
  mkdirSync(join(tmp, 'escenas'));
  writeFileSync(join(tmp, 'proyecto.falcon'), JSON.stringify({ formato: 'falcon-proyecto', nombre: 'Recorte', escena_principal: 'escenas/e.fscn' }));
  writeFileSync(join(tmp, 'escenas', 'e.fscn'), JSON.stringify({ formato: 'falcon-escena', version: 1, tipo: '3D', raiz: nodo('raiz', 'Nodo3D', { posicion: [0, 0, 0], rotacion: [0, 0, 0], escala: [1, 1, 1] }, [
    nodo('entorno', 'Entorno', { cielo: '#000000', horizonte: '#000000', ambiente: 0.2, exposicion_automatica: false, resplandor: false }),
    nodo('pantalla', 'Malla3D', { posicion: [0, 0, -3], rotacion: [0, 0, 0], escala: [8, 8, 0.2], malla: 'cubo', color: '#FF0000', emision: '#FF0000', intensidad_emision: 3 }),
  ]) }));
  const attr = (a, n) => ({ count: a.length / n, getX: (i) => a[i * n], getY: (i) => a[i * n + 1], getZ: (i) => a[i * n + 2], getComponent: (i, c) => a[i * n + c] });
  // Un cuadrado de 4 m mirando a la cámara (+z), con la u de izquierda a derecha.
  const plano = (alphaTest) => ({
    geometry: { index: null, attributes: { position: attr([-2, -2, 0, 2, -2, 0, 2, 2, 0, -2, -2, 0, 2, 2, 0, -2, 2, 0], 3), normal: attr([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3), uv: attr([0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1], 2) } },
    material: { color: { r: 1, g: 1, b: 1 }, roughness: 0.9, metalness: 0, alphaTest, map: { flipY: false } },
  });
  const textura = { ancho: 2, alto: 1, datos: new Uint8Array([0, 255, 0, 255, 0, 255, 0, 0]) };
  writeFileSync(join(tmp, 'recortada.bin'), Buffer.from(archivoMalla(plano(0.5), textura)));
  writeFileSync(join(tmp, 'entera.bin'), Buffer.from(archivoMalla(plano(0), textura)));
  // Los huesos: una malla sin huesos lleva uno, su matriz (aquí, la identidad: 3 filas de 4).
  writeFileSync(join(tmp, 'huesos.bin'), Buffer.from(new Float32Array([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0]).buffer));
  const W = 320, H = 180;
  const p = spawn(trazador, [tmp, '--enlace', `--tamano=${W}x${H}`, '--fotogramas=' + archivo], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const camara = 'c 0 0 6 0 0 -1 1 0 0 0 1 0 60\n';
  const pasos = [
    `H ${join(tmp, 'huesos.bin')}\nM g1 ${join(tmp, 'recortada.bin')}\nM g2 ${join(tmp, 'entera.bin')}\ni m1 g1\nh m1 1 0\nv m1 1\n`,
    'v m1 0\ni m2 g2\nh m2 1 0\nv m2 1\n',
  ];
  const fotos = [], avisos = [];
  let texto = '', salto = '', pendientes = 0;
  const fin = new Promise((ok) => p.on('exit', ok));
  const punto = (px, fx, fy) => { const o = 4 * (Math.floor(fy * H) * W + Math.floor(fx * W)); return [px[o], px[o + 1], px[o + 2]]; };
  const pedir = () => { const orden = pasos.shift(); if (orden === undefined) p.stdin.end('q\n'); else p.stdin.write(orden + camara + 'f\n' + 'f\n' + 'f\n' + 'f\n'); };
  p.stdout.setEncoding('utf8');
  p.stdout.on('data', (d) => {
    texto += d;
    for (let i; (i = texto.indexOf('\n')) >= 0;) {
      const linea = texto.slice(0, i).trim();
      texto = texto.slice(i + 1);
      if (/vkCreateDevice|vkCreateInstance|ray_query/.test(linea)) salto = 'esta gráfica no tiene trazado de rayos por hardware';
      if (/^malla /.test(linea)) avisos.push(linea);
      if (linea.startsWith('LISTO')) { pendientes = 4; pedir(); }
      const m = /^ARCHIVO (\d+) (\d+) (\d+) (\d+) (\d+)$/.exec(linea);
      if (!m || --pendientes > 0) continue;
      const px = Buffer.alloc(+m[4]), fd = openSync(archivo, 'r');
      readSync(fd, px, 0, px.length, +m[5]); closeSync(fd);
      fotos.push(px);
      pendientes = 4;
      pedir();
    }
  });
  const codigo = await fin;
  rmSync(tmp, { recursive: true, force: true });
  if (salto) return t.skip(salto);
  assert.equal(codigo, 0, 'sale bien al recibir «q»');
  assert.deepEqual(avisos, []);
  assert.equal(fotos.length, 2);
  const rojo = ([r, g, b]) => r > 150 && g < 80 && b < 80;
  // El plano ocupa el centro: su mitad izquierda (el píxel verde) y su mitad derecha (el transparente).
  const izquierda = fotos.map(f => punto(f, 0.42, 0.5)), derecha = fotos.map(f => punto(f, 0.58, 0.5)), fuera = fotos.map(f => punto(f, 0.5, 0.15));
  assert.ok(rojo(fuera[0]) && rojo(fuera[1]), 'por encima del plano se ve la pantalla: ' + fuera);
  assert.ok(!rojo(izquierda[0]) && izquierda[0][1] > izquierda[0][0], 'lo opaco de la textura tapa (y es verde): ' + izquierda[0]);
  assert.ok(rojo(derecha[0]), 'por lo transparente se ve la pantalla de detrás: ' + derecha[0]);
  assert.ok(!rojo(izquierda[1]) && !rojo(derecha[1]), `sin recortar, el plano entero tapa: ${izquierda[1]} · ${derecha[1]}`);
});

test('ordenesHuecos: le dice al trazador qué huecos recortan cada malla, solo cuando cambia', () => {
  const muro = { id: 'muro', tipo: 'Malla3D', props: {} }, puerta = { id: 'puerta', tipo: 'Malla3D', props: { modo: 'hueco' } }, silla = { id: 'silla', tipo: 'Malla3D', props: {} };
  const malla = (huecosNodos) => ({ userData: { malla: { userData: { huecosNodos } } } });
  const escena = { nodos: new Map([['muro', muro], ['puerta', puerta], ['silla', silla]]), objetos: new Map([['muro', malla([puerta])], ['puerta', malla(undefined)], ['silla', malla([])]]) };
  const previo = new Map();
  assert.deepEqual(ordenesHuecos(escena, previo), ['x muro puerta']);
  assert.deepEqual(ordenesHuecos(escena, previo), [], 'sin cambios no se manda nada');
  // El hueco se oculta: la escena deja de contarlo y el muro se cierra.
  escena.objetos.set('muro', malla([]));
  // Y el hueco, que ya no tiene nada que restar, deja de trazarse (su forma no es «opaca»: costaba cada rayo que la cruzaba).
  assert.deepEqual(ordenesHuecos(escena, previo), ['x muro', 'v puerta 0']);
  assert.deepEqual(ordenesHuecos(escena, previo), []);
  // Si el juego dice en ese fotograma que el hueco se ve, se le vuelve a quitar; y cuando vuelve a recortar algo, vuelve.
  assert.deepEqual(ordenesHuecos(escena, previo, ['v puerta 1']), ['v puerta 0']);
  escena.objetos.set('muro', malla([puerta]));
  assert.deepEqual(ordenesHuecos(escena, previo), ['x muro puerta', 'v puerta 1']);
  // Cuando el trazador ya tiene la malla recortada (la manda el juego como triángulos opacos), no hay nada que restarle.
  escena.objetos.get('muro').userData.malla.userData.rtxViva = true;
  assert.deepEqual(ordenesHuecos(escena, previo), ['x muro', 'v puerta 0']);
});

test('ordenesRTX: un nodo quieto no rehace sus órdenes, y si se vacía lo enviado se manda todo otra vez', () => {
  const a = { idOrigen: 'a', props: { posicion: [1, 2, 3], rotacion: [0, 0, 0], escala: [1, 1, 1], color: '#ffffff' }, visible: true };
  const b = { idOrigen: 'b', props: { posicion: [0, 0, 0] }, visible: true };
  const nodos = new Map([[1, a], [2, b]]), previo = new Map();
  const todo = ordenesRTX(nodos, previo);
  assert.equal(todo.length, 5, 't y v de cada uno, y el color de a');
  assert.deepEqual(ordenesRTX(nodos, previo), []);
  // Cambiar el vector entero o uno de sus números se nota igual.
  a.props.posicion[1] = 5;
  assert.deepEqual(ordenesRTX(nodos, previo), ['t a 1 5 3 0 0 0 1 1 1']);
  b.props.posicion = [0, 0, 7];
  assert.deepEqual(ordenesRTX(nodos, previo), ['t b 0 0 7 0 0 0 1 1 1']);
  // Un nodo que deja la escena y otro que entra, en el mismo fotograma.
  const c = { idOrigen: 'c', props: { posicion: [9, 0, 0] }, visible: true };
  nodos.delete(2); nodos.set(3, c);
  assert.deepEqual(ordenesRTX(nodos, previo), ['t c 9 0 0 0 0 0 1 1 1', 'v c 1', 'v b 0']);
  assert.deepEqual(ordenesRTX(nodos, previo), []);
  // El trazador arranca de nuevo (EnlaceRTX.iniciar vacía `previo`): no sabe nada.
  previo.clear();
  assert.equal(ordenesRTX(nodos, previo).length, 5);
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
  // Detrás del material: si la textura recorta la malla (alphaTest, el «MASK» de glTF) y si no da sombra.
  assert.deepEqual([cab.getFloat32(48, true), cab.getFloat32(52, true)], [0, 0]);
  const recortada = new DataView(archivoMalla({ ...malla, castShadow: false, material: { ...malla.material, alphaTest: 0.5 } }, { ancho: 1, alto: 1, datos: new Uint8Array(4) }));
  assert.deepEqual([recortada.getFloat32(48, true), recortada.getFloat32(52, true)], [1, 1]);
  assert.equal(new DataView(archivoMalla({ ...malla, material: { ...malla.material, alphaTest: 0.5 } })).getFloat32(48, true), 0, 'sin textura no hay nada que recortar');
  const h = new Float32Array(12);
  assert.equal(huesosMalla(malla, h), 1);
  assert.deepEqual([...h], [1, 0, 0, 5, 0, 1, 0, 6, 0, 0, 1, 7]);
});
