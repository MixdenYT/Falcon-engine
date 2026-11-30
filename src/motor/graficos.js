// Calidad gráfica: niveles, detección de la tarjeta gráfica y ajuste automático por FPS.

export const ORDEN_CALIDAD = ['baja', 'media', 'alta', 'ultra'];

// Cada nivel decide qué partes de la iluminación se usan y con qué detalle.
export const CALIDADES = {
  baja: {
    nombre: 'Baja', descripcion: 'Gráficas integradas y equipos modestos',
    gi: false, ao: false, bloom: false, reflejos: false,
    sombras: 1024, msaa: 0, escala: 1,
    sombrasPuntuales: 0, sombraSuave: 1, espejosPlanos: 0, espejosCurvos: 0,
  },
  media: {
    nombre: 'Media', descripcion: 'GTX 1060 · RX 580 · Intel Arc · Apple M1',
    gi: true, celda: 3, maxSondas: 600, maxSondasVolumen: 300, cubo: 8, presupuesto: 3, msGI: 1.5, rebotes: 2,
    ao: true, aoEscala: 0.5, aoMuestras: 8, bloom: true, reflejos: true, reflejoTam: 128, reflejoIntervalo: 0.5, exposicionAuto: true,
    sombras: 2048, msaa: 2, escala: 1.25,
    sombrasPuntuales: 2, sombraPuntualTam: 512, sombraHz: 20, sombraSuave: 1.5, goteo: 0.1, espejosPlanos: 1, espejoEscala: 0.5, espejoHz: 30, espejosCurvos: 1, curvoTam: 128, curvoIntervalo: 1,
  },
  alta: {
    nombre: 'Alta', descripcion: 'RTX 2060 o superior · RX 5700 o superior',
    gi: true, celda: 2, maxSondas: 1600, maxSondasVolumen: 700, cubo: 16, presupuesto: 6, msGI: 3, rebotes: 2,
    ao: true, aoEscala: 0.5, aoMuestras: 12, bloom: true, reflejos: true, reflejoTam: 256, reflejoIntervalo: 0.25, exposicionAuto: true,
    sombras: 2048, msaa: 4, escala: 1.5,
    sombrasPuntuales: 4, sombraPuntualTam: 1024, sombraHz: 30, sombraSuave: 2, goteo: 0.25, espejosPlanos: 3, espejoEscala: 0.75, espejoHz: 0, espejosCurvos: 2, curvoTam: 256, curvoIntervalo: 0.33,
  },
  ultra: {
    nombre: 'Ultra', descripcion: 'RTX 3070 o superior · RX 6800 o superior',
    gi: true, celda: 1.25, maxSondas: 3000, maxSondasVolumen: 1000, cubo: 16, presupuesto: 10, msGI: 4.5, rebotes: 2,
    ao: true, aoEscala: 0.75, aoMuestras: 16, bloom: true, reflejos: true, reflejoTam: 512, reflejoIntervalo: 0.1, exposicionAuto: true,
    sombras: 4096, msaa: 4, escala: 2,
    sombrasPuntuales: 8, sombraPuntualTam: 1024, sombraHz: 60, sombraSuave: 2.5, goteo: 0.5, espejosPlanos: 6, espejoEscala: 1, espejoHz: 0, espejosCurvos: 4, curvoTam: 256, curvoIntervalo: 0.1,
  },
};

export const NOMBRES_OPCION = { automatica: 'Automática', baja: 'Baja', media: 'Media', alta: 'Alta', ultra: 'Ultra' };

/** Nombre de la tarjeta gráfica tal como lo da el controlador (o '' si no se puede saber). */
export function nombreGPU(renderer) {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  } catch { return ''; }
}

/** ¿Puede esta gráfica usar la iluminación global? (texturas 3D en coma flotante con filtrado) */
export function soportaGI(renderer) {
  const ext = renderer.extensions;
  return !!(renderer.capabilities.isWebGL2 && ext.has('EXT_color_buffer_float') && ext.has('OES_texture_float_linear'));
}

/**
 * Qué ofrece el backend gráfico (hoy, WebGL de three.js). Lo que no existe es null o false, nunca 0: así un
 * informe distingue «no lo hay» de un valor medido. Lo usan la línea base y el diagnóstico.
 */
