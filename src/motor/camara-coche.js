// La cámara de los coches: un Coche3D que se conduce con el teclado o el mando («Controles: coche») lleva, si no se le
// dice otra cosa («Cámara: la de la escena»), una cámara que va detrás de él, que el jugador gira a su alrededor con
// el ratón o con la palanca derecha (también hasta verlo desde arriba) y que se acerca al coche cuando una pared se
// mete en medio, para que nunca lo tape.
//
// Se coloca después de la física del fotograma, con el coche donde se va a dibujar: una cámara movida desde un script
// va un fotograma por detrás (los scripts corren antes que la física) y el coche tiembla en la imagen en cuanto los
// fotogramas no duran todos lo mismo.
//
// shortcut: está en JavaScript, como src/motor/vehiculos3d.js (el juego 100 % Rau todavía no tiene Coche3D); lo
// único que pide al núcleo de Rau es el rayo contra los sólidos (Vehiculos3D.rayo). Cuando el coche llegue al
// anfitrión nativo, esto va con él.
import { THREE } from './escena3d.js';

const RAD = Math.PI / 180;
const ELEVACION = 0.23;          // de serie: unos 13 grados por encima del coche
const SOBRE_EL_COCHE = 0.9;      // a qué altura del centro del chasis mira y gira la cámara (m)
const MARGEN = 0.4;              // lo que se queda la cámara por delante de una pared (m)
const SENSIBILIDAD = 0.0024;     // radianes por píxel de ratón, como la cámara de los personajes
const _morro = new THREE.Vector3(), _q = new THREE.Quaternion(), _e = new THREE.Euler();

const vuelta = (a) => { while (a > Math.PI) a -= 2 * Math.PI; while (a < -Math.PI) a += 2 * Math.PI; return a; };
const hacia = (dt, ritmo) => 1 - Math.exp(-dt * ritmo);

export class CamaraCoche {
  constructor(d3) {
    this.d3 = d3;
    this.camara = new THREE.PerspectiveCamera(68, 16 / 9, 0.05, 3000);
    this.camara.layers.set(0);
    this.coche = null;
    this.rumbo = 0;              // hacia dónde queda «detrás del coche» (rad); lo sigue con un poco de retraso
    this.giro = 0;               // lo que el jugador la ha girado alrededor del coche (rad; 0: detrás)
    this.elevacion = ELEVACION;  // cuánto por encima (rad; casi π/2: desde arriba)
    this.zoom = 1;
    this.distancia = 7.5;        // a la que está ahora (menos que la pedida si hay una pared)
    this.alto = 0;               // la altura del punto al que mira, suavizada
    this.sinTocar = 99;          // segundos desde que el jugador la movió
  }

  /** El coche que lleva la cámara: el primero que se conduce con los controles del motor y no la ha rechazado. */
  buscar(nodos) {
    return nodos.find(n => n.tipo === 'Coche3D' && !n.eliminado && n.visible !== false && n.props.controles === 'coche' && (n.props.camara ?? 'orbital') === 'orbital') || null;
  }

  /** Hacia dónde queda «detrás» de ese coche (rad), o nada si está de punta y no se sabe. */
  rumboDe(n) {
    const r = n.props.rotacion || [0, 0, 0];
    _morro.set(0, 0, -1).applyQuaternion(_q.setFromEuler(_e.set((r[0] || 0) * RAD, (r[1] || 0) * RAD, (r[2] || 0) * RAD, 'YXZ')));
    return Math.hypot(_morro.x, _morro.z) > 0.25 ? Math.atan2(-_morro.x, -_morro.z) : null;
  }

