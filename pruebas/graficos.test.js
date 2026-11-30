import test from 'node:test';
import assert from 'node:assert/strict';
import { AjusteAutomatico, capacidadesGraficas, leerEstadisticasRenderer, PerfilPases } from '../src/motor/graficos.js';

function medirVentana(ajuste, nivel, fps, segundos = 4) {
  const dt = 1 / fps;
  const cuadros = Math.round(fps * segundos);
  for (let i = 0; i < cuadros; i++) ajuste.medir(dt, nivel);
}

test('la calidad automática reduce un nivel cuando el rendimiento cae por debajo de 42 FPS', () => {
  const cambios = [];
  const ajuste = new AjusteAutomatico((...args) => cambios.push(args));
  ajuste.medir(3.1, 'alta'); // calentamiento inicial
  medirVentana(ajuste, 'alta', 40);
  assert.equal(cambios.length, 1);
  assert.equal(cambios[0][0], 'media');
  assert.ok(cambios[0][1] < 42);
});

test('la calidad automática recupera un nivel después de mantener más de 58 FPS', () => {
  const cambios = [];
  const ajuste = new AjusteAutomatico((...args) => cambios.push(args));
  ajuste.medir(3.1, 'alta');
  medirVentana(ajuste, 'alta', 40);
  assert.equal(cambios[0][0], 'media');

  ajuste.medir(6.1, 'media'); // periodo de estabilización tras el cambio
  medirVentana(ajuste, 'media', 60);
  assert.equal(cambios.length, 2);
  assert.equal(cambios[1][0], 'alta');
  assert.ok(cambios[1][1] > 58);
});

test('la recuperación nunca supera la calidad máxima inicial', () => {
  const cambios = [];
  const ajuste = new AjusteAutomatico((...args) => cambios.push(args));
  ajuste.medir(3.1, 'media');
  medirVentana(ajuste, 'media', 40);
  assert.equal(cambios[0][0], 'baja');

  ajuste.medir(6.1, 'baja');
  medirVentana(ajuste, 'baja', 60);
  assert.equal(cambios[1][0], 'media');
  assert.equal(cambios.length, 2);
});

test('reiniciar vuelve a detectar el límite de calidad de la nueva configuración', () => {
  const cambios = [];
  const ajuste = new AjusteAutomatico((...args) => cambios.push(args));
  ajuste.medir(3.1, 'ultra');
  ajuste.reiniciar();
  ajuste.medir(3.1, 'media');
  medirVentana(ajuste, 'media', 40);
  assert.equal(cambios[0][0], 'baja');
  ajuste.medir(6.1, 'baja');
  medirVentana(ajuste, 'baja', 60);
  assert.equal(cambios[1][0], 'media');
  assert.equal(cambios.length, 2);
});

test('ignora deltas inválidos y niveles desconocidos sin corromper la ventana', () => {
  const cambios = [];
  const ajuste = new AjusteAutomatico((...args) => cambios.push(args));
  ajuste.medir(3.1, 'alta');
  ajuste.medir(NaN, 'alta');
  ajuste.medir(Infinity, 'alta');
  ajuste.medir(-0.1, 'alta');
  ajuste.medir(1, 'desconocida');
  medirVentana(ajuste, 'alta', 60);
  assert.deepEqual(cambios, []);
});

test('no realiza ajustes cuando está desactivado', () => {
  const cambios = [];
  const ajuste = new AjusteAutomatico((...args) => cambios.push(args));
  ajuste.activo = false;
  ajuste.medir(3.1, 'alta');
  medirVentana(ajuste, 'alta', 30);
  assert.deepEqual(cambios, []);
});


test('lee las estadísticas de dibujo y memoria de Three.js', () => {
  const renderer = { info: {
    render: { calls: 12, triangles: 4800, lines: 24, points: 6 },
    memory: { geometries: 18, textures: 9 },
    programs: [{}, {}, {}],
  } };
  assert.deepEqual(leerEstadisticasRenderer(renderer), {
    llamadasDibujo: 12,
    triangulos: 4800,
    lineas: 24,
    puntos: 6,
    geometrias: 18,
    texturas: 9,
    programas: 3,
  });
});

