// Adaptador de JSON y disco. Rau decide qué campos contienen rutas y cómo trasladarlas.
import { instanciaEditor } from './editor-rau.js';
import { extension } from '../motor/proyecto.js';
import { generadoDe } from '../motor/blueprints.js';
import { compilarBlueprint } from '../motor/blueprints-rau.js';

export const recursos = instanciaEditor('Recursos');

function recorrer(obj, visitar, campo = '', nodo = '') {
  if (!obj || typeof obj !== 'object') return;
  const nombre = typeof obj.nombre === 'string' ? obj.nombre : nodo;
  for (const [k, v] of Object.entries(obj)) {
    const clave = Array.isArray(obj) ? campo : k;
    if (typeof v === 'string' && v && (recursos.referencia(clave, extension(v)) ||
        (['clips', 'exportados', 'parametros', 'valores', 'materiales'].includes(campo) && recursos.referencia(campo, extension(v))))) {
      visitar(obj, k, v, nombre || clave);
    } else if (typeof v === 'object') recorrer(v, visitar, clave, nombre);
  }
}

export async function inspeccionar(proyecto, archivos, docs) {
  const fallos = [], existentes = new Set(archivos.filter(a => !a.carpeta).map(a => a.rel));
  const manifiestos = new Set();
  const revisar = (rel, datos) => recorrer(datos, (_, clave, ruta, nodo) => {
    if (clave === 'animaciones_3d' && existentes.has(ruta) && recursos.ruta_valida(ruta)) manifiestos.add(ruta);
    if (!existentes.has(ruta)) fallos.push({ escena: rel, nodo, ruta });
  });
  revisar(proyecto.rel(proyecto.archivo), proyecto.datos);
  for (const { rel, carpeta } of archivos) {
    if (carpeta || !recursos.del_proyecto(rel) || !recursos.documento(extension(rel))) continue;
    try {
      const datos = docs.find(d => d.rel === rel)?.datos ?? await proyecto.leerJSON(rel);
      if (!datos || typeof datos !== 'object' || (extension(rel) === 'fscn' && !datos.raiz)) throw Error('Estructura inválida');
      revisar(rel, datos);
    } catch (e) { fallos.push({ escena: rel, error: e.message }); }
  }
  for (const rel of manifiestos) {
    try { revisar(rel, await proyecto.leerJSON(rel)); }
    catch (e) { fallos.push({ escena: rel, error: e.message }); }
  }
  return fallos;
}

function trasladada(ruta, de, a) {
  return recursos.trasladar(ruta, de, a) ? recursos.texto() : ruta;
}

function actualizar(datos, de, a) {
  let total = 0;
  recorrer(datos, (obj, k, v) => {
    const nueva = trasladada(v, de, a);
    if (nueva !== v) { obj[k] = nueva; total++; }
  });
  return total;
}