export function capacidadesGraficas(renderer) {
  const gl = renderer?.getContext?.();
  if (!gl) return null;
  const ext = (n) => !!gl.getExtension(n);
  const num = (p) => { try { const v = gl.getParameter(p); return Number.isFinite(v) && v > 0 ? v : null; } catch { return null; } };
  const webgl2 = !!renderer.capabilities?.isWebGL2;
  return {
    backend: webgl2 ? 'WebGL 2' : 'WebGL 1',
    gpu: nombreGPU(renderer) || null,
    texturaMax: num(gl.MAX_TEXTURE_SIZE),
    cuboMax: num(gl.MAX_CUBE_MAP_TEXTURE_SIZE),
    textura3DMax: webgl2 ? num(gl.MAX_3D_TEXTURE_SIZE) : null,
    capasMax: webgl2 ? num(gl.MAX_ARRAY_TEXTURE_LAYERS) : null,
    muestrasMSAA: webgl2 ? num(gl.MAX_SAMPLES) : null,
    anisotropiaMax: renderer.capabilities?.getMaxAnisotropy?.() || null,
    unidadesTextura: num(gl.MAX_TEXTURE_IMAGE_UNITS),
    destinoFlotante: ext('EXT_color_buffer_float'),
    filtradoFlotante: ext('OES_texture_float_linear'),
    tiempoGPU: ext(webgl2 ? 'EXT_disjoint_timer_query_webgl2' : 'EXT_disjoint_timer_query'),
    compilacionParalela: ext('KHR_parallel_shader_compile'),
    iluminacionGlobal: soportaGI(renderer),
  };
}

/**
 * Elige un nivel a partir del nombre de la gráfica. Si no se reconoce, se
 * empieza en «media» y el ajuste automático baja el nivel si va lento.
 */
export function detectarCalidad(renderer) {
  const gpu = nombreGPU(renderer);
  const g = gpu.toLowerCase();
  let nivel = 'media';
  if (/swiftshader|llvmpipe|software|microsoft basic|virgl|softpipe/.test(g)) nivel = 'baja';
  else if (/rtx\s*(50|40|30)\d0|rtx\s*a\d{4}|rx\s*(9|7|6)[89]\d0|radeon pro w7/.test(g)) nivel = /rtx\s*(50|40)\d0|rtx\s*30[789]0|rx\s*[79][89]\d0/.test(g) ? 'ultra' : 'alta';
  else if (/rtx\s*20\d0|rtx\s*30[56]0|rx\s*(5[67]00|6[67]\d0|7[67]00)|arc\s*a7/.test(g)) nivel = 'alta';
  else if (/gtx\s*1[06][5-8]0|gtx\s*16|rx\s*(5[0-9]{2}|5500|5600)|arc|apple m[2-4]|radeon 7[68]0m|radeon 890m/.test(g)) nivel = 'media';
  else if (/gtx\s*(9|10[35]0)|mx\s*\d|apple m1/.test(g)) nivel = 'media';
  else if (/intel|uhd|iris|hd graphics|mali|adreno|powervr|vivante|videocore|radeon(\(tm\))? graphics|vega \d/.test(g)) nivel = /iris xe|arc/.test(g) ? 'media' : 'baja';
  if (nivel !== 'baja' && !soportaGI(renderer)) nivel = 'baja';
  return { nivel, gpu };
}

/**
 * Resuelve la opción elegida («automatica» o un nivel) al nivel real.
 * Aplica límites de la gráfica (sin soporte de GI no puede pasar de «baja» con GI).
 */
export function resolverCalidad(opcion, renderer) {
  if (!opcion || opcion === 'automatica') return detectarCalidad(renderer).nivel;
  return CALIDADES[opcion] ? opcion : 'media';
}

/** Estadísticas acumuladas del WebGLRenderer de Three.js, con valores seguros para pruebas y renderers parciales. */
export function leerEstadisticasRenderer(renderer) {
  const info = renderer?.info;
  if (!info) return null;
  const numero = (valor) => Number.isFinite(valor) && valor >= 0 ? valor : 0;
  const render = info.render || {}, memoria = info.memory || {};
  return {
    llamadasDibujo: numero(render.calls),
    triangulos: numero(render.triangles),
    lineas: numero(render.lines),
    puntos: numero(render.points),
    geometrias: numero(memoria.geometries),
    texturas: numero(memoria.textures),
    programas: Array.isArray(info.programs) ? info.programs.length : 0,
  };
}

/**
 * Coste por pase de un fotograma: tiempo de CPU y dibujos/triángulos de cada pase con nombre, y con `gpu = true`
 * también tiempo de GPU (EXT_disjoint_timer_query_webgl2). Apagado no mide nada (una comparación por pase).
 * Mide por diferencia, así que solo con `renderer.info.autoReset = false`.
 * GPU: una consulta por pase, sin anidar (los pases van uno tras otro). El resultado llega unos fotogramas
 * después: cada pase lleva el último valor resuelto (`gpuMs`, null mientras no hay ninguno), que es de un fotograma
 * anterior. Para cifras exactas por fotograma, `resueltos` guarda { cuadro, nombre, ms } con el fotograma medido.
 */
export class PerfilPases {
  constructor(renderer) {
    this.r = renderer;
    this.activo = false;
    this.gpu = false;     // aparte de `activo`: mientras hay una consulta abierta, RelojGPU de Lumbre no mide
    this.cuadroActual = [];
    this.ultimo = null;   // pases del último fotograma cerrado con cerrarCuadro()
    this.gpuUltimo = new Map();   // nombre → último tiempo de GPU resuelto (ms)
    this.pendientes = [];         // [nombre, consulta, cuadro] aún sin resultado
    this.resueltos = [];          // { cuadro, nombre, ms }; quien los use los vacía
    this.cuadro = 0;              // número del fotograma en curso
  }

