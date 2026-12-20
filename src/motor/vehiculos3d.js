// Coches del juego (nodos Coche3D). El chasis y las ruedas los mueve la física escrita en Rau (clase Vehiculos3D de
// src/motor/rau/nucleo.rau, sobre rigidos3d.rau y vehiculo3d.rau): suspensión, neumáticos, motor, choques y aire.
// Aquí solo se le entregan los sólidos de la escena y lo que pide el conductor, y se copia a los nodos dónde quedan
// el chasis y las ruedas. El coche y la pista son nodos corrientes (Malla3D con su posición y su rotación), así que
// Lumbre y el trazado de rayos los ven sin saber nada de coches.
import { THREE } from './escena3d.js';
import { MOTORES } from './motores.js';

const RAD = Math.PI / 180;
// Los nodos de las ruedas, hijos directos del coche, en el orden de vehiculo3d.rau: las de delante (izquierda y
// derecha) y las de detrás. El motor les pone la posición (el muelle) y la rotación (el volante y lo que ruedan).
export const RUEDAS_COCHE = ['RuedaDI', 'RuedaDD', 'RuedaTI', 'RuedaTD'];
// Las formas básicas cuya caja sigue el giro del nodo. El resto (modelos, terreno, escalera) va con su caja recta.
const FORMAS_GIRADAS = ['cubo', 'esfera', 'cilindro', 'plano', 'capsula', 'cono'];
const MANDOS = { acelerador: [-1, 1], freno: [0, 1], freno_mano: [0, 1], volante: [-1, 1] };
const VIENTO = ['viento_x', 'viento_y', 'viento_z'];
const LEJOS = -1e7;

const P = new THREE.Vector3(), E = new THREE.Vector3(), C = new THREE.Vector3(), M = new THREE.Vector3();
const Q = new THREE.Quaternion(), Q2 = new THREE.Quaternion(), GIRO = new THREE.Euler();

function mismaMatriz(a, b) {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
}

export class Vehiculos3D {
  constructor(d3) {
    this.d3 = d3;
    this.solidos = new Map();   // «id del nodo:trozo» → { i, d, esfera }: su número en el mundo de Rau y su caja
    this.indices = new Map();   // nodo Coche3D → su número de coche en Rau
  }

  /** Lo que pide el conductor y lo que marca el coche; lo leen y lo cambian los scripts (coche.acelerador, coche.rpm…). */
  estado(n) {
    return n._coche ||= { acelerador: 0, freno: 0, freno_mano: 0, volante: 0, velocidad_kmh: 0, rpm: 0, marcha: 1, resistencia_aire: 0, carga_aerodinamica: 0, peso_delante: 0, peso_detras: 0, vueltas: [] };
  }

  leer(n, nombre) {
    const eje = VIENTO.indexOf(nombre);
    if (eje >= 0) return n.props.viento[eje];
    const c = this.estado(n);
    return nombre !== 'vueltas' && Object.prototype.hasOwnProperty.call(c, nombre) ? c[nombre] : undefined;
  }

  cambiar(n, nombre, v) {
    const eje = VIENTO.indexOf(nombre), limite = MANDOS[nombre];
    if (eje >= 0) n.props.viento[eje] = Number(v) || 0;
    else if (limite) this.estado(n)[nombre] = Math.max(limite[0], Math.min(limite[1], Number(v) || 0));
    else return false;
    return true;
  }

  // Teclado y mando («Controles: coche»): adelante acelera; atrás frena y, ya parado, da marcha atrás; izquierda y
  // derecha mueven el volante (poco a poco, y menos cuanto más corre, como la dirección de un coche de verdad) y
  // saltar es el freno de mano.
  controlar(n, dt) {
    const e = this.d3.m.entrada, c = this.estado(n);
    const atras = e.valorAccion('atras'), marchaAtras = c.velocidad_kmh < 2;
    // Una tecla es todo o nada: el pedal sube y baja en un par de décimas de segundo (soltarlo es más rápido), para
    // que el coche no dé un tirón cada vez que se toca. El gatillo de un mando ya es gradual y pasa casi igual.
    const poco = (ahora, pedido, sube, baja) => ahora + Math.max(-baja * dt, Math.min(sube * dt, pedido - ahora));
    c.acelerador = poco(c.acelerador, e.valorAccion('adelante') - (marchaAtras ? 0.6 * atras : 0), 5, 10);
    c.freno = poco(c.freno, marchaAtras ? 0 : atras, 8, 12);
    c.freno_mano = e.valorAccion('saltar');
    const pedido = e.eje('izquierda', 'derecha') / (1 + Math.abs(c.velocidad_kmh) / 40);
    c.volante += Math.max(-4 * dt, Math.min(4 * dt, pedido - c.volante));
  }

