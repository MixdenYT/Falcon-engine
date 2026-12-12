// Falcon RTX desde el juego: mientras está activo, la escena 3D la dibuja el visor nativo (falcon-rtx/:
// trazado de rayos por hardware, DLSS y FSR) en su propia ventana, en vez de Lumbre. El juego sigue
// mandando: cada fotograma le pasa la cámara y lo que haya cambiado (posiciones, visibilidad, sombras,
// materiales y luces), y recibe de su ventana el teclado y el ratón.
// Protocolo: falcon-rtx/README.md, «Enlace con el juego».

export const MODOS_ESCALADO = { auto: 'Automático (DLSS o FSR)', dlss: 'DLSS', fsr: 'FSR', apagado: 'Apagado' };
export const CALIDADES_ESCALADO = { nativa: 'Nativa (solo antialiasing)', calidad: 'Calidad', equilibrado: 'Equilibrado', rendimiento: 'Rendimiento', ultra_rendimiento: 'Ultra rendimiento' };

const R = (x) => Math.round(x * 1e4) / 1e4;

// El material que se ve del nodo: el de su primera malla.
function materialDe(o) {
  let m = null;
  (o.userData?.malla || o.userData?.visual || o).traverse?.((x) => { if (!m && x.isMesh && x.material && !x.userData.hueco) m = Array.isArray(x.material) ? x.material[0] : x.material; });
  return m;
}

/**
 * Lo que ha cambiado desde el último envío. `nodos`: id → nodo; `objetos`: id → objeto de three.js;
 * `previo`: lo ya enviado (se actualiza aquí).
 */
export function mensajeRTX(nodos, objetos, previo) {
  const m = {};
  const poner = (grupo, id, valor) => {
    const k = grupo + '/' + id, t = JSON.stringify(valor);
    if (previo.get(k) === t) return;
    previo.set(k, t);
    (m[grupo] ||= {})[id] = valor;
  };
  const vivos = new Set();
  for (const [clave, o] of objetos) {
    const n = nodos.get(clave);
    if (!n) continue;
    // El visor conoce los nodos por el identificador del archivo de escena, no por el número que les da el juego.
    const id = String(n.idOrigen ?? clave);
    vivos.add(id);
    const p = o.position, q = o.quaternion, s = o.scale;
    poner('t', id, [p.x, p.y, p.z, q.x, q.y, q.z, q.w, s.x, s.y, s.z].map(R));
    const visible = !n.eliminado && n.visible !== false && o.visible !== false;
    poner('vis', id, visible);
    if (n.tipo === 'Malla3D' || n.tipo === 'Personaje3D') {
      // Lo oculto tampoco entra en el trazado de rayos.
      poner('sombras', id, visible && n.props.sombras !== false);
      const mat = materialDe(o);
      if (mat && mat.color) {
        const e = mat.emissive, ei = e ? mat.emissiveIntensity ?? 1 : 0;
        poner('mat', id, [mat.color.r, mat.color.g, mat.color.b, mat.roughness ?? 0.7, mat.metalness ?? 0, e ? e.r * ei : 0, e ? e.g * ei : 0, e ? e.b * ei : 0].map(R));
      }
    } else if (n.tipo === 'Luz3D' && o.userData?.luz) {
      const c = o.userData.luz.color;
      poner('luz', id, [c.r, c.g, c.b, n.props.intensidad ?? 1].map(R));
    }
  }
  // Los nodos que el juego ha eliminado dejan de verse en el visor.
  for (const k of previo.keys()) {
    if (!k.startsWith('t/')) continue;
    const id = k.slice(2);
    if (vivos.has(id)) continue;
    previo.delete(k);
    (m.vis ||= {})[id] = false;
    (m.sombras ||= {})[id] = false;
  }
  return m;
}

export class EnlaceRTX {
  constructor(d3) {
    this.d3 = d3;
    this.activo = false;
    this.estado = null;       // lo que dice el visor que está usando: { rt, escalado, calidad, rayos, dlss }
    this.motivo = '';
    this.previo = new Map();
  }