// Planificar y confirmar antes de escribir. Las instantáneas de disco y las
// pestañas sin guardar son independientes, incluso si se mueve una carpeta.
export async function trasladarRecurso(p, archivos, docs, de, a, fs, aceptar) {
  const rutaProyecto = p.rel(p.archivo);
  if (!recursos.ruta_valida(de) || !recursos.ruta_valida(a) || a.startsWith(de + '/') ||
      de === rutaProyecto || !archivos.some(f => f.rel === de) || await p.existe(a)) {
    throw Error('Origen o destino no válido, o el destino ya existe.');
  }
  const ruta = rel => trasladada(rel, de, a);
  const operaciones = [], generados = new Map(), afectados = new Set();
  const revisar = async (rel, transformar) => {
    const texto = await p.leer(rel);
    let datos;
    try { datos = JSON.parse(texto); } catch { throw Error('Revisa el JSON antes de mover el recurso en ' + rel); }
    if (transformar(datos)) {
      afectados.add(rel);
      operaciones.push({ rel, texto, nuevo: JSON.stringify(datos, null, 2) });
    }
    return datos;
  };
  const manifiestos = new Set();
  const registrar = datos => recorrer(datos, (_, clave, ruta) => {
    if (clave === 'animaciones_3d' && recursos.ruta_valida(ruta) && archivos.some(f => f.rel === ruta && !f.carpeta)) manifiestos.add(ruta);
  });
  const sustituir = datos => actualizar(datos, de, a);
  const importaciones = datos => {
    let cambios = 0;
    for (const clave of Object.keys(datos)) {
      const nueva = ruta(clave);
      if (nueva === clave) continue;
      if (Object.hasOwn(datos, nueva)) throw Error('Ya hay ajustes de importación en ' + nueva);
      datos[nueva] = datos[clave];
      delete datos[clave];
      cambios++;
    }
    return cambios;
  };
  for (const { rel, carpeta } of archivos) {
    if (carpeta || !recursos.del_proyecto(rel) || !recursos.documento(extension(rel))) continue;
    const datos = await revisar(rel, datos => {
      if (extension(rel) === 'fscn') registrar(datos);
      return sustituir(datos);
    });
    if (extension(rel) === 'bp' && (ruta(rel) !== rel || afectados.has(rel))) {
      const viejo = generadoDe(rel), nuevo = generadoDe(ruta(rel));
      if (viejo !== nuevo && await p.existe(nuevo)) throw Error('Ya existe ' + nuevo);
      if (await p.existe(viejo)) {
        const r = compilarBlueprint(datos, ruta(rel));
        if (r.errores.length) throw Error(rel + ' · ' + r.errores[0].mensaje);
        operaciones.push({ rel: viejo, texto: await p.leer(viejo), nuevo: r.codigo });
        afectados.add(viejo);
        generados.set(viejo, nuevo);
      }
    }
  }
  for (const d of docs) if (d.tipo === 'escena') registrar(d.datos);
  for (const rel of manifiestos) await revisar(rel, sustituir);
  await revisar(rutaProyecto, sustituir);
  const ajustes = '.falcon/importacion.json';
  if (await p.existe(ajustes)) await revisar(ajustes, importaciones);
  importaciones(structuredClone(p.importacion));
  for (const d of docs) if (d.tipo !== 'script' && sustituir(structuredClone(d.datos))) afectados.add(d.rel);
  if (docs.some(d => generados.has(d.rel) && d.sucio)) throw Error('Hay código generado con cambios pendientes.');
  if (!await aceptar([...afectados])) return false;
  if (docs.some(d => d.escribiendo) || await p.existe(a)) throw Error('Hay cambios en curso. Vuelve a intentarlo.');
  for (const op of operaciones) if (await p.leer(op.rel) !== op.texto) throw Error('Se modificó ' + op.rel);
  const revertir = [];
  try {
    for (const op of operaciones) {
      revertir.push(() => p.escribir(op.rel, op.texto));
      await p.escribir(op.rel, op.nuevo);
    }
    for (const [origen, destino] of [[de, a], ...generados]) {
      if (origen === destino) continue;
      if (await p.existe(destino)) throw Error('Ya existe ' + destino);
      if (generados.has(origen)) await fs.crearCarpeta(p.abs(destino.slice(0, destino.lastIndexOf('/'))));
      await fs.renombrar(p.abs(origen), p.abs(destino));
      revertir.push(() => fs.renombrar(p.abs(destino), p.abs(origen)));
    }
  } catch (error) {
    const fallos = [];
    for (const restaurar of revertir.reverse()) {
      try { await restaurar(); } catch (e) { fallos.push(e.message); }
    }
    if (fallos.length) throw Error(error.message + ' · Reversión incompleta · ' + fallos.join(', '));
    throw error;
  }
  sustituir(p.datos);
  importaciones(p.importacion);
  for (const d of docs) {
    if (generados.has(d.rel)) d.datos = operaciones.find(op => op.rel === d.rel).nuevo;
    d.rel = generados.get(d.rel) || ruta(d.rel);
    if (d.tipo === 'script') continue;
    sustituir(d.datos);
    const h = d.historial;
    for (let i = 0; i < h.anteriores() + h.siguientes(); i++) {
      h.leer_version(i);
      const anterior = JSON.parse(h.texto());
      if (sustituir(anterior)) h.sustituir_version(i, JSON.stringify(anterior));
    }
  }
  return true;
}