  dentroDeCoche(n) {
    for (let p = n.padre; p; p = p.padre) if (p.tipo === 'Coche3D') return true;
    return false;
  }

  /**
   * La caja de un sólido en el mundo: [x, y, z, medias medidas (3), cuaternión w x y z]. Una forma básica entera
   * sigue el giro de su nodo (así una pista puede tener peralte y un coche sube por una rampa); lo que recorta un
   * hueco y los modelos van con su caja recta, la misma que frena a los personajes.
   */
  caja(s, entera) {
    const malla = this.d3.obj(s.n)?.userData.malla;
    if (entera && malla?.isMesh && FORMAS_GIRADAS.includes(s.n.props.malla || 'cubo')) {
      const g = malla.geometry;
      if (!g.boundingBox) g.computeBoundingBox();
      malla.matrixWorld.decompose(P, Q, E);
      g.boundingBox.getCenter(C).applyMatrix4(malla.matrixWorld);
      g.boundingBox.getSize(M).multiply(E).multiplyScalar(0.5);
      let hy = Math.abs(M.y);
      // Un plano no tiene grosor: se le da hacia abajo, como hace cajaMundo.
      if (hy < 0.1) { C.addScaledVector(P.set(0, 1, 0).applyQuaternion(Q), hy - 0.1); hy = 0.1; }
      return [C.x, C.y, C.z, Math.abs(M.x), hy, Math.abs(M.z), Q.w, Q.x, Q.y, Q.z];
    }
    const b = s.b;
    return [(b.min.x + b.max.x) / 2, (b.min.y + b.max.y) / 2, (b.min.z + b.max.z) / 2, (b.max.x - b.min.x) / 2, (b.max.y - b.min.y) / 2, (b.max.z - b.min.z) / 2, 1, 0, 0, 0];
  }

  // Los sólidos del paso (los mismos que frenan a los personajes) como cajas y esferas quietas del mundo de Rau: los
  // nuevos se añaden y los que se han movido se recolocan.
  // shortcut: Rigidos3D no borra cuerpos, así que lo que desaparece (o cambia de tamaño) se aparta muy lejos; si una
  // escena crea y destruye sólidos sin parar, hay que darle a Rigidos3D una forma de reutilizar esos huecos.
  sincronizarSolidos(V, solidos) {
    const veces = new Map(), orden = new Map(), vistos = new Set();
    for (const s of solidos) veces.set(s.n, (veces.get(s.n) || 0) + 1);
    for (const s of solidos) {
      // Las piezas de un coche no son obstáculos (ni para él ni para los demás): chocan los chasis.
      if (this.dentroDeCoche(s.n)) continue;
      const trozo = orden.get(s.n) || 0;
      orden.set(s.n, trozo + 1);
      const clave = s.n.id + ':' + trozo, entera = veces.get(s.n) === 1, esfera = s.n.props.colision === 'esfera';
      vistos.add(clave);
      let previo = this.solidos.get(clave);
      // Una forma entera que sigue donde estaba (misma malla, misma matriz) no se vuelve a medir: en una pista de
      // cientos de piezas quietas, medirlas todas en cada fotograma costaba más que la física de los coches.
      const malla = entera ? this.d3.obj(s.n)?.userData.malla : null, giro = malla?.isMesh && FORMAS_GIRADAS.includes(s.n.props.malla || 'cubo');
      if (previo && giro && previo.malla === malla && previo.geo === malla.geometry && previo.esfera === esfera && mismaMatriz(previo.m, malla.matrixWorld.elements)) continue;
      const d = this.caja(s, entera);
      const medida = giro ? { malla, geo: malla.geometry, m: Float64Array.from(malla.matrixWorld.elements) } : { malla: null };
      if (previo && (previo.esfera !== esfera || previo.d[3] !== d[3] || previo.d[4] !== d[4] || previo.d[5] !== d[5])) { V.colocar(previo.i, 0, LEJOS, 0, 1, 0, 0, 0); previo = null; }
      if (!previo) {
        const i = esfera ? V.esfera(d[0], d[1], d[2], Math.max(d[3], d[4], d[5])) : V.caja(...d);
        this.solidos.set(clave, { i, d, esfera, ...medida });
      } else {
        if (d.some((v, k) => v !== previo.d[k])) V.colocar(previo.i, d[0], d[1], d[2], d[6], d[7], d[8], d[9]);
        Object.assign(previo, { d }, medida);
      }
    }
    for (const [clave, s] of this.solidos) if (!vistos.has(clave)) { V.colocar(s.i, 0, LEJOS, 0, 1, 0, 0, 0); this.solidos.delete(clave); }
  }

