import { documentos, instanciaEditor } from './editor-rau.js';
// Estado compartido del editor: proyecto, documentos abiertos, selección y eventos.
import { normalizarEscena, extension, nombreBase, sinExtension, tipoRecurso } from '../motor/proyecto.js';
import { generadoDe } from '../motor/blueprints.js';
import { compilarBlueprint } from '../motor/blueprints-rau.js';
import { buscarNodo, recorrer } from '../motor/tipos.js';

// ---------- Bus de eventos ----------
const oyentes = new Map();
export const bus = {
  on(ev, fn) { if (!oyentes.has(ev)) oyentes.set(ev, new Set()); oyentes.get(ev).add(fn); return () => oyentes.get(ev).delete(fn); },
  emit(ev, datos) { for (const fn of oyentes.get(ev) || []) { try { fn(datos); } catch (e) { console.error('[bus]', ev, e); } } },
};

// Registro de mensajes (Salida y Depurador), disponible desde el principio.
export const registros = { salida: [], depurador: [] };
bus.on('log', (e) => {
  const canal = e.canal === 'depurador' ? 'depurador' : 'salida';
  const r = { ...e, hora: new Date().toTimeString().slice(0, 8) };
  registros[canal].push(r);
  if (registros[canal].length > 500) registros[canal].shift();
  bus.emit('registro', { canal, r });
});

export const est = {
  proyecto: null,
  info: null,
  ajustes: {},
  docs: [],
  activo: null,
  archivos: [],          // lista de archivos del proyecto { rel, nombre, carpeta, tamano }
  modo: '2D',            // 2D | 3D | blueprints | aguila | recursos
  modoEditor: 'avanzado',
  juego: { activo: false, pausado: false },
  vivos: new Map(),      // nombre de nodo → { valores }
  eventos: new Map(),    // eventos de lecciones → número de veces
  portapapeles: null,
  espacios: [],
  ultimoDocDe: {},       // tipo → rel del último documento usado
};

export function tipoDocumento(rel) {
  documentos.tipo(extension(rel));
  return documentos.texto() || null;
}

// ---------- Documentos ----------
export class Documento {
  constructor(rel, tipo, datos) {
    this.rel = rel;
    this.tipo = tipo;
    this.datos = datos;
    this.sucio = false;
    this.historial = instanciaEditor('Historial');
    this.vista = {};
    this.seleccion = [];
    this.soloLectura = documentos.solo_lectura(rel);
  }

  get nombre() { return nombreBase(this.rel); }
  get titulo() { return this.tipo === 'escena' ? sinExtension(this.rel) : nombreBase(this.rel); }
  get dim() { return this.tipo === 'escena' ? this.datos.tipo : null; }

  instantanea() { return typeof this.datos === 'string' ? this.datos : JSON.stringify(this.datos); }

  /** Aplica un cambio guardando el estado anterior para deshacer. */
  cambiar(fn, op = {}) {
    if (this.historial.iniciar(op.fusionar || '', Date.now())) this.historial.guardar(this.instantanea());
    const r = fn(this.datos);
    this.marcarSucio();
    bus.emit('doc:cambio', { doc: this, op });
    return r;
  }

  marcarSucio() {
    this.historial.modificar();
    if (!this.sucio) { this.sucio = true; bus.emit('doc:sucio', this); }
  }

  restaurar(texto) {
    this.datos = this.tipo === 'script' ? texto : JSON.parse(texto);
    if (this.tipo === 'escena') this.datos = normalizarEscena(this.datos);
  }

  deshacer() { return this.recorrerHistorial(false); }
  rehacer() { return this.recorrerHistorial(true); }

  recorrerHistorial(adelante) {
    const h = this.historial;
    if (!(adelante ? h.siguientes() : h.anteriores())) return false;
    h.recorrer(this.instantanea(), adelante);
    this.restaurar(h.texto());
    this.marcarSucio();
    this.limpiarSeleccion();
    bus.emit('doc:cambio', { doc: this, op: adelante ? { rehacer: true } : { deshacer: true } });
    return true;
  }

  limpiarSeleccion() {
    if (this.tipo !== 'escena') return;
    this.seleccion = this.seleccion.filter(id => buscarNodo(this.datos.raiz, id));
  }

  // Nodo seleccionado principal (escenas).
  get nodoSel() { return this.tipo === 'escena' && this.seleccion.length ? buscarNodo(this.datos.raiz, this.seleccion[this.seleccion.length - 1]) : null; }