  medir(nombre, fn) {
    // Con autoReset cada render() pone info a cero y la diferencia no vale: entonces no se mide.
    const info = this.activo && this.r?.info?.autoReset === false && this.r.info.render;
    if (!info) return fn();
    const c0 = info.calls, t0 = info.triangles, ms0 = performance.now();
    const consulta = this.empezarGPU();
    try { return fn(); }
    finally {
      if (consulta) this.terminarGPU(nombre, consulta);
      this.cuadroActual.push({ nombre, cpuMs: performance.now() - ms0, llamadasDibujo: info.calls - c0, triangulos: info.triangles - t0, gpuMs: this.gpuUltimo.get(nombre) ?? null });
    }
  }

  extensionGPU() {
    if (this._ext === undefined) {
      const gl = this.r.getContext?.();
      this._gl = gl;
      this._ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2') || null;
    }
    return this._ext;
  }

  empezarGPU() {
    if (!this.gpu || globalThis.__falconConsultaGPU) return null;
    const ext = this.extensionGPU();
    if (!ext) return null;
    const consulta = this._gl.createQuery();
    if (!consulta) return null;   // contexto perdido: no se mide (y la bandera no se queda puesta)
    this._gl.beginQuery(ext.TIME_ELAPSED_EXT, consulta);
    globalThis.__falconConsultaGPU = true;
    return consulta;
  }

  terminarGPU(nombre, consulta) {
    this._gl.endQuery(this._ext.TIME_ELAPSED_EXT);
    globalThis.__falconConsultaGPU = false;
    this.pendientes.push([nombre, consulta, this.cuadro]);
  }

  /** Recoge los resultados de GPU ya disponibles, en orden. */
  recogerGPU() {
    const gl = this._gl;
    if (!gl || !this.pendientes.length) return;
    // GPU interrumpida (cambio de energía, otra aplicación…): leer el aviso lo borra, así que se descartan
    // todas las consultas en vuelo, también las que aún no tienen resultado.
    if (gl.getParameter(this._ext.GPU_DISJOINT_EXT)) { this.liberar(); return; }
    while (this.pendientes.length && gl.getQueryParameter(this.pendientes[0][1], gl.QUERY_RESULT_AVAILABLE)) {
      const [nombre, consulta, cuadro] = this.pendientes.shift();
      const ms = gl.getQueryParameter(consulta, gl.QUERY_RESULT) / 1e6;
      this.gpuUltimo.set(nombre, ms);
      if (this.resueltos.length < 4096) this.resueltos.push({ cuadro, nombre, ms });
      gl.deleteQuery(consulta);
    }
    // Si la GPU no contesta, no se acumulan consultas sin límite.
    while (this.pendientes.length > 64) gl.deleteQuery(this.pendientes.shift()[1]);
  }

  /** Borra las consultas en vuelo (al destruir Lumbre o tras una interrupción de la GPU). */
  liberar() {
    for (const [, consulta] of this.pendientes) this._gl?.deleteQuery(consulta);
    this.pendientes = [];
  }

  /** Cierra el fotograma: guarda sus pases en `ultimo` y los devuelve. */
  cerrarCuadro() {
    this.recogerGPU();
    this.cuadro++;
    this.ultimo = this.activo ? this.cuadroActual : null;
    this.cuadroActual = [];
    return this.ultimo;
  }
}

/**
 * Ajusta la calidad automática con histéresis para evitar cambios constantes.
 * La recuperación nunca supera el nivel máximo observado al iniciar la medición.
 */
export class AjusteAutomatico {
  constructor(alCambiar) {
    this.alCambiar = alCambiar;
    this.tiempo = 0;
    this.cuadros = 0;
    this.esperar = 3;
    this.activo = true;
    this.nivelMaximo = null;
  }

  reiniciar() {
    this.tiempo = 0;
    this.cuadros = 0;
    this.esperar = 3;
    this.nivelMaximo = null;
  }

  medir(dt, nivelActual) {
    if (!this.activo || !Number.isFinite(dt) || dt <= 0) return;

    const indice = ORDEN_CALIDAD.indexOf(nivelActual);
    if (indice < 0) return;
    if (this.nivelMaximo === null) this.nivelMaximo = indice;

    if (this.esperar > 0) {
      this.esperar = Math.max(0, this.esperar - dt);
      return;
    }

    this.tiempo += dt;
    this.cuadros++;
    // Evita que la suma de deltas de coma flotante deje la ventana en 3.999999... s.
    if (this.tiempo < 4 - 1e-9) return;

    const fps = this.cuadros / this.tiempo;
    this.tiempo = 0;
    this.cuadros = 0;

    let siguiente = indice;
    if (fps < 42 && indice > 0) siguiente = indice - 1;
    else if (fps > 58 && indice < this.nivelMaximo) siguiente = indice + 1;

    if (siguiente !== indice) {
      this.esperar = 6;
      this.alCambiar(ORDEN_CALIDAD[siguiente], fps);
    }
  }
}
