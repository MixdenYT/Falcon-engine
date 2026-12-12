// Falcon RTX en el juego: mientras está activo, la escena 3D la traza el trazador de Rau
// (examples/native-rtx/rayos.rau: trazado de rayos por hardware con Vulkan y FSR) en vez de Lumbre, y la imagen
// se pinta en el propio lienzo del juego, debajo de la interfaz: no se abre ninguna ventana. El juego sigue
// mandando (lógica, física, sonido, interfaz y entrada): en cada fotograma le pasa al trazador la cámara y lo que
// haya cambiado de los nodos, y recibe la imagen trazada.
// Protocolo: examples/native-rtx/README.md, «Enlace con el juego». El proceso lo lleva src/principal/rtx.js.

export const MODOS_ESCALADO = { auto: 'Automático', dlss: 'DLSS', fsr: 'FSR', apagado: 'Apagado' };
export const CALIDADES_ESCALADO = { nativa: 'Nativa (solo antialiasing)', calidad: 'Calidad', equilibrado: 'Equilibrado', rendimiento: 'Rendimiento', ultra_rendimiento: 'Ultra rendimiento' };

/**
 * Lo que el proyecto tiene instalado (Ajustes del proyecto › Complementos): Falcon RTX y FSR van con el motor y están
 * salvo que se quiten (así siguen los proyectos de antes); DLSS lo instala cada proyecto (complementos/dlss).
 */
export function complementosDe(datos) {
  const c = datos?.complementos || {};
  return { rtx: c.rtx !== false, fsr: c.rtx !== false && c.fsr !== false, dlss: c.rtx !== false && !!c.dlss };
}

// ---------- Ajustes gráficos: rtx, dlss y fsr, cada uno «desactivado», «bajo», «medio» o «alto» ----------
// Los de serie se eligen en Ajustes del proyecto › Gráficos («graficos» del proyecto); el jugador los cambia en el menú
// del juego (F10) o en el menú de ajustes que haga cada juego con ajuste_grafico(nombre, nivel) desde Rau.
export const NIVELES_GRAFICOS = { desactivado: 'Desactivado', bajo: 'Bajo', medio: 'Medio', alto: 'Alto' };
export const AJUSTES_GRAFICOS = { rtx: 'Trazado de rayos (RTX)', dlss: 'DLSS', fsr: 'FSR 3' };
// En DLSS y FSR, el nivel es la calidad del reescalado: bajo rinde más, alto se ve mejor.
export const CALIDAD_DE_NIVEL = { bajo: 'rendimiento', medio: 'equilibrado', alto: 'calidad' };
const NIVEL_DE_CALIDAD = { nativa: 'alto', calidad: 'alto', equilibrado: 'medio', rendimiento: 'bajo', ultra_rendimiento: 'bajo' };

/** Un nombre de ajuste («rtx», «dlss», «fsr»; también «fsr3», «trazado_rayos»…) en su forma corta, o null. */
export function ajusteLimpio(nombre) {
  const n = String(nombre ?? '').toLowerCase().trim().replace(/[\s_-]+/g, '');
  return { rtx: 'rtx', trazado: 'rtx', trazadorayos: 'rtx', rayos: 'rtx', dlss: 'dlss', fsr: 'fsr', fsr3: 'fsr' }[n] || null;
}

/** Un nivel («Alto», «apagado»…) en su forma de NIVELES_GRAFICOS, o null. */
export function nivelLimpio(nivel) {
  const n = String(nivel ?? '').toLowerCase().trim().normalize('NFD').replace(/[̀-ͯ]/g, '');
  return NIVELES_GRAFICOS[n] ? n : { apagado: 'desactivado', no: 'desactivado', off: 'desactivado' }[n] || null;
}

/** Lo que vale de unos niveles con lo que el proyecto tiene instalado: lo que no está, desactivado; DLSS o FSR, uno. */
export function limpiarNiveles(n, complementos) {
  const v = (x) => nivelLimpio(x) || 'desactivado';
  const r = { rtx: complementos.rtx ? v(n?.rtx) : 'desactivado', dlss: complementos.dlss ? v(n?.dlss) : 'desactivado', fsr: complementos.fsr ? v(n?.fsr) : 'desactivado' };
  if (r.dlss !== 'desactivado') r.fsr = 'desactivado';
  return r;
}

