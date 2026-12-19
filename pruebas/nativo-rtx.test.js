// El ejemplo de trazado de rayos por hardware hecho solo con Rau (examples/native-rtx) compila, carga una escena
// de Falcon (.fscn), corre y la dibuja.
// Necesita Windows, el compilador de Rau (RAU_DIR / RAU, ver herramientas/rtx-nativo.mjs) y una gráfica con trazado
// de rayos; si falta algo, se salta.
import test from 'node:test';
import { ejecutarRau } from './ejecutar-rau.js';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { deflateSync } from 'node:zlib';
import { fileURLToPath } from 'node:url';

// En CI Lavapipe traza los píxeles por CPU. Conservamos resolución, duración simulada y aserciones.
const tiempoVisor = process.env.VK_DRIVER_FILES?.includes('lvp_icd') ? 150000 : 60000;
const raiz = fileURLToPath(new URL('..', import.meta.url));
// El workflow de releases descarga solo src/, pruebas/, herramientas/…: sin examples/native-rtx no hay nada que probar.
const sinEjemplo = !existsSync(join(raiz, 'examples', 'native-rtx', 'rayos.rau')) && 'este checkout no trae examples/native-rtx';

/** Un PNG de `ancho` × `alto` de un solo color [r, g, b] (RGB de 8 bits, sin filtro). */
function pngLiso(ancho, alto, rgb) {
  const crc = (b) => { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xEDB88320 & -(c & 1)); } return ~c >>> 0; };
  const trozo = (tipo, datos) => {
    const t = Buffer.concat([Buffer.from(tipo, 'latin1'), datos]), b = Buffer.alloc(12 + datos.length);
    b.writeUInt32BE(datos.length, 0); t.copy(b, 4); b.writeUInt32BE(crc(t), 8 + datos.length);
    return b;
  };
  const cab = Buffer.alloc(13);
  cab.writeUInt32BE(ancho, 0); cab.writeUInt32BE(alto, 4); cab[8] = 8; cab[9] = 2;
  const filas = Buffer.concat(Array.from({ length: alto }, () => Buffer.from([0, ...Array.from({ length: ancho }, () => rgb).flat()])));
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), trozo('IHDR', cab), trozo('IDAT', deflateSync(filas)), trozo('IEND', Buffer.alloc(0))]);
}

/** Un WAV de 0,2 s (PCM de 16 bits, mono, 22 050 Hz) con un pitido de 880 Hz. */
function wavDePrueba() {
  const n = 4410, b = Buffer.alloc(44 + 2 * n);
  b.write('RIFF', 0); b.writeUInt32LE(36 + 2 * n, 4); b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(22050, 24); b.writeUInt32LE(44100, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34);
  b.write('data', 36); b.writeUInt32LE(2 * n, 40);
  for (let i = 0; i < n; i++) b.writeInt16LE(Math.round(Math.sin(i * 2 * Math.PI * 880 / 22050) * 8000), 44 + 2 * i);
  return b;
}