  /** Un paso de todos los coches de la escena. `solidos`: los del paso de Mundo3D.fisica. */
  fisica(dt, nodos, solidos) {
    const coches = nodos.filter(n => n.tipo === 'Coche3D' && !n.eliminado);
    // Sin el núcleo de Rau no hay coches: esta física no tiene respaldo en JS.
    const V = this.d3.m.nucleo?.vehiculos3d;
    if (!V || (!coches.length && !this.indices.size)) return;
    // El núcleo es uno para todos los mundos: si viene de otro (o falta un coche de los que había), se empieza de
    // nuevo con los coches donde están sus nodos.
    // shortcut: al empezar de nuevo los coches que quedan pierden su velocidad; solo pasa al eliminar un coche.
    if (V.dueno !== this || [...this.indices.keys()].some(n => !coches.includes(n))) {
      V.dueno = this;
      V.empezar();
      this.solidos.clear();
      this.indices.clear();
    }
    this.sincronizarSolidos(V, solidos);
    for (const n of coches) {
      const p = n.props, c = this.estado(n);
      let i = this.indices.get(n);
      if (i === undefined) {
        // El nodo marca dónde empieza el centro del chasis y hacia dónde mira (su −z es delante). La masa se lee aquí.
        const [x, y, z] = this.d3.posicionGlobal(n), o = this.d3.obj(n);
        if (o) o.getWorldQuaternion(Q);
        else Q.setFromEuler(GIRO.set((p.rotacion[0] || 0) * RAD, (p.rotacion[1] || 0) * RAD, (p.rotacion[2] || 0) * RAD, 'YXZ'));
        i = V.coche(x, y, z, Q.w, Q.x, Q.y, Q.z, Math.max(1, p.masa));
        this.indices.set(n, i);
      }
      // El motor elegido dice hasta dónde sube de vueltas (y es el que suena: sonido-motor.js); el par máximo llega a
      // dos tercios de ese régimen.
      const corte = MOTORES[p.motor ?? 'v8']?.corte || 7000;
      V.ajustar(i, p.centro_gravedad, p.par_motor, p.relacion_final, p.agarre, p.area_frontal, p.cx, p.cz_delante, p.cz_detras, !!p.sujeto, 0.64 * corte, corte);
      V.mandos(i, c.acelerador, c.freno, c.freno_mano, c.volante, p.viento[0] || 0, p.viento[1] || 0, p.viento[2] || 0);
    }
    V.avanzar(dt);
    if (this.d3.errorRau()) return;
    for (const n of coches) this.copiar(V, n, this.indices.get(n), dt);
  }

  // Del mundo de Rau a los nodos: el chasis al nodo del coche y cada rueda a su nodo hijo.
  copiar(V, n, i, dt) {
    const c = this.estado(n), o = this.d3.obj(n);
    this.d3.fijarPosicionGlobal(n, V.x(i), V.y(i), V.z(i));
    Q.set(V.qx(i), V.qy(i), V.qz(i), V.qw(i));
    if (o?.parent) Q.premultiply(o.parent.getWorldQuaternion(Q2).invert());
    GIRO.setFromQuaternion(Q, 'YXZ');
    n.props.rotacion = [GIRO.x / RAD, GIRO.y / RAD, GIRO.z / RAD];
    c.velocidad_kmh = V.velocidad(i);
    c.rpm = V.rpm(i);
    c.marcha = V.marcha(i);
    c.resistencia_aire = V.resistencia(i);
    c.carga_aerodinamica = V.carga(i);
    c.peso_delante = c.peso_detras = 0;
    const cuelga = V.ruedaReposo(i);
    for (let k = 0, total = V.ruedas(i); k < total; k++) {
      if (V.ruedaZ(i, k) < 0) c.peso_delante += V.ruedaCarga(i, k); else c.peso_detras += V.ruedaCarga(i, k);
      // Hacia delante es −z: una rueda que avanza gira hacia atrás sobre su eje x.
      c.vueltas[k] = ((c.vueltas[k] || 0) - V.ruedaGiro(i, k) * dt / RAD) % 360;
      const rueda = n.hijos.find(h => h.nombre === RUEDAS_COCHE[k] && !h.eliminado);
      if (!rueda) continue;
      rueda.props.posicion = [V.ruedaX(i, k), V.ruedaY(i, k) - cuelga + V.ruedaCompresion(i, k), V.ruedaZ(i, k)];
      rueda.props.rotacion = [c.vueltas[k], V.ruedaVolante(i, k) / RAD, 0];
    }
  }
}