/** Los ajustes gráficos de serie del proyecto (los de antes de que hubiera niveles, traducidos). */
export function nivelesDe(datos) {
  const g = datos?.graficos;
  const n = g ? g : {
    rtx: datos?.trazado_rayos ? 'alto' : 'desactivado',
    dlss: datos?.reescalado === 'dlss' ? 'alto' : 'desactivado',
    fsr: datos?.reescalado === 'fsr' ? 'alto' : 'desactivado',
  };
  return limpiarNiveles(n, complementosDe(datos));
}

/** El reescalado (modo y calidad para el trazador) de unos niveles: DLSS, si no FSR, si no ninguno. */
export function escaladoDe(n) {
  if (n.dlss !== 'desactivado') return { modo: 'dlss', calidad: CALIDAD_DE_NIVEL[n.dlss] };
  if (n.fsr !== 'desactivado') return { modo: 'fsr', calidad: CALIDAD_DE_NIVEL[n.fsr] };
  return { modo: 'apagado', calidad: 'calidad' };
}

/** Los niveles de DLSS y FSR que corresponden a un reescalado (para reescalado(modo, calidad), la función de antes). */
export function nivelesDeEscalado(modo, calidad) {
  const nivel = NIVEL_DE_CALIDAD[calidad] || 'alto';
  return { dlss: modo === 'dlss' ? nivel : 'desactivado', fsr: modo === 'fsr' ? nivel : 'desactivado' };
}

/** Los modos de reescalado que puede usar el proyecto (sin los que no tiene instalados). */
export function modosEscalado(datos) {
  const c = complementosDe(datos);
  return Object.fromEntries(Object.entries(MODOS_ESCALADO).filter(([k]) => (k !== 'dlss' || c.dlss) && (k !== 'fsr' || c.fsr)));
}

const R = (x) => Math.round(x * 1e4) / 1e4;
// Las propiedades que el trazado lee de cada nodo (las mismas que nodos_desde_escena en rayos.rau).
const TEXTOS = ['color', 'emision', 'cielo', 'horizonte'];
const NUMEROS = ['intensidad', 'intensidad_emision', 'ambiente'];

/**
 * Las órdenes para el trazador con lo que ha cambiado desde el último envío, una por línea:
 * «t id px py pz rx ry rz sx sy sz» (la transformación local, en grados), «v id 1|0» (si se ve),
 * «s id clave texto», «n id clave número» y «b id clave 1|0». `nodos`: número de nodo → nodo del juego; `previo`:
 * lo ya enviado (se actualiza aquí); `ocultos`: nodos que no se trazan aunque se vean en el juego (el cuerpo del
 * jugador en primera persona, con la cámara dentro). El trazador conoce los nodos por el identificador del archivo de
 * escena (idOrigen). Lo que crea el juego con crear() lleva los identificadores del original: cada nodo de una copia
 * se llama «idOrigen~número de la copia», y antes de usarla va «k id_nuevo id_original» para que el trazador la copie.
 */
export function ordenesRTX(nodos, previo, ocultos = null) {
  const lineas = [], copias = [];
  const poner = (clave, linea) => {
    if (previo.get(clave) === linea) return;
    previo.set(clave, linea);
    lineas.push(linea);
  };
  const vistos = new Set();
  for (const [numero, n] of nodos) {
    let id = String(n.idOrigen ?? numero);
    if (!id || /\s/.test(id)) continue;
    let rc = n;
    while (rc && !rc.raizCopia) rc = rc.padre;
    if (rc) {
      id = `${id}~${rc.id}`;
      if (rc === n && !previo.has('k/' + id)) { previo.set('k/' + id, 1); copias.push(`k ${id} ${n.idOrigen}`); }
    }
    vistos.add(id);
    const p = n.props || {};
    const v3 = (a, d) => (Array.isArray(a) ? [0, 1, 2].map(i => R(Number(a[i] ?? d) || 0)) : [d, d, d]);
    poner('t/' + id, `t ${id} ${[...v3(p.posicion, 0), ...v3(p.rotacion, 0), ...v3(p.escala, 1)].join(' ')}`);
    poner('v/' + id, `v ${id} ${n.eliminado || n.visible === false || ocultos?.has(n) ? 0 : 1}`);
    // Lo que no da sombra (la llama de una antorcha) no tapa la luz en el trazado.
    if (typeof p.sombras === 'boolean') poner(`b/${id}/sombras`, `b ${id} sombras ${p.sombras ? 1 : 0}`);
    for (const k of TEXTOS) if (typeof p[k] === 'string' && p[k] && !/\s/.test(p[k])) poner(`s/${id}/${k}`, `s ${id} ${k} ${p[k]}`);
    for (const k of NUMEROS) if (Number.isFinite(p[k])) poner(`n/${id}/${k}`, `n ${id} ${k} ${R(p[k])}`);
  }
  // Los nodos que el juego ha eliminado dejan de verse.
  for (const k of previo.keys()) {
    if (!k.startsWith('v/')) continue;
    const id = k.slice(2);
    if (!vistos.has(id)) { previo.delete(k); lineas.push(`v ${id} 0`); }
  }
  return copias.concat(lineas);
}