  get puente() { return globalThis.falcon?.rtx; }

  /** Abre el visor con la escena actual. Devuelve si ha arrancado; si no, `motivo` dice por qué. */
  async iniciar(escena, ajustes) {
    this.parar();
    if (!this.puente) { this.motivo = 'Falcon RTX solo funciona en la aplicación de escritorio.'; return false; }
    const r = await this.puente.iniciar({ escena });
    if (!r?.ok) { this.motivo = r?.motivo || 'No se pudo abrir Falcon RTX.'; return false; }
    this.previo.clear();
    this.ajustes = ajustes;
    this.dejar = this.puente.alRecibir((m) => this.recibir(m));
    this.activo = true;
    this.d3.controles.capturaExterna = true;
    // shortcut: los nodos que el juego crea en marcha (crear(...)) no salen en el visor; mandar su
    // descripción por el enlace cuando un juego con RTX los necesite.
    return true;
  }

  ajustar(ajustes) { this.ajustes = ajustes; }

  parar() {
    if (!this.activo) return;
    this.activo = false;
    this.estado = null;
    this.dejar?.();
    this.puente?.parar();
    this.d3.controles.capturaExterna = false;
  }

  /** Una vez por fotograma, con la cámara con la que se habría dibujado. */
  enviar(cam) {
    const m = mensajeRTX(this.d3.escena.nodos, this.d3.escena.objetos, this.previo);
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    cam.getWorldQuaternion(this._q ||= cam.quaternion.clone());
    m.cam = [e[12], e[13], e[14], this._q.x, this._q.y, this._q.z, this._q.w, cam.fov].map(R);
    if (this.ajustes) { m.aj = this.ajustes; this.ajustes = null; }
    this.puente.enviar(JSON.stringify(m));
  }

  recibir(m) {
    const d3 = this.d3, mundo = d3.m;
    if (m.cerrado) {
      // El jugador ha cerrado la ventana del visor: se vuelve a Lumbre.
      if (this.activo) { this.activo = false; this.estado = null; this.dejar?.(); d3.controles.capturaExterna = false; mundo.trazado = false; mundo.op.alGraficos?.(); }
      return;
    }
    if (m.estado) { this.estado = m.estado; mundo.op.alGraficos?.(); }
    // Las teclas llegan con el nombre de KeyboardEvent.code: se reparten como si se pulsaran aquí.
    if (m.k) window.dispatchEvent(new KeyboardEvent(m.d ? 'keydown' : 'keyup', { code: m.k, key: m.k }));
    if (m.m) {
      const c = d3.controles;
      if (c.raton) { c.raton.x += m.m[0]; c.raton.y += m.m[1]; }
      if (d3.usaRaton) { d3.orbita.yaw -= m.m[0] * 0.25; d3.orbita.pitch = Math.max(-40, Math.min(40, d3.orbita.pitch - m.m[1] * 0.2)); }
    }
    if (m.b !== undefined) {
      const en = mundo.entrada;
      if (m.d) { en.teclas.add('Raton' + m.b); if (m.b === 0) { en.raton.pulsado = true; en.clicPendiente = true; } }
      else { en.teclas.delete('Raton' + m.b); if (m.b === 0) en.raton.pulsado = false; }
    }
  }

  descripcion() {
    const e = this.estado;
    if (!e) return 'Falcon RTX · arrancando…';
    const nombre = { dlss_rr: 'DLSS Ray Reconstruction', dlss: 'DLSS', fsr: 'FSR', ninguno: 'sin reescalado' }[e.escalado] || e.escalado;
    return `Falcon RTX · ${e.rt ? 'trazado de rayos por hardware' : 'sin trazado de rayos'} · ${nombre}${e.escalado !== 'ninguno' ? ' (' + (CALIDADES_ESCALADO[e.calidad] || e.calidad).toLowerCase() + ')' : ''}`;
  }
}
