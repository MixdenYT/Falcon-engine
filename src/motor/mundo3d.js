// Parte 3D del mundo en ejecución: three.js, física sencilla con cajas y personajes.
import { Escena3D, THREE, aplicarTransformacion, aplicarReflejos, materialPropio, aplicarHumedad } from './escena3d.js';
import { RECORTABLES, restarCajas, solapan } from './huecos.js';
import { Lumbre } from './lumbre.js';
import { EnlaceRTX } from './rtx.js';
import { Controles3D } from './control3d.js';
import { Tactico3D } from './tactico3d.js';
import { Vehiculos3D } from './vehiculos3d.js';
import { CamaraCoche } from './camara-coche.js';
import { SonidoMotor } from './sonido-motor.js';
import { resolverCalidad, AjusteAutomatico, CALIDADES } from './graficos.js';

const RAD = Math.PI / 180;

export class Mundo3D {
  constructor(mundo) {
    this.m = mundo;
    this.lienzo = mundo.op.lienzo3d;
    this.escena = new Escena3D(mundo.proyecto, { editor: false });
    this.renderer = null;
    this.camaraPorDefecto = new THREE.PerspectiveCamera(65, 16 / 9, 0.05, 1000);
    this.camaraPorDefecto.position.set(0, 6, 10);
    this.camaraPorDefecto.lookAt(0, 0, 0);
    this.orbita = { yaw: 0, pitch: 0 };
    this.solidos = [];
    this.raycaster = new THREE.Raycaster();
    this.controles = new Controles3D(this);
    this.tactico = new Tactico3D(this);
    this.vehiculos = new Vehiculos3D(this);
    this.camaraCoche = new CamaraCoche(this);
    this.sonidoMotor = new SonidoMotor(this);
    this._cajas = new WeakMap();   // malla → su caja en el mundo la última vez (cajaMundo)
    this.trazas = [];
  }

  async construir() {
    this.lienzo.classList.remove('oculto');
    this.renderer = this.m._renderer3d || new THREE.WebGLRenderer({ canvas: this.lienzo, antialias: true, preserveDrawingBuffer: true });
    // Acumula todas las pasadas de Lumbre y de la escena durante un fotograma completo.
    if (this.renderer.info) this.renderer.info.autoReset = false;
    this.m._renderer3d = this.renderer;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    await this.escena.construir(this.m.raiz);
    await this.tactico.preparar();
    aplicarReflejos(this.renderer, this.escena.scene, 0.35);
    // Lumbre: iluminación global y posproceso según la calidad gráfica.
    if (this.lumbre) this.lumbre.destruir();
    this.lumbre = new Lumbre(this.renderer, this.escena, {});
    this.escena.alCambiarEntorno = (p) => this.lumbre.configurar(this.lumbre.nivel, p);
    this.escena.alCambiarGeometria = (o) => this.lumbre && this.lumbre.geometriaCambiada(o);
    this.ajuste = new AjusteAutomatico((nivel, fps) => {
      this.lumbre.configurar(nivel);
      this.m.calidadNivel = nivel;
      this.m.informar({ tipo: 'mostrar', texto: `Calidad gráfica ajustada a ${CALIDADES[nivel].nombre} (${Math.round(fps)} FPS)` });
      this.m.op.alCalidad && this.m.op.alCalidad(nivel);
    });
    this.aplicarCalidad();
    // Los shaders se compilan durante la carga, en paralelo si la GPU lo permite, en vez de congelar los primeros
    // fotogramas (de 1 a 2,8 s en una RTX 4070 en las plantillas con GI: docs/GRAPHICS_BASELINE.md).
    const cam = this.escena.camaraActiva()?.camara;
    if (cam) await this.lumbre.precompilar(cam, this.lienzo.clientWidth || 1280, this.lienzo.clientHeight || 720);
    if (!this.m.ctx) this.m.ctx = this.m.lienzo.getContext('2d');
    this.prepararRaton();
    if (!this.controles.lienzo) this.controles.conectar(this.m.lienzo);
    // Si el juego va con Falcon RTX, el visor se abre (o se vuelve a abrir) con la escena nueva.
    this.rtx ||= new EnlaceRTX(this);
    const esc = this.m.escalado;
    if (this.m.trazado && !(await this.rtx.iniciar(this.m.escenaRel, { rt: true, escalado: esc.modo, calidad: esc.calidad, nivel: this.m.niveles?.rtx }))) {
      this.m.trazado = false;
      // En un sistema sin trazador (Linux, ARM) el juego empieza con Lumbre sin avisar a quien juega.
      if (this.rtx.sinTrazador) this.m.rtxDisponible = false;
      else this.m.informar({ tipo: 'mostrar', texto: this.rtx.motivo });
    }
  }

  /** El tamaño de la imagen que traza Rau: el del lienzo en píxeles de verdad. */
  tamanoRTX() {
    const r = window.devicePixelRatio || 1;
    return [Math.max(320, Math.round(this.lienzo.clientWidth * r)), Math.max(180, Math.round(this.lienzo.clientHeight * r))];
  }