/** La orden «c» con la cámara de three.js: el ojo, hacia dónde mira, su derecha, su arriba y el campo de visión. */
export function ordenCamara(cam) {
  // Con los padres: la cámara suele colgar del jugador, y con el trazado three.js ya no dibuja la escena (que es lo que
  // pone al día las matrices), así que la del jugador se quedaría en la de su sitio de partida.
  cam.updateWorldMatrix(true, false);
  const e = cam.matrixWorld.elements;
  const n = (x, y, z) => { const l = Math.hypot(x, y, z) || 1; return [x / l, y / l, z / l]; };
  const derecha = n(e[0], e[1], e[2]), arriba = n(e[4], e[5], e[6]), delante = n(-e[8], -e[9], -e[10]);
  return `c ${[e[12], e[13], e[14], ...delante, ...derecha, ...arriba, cam.fov ?? 60].map(R).join(' ')}`;
}

export class EnlaceRTX {
  constructor(d3) {
    this.d3 = d3;
    this.activo = false;
    this.estado = null;       // lo que se está usando: { rt, escalado, calidad, rayos, dlss }
    this.motivo = '';
    this.previo = new Map();
    this.fotograma = null;    // el último que ha llegado: { n, ancho, alto, datos }
    this.nuevo = false;
    this.pedidos = [];   // cuándo se pidió cada fotograma que aún no ha llegado
    this.tamano = [0, 0];
  }

  get puente() { return globalThis.falcon?.rtx; }

  /** Arranca el trazador con la escena actual, del tamaño del lienzo (o `[ancho, alto]`). Devuelve si ha arrancado; si no, `motivo` dice por qué. */
  async iniciar(escena, ajustes, [ancho, alto] = this.d3.tamanoRTX?.() || [1280, 720]) {
    this.parar();
    if (!this.puente?.alFotograma) { this.motivo = 'El trazado de rayos solo funciona en la aplicación de escritorio.'; return false; }
    this.dejar = [this.puente.alRecibir((m) => this.recibir(m)), this.puente.alFotograma((f) => this.recibirFotograma(f))];
    const r = await this.puente.iniciar({ escena, ancho, alto });
    if (!r?.ok) {
      for (const d of this.dejar) d();
      this.dejar = null;
      this.motivo = r?.motivo || 'No se pudo arrancar el trazado de rayos.';
      this.sinTrazador = !!r?.sinTrazador;
      return false;
    }
    this.tamano = [r.ancho, r.alto];
    this.escena = escena;
    this.previo.clear();
    this.fotograma = null;
    this.pedidos = [];   // cuándo se pidió cada fotograma que aún no ha llegado
    this.activo = true;
    this.ajustar(ajustes || { escalado: 'auto', calidad: 'calidad' });
    return true;
  }

  ajustar(ajustes) {
    this.ajustes = ajustes;
    const [w, h] = this.tamano;
    const modo = ajustes?.escalado || 'auto';
    const fsr = modo === 'fsr' || modo === 'dlss' || (modo === 'auto' && w * h > 1920 * 1080);
    // Con «dlss», FSR hasta que el trazador diga que DLSS está (recibir: «reescalado: DLSS …»); si no puede, dice por qué.
    // Si DLSS ya está con esa calidad, sigue (el trazador solo lo vuelve a decir cuando lo crea de nuevo).
    const calidad = ajustes?.calidad || 'calidad', dlss = modo === 'dlss' && this.dlssCalidad === calidad;
    this.estado = { rt: true, escalado: dlss ? 'dlss' : fsr ? 'fsr' : 'ninguno', calidad, rayos: true, dlss, motivoDlss: this.motivoDlss || '' };
    this.d3.m.op?.alGraficos?.();
  }

  parar() {
    if (this.dejar) for (const d of this.dejar) d();
    this.dejar = null;
    this.dlssCalidad = null;
    this.motivoDlss = '';
    if (!this.activo) return;
    this.activo = false;
    this.estado = null;
    this.fotograma = null;
    this.puente?.parar();
  }