test('el lector de estadísticas no falla si el renderer no expone info', () => {
  assert.equal(leerEstadisticasRenderer(null), null);
  assert.equal(leerEstadisticasRenderer({}), null);
});

test('normaliza contadores inválidos sin devolver NaN ni valores negativos', () => {
  const renderer = { info: {
    render: { calls: NaN, triangles: -1, lines: Infinity },
    memory: { geometries: undefined, textures: 4 },
    programs: null,
  } };
  assert.deepEqual(leerEstadisticasRenderer(renderer), {
    llamadasDibujo: 0,
    triangulos: 0,
    lineas: 0,
    puntos: 0,
    geometrias: 0,
    texturas: 4,
    programas: 0,
  });
});

test('el perfil de pases mide los dibujos de cada pase por diferencia y no mide nada apagado', () => {
  const info = { autoReset: false, render: { calls: 10, triangles: 100 } };
  const dibujar = (n, t) => () => { info.render.calls += n; info.render.triangles += t; return 'hecho'; };
  const perfil = new PerfilPases({ info });
  assert.equal(perfil.medir('gi', dibujar(5, 50)), 'hecho');
  assert.equal(perfil.cerrarCuadro(), null, 'apagado no guarda pases');

  perfil.activo = true;
  perfil.medir('gi', dibujar(7, 70));
  perfil.medir('escena', dibujar(3, 30));
  const pases = perfil.cerrarCuadro();
  assert.deepEqual(pases.map(p => [p.nombre, p.llamadasDibujo, p.triangulos]), [['gi', 7, 70], ['escena', 3, 30]]);
  assert.ok(pases.every(p => p.cpuMs >= 0));
  assert.equal(perfil.ultimo, pases);

  // Un pase que lanza una excepción también queda medido y la excepción sigue su camino.
  assert.throws(() => perfil.medir('espejos', () => { info.render.calls += 2; throw new Error('fallo'); }), /fallo/);
  assert.deepEqual(perfil.cerrarCuadro().map(p => [p.nombre, p.llamadasDibujo]), [['espejos', 2]]);

  // Con autoReset, la diferencia no tiene sentido: no se mide.
  info.autoReset = true;
  perfil.medir('gi', dibujar(1, 1));
  assert.deepEqual(perfil.cerrarCuadro(), []);
});

test('el perfil de pases mide la GPU por pase sin anidar consultas y descarta las de una GPU interrumpida', () => {
  // GL simulado: cada consulta tarda 2 ms por cada pase abierto y su resultado llega al fotograma siguiente.
  let abierta = null, disjunta = false, id = 0;
  const ext = { TIME_ELAPSED_EXT: 1, GPU_DISJOINT_EXT: 2 };
  const gl = {
    QUERY_RESULT_AVAILABLE: 3, QUERY_RESULT: 4,
    getExtension: () => ext,
    createQuery: () => ({ id: ++id, listo: false, ns: 0 }),
    beginQuery: (_, q) => { assert.equal(abierta, null, 'consultas anidadas'); abierta = q; },
    endQuery: () => { abierta.ns = 2e6 * abierta.id; abierta = null; },
    getParameter: (p) => p === ext.GPU_DISJOINT_EXT && disjunta,
    getQueryParameter: (q, p) => p === gl.QUERY_RESULT_AVAILABLE ? q.listo : q.ns,
    deleteQuery: () => {},
  };
  const consultas = [];
  const crear = gl.createQuery; gl.createQuery = () => { const q = crear(); consultas.push(q); return q; };
  const info = { autoReset: false, render: { calls: 0, triangles: 0 } };
  const perfil = new PerfilPases({ info, getContext: () => gl });
  perfil.activo = true;

  // Sin gpu = true no se crea ninguna consulta.
  perfil.medir('gi', () => {});
  perfil.cerrarCuadro();
  assert.equal(consultas.length, 0);

  perfil.gpu = true;
  perfil.medir('gi', () => { assert.equal(globalThis.__falconConsultaGPU, true); });
  perfil.medir('escena', () => {});
  let pases = perfil.cerrarCuadro();
  assert.deepEqual(pases.map(p => p.gpuMs), [null, null], 'el resultado aún no ha llegado');
  assert.equal(globalThis.__falconConsultaGPU, false);

  consultas.forEach(q => { q.listo = true; });
  perfil.medir('gi', () => {});
  perfil.medir('escena', () => {});
  perfil.cerrarCuadro();
  perfil.medir('gi', () => {});
  pases = perfil.cerrarCuadro();
  assert.deepEqual([pases[0].nombre, pases[0].gpuMs], ['gi', 2], 'el último valor resuelto de gi');
  assert.equal(perfil.gpuUltimo.get('escena'), 4);
  // Cada resultado lleva el fotograma que midió (el 1: el 0 fue el de gpu apagada).
  assert.deepEqual(perfil.resueltos.map(r => [r.cuadro, r.nombre, r.ms]), [[1, 'gi', 2], [1, 'escena', 4]]);

  // Con la GPU interrumpida, los resultados no se usan.
  disjunta = true;
  perfil.gpuUltimo.clear();
  perfil.cerrarCuadro();
  assert.deepEqual([perfil.gpuUltimo.size, perfil.pendientes.length], [0, 0], 'interrumpida: se descarta todo lo que estaba en vuelo');

  // Contexto perdido: createQuery devuelve null; no se mide y la bandera no se queda puesta.
  disjunta = false;
  gl.createQuery = () => null;
  perfil.medir('gi', () => {});
  assert.equal(globalThis.__falconConsultaGPU, false);
});