  /**
   * Coloca la cámara para este fotograma y la devuelve. `nodoCam`: la Camara3D de la escena, si la hay (de ella sale el
   * campo de visión). `raton`: lo que se ha movido el ratón atrapado y la rueda ({ x, y, rueda }; se dejan a cero).
   */
  actualizar(n, nodoCam, dt, raton = this.d3.controles?.raton) {
    const pos = this.d3.posicionGlobal(n), base = Math.max(2, Number(n.props.camara_distancia) || 7.5);
    const rumboCoche = this.rumboDe(n);
    if (this.coche !== n) {
      this.coche = n;
      this.rumbo = rumboCoche ?? 0; this.giro = 0; this.elevacion = ELEVACION; this.zoom = 1;
      this.distancia = base; this.alto = pos[1] + SOBRE_EL_COCHE; this.sinTocar = 99;
    }
    // El jugador: ratón atrapado (clic en el juego), palanca derecha del mando y rueda.
    const ejes = this.d3.m.entrada?.ejesMando || [];
    const zona = (a) => Math.abs(a || 0) < 0.15 ? 0 : (a - Math.sign(a) * 0.15) / 0.85;
    const mx = raton?.x || 0, my = raton?.y || 0, sx = zona(ejes[2]), sy = zona(ejes[3]);
    if (raton) { raton.x = raton.y = 0; }
    this.giro = vuelta(this.giro - mx * SENSIBILIDAD - sx * 2.8 * dt);
    this.elevacion = Math.max(-0.08, Math.min(1.45, this.elevacion + my * SENSIBILIDAD + sy * 2.8 * dt));
    if (raton?.rueda) { this.zoom = Math.max(0.45, Math.min(2.5, this.zoom * 1.12 ** raton.rueda)); raton.rueda = 0; }
    this.sinTocar = (mx || my || sx || sy) ? 0 : this.sinTocar + dt;
    // Si se deja en paz y el coche corre, vuelve sola detrás de él.
    const kmh = Math.abs(this.d3.vehiculos?.estado(n).velocidad_kmh || 0);
    if (this.sinTocar > 2.5 && kmh > 15) {
      const k = hacia(dt, 1.6);
      this.giro -= this.giro * k;
      this.elevacion += (ELEVACION - this.elevacion) * k;
    }
    // Detrás del coche, con un poco de retraso al girar (así se ve cómo se cruza cuando derrapa); no se inclina con él.
    if (rumboCoche !== null) this.rumbo = vuelta(this.rumbo + vuelta(rumboCoche - this.rumbo) * hacia(dt, 5));
    // El punto al que mira: sobre el coche. En vertical lo sigue con suavidad, para que un bache no sacuda la imagen.
    const altoPedido = pos[1] + SOBRE_EL_COCHE;
    this.alto = Math.abs(altoPedido - this.alto) > 3 ? altoPedido : this.alto + (altoPedido - this.alto) * hacia(dt, 12);
    const angulo = this.rumbo + this.giro, c = Math.cos(this.elevacion);
    const dx = Math.sin(angulo) * c, dy = Math.sin(this.elevacion), dz = Math.cos(angulo) * c;
    // Hasta dónde puede alejarse: si entre el coche y la cámara hay algo sólido, se queda delante. Se acerca de golpe
    // (nunca detrás de la pared) y se aleja poco a poco cuando vuelve a haber sitio.
    const pedida = base * this.zoom;
    let libre = pedida;
    const V = this.d3.m.nucleo?.vehiculos3d, indice = this.d3.vehiculos?.indices.get(n);
    if (V?.rayo && indice !== undefined) {
      const t = V.rayo(indice, pos[0], this.alto, pos[2], dx, dy, dz, pedida + MARGEN);
      if (t >= 0) libre = Math.max(1, t - MARGEN);
    }
    this.distancia = libre < this.distancia ? libre : this.distancia + (libre - this.distancia) * hacia(dt, 3);
    const cam = this.camara;
    cam.position.set(pos[0] + dx * this.distancia, this.alto + dy * this.distancia, pos[2] + dz * this.distancia);
    cam.up.set(0, 1, 0);
    // Mira un poco por encima del coche (queda en la mitad de abajo de la imagen); desde arriba, al coche mismo.
    cam.lookAt(pos[0], this.alto + 0.6 * c, pos[2]);
    const fov = nodoCam?.props.fov || 68;
    if (cam.fov !== fov) cam.fov = fov;
    return cam;
  }
}