const fisica = process.env.FALCON_GPU_FISICA === '1';
test('trazado Vulkan en Rau', { skip: !fisica && (sinEjemplo || (process.platform !== 'win32' && 'solo en Windows')) }, (t) => {
  if (fisica) assert.equal(process.platform, 'win32', 'La prueba de GPU física requiere Windows x64 y Vulkan');
  const c = spawnSync(process.execPath, [join(raiz, 'herramientas/rtx-nativo.mjs')], { encoding: 'utf8', env: { ...process.env, GLSLANG: '' } });
  if (!fisica && c.status !== 0 && /Falta el compilador/.test(c.stderr)) return t.skip('falta el compilador de Rau para Windows x64 (RAU_DIR / RAU)');
  assert.equal(c.status, 0, c.stdout + c.stderr);
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-rtx-')), bmp = join(tmp, 'rayos.bmp');
  try {
    const r = spawnSync(join(raiz, 'examples/native-rtx/build/falcon-rayos.exe'), [join(raiz, 'examples/native-rtx/escena-de-prueba'), '--segundos=1.5', '--captura=' + bmp, '--sin-vsync', ...(fisica ? ['--gpu-fisica'] : [])], { encoding: 'utf8', timeout: tiempoVisor });
    if (!fisica && r.status !== 0 && /vkCreateDevice|vkCreateInstance/.test(r.stdout)) return t.skip('esta gráfica no tiene trazado de rayos por hardware');
    if (!fisica && process.env.VK_DRIVER_FILES?.includes('lvp_icd')) {
      const cpu = spawnSync(join(raiz, 'examples/native-rtx/build/falcon-rayos.exe'),
        [join(raiz, 'examples/native-rtx/escena-de-prueba'), '--gpu-fisica', '--segundos=0.1'], { encoding: 'utf8', timeout: tiempoVisor });
      assert.equal(cpu.status, 1, cpu.stdout + cpu.stderr);
      assert.match(cpu.stdout, /se requiere una GPU/);
    }
    assert.equal(r.status, 0, r.stdout + r.stderr);
    const info = r.stdout.split(/\r?\n/).filter(l => /^(Gr.fica:|Vulkan deviceType:)/.test(l)).join(' ');
    t.diagnostic(info);
    if (fisica) {
      assert.match(info, /Vulkan deviceType:\s*[12]\s+vendorID:/);
      assert.doesNotMatch(info, /lavapipe|llvmpipe|swiftshader|software renderer/i);
    }
    // 17: el cubo oculto también se carga (empieza sin verse; la lógica del juego puede mostrarlo).
    assert.match(r.stdout, /17 piezas, \d+ tri.ngulos, 2 luces, 1280.720: \d+ fotogramas/);
    assert.ok(existsSync(bmp), 'guarda la imagen');
    // La imagen no es un color liso: hay cielo, suelo, objetos, sombras y reflejos (BGRA desde el byte 54).
    const b = readFileSync(bmp), colores = new Set();
    for (let i = 54; i < b.length; i += 4 * 997) colores.add(b.readUInt32LE(i));
    assert.ok(colores.size > 20, `solo ${colores.size} colores distintos`);
    // Maximizar la ventana no cierra el juego: la cadena de intercambio se rehace con el tamaño nuevo.
    const m = spawnSync(join(raiz, 'examples/native-rtx/build/falcon-rayos.exe'), [join(raiz, 'examples/native-rtx/escena-de-prueba'), '--segundos=1.5', '--sin-vsync', '--maximizar=0.4'], { encoding: 'utf8', timeout: tiempoVisor });
    assert.equal(m.status, 0, m.stdout + m.stderr);
    assert.match(m.stdout, /ventana: \d+×\d+/);
    assert.doesNotMatch(m.stdout, /ha fallado/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// «Exportar» con la plataforma 100 % Rau deja una carpeta con el .exe y el proyecto en `juego/`; el .exe se abre sin
// argumentos (como lo abre un jugador), también desde una ruta con espacios y tildes.
test('exportar un juego 3D 100 % en Rau: .exe nativo + juego/', { skip: sinEjemplo || (process.platform !== 'win32' && 'solo en Windows'), timeout: 300000 }, async (t) => {
  const { exportarJuego } = createRequire(import.meta.url)('../src/principal/exportar.js');
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-exportar-rau-')), destino = join(tmp, 'Mis juegos con tilde á');
  try {
    let salidas;
    try {
      salidas = await exportarJuego({
        proyecto: join(raiz, 'examples/native-rtx/escena-de-prueba'), destino, plataformas: ['win32-x64-rau'], nombre: 'Mi juego', version: '1.2.3',
        raizApp: raiz, icono: join(raiz, 'recursos/icono.ico'), licenciaPublicacion: false, progreso: () => {},
      });
    } catch (e) {
      if (/Falta el compilador/.test(e.message)) return t.skip('falta el compilador de Rau para Windows x64 (RAU_DIR / RAU)');
      throw e;
    }
    const exe = join(destino, 'Mi juego-win32-x64-rau', 'Mi juego.exe');
    assert.equal(salidas[0].ejecutable, exe);
    assert.ok(existsSync(join(destino, 'Mi juego-win32-x64-rau', 'juego', 'proyecto.falcon')), 'lleva el proyecto');
    const r = spawnSync(exe, ['--segundos=1', '--sin-vsync'], { encoding: 'utf8', timeout: tiempoVisor });
    if (r.status !== 0 && /vkCreateDevice|vkCreateInstance/.test(r.stdout)) return t.skip('esta gráfica no tiene trazado de rayos por hardware');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /17 piezas, \d+ tri.ngulos, 2 luces/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// Varias escenas, señales y datos guardados en el .exe nativo: la escena 1 guarda, emite una señal (la recibe otro
// script) y va a «nivel2» con sus puntos; la escena 2, lanzada como la lanza el .exe, los recibe y lee lo guardado.
test('juego nativo: cambiar de escena, señales y guardar', { skip: sinEjemplo || (process.platform !== 'win32' && 'solo en Windows'), timeout: 300000 }, (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-escenas-')), proyecto = join(tmp, 'proyecto');
  try {
    cpSync(join(raiz, 'examples/native-rtx/escena-de-prueba'), proyecto, { recursive: true });
    mkdirSync(join(proyecto, 'scripts'));
    writeFileSync(join(proyecto, 'scripts/uno.rau'), [
      'clase Uno extiende Nodo3D:',
      '    cuando empieza():',
      '        guardar("record", "12")',
      '        ganar_puntos(3)',
      '        emitir("hola", "desde uno")',
      '        cambiar_escena("nivel2")',
      '',
    ].join('\n'));
    writeFileSync(join(proyecto, 'scripts/oyente.rau'), 'clase Oyente extiende Nodo3D:\n    cuando recibe("hola", datos):\n        imprimir("recibe: " + datos)\n');
    writeFileSync(join(proyecto, 'scripts/dos.rau'), 'clase Dos extiende Nodo3D:\n    cuando empieza():\n        imprimir("nivel2: puntos " + texto(puntos()) + ", record " + cargar("record", "?"))\n');
    const fscn = join(proyecto, 'escenas/prueba.fscn'), escena = JSON.parse(readFileSync(fscn, 'utf8'));
    const nivel2 = JSON.parse(JSON.stringify(escena));
    escena.raiz.script = 'scripts/uno.rau';
    escena.raiz.hijos.push({ id: 'oyente', nombre: 'Oyente', tipo: 'Nodo3D', props: {}, hijos: [], script: 'scripts/oyente.rau' });
    nivel2.raiz.script = 'scripts/dos.rau';
    writeFileSync(fscn, JSON.stringify(escena, null, 1));
    writeFileSync(join(proyecto, 'escenas/nivel2.fscn'), JSON.stringify(nivel2, null, 1));
    const c = spawnSync(process.execPath, [join(raiz, 'herramientas/rtx-nativo.mjs'), '--proyecto=' + proyecto], { encoding: 'utf8', env: { ...process.env, GLSLANG: '' } });
    if (c.status !== 0 && /Falta el compilador/.test(c.stderr)) return t.skip('falta el compilador de Rau para Windows x64 (RAU_DIR / RAU)');
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(c.stdout, /clases Uno, Oyente, Dos/);
    const exe = join(raiz, 'examples/native-rtx/build/falcon-rayos.exe');
    // La escena 1: la señal llega y pide la escena 2 (con --no-relanzar solo lo dice y se cierra).
    const r = spawnSync(exe, [proyecto, '--sin-vsync', '--no-relanzar'], { encoding: 'utf8', timeout: tiempoVisor });
    if (r.status !== 0 && /vkCreateDevice|vkCreateInstance/.test(r.stdout)) return t.skip('esta gráfica no tiene trazado de rayos por hardware');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /recibe: desde uno/);
    assert.match(r.stdout, /escena: escenas\/nivel2\.fscn/);
    assert.equal(readFileSync(join(proyecto, '.guardado'), 'utf8'), 'record=12');
    // La escena 2, como la lanza el .exe: con los puntos de la 1 y lo guardado.
    const r2 = spawnSync(exe, [proyecto, 'escenas/nivel2.fscn', '--puntos=3', '--segundos=0.5', '--sin-vsync'], { encoding: 'utf8', timeout: tiempoVisor });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.match(r2.stdout, /nivel2: puntos 3, record 12/);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    spawnSync(process.execPath, [join(raiz, 'herramientas/rtx-nativo.mjs')], { encoding: 'utf8', env: { ...process.env, GLSLANG: '' } });
  }
});

// Lo que el anfitrión nativo acepta pero no hace (animaciones…) compila, y se avisa; lo que sí hace (crear) no.
test('la lógica nativa avisa de lo que el juego 100 % Rau todavía no hace', { skip: sinEjemplo }, async () => {
  const { generarLogica3d } = await import('../herramientas/logica-nativa-3d.mjs');
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-avisos-')), proyecto = join(tmp, 'proyecto');
  try {
    cpSync(join(raiz, 'examples/native-rtx/escena-de-prueba'), proyecto, { recursive: true });
    mkdirSync(join(proyecto, 'scripts'));
    writeFileSync(join(proyecto, 'scripts/salta.rau'), 'clase Salta extiende Nodo3D:\n    cuando se_pulsa("saltar"):\n        yo.animar_3d("correr")\n        crear("bala", 0.0, 0.0, 0.0)\n');
    const fscn = join(proyecto, 'escenas/prueba.fscn'), escena = JSON.parse(readFileSync(fscn, 'utf8'));
    escena.raiz.script = 'scripts/salta.rau';
    writeFileSync(fscn, JSON.stringify(escena));
    const r = await generarLogica3d(proyecto);
    assert.deepEqual(r.avisos, ['Salta usa «animar_3d», que el juego 100 % Rau todavía no hace: ahí no pasará nada']);
    assert.match(r.archivos.get('logica3d.rau'), /func escenas_logica\(\) -> lista\[texto\]:\n    a: lista\[texto\] = \["escenas\/prueba\.fscn"\]/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// La lógica del juego también es Rau: un script del proyecto, con un valor puesto en el Inspector, corre dentro del
// ejecutable y responde a una acción pulsada.
test('los scripts de Rau del proyecto corren dentro del .exe nativo', { skip: sinEjemplo || (process.platform !== 'win32' && 'solo en Windows') }, (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-logica-')), proyecto = join(tmp, 'proyecto');
  try {
    cpSync(join(raiz, 'examples/native-rtx/escena-de-prueba'), proyecto, { recursive: true });
    mkdirSync(join(proyecto, 'scripts'));
    writeFileSync(join(proyecto, 'scripts/prueba.rau'), [
      'clase Prueba extiende Nodo3D:',
      '    exportar mensaje = "sin cambiar"',
      '    pulsado = falso',
      '',
      '    # FSR desde el script (FSR 3): el resto de la prueba (textura, rótulo, final) pasa por sus pases y por dlss_final.',
      '    cuando empieza():',
      '        reescalado("fsr", "rendimiento")',
      '',
      '    cuando se_pulsa("accion"):',
      '        pulsado = verdadero',
      '',
      '    cuando se_actualiza(delta):',
      '        si pulsado:',
      '            yo.texto = mensaje + " · pulsado"',
      '            ganar_partida()',
      '        sino:',
      '            yo.texto = mensaje',
      '',
    ].join('\n'));
    writeFileSync(join(proyecto, 'scripts/jugar.rau'), 'clase Jugar extiende Boton:\n    cuando hace_clic():\n        imprimir("clic en jugar")\n');
    const fscn = join(proyecto, 'escenas/prueba.fscn'), escena = JSON.parse(readFileSync(fscn, 'utf8'));
    escena.raiz.script = 'scripts/prueba.rau';
    escena.raiz.exportados = { mensaje: 'desde el inspector' };
    // Un texto en pantalla (Etiqueta en una capa Interfaz), magenta para encontrarlo en la imagen.
    // Una moneda con script donde empieza el jugador ([0.5, 0, 3.2]): la toca en el primer paso y suena (un WAV de
    // 0,2 s generado aquí; también se pide por su nombre sin extensión y la música con un archivo que no se puede abrir).
    mkdirSync(join(proyecto, 'sonidos'));
    writeFileSync(join(proyecto, 'sonidos/moneda.wav'), wavDePrueba());
    writeFileSync(join(proyecto, 'sonidos/roto.mp3'), 'esto no es un mp3');
    writeFileSync(join(proyecto, 'scripts/moneda.rau'), 'clase Moneda extiende Malla3D:\n    cuando toca(otro):\n        imprimir("toca: " + otro.nombre + " · tocando " + texto(largo(yo.tocando())))\n        sonar("moneda.wav", 0.5)\n        sonar("moneda")\n        musica("roto")\n');
    escena.raiz.hijos.push({ id: 'moneda', nombre: 'Moneda', tipo: 'Malla3D', props: { posicion: [0.5, 0.6, 3.2], escala: [0.5, 0.5, 0.5], malla: 'esfera', color: '#FFC83D' }, hijos: [], script: 'scripts/moneda.rau' });
    // Un muro con un material de textura (un PNG azul de 4×4 hecho aquí) delante del jugador.
    mkdirSync(join(proyecto, 'texturas'));
    mkdirSync(join(proyecto, 'materiales'));
    writeFileSync(join(proyecto, 'texturas/azul.png'), pngLiso(4, 4, [20, 40, 255]));
    writeFileSync(join(proyecto, 'materiales/azul.mat'), JSON.stringify({ formato: 'falcon-material', version: 1, grafo: { nodos: [
      { id: 'salida', tipo: 'salida' }, { id: 'tinte', tipo: 'color', valor: '#FFFFFF' }, { id: 'tex', tipo: 'textura', archivo: 'texturas/azul.png' },
      { id: 'rug', tipo: 'numero', valor: 0.9 }, { id: 'met', tipo: 'numero', valor: 0 },
    ], conexiones: [] } }));
    escena.raiz.hijos.push({ id: 'muro', nombre: 'Muro', tipo: 'Malla3D', props: { posicion: [0.5, 1.5, -1], escala: [8, 3, 0.4], malla: 'cubo', material: 'materiales/azul.mat' }, hijos: [] });
    // Dos enemigos (Personaje3D con script) que persiguen al jugador: uno detrás del muro (no lo ve y, aunque va a
    // 12 m/s, el muro lo para) y otro a la vista, a 8 m/s, que lo alcanza.
    writeFileSync(join(proyecto, 'scripts/enemigo.rau'), [
      'clase Enemigo extiende Personaje3D:',
      '    cuando empieza():',
      '        imprimir(yo.nombre + " ve al jugador: " + texto(yo.ve_a(nodo("Jugador"))))',
      '    cuando se_actualiza(delta):',
      '        si yo.nombre == "Cazador":',
      '            yo.perseguir(nodo("Jugador"), 8.0)',
      '        sino:',
      '            yo.perseguir(nodo("Jugador"), 12.0)',
      '    cuando toca(otro):',
      '        si otro.nombre == "Jugador":',
      '            imprimir(yo.nombre + " alcanza al jugador")',
      '',
    ].join('\n'));
    escena.raiz.hijos.push({ id: 'escondido', nombre: 'Escondido', tipo: 'Personaje3D', props: { posicion: [0.5, 0, -6], controles: 'ninguno', color: '#AA3333' }, hijos: [], script: 'scripts/enemigo.rau' });
    escena.raiz.hijos.push({ id: 'cazador', nombre: 'Cazador', tipo: 'Personaje3D', props: { posicion: [6, 0, 3.2], controles: 'ninguno', color: '#AA3333' }, hijos: [], script: 'scripts/enemigo.rau' });
    // crear(): una «Bala» escondida que hace de plantilla (cian, brilla) y un lanzador que la copia al empezar.
    writeFileSync(join(proyecto, 'scripts/bala.rau'), 'clase Bala extiende Malla3D:\n    exportar dano = 1.0\n    cuando empieza():\n        imprimir("bala creada en " + texto(redondear(yo.x)) + " con dano " + texto(dano))\n');
    writeFileSync(join(proyecto, 'scripts/lanzador.rau'), 'clase Lanzador extiende Nodo3D:\n    cuando empieza():\n        crear("Bala", 2.5, 1.2, 1.0)\n');
    escena.raiz.hijos.push({ id: 'bala', nombre: 'Bala', tipo: 'Malla3D', visible: false, props: { posicion: [0, 1, -20], escala: [1.2, 1.2, 1.2], malla: 'esfera', color: '#00FFFF', emision: '#00FFFF', intensidad_emision: 1.5, colision: 'area' }, hijos: [], script: 'scripts/bala.rau', exportados: { dano: 7.0 } });
    escena.raiz.hijos.push({ id: 'lanzador', nombre: 'Lanzador', tipo: 'Nodo3D', props: {}, hijos: [], script: 'scripts/lanzador.rau' });
    escena.raiz.hijos.push({ id: 'capa-ui', nombre: 'Interfaz', tipo: 'Interfaz', props: {}, hijos: [
      { id: 'rotulo', nombre: 'Marcador', tipo: 'Etiqueta', props: { posicion: [24, 24], texto: 'MARCADOR 123', tam: 48, color: '#FF00FF', fondo: true }, hijos: [] },
      // Un panel con un botón naranja dentro (se coloca relativo al panel) que responde al clic.
      { id: 'panel', nombre: 'Panel', tipo: 'PanelUI', props: { posicion: [480, 280], ancho: 320, alto: 120, color: '#0E1210', opacidad: 0.85, radio: 12 }, hijos: [
        { id: 'jugar', nombre: 'Jugar', tipo: 'Boton', props: { posicion: [20, 28], texto: 'JUGAR', ancho: 280, alto: 64, color: '#FF8000', color_texto: '#04140B' }, hijos: [], script: 'scripts/jugar.rau' },
      ] },
    ] });
    writeFileSync(fscn, JSON.stringify(escena, null, 1));
    const c = spawnSync(process.execPath, [join(raiz, 'herramientas/rtx-nativo.mjs'), '--proyecto=' + proyecto], { encoding: 'utf8', env: { ...process.env, GLSLANG: '' } });
    if (c.status !== 0 && /Falta el compilador/.test(c.stderr)) return t.skip('falta el compilador de Rau para Windows x64 (RAU_DIR / RAU)');
    assert.equal(c.status, 0, c.stdout + c.stderr);
    assert.match(c.stdout, /lógica: \d+ nodos, clases Prueba, Moneda/);
    const exe = join(raiz, 'examples/native-rtx/build/falcon-rayos.exe');
    // Primero sin pulsar nada: el juego sigue en marcha al final.
    const bmp = join(tmp, 'logica.bmp');
    // Con un clic en medio del botón (en píxeles de la imagen: el panel en 480,280 y el botón a 20,28 dentro, de 280×64).
    const r = spawnSync(exe, [proyecto, '--segundos=1', '--sin-vsync', '--clic=640,340:0.3', '--captura=' + bmp], { encoding: 'utf8', timeout: tiempoVisor });
    if (r.status !== 0 && /vkCreateDevice|vkCreateInstance/.test(r.stdout)) return t.skip('esta gráfica no tiene trazado de rayos por hardware');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /texto de la lógica: desde el inspector\n/);
    assert.match(r.stdout, /reescalado: FSR 3 rendimiento, de 640×360 a 1280×720/);
    // Los choques: la moneda recibe `toca` con el jugador, una sola vez, y `tocando()` lo ve.
    assert.equal(r.stdout.match(/toca: Jugador · tocando 1/g)?.length, 1, r.stdout);
    // El sonido: el WAV se reproduce (MCI no da error) y el archivo roto avisa con su nombre.
    assert.doesNotMatch(r.stdout, /sonido: no se puede reproducir/, r.stdout);
    assert.match(r.stdout, /música: no se puede reproducir sonidos\/roto\.mp3/);
    // Las letras de la Etiqueta se ven: hay píxeles magenta (BGRA desde el byte 54).
    const b = readFileSync(bmp);
    let magenta = 0;
    for (let i = 54; i + 3 < b.length; i += 4) if (b[i] > 200 && b[i + 1] < 60 && b[i + 2] > 200) magenta++;
    assert.ok(magenta > 300, `solo ${magenta} píxeles del texto en pantalla`);
    // La textura del muro: píxeles claramente azules (el material es blanco: el azul solo puede venir del PNG).
    let azul = 0;
    for (let i = 54; i + 3 < b.length; i += 4) if (b[i] > 2 * b[i + 2] + 30 && b[i] > 2 * b[i + 1]) azul++;
    assert.ok(azul > 2000, `solo ${azul} píxeles de la textura`);
    assert.doesNotMatch(r.stdout, /no se puede leer la imagen/);
    // El panel y el botón se ven (naranja) y el clic llega a su script.
    let naranja = 0;
    for (let i = 54; i + 3 < b.length; i += 4) if (Math.abs(b[i] - 0) < 30 && Math.abs(b[i + 1] - 128) < 30 && Math.abs(b[i + 2] - 255) < 30) naranja++;
    assert.ok(naranja > 8000, `solo ${naranja} píxeles del botón`);
    assert.match(r.stdout, /clic: Jugar\nclic en jugar/);
    // Los enemigos: el muro tapa la vista del escondido; el cazador ve al jugador, lo persigue y lo alcanza.
    assert.match(r.stdout, /Escondido ve al jugador: falso/);
    assert.match(r.stdout, /Cazador ve al jugador: verdadero/);
    assert.match(r.stdout, /Cazador alcanza al jugador/);
    assert.doesNotMatch(r.stdout, /Escondido alcanza/);
    // crear(): la copia arranca su script en su sitio (x = 2,5), con el valor exportado de la plantilla (7, del
    // Inspector), y se ve. La plantilla escondida también corre su script, como en el editor (en x = 0).
    assert.match(r.stdout, /bala creada en 0 con dano 7\.0/);
    assert.match(r.stdout, /bala creada en 2 con dano 7\.0/);
    assert.equal(r.stdout.match(/bala creada en/g)?.length, 2, r.stdout);
    let cian = 0;
    for (let i = 54; i + 3 < b.length; i += 4) if (b[i] > 200 && b[i + 1] > 200 && b[i + 2] < 60) cian++;
    assert.ok(cian > 300, `solo ${cian} píxeles de la bala creada`);

    // Después pulsando «accion» a los 0,3 s: el script lo ve y gana la partida.
    const bmp2 = join(tmp, 'final.bmp');
    const r2 = spawnSync(exe, [proyecto, '--segundos=1', '--pulsar=accion:0.3', '--sin-vsync', '--captura=' + bmp2], { encoding: 'utf8', timeout: tiempoVisor });
    assert.equal(r2.status, 0, r2.stdout + r2.stderr);
    assert.match(r2.stdout, /texto de la lógica: desde el inspector · pulsado/);
    // Ganar para la lógica (se avisa una sola vez) y enseña la pantalla del final, con su botón verde (61, 220, 132).
    assert.equal(r2.stdout.match(/¡Has ganado!/g)?.length, 1, r2.stdout);
    const b2 = readFileSync(bmp2);
    let verde = 0;
    for (let i = 54; i + 3 < b2.length; i += 4) if (Math.abs(b2[i] - 132) < 12 && Math.abs(b2[i + 1] - 220) < 12 && Math.abs(b2[i + 2] - 61) < 12) verde++;
    assert.ok(verde > 5000, `solo ${verde} píxeles del botón del final`);
  } finally {
    rmSync(tmp, { recursive: true, force: true });
    // El ejecutable vuelve a ser el visor sin lógica, el que usan las demás pruebas.
    spawnSync(process.execPath, [join(raiz, 'herramientas/rtx-nativo.mjs')], { encoding: 'utf8', env: { ...process.env, GLSLANG: '' } });
  }
});

// Las acciones del juego nativo (teclas y mando, examples/native-rtx/entrada.rau), con el intérprete de Rau.
test('entrada.rau: teclas del proyecto y mando (XInput) con la distribución de la Gamepad API', { skip: sinEjemplo }, async (t) => {
  const { compiladorRau } = await import('../herramientas/rtx-nativo.mjs');
  const rau = compiladorRau();
  if (!rau) return t.skip('falta el compilador de Rau (RAU_DIR / RAU)');
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-entrada-'));
  try {
    for (const [de, a] of [['examples/native-rtx/entrada.rau', 'entrada.rau'], ['pruebas/rau/prueba_entrada_nativa.rau', 'prueba.rau']]) cpSync(join(raiz, de), join(tmp, a));
    const r = ejecutarRau(rau, tmp, 'prueba.rau');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /todo bien/);
    assert.doesNotMatch(r.stdout, /MAL/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

// Los ajustes gráficos de 4 niveles en el .exe 100 % Rau: los de serie del proyecto («graficos») y los que cambia un
// script (el menú de ajustes de un juego). Sin nvngx_dlss.dll, DLSS se pide y se usa FSR (y lo dice).
test('juego nativo: ajustes gráficos de serie y desde un script', { skip: sinEjemplo || (process.platform !== 'win32' && 'solo en Windows'), timeout: 300000 }, (t) => {
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-ajustes-')), proyecto = join(tmp, 'proyecto');
  try {
    cpSync(join(raiz, 'examples/native-rtx/escena-de-prueba'), proyecto, { recursive: true });
    const pj = join(proyecto, 'proyecto.falcon'), datos = JSON.parse(readFileSync(pj, 'utf8'));
    datos.graficos = { rtx: 'bajo', dlss: 'desactivado', fsr: 'medio' };
    writeFileSync(pj, JSON.stringify(datos, null, 1));
    mkdirSync(join(proyecto, 'scripts'));
    writeFileSync(join(proyecto, 'scripts/ajustes.rau'), [
      'clase Ajustes extiende Nodo3D:',
      '    cuando empieza():',
      '        imprimir("serie: " + ajuste_grafico("rtx") + " " + ajuste_grafico("fsr") + " " + reescalado())',
      '        ajuste_grafico("rtx", "alto")',
      '        imprimir("dlss: " + ajuste_grafico("dlss", "alto") + ", fsr: " + ajuste_grafico("fsr") + ", " + reescalado())',
      '        imprimir("niveles: " + texto(largo(niveles_graficos())))',
      '        imprimir("apagado: " + ajuste_grafico("rtx", "desactivado") + " " + texto(trazado_rayos()))',
      '        ajuste_grafico("rtx", "alto")',
      '',
    ].join('\n'));
    const fscn = join(proyecto, 'escenas/prueba.fscn'), escena = JSON.parse(readFileSync(fscn, 'utf8'));
    escena.raiz.script = 'scripts/ajustes.rau';
    writeFileSync(fscn, JSON.stringify(escena, null, 1));
    const c = spawnSync(process.execPath, [join(raiz, 'herramientas/rtx-nativo.mjs'), '--proyecto=' + proyecto], { encoding: 'utf8', env: { ...process.env, GLSLANG: '' } });
    if (c.status !== 0 && /Falta el compilador/.test(c.stderr)) return t.skip('falta el compilador de Rau para Windows x64 (RAU_DIR / RAU)');
    assert.equal(c.status, 0, c.stdout + c.stderr);
    const exe = join(raiz, 'examples/native-rtx/build/falcon-rayos.exe');
    const r = spawnSync(exe, [proyecto, '--segundos=1', '--sin-vsync'], { encoding: 'utf8', timeout: tiempoVisor });
    if (r.status !== 0 && /vkCreateDevice|vkCreateInstance/.test(r.stdout)) return t.skip('esta gráfica no tiene trazado de rayos por hardware');
    assert.equal(r.status, 0, r.stdout + r.stderr);
    assert.match(r.stdout, /serie: bajo medio fsr/);
    assert.match(r.stdout, /dlss: alto, fsr: desactivado, dlss/);
    assert.match(r.stdout, /niveles: 4/);
    // Desactivado es desactivado (sin efectos de trazado de rayos), también en el 100 % Rau.
    assert.match(r.stdout, /apagado: desactivado falso/);
    // Sin la DLL, DLSS cae a FSR y lo dice.
    assert.match(r.stdout, /DLSS: .*\((se usa|sigue con) FSR\)|reescalado: FSR/);
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});

test('el exportador nativo compila contactos, impulsos e IA táctica para Windows desde Rau', { skip: sinEjemplo, timeout: 120000 }, async t => {
  const { compiladorRau, compilarJuegoNativo3d } = await import('../herramientas/rtx-nativo.mjs');
  if (!compiladorRau()) return t.skip('falta el compilador de Rau');
  const tmp = mkdtempSync(join(tmpdir(), 'falcon-contactos-'));
  try {
    const proyecto = join(tmp, 'proyecto');
    cpSync(join(raiz, 'examples/native-rtx/escena-de-prueba'), proyecto, { recursive: true });
    mkdirSync(join(proyecto, 'scripts'));
    writeFileSync(join(proyecto, 'scripts/choques.rau'), [
      'clase Choques extiende Personaje3D:',
      '    cuando se_actualiza(delta):',
      '        si yo.en_pared() o yo.en_techo():',
      '            yo.empujar(1.0, 2.0, 3.0)', '',
    ].join('\n'));
    const fscn = join(proyecto, 'escenas/prueba.fscn'), escena = JSON.parse(readFileSync(fscn, 'utf8'));
    escena.raiz.hijos.push({ id: 'choques', nombre: 'Choques', tipo: 'Personaje3D', props: {}, hijos: [], script: 'scripts/choques.rau' });
    writeFileSync(fscn, JSON.stringify(escena));
    const r = await compilarJuegoNativo3d({ proyecto, build: join(tmp, 'build') });
    assert.deepEqual(r.logica.avisos, []);
    assert.deepEqual(r.logica.clases, ['Choques']);
    const exe = readFileSync(r.salida);
    assert.equal(exe.toString('ascii', 0, 2), 'MZ');
    assert.equal(exe.readUInt16LE(exe.readUInt32LE(60) + 4), 0x8664);
    if (process.platform === 'win32') {
      const carpeta = join(tmp, 'build'), programa = 'prueba_tactica3d.rau';
      cpSync(join(raiz, 'pruebas/rau', programa), join(carpeta, programa));
      const resultado = ejecutarRau(compiladorRau(), carpeta, programa);
      assert.equal(resultado.status, 0, resultado.stdout + resultado.stderr);
      assert.match(resultado.stdout, /todo bien/);
    }
  } finally { rmSync(tmp, { recursive: true, force: true }); }
});