  /** Pinta en el lienzo el último fotograma que ha trazado Rau (una textura en un rectángulo que lo cubre entero). */
  pintarRTX() {
    const f = this.rtx.fotograma, r = this.renderer;
    r.setRenderTarget(null);
    if (!f) { r.setClearColor(0x000000, 1); r.clear(); return; }
    // De una textura compartida (f.cuadro, un VideoFrame: la gráfica lo copia sin pasar por la memoria) o de los
    // píxeles leídos del archivo.
    const compartida = !!f.cuadro || !!f.compartida;
    if (!this._rtx || this._rtx.ancho !== f.ancho || this._rtx.alto !== f.alto || this._rtx.compartida !== compartida) {
      this._rtx?.textura.dispose();
      const textura = compartida ? new THREE.VideoFrameTexture() : new THREE.DataTexture(new Uint8Array(f.ancho * f.alto * 4), f.ancho, f.alto, THREE.RGBAFormat);
      textura.magFilter = textura.minFilter = THREE.LinearFilter;
      textura.generateMipmaps = false;
      textura.flipY = false;
      textura.colorSpace = THREE.NoColorSpace;
      if (!this._rtx) {
        // La imagen ya viene con su curva de color (la misma que va a la pantalla): se copia tal cual.
        const material = new THREE.ShaderMaterial({
          uniforms: { mapa: { value: textura } },
          vertexShader: 'varying vec2 v; void main() { v = vec2(uv.x, 1.0 - uv.y); gl_Position = vec4(position.xy, 0.0, 1.0); }',
          fragmentShader: 'uniform sampler2D mapa; varying vec2 v; void main() { gl_FragColor = vec4(texture2D(mapa, v).rgb, 1.0); }',
          depthTest: false, depthWrite: false, toneMapped: false,
        });
        const escena = new THREE.Scene();
        escena.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material));
        this._rtx = { escena, camara: new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1), material };
      }
      this._rtx.material.uniforms.mapa.value = textura;
      Object.assign(this._rtx, { textura, ancho: f.ancho, alto: f.alto, compartida, lista: false });
    }
    if (this.rtx.nuevo) {
      if (f.cuadro) this._rtx.textura.setFrame(f.cuadro);
      else if (f.datos) {
        const d = f.datos;
        this._rtx.textura.image.data = d instanceof Uint8Array ? d : new Uint8Array(d);
        this._rtx.textura.needsUpdate = true;
      }
      this._rtx.lista = true;
      this.rtx.nuevo = false;
    }
    if (this._rtx.lista) r.render(this._rtx.escena, this._rtx.camara);
    // La imagen compartida ya está copiada en la textura del lienzo: se suelta (el trazador volverá a escribir en ella).
    if (f.cuadro) { try { f.cuadro.close(); } catch {} f.cuadro = null; f.compartida = true; }
  }

  /**
   * El arma y los brazos de primera persona no son nodos de la escena (los pone Tactico3D delante de la cámara): con el
   * trazado de rayos se dibujan con three.js encima de la imagen trazada, con su propia profundidad. Van en la capa 31
   * (la 1 es la del cuerpo del jugador en primera persona, CAPA_CUERPO), igual que las luces (que en three.js también
   * se filtran por capas), y solo esa capa se dibuja en esta pasada.
   */
  pintarVistaRTX(cam) {
    const vista = this.tactico?.vista;
    if (!vista || !vista.visible) return;
    const r = this.renderer, esc = this.escena.scene;
    vista.traverse(o => o.layers.enable(31));
    esc.traverse(o => { if (o.isLight) o.layers.enable(31); });
    const fondo = esc.background, niebla = esc.fog, capas = cam.layers.mask, borrar = r.autoClear;
    esc.background = null; esc.fog = null; cam.layers.set(31); r.autoClear = false;
    r.clearDepth();
    r.render(esc, cam);
    esc.background = fondo; esc.fog = niebla; cam.layers.mask = capas; r.autoClear = borrar;
  }

  prepararRaton() {
    const act = this.escena.camaraActiva();
    this.usaRaton = !!(act && act.nodo.props.raton);
    if (!this.usaRaton || this._raton) return;
    const lienzo = this.m.lienzo;
    this._raton = (e) => { if (document.pointerLockElement === lienzo) { this.orbita.yaw -= e.movementX * 0.25; this.orbita.pitch = Math.max(-40, Math.min(40, this.orbita.pitch - e.movementY * 0.2)); } };
    this._clic = () => { if (this.usaRaton && document.pointerLockElement !== lienzo) lienzo.requestPointerLock?.(); };
    window.addEventListener('mousemove', this._raton);
    lienzo.addEventListener('click', this._clic);
  }

  aplicarCalidad() {
    const opcion = this.m.calidadOpcion || 'automatica';
    const nivel = resolverCalidad(opcion, this.renderer);
    this.m.calidadNivel = nivel;
    this.ajuste.activo = opcion === 'automatica';
    this.ajuste.reiniciar();
    this.lumbre.activada = this.m.lumbreActivada;
    this.lumbre.configurar(nivel);
    this.m.op.alCalidad && this.m.op.alCalidad(nivel);
  }

  destruir() {
    this.sonidoMotor.cerrar();
    this.tactico.destruir();
    this.rtx?.parar();
    this.limpiarTrazas(true);
    if (this.lumbre) { this.lumbre.destruir(); this.lumbre = null; }
    void this.escena.destruir();
    if (this._raton) { window.removeEventListener('mousemove', this._raton); this.m.lienzo.removeEventListener('click', this._clic); }
    this.controles.desconectar();
    if (document.pointerLockElement) document.exitPointerLock();
    this.lienzo.classList.add('oculto');
  }

  obj(n) { return this.escena.objetos.get(n.id); }

  posicionGlobal(n) {
    const o = this.obj(n);
    if (!o) return (n.props.posicion || [0, 0, 0]).slice();
    aplicarTransformacion(o, n.props);
    o.updateWorldMatrix(true, false);
    const v = new THREE.Vector3().setFromMatrixPosition(o.matrixWorld);
    return [v.x, v.y, v.z];
  }

  fijarPosicionGlobal(n, x, y, z) {
    const o = this.obj(n);
    const v = new THREE.Vector3(x, y, z);
    if (o && o.parent) { o.parent.updateWorldMatrix(true, false); o.parent.worldToLocal(v); }
    n.props.posicion = [v.x, v.y, v.z];
  }

  anadir(n) {
    setTimeout(() => this.lumbre && this.lumbre.marcarCambio(), 50);
    this.escena.anadir(n, n.padre);
  }
  quitar(n) { this.escena.quitar(n); if (this.lumbre) this.lumbre.marcarCambio(); }
  actualizarNodo(n, clave) { this.escena.actualizarNodo(n, clave); }

  // ---------- Movimiento ----------
  ejesCamara() {
    const cam = this.camaraUsada || this.camaraPorDefecto;
    const f = new THREE.Vector3();
    cam.getWorldDirection(f);
    f.y = 0;
    if (f.lengthSq() < 1e-6) f.set(0, 0, -1);
    f.normalize();
    const r = new THREE.Vector3(-f.z, 0, f.x);
    return { f, r };
  }

  moverPersonaje(n, x, z) {
    const { f, r } = this.ejesCamara();
    n.mueveX = r.x * x - f.x * z;
    n.mueveZ = r.z * x - f.z * z;
  }

  // Controles integrados de tercera y primera persona (ver control3d.js).
  controlPersonaje(n) { this.controles.moverJugador(n, this.m.dtPaso || 1 / 60); }

  // ---------- Física ----------
  cajaMundo(n) {
    const o = this.obj(n);
    if (!o) return null;
    const malla = o.userData.malla || o;
    // Una malla suelta que sigue donde estaba (misma matriz y misma geometría) tiene la caja de la última vez: la física
    // la pide para cada sólido en cada fotograma, y casi todos están quietos.
    const sencilla = malla.isMesh && !malla.isSkinnedMesh && malla.children.length === 0;
    const previa = sencilla ? this._cajas.get(malla) : null;
    if (previa && previa.geo === malla.geometry && previa.limite === malla.geometry.boundingBox && mismaMatriz(previa.m, malla.matrixWorld.elements)) return previa.caja ? previa.caja.clone() : null;
    const b = new THREE.Box3().setFromObject(malla);
    let caja = null;
    if (!b.isEmpty()) {
      if (b.max.y - b.min.y < 0.2) b.min.y = b.max.y - 0.2;
      caja = b;
    }
    if (sencilla) this._cajas.set(malla, { geo: malla.geometry, limite: malla.geometry.boundingBox, m: Float64Array.from(malla.matrixWorld.elements), caja: caja && caja.clone() });
    return caja;
  }

  cajaPersonaje(n, pos) {
    const r = n.props.tactico ? 0.42 : 0.38, h = n._alturaColision || n.props.altura || 1.8;
    return new THREE.Box3(new THREE.Vector3(pos[0] - r, pos[1], pos[2] - r), new THREE.Vector3(pos[0] + r, pos[1] + h, pos[2] + r));
  }

  // Las AABB estáticas y móviles se cargan una vez por lista de sólidos y se reutilizan
  // para todos los personajes del paso. El núcleo compartido detecta cambios de mundo/propietario.
  prepararFisicaRau(solidos) {
    const F = this.m.nucleo?.fisica3d;
    if (!F || !F.preparar || !F.empezarPersonaje) return null;
    if (F.dueno !== this || F.solidos !== solidos) {
      F.dueno = this;
      F.solidos = solidos;
      F.empezar();
      const duenos = [];
      const indices = new Map();
      for (const s of solidos) {
        let i = indices.get(s.n);
        if (i === undefined) { i = duenos.length; indices.set(s.n, i); duenos.push(s.n); }
        const b = s.b;
        F.caja(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, i, false, !!s.movil);
      }
      F.preparar();
      this._duenosFisicaRau = duenos;
    }
    return F;
  }

  // La escena entrega las AABB; Rau resuelve el movimiento y el empuje. El adaptador
  // solo sincroniza en los nodos las transformaciones que devuelve el núcleo.
  resolverFisicaPersonajeRau(n, pos, dt, escalaG, nodos, solidos) {
    const F = this.prepararFisicaRau(solidos);
    if (!F) return false;
    F.empezarPersonaje();
    const duenos = this._duenosFisicaRau.slice();
    if (n.props.tactico || n.grupos.has('enemigos_cqb')) {
      for (const otro of nodos) {
        if (otro === n || otro.tipo !== 'Personaje3D' || otro._muerto) continue;
        const b = this.cajaPersonaje(otro, this.posicionGlobal(otro));
        const indice = duenos.length;
        duenos.push(otro);
        F.caja(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, indice, true, false);
      }
    }
    const radio = n.props.tactico ? 0.42 : 0.38;
    const altura = n._alturaColision || n.props.altura || 1.8;
    const alturaTecho = n.props.altura || 1.8;
    F.mover(
      pos[0], pos[1], pos[2], radio, altura, alturaTecho,
      n.mueveX, n.mueveZ, n.empX || 0, n.empZ || 0, Math.pow(0.05, dt),
      n.vy || 0, !!n.props.usa_gravedad, n.props.gravedad ?? 18, escalaG, dt
    );
    if (this.errorRau()) return false;
    // Rau ya ha movido las AABB internas. Reflejamos esos desplazamientos en los nodos
    // y en las cajas del paso para que los siguientes personajes vean el mismo mundo.
    for (let i = 0, total = F.empujados(); i < total; i++) {
      const nodo = duenos[F.empujadoDueno(i)];
      if (!nodo) continue;
      const dx = F.empujadoX(i), dz = F.empujadoZ(i);
      nodo.props.posicion[0] += dx;
      nodo.props.posicion[2] += dz;
      for (const s of solidos) if (s.n === nodo) s.b.translate(new THREE.Vector3(dx, 0, dz));
    }
    pos[0] = F.x(); pos[1] = F.y(); pos[2] = F.z();
    n.vy = F.vy();
    n.empX = F.empX(); n.empZ = F.empZ();
    const banderas = F.banderas();
    n.enSuelo = !!(banderas & 1);
    n.enPared = !!(banderas & 2);
    n.enTecho = !!(banderas & 4);
    for (let i = 0, total = F.contactos(); i < total; i++) {
      const dueno = duenos[F.contacto(i)];
      if (dueno) n._contactosSolidos.add(dueno);
    }
    return true;
  }

  // Los cuerpos empujables comparten el mismo solucionador Rau que los personajes.
  // Three.js solo aporta las AABB y aplica después el desplazamiento corregido al nodo.
  resolverCuerposMovilesRau(solidos, dt, escalaG) {
    const F = this.m.nucleo?.fisica3d;
    if (!F?.empezar || !F.resolverCuerpo || !F.cuerpoTieneApoyo || !F.desplazarCuerpo) return false;
    F.empezar();
    const duenos = new Map();
    for (const s of solidos) {
      let indice = duenos.get(s.n);
      if (indice === undefined) { indice = duenos.size; duenos.set(s.n, indice); }
      const b = s.b;
      F.caja(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, indice, false, !!s.movil);
    }
    for (const s of solidos) {
      if (!s.movil) continue;
      const n = s.n;
      const vyAnterior = n.vy || 0;
      const vyNuevo = vyAnterior - 18 * escalaG * dt;
      n.vy = vyNuevo;
      const dy = (vyAnterior + vyNuevo) * 0.5 * dt;
      const desplazamiento = F.resolverCuerpo(
        duenos.get(n), s.b.min.x, s.b.min.y, s.b.min.z,
        s.b.max.x, s.b.max.y, s.b.max.z, dy,
      );
      if (this.errorRau()) return false;
      n.props.posicion[1] += desplazamiento;
      s.b.translate(new THREE.Vector3(0, desplazamiento, 0));
      F.desplazarCuerpo(duenos.get(n), desplazamiento);
      if (F.cuerpoTieneApoyo()) n.vy = 0;
    }
    return true;
  }

  fisica(dt) {
    const nodos = this.m.todos();
    // Sincroniza transformaciones (los scripts pueden haber cambiado posiciones).
    for (const n of nodos) {
      const o = this.obj(n);
      if (!o) continue;
      if (n.tipo !== 'Interfaz') aplicarTransformacion(o, n.props);
      o.visible = n.visible !== false;
    }
    this.escena.scene.updateMatrixWorld(true);
    const solidos = [];
    // Los huecos no chocan: parten la caja de los sólidos que tocan para poder pasar por ellos.
    // Qué huecos recortan cada sólido lo decide la escena (Escena3D.revisarHuecos: los de su capa que ya tocaba al
    // empezar) y lo deja en su malla; si aún no lo ha hecho, valen los de su capa que toca.
    const huecos = [];
    const capaHueco = (n) => Math.round(Number(n.props.capa_hueco) || 1);
    for (const n of nodos) if (n.tipo === 'Malla3D' && n.props.modo === 'hueco' && n.visible !== false) { const b = this.cajaMundo(n); if (b) huecos.push(Object.assign(b, { capa: capaHueco(n) })); }
    for (const n of nodos) {
      if (n.tipo !== 'Malla3D' || n.props.modo === 'hueco' || n.props.colision === 'ninguna' || n.props.colision === 'area' || n.visible === false) continue;
      const b = this.cajaMundo(n);
      if (!b) continue;
      const movil = !!n.props.empujable;
      const suyos = this.obj(n)?.userData.malla?.userData.cajasHuecos;
      const corta = !movil && huecos.length && RECORTABLES.includes(n.props.malla || 'cubo') ? (suyos ? suyos.filter(h => solapan(b, h)) : huecos.filter(h => h.capa === capaHueco(n) && solapan(b, h))) : [];
      if (corta.length) for (const t of restarCajas(b, corta)) solidos.push({ n, b: t, movil });
      else solidos.push({ n, b, movil });
    }
    this.solidos = solidos;
    const gGlobal = this.m.interp.globales.vars.get('gravedad');
    const escalaG = (this.m.proyecto.datos.gravedad || 18) ? gGlobal / (this.m.proyecto.datos.gravedad || 18) : 1;

    // Los cuerpos empujables caen y buscan apoyo en Rau. Si el núcleo falla, se conserva
    // exactamente el camino JS anterior como recuperación segura.
    const cuerposEnRau = this.resolverCuerposMovilesRau(solidos, dt, escalaG);
    if (!cuerposEnRau) {
      for (const s of solidos) {
        if (!s.movil) continue;
        const n = s.n;
        const vyAnt = n.vy || 0;
        n.vy = vyAnt - 18 * escalaG * dt;
        const dy = (vyAnt + n.vy) * 0.5 * dt;
        const b2 = s.b.clone().translate(new THREE.Vector3(0, dy, 0));
        let apoyo = false;
        for (const o of solidos) {
          if (o === s || !o.b.intersectsBox(b2)) continue;
          if (dy < 0 && s.b.min.y >= o.b.max.y - 0.05) { apoyo = true; const corr = o.b.max.y - s.b.min.y; n.props.posicion[1] += corr; s.b.translate(new THREE.Vector3(0, corr, 0)); n.vy = 0; break; }
        }
        if (!apoyo) { n.props.posicion[1] += dy; s.b.copy(b2); }
      }
    }

    for (const n of nodos) {
      if (n.tipo !== 'Personaje3D') continue;
      const pos = this.posicionGlobal(n);
      const ini = pos.slice();
      n.enPared = false;
      n.enTecho = false;
      n._contactosSolidos = new Set();
      const usoRau = this.resolverFisicaPersonajeRau(n, pos, dt, escalaG, nodos, solidos);
      // Velocidad pedida (andar + empuje): mueve en la rama JS y orienta el cuerpo en las dos. Con Rau, el empuje
      // ya vuelve amortiguado del núcleo, así que da lo mismo que la rama JS.
      let vx = n.mueveX + (n.empX || 0), vz = n.mueveZ + (n.empZ || 0);
      if (!usoRau) {
        n.empX *= Math.pow(0.05, dt); n.empZ *= Math.pow(0.05, dt);
        vx = n.mueveX + n.empX; vz = n.mueveZ + n.empZ;
        const moverEje = (i, d) => {
          if (!d) return;
          pos[i] += d;
          let caja = this.cajaPersonaje(n, pos);
          caja.min.y += 0.05;
          const cuerpos = n.props.tactico || n.grupos.has('enemigos_cqb') ? nodos.filter(o => o !== n && o.tipo === 'Personaje3D' && !o._muerto).map(o => ({ n: o, b: this.cajaPersonaje(o, this.posicionGlobal(o)), cuerpo: true })) : [];
          for (const s of [...solidos, ...cuerpos]) {
            if (!s.b.intersectsBox(caja)) continue;
            if (s.b.max.y - pos[1] < 0.35 && !s.movil && !s.cuerpo) { pos[1] = s.b.max.y; caja = this.cajaPersonaje(n, pos); continue; }
            if (s.movil) {
              const desp = new THREE.Vector3(); desp.setComponent(i === 0 ? 0 : 2, d);
              const b2 = s.b.clone().translate(desp);
              const libre = !solidos.some(o => o !== s && o.b.intersectsBox(b2) && b2.min.y < o.b.max.y - 0.05);
              if (libre) { s.n.props.posicion[i] += d; s.b.copy(b2); n._contactosSolidos.add(s.n); continue; }
            }
            const mitad = n.props.tactico ? 0.42 : 0.38;
            if (d > 0) pos[i] = Math.min(pos[i], (i === 0 ? s.b.min.x : s.b.min.z) - mitad - 0.001);
            else pos[i] = Math.max(pos[i], (i === 0 ? s.b.max.x : s.b.max.z) + mitad + 0.001);
            n.enPared = true;
            n._contactosSolidos.add(s.n);
            caja = this.cajaPersonaje(n, pos);
          }
        };
        moverEje(0, vx * dt);
        moverEje(2, vz * dt);
        const vyAnt = n.vy || 0;
        if (n.props.usa_gravedad) n.vy = vyAnt - (n.props.gravedad ?? 18) * escalaG * dt;
        n.vy = Math.max(n.vy, -60);
        const dy = (vyAnt + n.vy) * 0.5 * dt;
        pos[1] += dy;
        n.enSuelo = false;
        const caja = this.cajaPersonaje(n, pos);
        for (const s of solidos) {
          if (!s.b.intersectsBox(caja)) continue;
          if (dy <= 0 && ini[1] >= s.b.max.y - 0.36) { pos[1] = s.b.max.y; n.vy = 0; n.enSuelo = true; }
          else if (dy > 0 && ini[1] + (n.props.altura || 1.8) <= s.b.min.y + 0.05) { pos[1] = s.b.min.y - (n.props.altura || 1.8); n.vy = 0; n.enTecho = true; }
          n._contactosSolidos.add(s.n);
        }
        if (!n.props.usa_gravedad) n.enSuelo = true;
      }
      n.vx = dt > 0 ? (pos[0] - ini[0]) / dt : 0;
      n.vz = dt > 0 ? (pos[2] - ini[2]) / dt : 0;
      this.fijarPosicionGlobal(n, ...pos);
      // Gira el cuerpo hacia donde anda.
      const o = this.obj(n);
      const vis = o && o.userData.visual;
      if (vis && n._mirarYaw !== undefined) vis.rotation.y = n._mirarYaw;
      else if (vis && Math.hypot(vx, vz) > 0.1) {
        const objetivo = Math.atan2(-vx, -vz);
        let d = objetivo - vis.rotation.y;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        vis.rotation.y += d * (1 - Math.exp(-dt * 12));
      }
      n.mueveX = 0; n.mueveZ = 0;
    }
    // Los coches (Coche3D) van aparte, con la física de cuerpos rígidos de Rau, contra estos mismos sólidos.
    this.vehiculos.fisica(dt, nodos, solidos);
  }

  contactos() {
    const m = this.m;
    const nodos = m.todos();
    const part = [];
    for (const n of nodos) {
      if (n.tipo === 'Personaje3D') { const b = this.cajaPersonaje(n, this.posicionGlobal(n)); b.expandByScalar(0.06); part.push({ n, b }); }
      else if (n.tipo === 'Malla3D' && (n.scripts.length || n.props.colision === 'area')) { const b = this.cajaMundo(n); if (b) part.push({ n, b }); }
    }
    const actuales = new Map();
    const clave = (a, b) => a.id < b.id ? a.id + '|' + b.id : b.id + '|' + a.id;
    for (let i = 0; i < part.length; i++) for (let j = i + 1; j < part.length; j++) {
      const a = part[i], b = part[j];
      if (a.n.tipo !== 'Personaje3D' && b.n.tipo !== 'Personaje3D') continue;
      if (a.b.intersectsBox(b.b)) actuales.set(clave(a.n, b.n), [a.n, b.n]);
    }
    for (const [k, [a, b]] of actuales) if (!m.pares.has(k)) { m.emitirNodo(a, 'toca', [b]); m.emitirNodo(b, 'toca', [a]); }
    for (const [k, [a, b]] of m.pares) if (!actuales.has(k)) { if (!a.eliminado) m.emitirNodo(a, 'deja_de_tocar', [b]); if (!b.eliminado) m.emitirNodo(b, 'deja_de_tocar', [a]); }
    m.pares = actuales;
  }

  // ---------- Clics y ratón ----------
  // Cajas físicas compartidas con los controles: los muros y sus huecos también bloquean tiros.
  primerImpacto(origen, direccion, alcance, ignorados = []) {
    const r = new THREE.Ray(origen, direccion.clone().normalize()), punto = new THREE.Vector3();
    let cerca = Math.max(0, Math.min(1000, Number(alcance) || 0)), impacto = null, cajas = [];
    const solido = this.solidoRau(origen, direccion, cerca, ignorados);
    if (solido === undefined) cajas = this.solidos.filter(s => !ignorados.includes(s.n));
    else if (solido) { impacto = solido; cerca = solido.distancia; }
    for (const n of this.m.todos()) {
      if (n.tipo === 'Personaje3D' && !n.eliminado && !n._muerto && n.visible !== false && !ignorados.includes(n)) cajas.push({ n, b: this.cajaPersonaje(n, this.posicionGlobal(n)) });
    }
    for (const { n, b } of cajas) {
      if (n.eliminado || n.visible === false || !r.intersectBox(b, punto)) continue;
      const distancia = origen.distanceTo(punto);
      if (distancia <= cerca) { cerca = distancia; impacto = { nodo: n, punto: punto.clone(), distancia }; }
    }
    return impacto;
  }

  // ---------- Núcleo de Rau (src/motor/rau/espacio3d.rau) ----------
  // Los sólidos de este paso en el núcleo, o null si no está cargado. La física rehace `solidos` en cada paso: basta
  // con mandarlos cuando la lista es otra o el núcleo viene de otro mundo.
  // shortcut: una caja cambiada dentro de la misma lista (sin pasar por `fisica`) no se reenvía; si algo lo hace, que asigne una lista nueva.
  espacioRau() {
    const F = this.m.nucleo?.espacio3d;
    if (!F) return null;
    if (F.dueno !== this || this._solidosRau !== this.solidos) {
      F.dueno = this; this._solidosRau = this.solidos;
      const duenos = this._duenosRau = new Map();
      F.vaciar();
      for (const { n, b } of this.solidos) {
        if (!duenos.has(n)) duenos.set(n, duenos.size);
        F.caja(b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z, duenos.get(n));
      }
    }
    return F;
  }

  /** Si el núcleo de Rau falló, lo deja de usar (vuelve a JS) y devuelve true. */
  errorRau() {
    const e = this.m.nucleo?.error();
    if (e) { console.error('Núcleo de Rau (3D):', e.mensaje); this.m.nucleo = null; }
    return !!e;
  }

  /**
   * Distancia al primer obstáculo de cámara calculada en Rau. Las cajas se expanden 0,18 unidades y se ignoran
   * las que contienen el pivote, igual que el antiguo recorrido THREE.Ray/Box3 de Controles3D.
   * null = sin obstáculo; undefined = núcleo no disponible/error (el llamador usa el respaldo JS).
   */
  distanciaCamaraRau(origen, direccion, alcance) {
    const F = this.espacioRau();
    if (!F) return undefined;
    const i = F.rayoCamara(origen.x, origen.y, origen.z, direccion.x, direccion.y, direccion.z, alcance);
    if (this.errorRau()) return undefined;
    return i < 0 ? null : F.t();
  }

  /** El sólido más cercano que corta el rayo, calculado en Rau: un impacto, null si no hay, o undefined si hay que hacerlo en JS. */
  solidoRau(origen, d, alcance, ignorados) {
    const F = this.espacioRau();
    if (!F) return undefined;
    let a = -1, b = -1;
    for (const n of ignorados) {
      const k = this._duenosRau.get(n);
      if (k === undefined) continue;
      if (a < 0) a = k; else if (b < 0) b = k; else return undefined;
    }
    const i = F.rayo(origen.x, origen.y, origen.z, d.x, d.y, d.z, alcance, a, b);
    if (this.errorRau()) return undefined;
    if (i < 0) return null;
    const n = this.solidos[i].n; // eliminado u oculto después de la física: JS lo salta y busca el siguiente
    return n.eliminado || n.visible === false ? undefined : { nodo: n, punto: new THREE.Vector3(F.x(), F.y(), F.z()), distancia: F.t() };
  }

  dispararRayo(alcance = 100) {
    const cam = this.camaraUsada;
    const jugador = this.controles.buscarJugador(this.m.todos());
    if (!cam || !jugador) return null;
    const origen = new THREE.Vector3(), direccion = new THREE.Vector3();
    cam.getWorldPosition(origen); cam.getWorldDirection(direccion);
    const objetivo = this.primerImpacto(origen, direccion, alcance, [jugador]);
    // Desde el cañón hacia la retícula: evita disparar a través de la cobertura del hombro.
    const boca = this.tactico?.boca?.(jugador) || new THREE.Vector3(...this.posicionGlobal(jugador));
    if (!this.tactico?.boca?.(jugador)) boca.y += (jugador._alturaColision || jugador.props.altura || 1.8) * 0.8;
    const destino = objetivo ? objetivo.punto : origen.clone().addScaledVector(direccion, Math.max(0, Math.min(1000, Number(alcance) || 0)));
    const puente = boca.clone().sub(origen), largoPuente = puente.length();
    const obstruccion = largoPuente > 0.01 ? this.primerImpacto(origen, puente, largoPuente, [jugador]) : null;
    if (obstruccion) { this.trazar(origen, obstruccion.punto); return obstruccion.nodo; }
    const tiro = destino.clone().sub(boca), longitud = tiro.length();
    const real = this.primerImpacto(boca, tiro, Math.min(longitud + 0.02, Math.max(0, Number(alcance) || 0)), [jugador]);
    this.trazar(boca, real ? real.punto : destino);
    return real ? real.nodo : null;
  }

  trazar(desde, hasta) {
    const linea = new THREE.Line(new THREE.BufferGeometry().setFromPoints([desde, hasta]), new THREE.LineBasicMaterial({ color: '#FFDC8C', transparent: true, opacity: 0.7 }));
    this.escena.scene.add(linea); this.trazas.push({ linea, hasta: this.m.tiempo + 0.055 });
  }

  limpiarTrazas(todas = false) {
    this.trazas = this.trazas.filter(t => {
      if (!todas && this.m.tiempo < t.hasta) return true;
      t.linea.removeFromParent(); t.linea.geometry.dispose(); t.linea.material.dispose(); return false;
    });
  }

  lineaVision(desde, hasta, alcance = 30) {
    if (!desde || !hasta || desde.eliminado || hasta.eliminado) return false;
    const a = this.puntoVista(desde, 0.8), b = this.puntoVista(hasta, 0.7);
    const d = b.sub(a), largo = d.length();
    if (largo > Math.max(0, Number(alcance) || 0)) return false;
    if (largo < 0.01) return true;
    const hit = this.primerImpacto(a, d, largo + 0.02, [desde]);
    return !!hit && hit.nodo === hasta;
  }

  puntoVista(n, factor = 0.8) {
    if (n === this.controles.jugador && n.props.tactico && this.controles.activo && this.controles.primeraPersona) return (this.camaraUsada || this.controles.camara).position.clone();
    const p = new THREE.Vector3(...this.posicionGlobal(n)); p.y += (n._alturaColision || n.props.altura || 1.8) * factor; return p;
  }

  rayo(sx, sy) {
    const [W, H] = this.m.resolucion;
    const cam = this.camaraUsada || this.camaraPorDefecto;
    this.raycaster.setFromCamera(new THREE.Vector2(sx / W * 2 - 1, -(sy / H * 2 - 1)), cam);
    return this.raycaster;
  }

  ratonMundo(sx, sy) {
    const r = this.rayo(sx, sy);
    const p = new THREE.Vector3();
    r.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), 0), p);
    return [p.x, p.y, p.z];
  }

  clic() {
    const [sx, sy] = this.m.ratonPantalla();
    const r = this.rayo(sx, sy);
    const hits = r.intersectObjects(this.escena.scene.children, true);
    for (const h of hits) {
      for (let o = h.object; o; o = o.parent) {
        const id = o.userData.nodoId;
        if (id === undefined) continue;
        const n = this.escena.nodos.get(id);
        if (n && n.scripts.some(s => s.tieneEvento('hace_clic'))) { this.m.emitirNodo(n, 'hace_clic', []); return; }
      }
    }
  }

  /** Métricas del último fotograma; no fuerza lecturas síncronas de la GPU. */
  diagnosticoGrafico() {
    const dt = this._ultimoDt || 0;
    return {
      fps: dt > 0 ? 1 / dt : 0,
      tiempoFotogramaMs: dt * 1000,
      ...(this.lumbre ? this.lumbre.diagnostico() : {}),
    };
  }

  // ---------- Dibujo ----------
  dibujar() {
    const m = this.m;
    this.limpiarTrazas();
    // Luces y colores que los scripts pueden cambiar.
    for (const [id, o] of this.escena.objetos) {
      const n = this.escena.nodos.get(id);
      if (!n) continue;
      if (n.tipo === 'Luz3D' && o.userData.luz) {
        const l = o.userData.luz, p = n.props;
        l.intensity = p.tipo_luz === 'puntual' ? p.intensidad * 2 : p.tipo_luz === 'foco' ? p.intensidad * 3 : p.intensidad;
        if (n._colorPrev !== p.color) { l.color.set(p.color); n._colorPrev = p.color; }
      } else if (n.tipo === 'Malla3D' && (n._colorPrev !== n.props.color || n._humedadPrev !== n.props.humedad)) {
        const malla = o.userData.malla;
        if (n._colorPrev !== undefined && malla && malla.isMesh && !malla.userData.hueco && !n.props.material) {
          if (malla.userData.forma) aplicarHumedad(materialPropio(malla), n.props);
          else materialPropio(malla).color.set(n.props.color);
        }
        n._humedadPrev = n.props.humedad;
        n._colorPrev = n.props.color;
      }
      // Los scripts pueden hacer que un objeto proyecte sombra o no, y que emita luz.
      if (n.tipo === 'Malla3D' || n.tipo === 'Personaje3D') {
        // (Sin componer un texto por nodo y fotograma: se comparan los tres valores.)
        const p = n.props, l = n._luzPrev;
        const cambia = !l || l[0] !== p.sombras || l[1] !== p.emision || l[2] !== p.intensidad_emision;
        if (l && cambia) {
          (o.userData.visual || o.userData.malla || o).traverse(x => { if (x.isMesh && !x.userData.hueco) x.castShadow = p.sombras !== false; });
          const malla = o.userData.malla;
          if (n.tipo === 'Malla3D' && malla && malla.isMesh && !malla.userData.hueco && !p.material) {
            const mat = materialPropio(malla);
            if (mat.emissive) { mat.emissive.set(p.emision || '#000000'); mat.emissiveIntensity = p.intensidad_emision ?? 1.4; }
          }
        }
        if (cambia) n._luzPrev = [p.sombras, p.emision, p.intensidad_emision];
      }
      if (n.tipo === 'Entorno') {
        // Los scripts pueden cambiar el cielo, la luz ambiental o los ajustes de Lumbre.
        const p = n.props;
        const firma = [p.cielo, p.horizonte, p.ambiente, p.niebla, p.densidad, p.intensidad_gi, p.luz_cielo, p.exposicion, p.intensidad_oclusion, p.intensidad_resplandor].join('|');
        const firmaFuerte = [p.iluminacion_global, p.gi_dinamica, p.reflejos_escena, p.oclusion, p.resplandor, p.exposicion_automatica].join('|');
        if (n._firmaFuerte !== undefined && n._firmaFuerte !== firmaFuerte) this.lumbre.configurar(this.lumbre.nivel, p);
        else if (n._firmaEnt !== undefined && n._firmaEnt !== firma) this.lumbre.actualizarEntorno(p);
        n._firmaEnt = firma; n._firmaFuerte = firmaFuerte;
        continue;
      }
      if (n.tipo !== 'Interfaz' && n.tipo !== 'Personaje3D' && n.tipo !== 'Camara3D') aplicarTransformacion(o, n.props);
    }
    // Si un script mueve un hueco o un muro, el recorte se rehace.
    this.escena.revisarHuecos();
    const ancho = this.lienzo.clientWidth, alto = this.lienzo.clientHeight;
    const ahora = performance.now();
    const dtReal = this._ultimo ? Math.max(0, (ahora - this._ultimo) / 1000) : 1 / 60;
    const dtR = Math.min(0.1, dtReal);
    this._ultimo = ahora;
    this._ultimoDt = dtReal;
    // Las llamadas de dibujo de sondas, reflejos, sombras y escena se suman en esta instantánea.
    this.renderer.info?.reset?.();
    this.renderer.setPixelRatio(this.lumbre ? this.lumbre.pixelRatio() : (window.devicePixelRatio || 1));
    this.renderer.setSize(ancho, alto, false);
    const act = this.escena.camaraActiva();
    let cam = this.camaraPorDefecto;
    // Un personaje con controles de tercera o primera persona lleva la cámara si esta va dentro
    // de él (o si la escena no tiene cámara).
    const jugador = this.controles.buscarJugador(m.todos());
    const jo = jugador && this.obj(jugador);
    let dentro = false;
    if (act && jo) for (let o = act.camara; o; o = o.parent) if (o === jo) { dentro = true; break; }
    this.controles.activo = !!jugador && (!act || dentro) && !m.camaraLibre;
    // Sin personaje que la lleve, un coche que se conduce lleva la suya (src/motor/camara-coche.js): gira con el ratón
    // atrapado, como la de los personajes (por eso `activo`: el clic atrapa el ratón y la rueda acerca), y esquiva paredes.
    const coche = !this.controles.activo && !m.camaraLibre ? this.camaraCoche.buscar(m.todos()) : null;
    if (this.controles.activo) cam = this.controles.actualizarCamara(jugador, act ? act.nodo : null, dtR);
    else if (coche) {
      this.controles.activo = true;
      this.controles.jugador = null;
      cam = this.camaraCoche.actualizar(coche, act ? act.nodo : null, m.pausado ? 0 : dtR);
    } else if (act) {
      this.controles.mostrarCuerpo();
      cam = act.camara;
      aplicarTransformacion(cam, act.nodo.props);
      if (this.usaRaton || this.orbita.yaw) {
        const p = act.nodo.props.posicion;
        const y = this.orbita.yaw * RAD;
        cam.position.set(p[0] * Math.cos(y) + p[2] * Math.sin(y), p[1], -p[0] * Math.sin(y) + p[2] * Math.cos(y));
        cam.rotation.set((act.nodo.props.rotacion[0] + this.orbita.pitch) * RAD, act.nodo.props.rotacion[1] * RAD + y, 0, 'YXZ');
      }
    }
    if (m.camaraLibre && m.camaraLibre.camara3d) cam = m.camaraLibre.camara3d;
    // El motor del coche que se conduce (simulado en Rau: src/motor/sonido-motor.js).
    this.sonidoMotor.actualizar(m.todos(), m.pausado);
    cam.aspect = ancho / Math.max(1, alto);
    cam.updateProjectionMatrix();
    this.camaraUsada = cam;
    const dtAnimacion = m.pausado || m.estado !== 'jugando' ? 0 : (m.dtPaso || dtR);
    for (const n of m.todos()) {
      if (n.tipo !== 'Personaje3D') continue;
      const o = this.obj(n); o?.userData.animador?.actualizar(n, m.tiempo, dtAnimacion);
    }
    this.tactico.actualizar(dtAnimacion);
    // Temblor de cámara
    const t = m.camara.tiempoTemblor > 0 ? m.camara.temblor * 0.004 * (m.camara.tiempoTemblor / m.camara.duracionTemblor) : 0;
    if (m.camara.tiempoTemblor > 0 && !m.pausado) m.camara.tiempoTemblor -= dtR * (m.velocidad || 1);
    const prev = cam.position.clone();
    if (t) cam.position.add(new THREE.Vector3((Math.random() - 0.5) * t * 60, (Math.random() - 0.5) * t * 60, 0));
    // Con el trazado de rayos, la escena la traza Rau y la imagen se pinta aquí mismo, debajo de la interfaz. Hasta que
    // llega el primer fotograma (el trazador tarda un momento en arrancar) se sigue viendo con Lumbre, sin negro.
    if (this.rtx?.activo) {
      // three.js ya no dibuja la escena, y es su render el que pone al día las matrices de los objetos: la física, los
      // rayos de visión y el táctico las usan, así que se actualizan aquí igual que lo haría él.
      this.escena.scene.updateMatrixWorld();
      this.rtx.enviar(cam);
    }
    if (this.rtx?.activo && this.rtx.fotograma) {
      this.pintarRTX();
      this.pintarVistaRTX(cam);
      // Si el lienzo cambia de tamaño (la ventana se agranda, pantalla completa), el trazador arranca otra vez con el nuevo.
      const [w, h] = this.tamanoRTX(), [tw, th] = this.rtx.tamano;
      if ((w !== tw || h !== th) && !this._rtxRehaciendo) {
        this._rtxRehaciendo = true;
        clearTimeout(this._rtxEspera);
        this._rtxEspera = setTimeout(async () => {
          const e = this.m.escalado;
          if (this.rtx.activo) await this.rtx.iniciar(this.m.escenaRel, { rt: true, escalado: e.modo, calidad: e.calidad, nivel: this.m.niveles?.rtx });
          this._rtxRehaciendo = false;
        }, 300);
      }
    } else if (this.lumbre) {
      this.lumbre.actualizar(cam, dtR, ancho, alto);
      this.lumbre.renderizar(cam, ancho, alto);
      // Mientras Lumbre calcula las sondas por primera vez el juego va más lento: no se mide.
      if (!m.pausado && this.lumbre.estado !== 'calculando') this.ajuste.medir(dtR, this.lumbre.nivel);
    } else this.renderer.render(this.escena.scene, cam);
    cam.position.copy(prev);
    // Interfaz encima, en el lienzo 2D transparente.
    const c = m.ctx;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, m.lienzo.width, m.lienzo.height);
    const v = m.vista;
    c.save();
    c.translate(v.ox, v.oy);
    m.render.dibujarInterfaz(proxyDesplazado(c, v.ox, v.oy), m.raiz, { ancho: v.ancho, alto: v.alto, escala: v.escala }, {});
    c.restore();
    this.controles.dibujarAyudas(c, m.lienzo.width, m.lienzo.height, v.escala || 1);
    this.tactico.dibujarHUD(c, m.lienzo.width, m.lienzo.height);
  }
}

function mismaMatriz(a, b) {
  for (let i = 0; i < 16; i++) if (a[i] !== b[i]) return false;
  return true;
}

function proxyDesplazado(c, ox, oy) {
  return new Proxy(c, {
    get(t, k) {
      if (k === 'setTransform') return (a, b, cc, d, e, f) => t.setTransform(a, b, cc, d, e + ox, f + oy);
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
    set(t, k, v) { t[k] = v; return true; },
  });
}