  /** Una vez por fotograma, con la cámara con la que se habría dibujado. Pide uno nuevo si hay menos de dos en camino. */
  enviar(cam) {
    // Dos fotogramas en camino como mucho (el trazador escribe en dos huecos alternos): así la ida y vuelta por Electron
    // no limita los fotogramas por segundo. Si se pierde alguno, al segundo se vuelve a pedir.
    if (this.pedidos.length >= 2 && performance.now() - this.pedidos[0] < 1000) return;
    if (this.pedidos.length >= 2) this.pedidos.length = 0;
    // En primera persona la cámara va dentro del cuerpo del jugador: no se traza (el arma la pone pintarVistaRTX).
    const c = this.d3.controles, ocultos = c?.primeraPersona && c.jugador ? new Set([c.jugador]) : null;
    const lineas = ordenesRTX(this.d3.escena.nodos, this.previo, ocultos);
    lineas.push(ordenCamara(cam));
    if (this.ajustes) {
      lineas.push(`a ${this.ajustes.escalado || 'auto'} ${this.ajustes.calidad || 'calidad'}`);
      // El nivel del trazado (bajo, medio o alto: rayos.comp, nivel_rtx).
      if (NIVELES_GRAFICOS[this.ajustes.nivel] && this.ajustes.nivel !== 'desactivado') lineas.push(`g ${this.ajustes.nivel}`);
      this.ajustes = null;
    }
    lineas.push('f');
    this.puente.enviar(lineas.join('\n'));
    this.pedidos.push(performance.now());
  }

  recibirFotograma(f) {
    if (!this.activo) return;
    this.fotograma = f;
    this.nuevo = true;
    // Lo que tarda un fotograma desde que se pide hasta que llega (media móvil), para el menú de gráficos y las pruebas.
    const ms = performance.now() - (this.pedidos.shift() ?? performance.now());
    this.ida = this.ida ? this.ida * 0.9 + ms * 0.1 : ms;
  }

  recibir(m) {
    const d3 = this.d3, mundo = d3.m;
    if (m.registro) console.debug('[RTX]', m.registro);
    // El trazador dice con qué reescala de verdad: DLSS (dlss.rau) o, si DLSS no puede, FSR y por qué.
    const r = m.registro || '';
    // (El motivo puede llegar al arrancar, antes que `estado`: se guarda aparte.)
    if (/^DLSS: /.test(r)) this.motivoDlss = r.slice(6).replace(/ \((se usa|sigue con) FSR( 1)?\)$/, '');
    if (/^reescalado: /.test(r)) this.dlssCalidad = (/^reescalado: DLSS ([a-z_]+)/.exec(r) || [])[1] || null;
    if (/^reescalado: DLSS/.test(r)) this.motivoDlss = '';
    // FSR 3 (el escalador temporal) o, si no se ha podido preparar, FSR 1.
    if (/^reescalado: FSR (\d)/.test(r)) { this.fsrVersion = Number(/^reescalado: FSR (\d)/.exec(r)[1]); mundo.op?.alGraficos?.(); }
    if (/^FSR 3: /.test(r)) this.fsrVersion = 1;
    if (this.estado && /^reescalado: DLSS/.test(r)) { this.estado = { ...this.estado, escalado: 'dlss', dlss: true, motivoDlss: '' }; mundo.op?.alGraficos?.(); }
    else if (this.estado && /^DLSS: /.test(r)) { this.estado = { ...this.estado, escalado: 'fsr', dlss: false, motivoDlss: this.motivoDlss }; mundo.op?.alGraficos?.(); }
    if (m.cerrado && this.activo) {
      // El trazador se ha cerrado (o no ha podido con la escena): el juego sigue con Lumbre y lo dice.
      this.parar();
      mundo.trazado = false;
      mundo.informar?.({ tipo: 'mostrar', texto: 'El trazado de rayos se ha cerrado' + (m.codigo ? ` (código ${m.codigo})` : '') + (m.registro ? ': ' + m.registro : '') + '. Sigue con Lumbre.' });
      mundo.op.alGraficos?.();
    }
  }

  descripcion() {
    const e = this.estado;
    if (!e) return 'Trazado de rayos en Rau · arrancando…';
    const calidad = (CALIDADES_ESCALADO[e.calidad] || e.calidad).toLowerCase();
    const escalado = e.dlss ? `DLSS de NVIDIA (${calidad})` : e.escalado === 'fsr' ? `FSR ${this.fsrVersion || 3} de AMD (${calidad})` : 'sin reescalado';
    return `Trazado de rayos por hardware en Rau · ${escalado}` + (!e.dlss && e.motivoDlss ? ` · DLSS no: ${e.motivoDlss}` : '');
  }
}