// Contexto WebGL simulado: parámetros por nombre y una lista de extensiones.
function rendererFalso({ webgl2 = true, extensiones = [], parametros = {}, anisotropia = 16 } = {}) {
  const P = { MAX_TEXTURE_SIZE: 1, MAX_CUBE_MAP_TEXTURE_SIZE: 2, MAX_3D_TEXTURE_SIZE: 3, MAX_ARRAY_TEXTURE_LAYERS: 4, MAX_SAMPLES: 5, MAX_TEXTURE_IMAGE_UNITS: 6, RENDERER: 7 };
  const valores = { 1: 16384, 2: 16384, 3: 2048, 4: 2048, 5: 4, 6: 16, 7: 'GPU de prueba', ...parametros };
  const gl = { ...P, getParameter: (p) => valores[p], getExtension: (n) => extensiones.includes(n) ? {} : null };
  return {
    getContext: () => gl,
    capabilities: { isWebGL2: webgl2, getMaxAnisotropy: () => anisotropia },
    extensions: { has: (n) => extensiones.includes(n) },
  };
}

test('las capacidades del backend leen límites y extensiones de WebGL 2', () => {
  const c = capacidadesGraficas(rendererFalso({ extensiones: ['EXT_color_buffer_float', 'OES_texture_float_linear', 'KHR_parallel_shader_compile'] }));
  assert.equal(c.backend, 'WebGL 2');
  assert.equal(c.gpu, 'GPU de prueba');
  assert.equal(c.texturaMax, 16384);
  assert.equal(c.textura3DMax, 2048);
  assert.equal(c.muestrasMSAA, 4);
  assert.equal(c.anisotropiaMax, 16);
  assert.equal(c.destinoFlotante, true);
  assert.equal(c.compilacionParalela, true);
  assert.equal(c.tiempoGPU, false);
  assert.equal(c.iluminacionGlobal, true);
});

test('lo que el backend no ofrece queda en null o false, nunca en 0', () => {
  const c = capacidadesGraficas(rendererFalso({ webgl2: false, anisotropia: 0, parametros: { 1: 0, 2: undefined } }));
  assert.equal(c.backend, 'WebGL 1');
  assert.equal(c.texturaMax, null);
  assert.equal(c.cuboMax, null);
  assert.equal(c.textura3DMax, null);
  assert.equal(c.muestrasMSAA, null);
  assert.equal(c.anisotropiaMax, null);
  assert.equal(c.iluminacionGlobal, false);
  assert.equal(capacidadesGraficas(null), null);
  assert.equal(capacidadesGraficas({}), null);
});