  async guardar() {
    if (this.soloLectura) return false;
    // Serializar las escrituras de una pestaña para que una versión antigua
    // nunca pueda terminar después de la nueva y sobrescribirla.
    while (this.escribiendo) await this.escribiendo;
    this.escribiendo = this.escribirVersion();
    try { return await this.escribiendo; }
    finally { this.escribiendo = null; }
  }

  async escribirVersion() {
    const p = est.proyecto;
    const revision = this.historial.comenzar_guardado();
    const datos = this.tipo === 'blueprint' ? structuredClone(this.datos) : this.datos;
    if (this.tipo === 'script') await p.escribir(this.rel, datos);
    else await p.escribirJSON(this.rel, datos);
    if (this.tipo === 'blueprint') {
      const r = compilarBlueprint(datos, this.rel);
      const destino = generadoDe(this.rel);
      await p.escribir(destino, r.codigo);
      this.ultimaCompilacion = r;
      bus.emit('bp:compilado', { doc: this, resultado: r });
    }
    if (!this.historial.vigente(revision)) return false;
    this.sucio = false;
    bus.emit('doc:guardado', this);
    return true;
  }
}

export async function cargarDocumento(rel) {
  const tipo = tipoDocumento(rel);
  if (!tipo) return null;
  const p = est.proyecto;
  let datos;
  if (tipo === 'script') datos = await p.leer(rel);
  else if (tipo === 'escena') datos = await p.leerEscena(rel);
  else datos = await p.leerJSON(rel);
  if (tipo === 'blueprint') {
    datos.variables ||= []; datos.funciones ||= []; datos.grafos ||= {};
    datos.grafos.eventos ||= { nodos: [], conexiones: [], comentarios: [] };
  }
  return new Documento(rel, tipo, datos);
}

export function documento(rel) { return est.docs.find(d => d.rel === rel) || null; }

export async function abrirDocumento(rel, op = {}) {
  let d = documento(rel);
  if (!d) {
    try { d = await cargarDocumento(rel); }
    catch (e) { bus.emit('log', { tipo: 'error', texto: `No se pudo abrir ${rel}: ${e.message}` }); return null; }
    if (!d) return null;
    const abierto = documento(rel);
    if (abierto) d = abierto;
    else { est.docs.push(d); bus.emit('docs:lista'); }
  }
  if (op.activar !== false) activarDocumento(d);
  return d;
}

export function activarDocumento(d) {
  est.activo = d;
  if (d) est.ultimoDocDe[d.tipo === 'escena' ? 'escena' + d.dim : d.tipo] = d.rel;
  bus.emit('doc:activo', d);
}

export function cerrarDocumento(d) {
  const i = est.docs.indexOf(d);
  if (i < 0) return;
  est.docs.splice(i, 1);
  if (est.activo === d) {
    est.activo = null;
    const sig = est.docs[documentos.siguiente(i, est.docs.length)];
    bus.emit('docs:lista');
    activarDocumento(sig || null);
  } else bus.emit('docs:lista');
}

// ---------- Archivos del proyecto ----------
export async function refrescarArchivos() {
  const lista = await est.proyecto.listar('', true);
  est.archivos = lista.map(a => ({ ...a, rel: a.rel.replace(/\\/g, '/') }));
  bus.emit('archivos', est.archivos);
  return est.archivos;
}

export function archivosDeTipo(tipo) { return est.archivos.filter(a => !a.carpeta && tipoRecurso(a.rel) === tipo); }

// Registro de eventos para las lecciones del modo sencillo.
export function anotarEvento(nombre) {
  est.eventos.set(nombre, (est.eventos.get(nombre) || 0) + 1);
  bus.emit('evento', nombre);
}

export function log(texto, tipo = 'info', extra = {}) { bus.emit('log', { texto, tipo, ...extra }); }

// Escenas que usan un recurso (para «Usado en» y referencias rotas).
export async function escenasQueUsan(rel) {
  const r = [];
  for (const a of est.archivos.filter(x => x.rel.endsWith('.fscn'))) {
    const d = documento(a.rel);
    const texto = d ? JSON.stringify(d.datos) : await est.proyecto.leer(a.rel).catch(() => '');
    if (texto.includes(JSON.stringify(rel).slice(1, -1))) r.push(sinExtension(a.rel));
  }
  return r;
}

export function nodosConLogica(raiz) {
  const r = [];
  recorrer(raiz, n => { if (n.script || n.blueprint) r.push(n); });
  return r;
}
