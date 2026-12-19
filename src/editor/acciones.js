import { trasladarRecurso, recursos } from './referencias.js';
import { documentos } from './editor-rau.js';
// Acciones del editor compartidas por todas las disposiciones.
import { complementosDe, NIVELES_GRAFICOS, AJUSTES_GRAFICOS, nivelesDe, limpiarNiveles, escaladoDe } from '../motor/rtx.js';
import { est, bus, log, abrirDocumento, documento, activarDocumento, cerrarDocumento, refrescarArchivos, anotarEvento, tipoDocumento } from './estado.js';
import { claseParaArchivo } from './rau.js';
import { crearNodo, buscarNodo, recorrer } from '../motor/tipos.js';
import { escenaVacia, sinExtension, nombreBase, carpetaDe, nombreTecla, ACCIONES_POR_DEFECTO } from '../motor/proyecto.js';
import { blueprintVacio, generadoDe } from '../motor/blueprints.js';
import { compilarBlueprint } from '../motor/blueprints-rau.js';
import { materialBasico } from '../motor/plantillas.js';
import { dialogo, pedirTexto, confirmar, avisar, el, esc, $, $$, interruptor } from '../ui/componentes.js';
import { icono } from '../ui/iconos.js';
import { CALIDADES } from '../motor/graficos.js';

const falcon = window.falcon;

// ---------- Guardado ----------
export async function guardar(doc = est.activo) {
  if (!doc || est.trasladando) return false;
  try {
    if (!await doc.guardar()) return false;
    if (doc.tipo === 'escena') { log(`Escena guardada: ${doc.rel}`); bus.emit('escena:guardada', doc); }
    else if (doc.tipo === 'blueprint') {
      const r = doc.ultimaCompilacion;
      if (r.errores.length) log(`${doc.nombre}: ${r.errores[0].mensaje}`, 'error');
      else log(`${doc.nombre} compilado a Rau sin errores`, 'ok');
      for (const a of r.avisos.slice(0, 3)) log(`Aviso: ${a.mensaje}`, 'aviso');
    } else log(`Guardado: ${doc.rel}`);
    const valido = !doc.sucio && (doc.tipo !== 'blueprint' || !doc.ultimaCompilacion.errores.length);
    if (valido && est.juego.activo && (doc.tipo === 'script' || doc.tipo === 'blueprint')) {
      falcon.juego.enviar({ tipo: 'script', archivo: doc.rel, texto: doc.tipo === 'script' ? doc.datos : JSON.stringify(doc.datos) });
    }
    await refrescarArchivos();
    return valido && !doc.sucio;
  } catch (e) {
    log(`No se pudo guardar ${doc.rel}: ${e.message}`, 'error');
    avisar('No se pudo guardar: ' + e.message, 'error');
  }
}

export async function guardarTodo() {
  if (est.trasladando) return false;
  for (const d of est.docs) if (d.sucio) await guardar(d);
  await est.proyecto.guardar();
  return !haySinGuardar();
}

export async function comprobarScripts(silencioso = false) {
  const { analizarCodigo } = await import('../aguila/index.js');
  let total = 0;
  for (const a of est.archivos.filter(x => !x.carpeta && recursos.del_proyecto(x.rel) && x.rel.endsWith('.agl'))) {
    const d = documento(a.rel);
    const texto = d ? d.datos : await est.proyecto.leer(a.rel);
    const r = analizarCodigo(texto, { archivo: a.rel });
    for (const e of [...r.errores, ...r.avisos.filter(x => x.tipo === 'error')]) { total++; log(`${a.rel} · línea ${e.linea}: ${e.mensajeCorto}`, 'error', { archivo: a.rel, linea: e.linea }); }
  }
  // Los de Rau se compilan todos juntos.
  const raus = est.archivos.filter(x => !x.carpeta && recursos.del_proyecto(x.rel) && /\.(rau|ara)$/i.test(x.rel) && !x.rel.startsWith('generado/'));
  if (raus.length) {
    const { comprobarRau } = await import('../rau/puente.js');
    const textos = new Map();
    for (const a of raus) { const d = documento(a.rel); textos.set(a.rel, d ? d.datos : await est.proyecto.leer(a.rel)); }
    for (const e of await comprobarRau(textos)) { total++; log(`${e.archivo} · línea ${e.linea}: ${e.mensaje}`, 'error', { archivo: e.archivo, linea: e.linea }); }
  }
  if (!silencioso || total) log(total ? `${total} problema(s) en los scripts` : 'Todos los scripts están bien escritos', total ? 'aviso' : 'ok');
  return total === 0;
}

async function listoParaEjecutar() {
  if (!await guardarTodo()) return false;
  try {
    for (const a of est.archivos) {
      if (a.carpeta || !recursos.del_proyecto(a.rel) || !a.rel.endsWith('.bp')) continue;
      const bp = documento(a.rel)?.datos ?? await est.proyecto.leerJSON(a.rel);
      const error = compilarBlueprint(bp, a.rel).errores[0];
      if (error) { avisar(a.rel + ' · ' + error.mensaje, 'error'); return false; }
    }
    if (!await comprobarScripts(true)) {
      avisar('Corrige los errores de los scripts en Salida antes de continuar.', 'error');
      return false;
    }
  } catch (e) { avisar(e.message, 'error'); return false; }
  return !haySinGuardar();
}

export function haySinGuardar() { return est.docs.some(d => d.sucio); }

// ---------- Probar ----------
export async function probar(escena, { rtx = false } = {}) {
  if (!await listoParaEjecutar()) return;
  const p = est.proyecto;
  let rel = escena || p.datos.escena_principal;
  if (!rel) {
    const a = est.activo && est.activo.tipo === 'escena' ? est.activo.rel : est.archivos.find(x => x.rel.endsWith('.fscn'))?.rel;
    if (!a) { avisar('Crea una escena antes de probar el juego.', 'aviso'); return; }
    rel = a;
    p.datos.escena_principal = a;
    await p.guardar();
    log(`Escena principal: ${a}`);
  }
  await falcon.juego.probar({ proyecto: p.ruta, escena: rel, nombre: p.datos.nombre, resolucion: p.datos.resolucion, rtx });
  est.juego = { activo: true, pausado: false };
  anotarEvento('probado');
  log('▶ Juego iniciado en una ventana aparte', 'ok', { canal: 'depurador' });
  bus.emit('juego:estado', est.juego);
  const sel = est.activo && est.activo.nodoSel;
  if (sel) setTimeout(() => falcon.juego.enviar({ tipo: 'observar', nombre: sel.nombre }), 600);
}

/** Si este proyecto se puede probar como juego 100 % Rau (el .exe nativo con trazado de rayos): 3D y en Windows x64. */
export function puedeProbarNativo() {
  return !!est.info?.nativo && est.info?.plataforma === 'win32' && est.info?.arquitectura === 'x64' && est.proyecto?.datos.tipo === '3D';
}

/** Compila el juego entero (también sus scripts y Blueprints) a un .exe con Rau y lo abre. Tarda unos segundos. */
export async function probarNativo() {
  if (!puedeProbarNativo()) { avisar('El juego 100 % Rau, de momento, es para juegos 3D en Windows x64.', 'aviso'); return; }
  if (!await listoParaEjecutar()) return;
  const d = est.activo && est.activo.tipo === 'escena' ? est.activo : null;
  const escena = d && d.datos?.tipo === '3D' ? d.rel : est.proyecto.datos.escena_principal;
  avisar('Compilando tu juego a código máquina con Rau…');
  log('Compilando el juego 100 % Rau (trazado de rayos)…', 'info', { canal: 'depurador' });
  const r = await falcon.juego.probarNativo({ escena });
  if (!r.ok) {
    log('No se ha podido probar en Rau: ' + r.error, 'error', { canal: 'depurador' });
    avisar('No se ha podido probar en Rau. Mira el Depurador.', 'error');
    return;
  }
  for (const a of r.avisos) log('Aviso: ' + a, 'aviso', { canal: 'depurador' });
  anotarEvento('probado_nativo');
  log('▶ Juego 100 % Rau abierto en su propia ventana (WASD, Espacio, Mayús y E; clic atrapa el ratón)', 'ok', { canal: 'depurador' });
}

// Probar el juego con trazado de rayos por hardware (el trazador de Rau): en la misma ventana de prueba, con la
// escena abierta si es 3D. El jugador lo puede quitar y poner con F10.
export async function probarConRtx() {
  const d = est.activo && est.activo.tipo === 'escena' && est.activo.datos?.tipo === '3D' ? est.activo.rel : undefined;
  await probar(d, { rtx: true });
  log('Trazado de rayos por hardware en Rau (F10 para cambiarlo)', 'info', { canal: 'depurador' });
}

export function detener() { falcon.juego.enviar({ tipo: 'detener' }); }
export function pausarJuego() { est.juego.pausado = !est.juego.pausado; falcon.juego.enviar({ tipo: 'pausa', valor: est.juego.pausado }); bus.emit('juego:estado', est.juego); }

// Mensajes que llegan de la ventana del juego.
export function escucharJuego() {
  falcon.juego.alInformar((m) => {
    switch (m.tipo) {
      case 'mostrar': log('Rau: ' + m.texto, 'juego', { canal: 'depurador' }); anotarEvento('juego:mostrar'); break;
      case 'nativo-cerrado': {
        // El .exe 100 % Rau ha terminado: si ha fallado, lo que ha dicho (un error de Vulkan, de un script…).
        const lineas = String(m.texto || '').trim().split(/\r?\n/).filter(Boolean);
        if (m.codigo === 0 || m.codigo === null) log('■ Juego 100 % Rau cerrado', 'info', { canal: 'depurador' });
        else for (const l of ['El juego 100 % Rau se ha cerrado con un error:', ...lineas.slice(-6)]) log(l, 'error', { canal: 'depurador' });
        break;
      }
      case 'rtx': log(m.texto, 'error'); avisar(m.texto, 'error'); break;
      case 'error': {
        const e = m.error;
        log(`${e.archivo ? e.archivo + (e.linea ? ` · línea ${e.linea}` : '') + ': ' : ''}${e.mensaje}`, 'error', { canal: 'depurador', archivo: e.archivo, linea: e.linea });
        bus.emit('juego:error', e);
        break;
      }
      case 'vivos': est.vivos.set(m.nodo, m.valores); bus.emit('juego:vivos', m); break;
      case 'evento': anotarEvento('juego:' + m.nombre); if (m.nombre === 'ganar') log('¡Partida ganada!', 'ok', { canal: 'depurador' }); break;
      case 'fin': log(m.estado === 'ganado' ? `Nivel completado · ${m.puntos} puntos` : 'Fin de la partida', m.estado === 'ganado' ? 'ok' : 'aviso', { canal: 'depurador' }); break;
      case 'estado': est.juego.pausado = m.pausado; bus.emit('juego:estado', est.juego); break;
      case 'escena': log(`Escena en juego: ${m.escena}`, 'info', { canal: 'depurador' }); break;
      case 'resultado': bus.emit('juego:resultado', m); break;
      case 'cerrado':
        est.juego = { activo: false, pausado: false };
        log('■ Juego detenido', 'info', { canal: 'depurador' });
        bus.emit('juego:estado', est.juego);
        break;
    }
  });
}

// Envía un cambio de propiedad al juego en marcha.
export function enviarAlJuego(msg) { if (est.juego.activo) falcon.juego.enviar(msg); }

// ---------- Crear archivos ----------
function nombreLibre(carpeta, base, ext) {
  const existe = (r) => est.archivos.some(a => a.rel.toLowerCase() === r.toLowerCase());
  let r = `${carpeta}/${base}.${ext}`;
  let i = 2;
  while (existe(r)) r = `${carpeta}/${base}${i++}.${ext}`;
  return r;
}

const validarNombre = (v) => !v ? 'Escribe un nombre.' : /[<>:"/\\|?*]/.test(v) ? 'El nombre no puede llevar < > : " / \\ | ? *' : null;

export async function nuevaEscena(dim = '2D') {
  const nombre = await pedirTexto({ titulo: `Nueva escena ${dim}`, etiqueta: 'Nombre de la escena', valor: dim === '2D' ? 'nivel' : 'mundo', aceptar: 'Crear escena', validar: validarNombre });
  if (!nombre) return;
  const rel = nombreLibre('escenas', nombre.replace(/\.fscn$/i, ''), 'fscn');
  const raiz = dim === '2D'
    ? crearNodo('Nodo2D', nombre.charAt(0).toUpperCase() + nombre.slice(1), {}, [crearNodo('Fondo', 'Fondo', { montanas: false, color: '#0F1A15', color2: '#0B120F' }), crearNodo('Camara2D', 'Cámara2D', { posicion: [640, 360], suavizado: 0 })])
    : crearNodo('Nodo3D', nombre.charAt(0).toUpperCase() + nombre.slice(1), {}, [crearNodo('Entorno', 'Entorno'), crearNodo('Luz3D', 'Sol', { posicion: [5, 8, 4], rotacion: [-50, 30, 0] }), crearNodo('Malla3D', 'Suelo', { escala: [20, 1, 20], malla: 'plano', color: '#3A4A40' }), crearNodo('Camara3D', 'Cámara3D', { posicion: [0, 4, 8], rotacion: [-25, 0, 0] })]);
  await est.proyecto.escribirJSON(rel, escenaVacia(dim, raiz));
  if (!est.proyecto.datos.escena_principal) { est.proyecto.datos.escena_principal = rel; await est.proyecto.guardar(); }
  await refrescarArchivos();
  log(`Escena creada: ${rel}`);
  await abrirDocumento(rel);
}

export async function nuevoScript(nodo, op = {}) {
  // Los scripts nuevos son de Rau; `op.lenguaje: 'agl'` (o un `op.texto` de Águila sin lenguaje) crea uno de Águila.
  const lenguaje = op.lenguaje ?? (op.texto !== undefined ? 'agl' : 'rau');
  const base = (nodo ? nodo.nombre : 'script').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_]+/g, '_') || 'script';
  let nombre = op.nombre || base;
  if (!op.sinPreguntar) {
    nombre = await pedirTexto({ titulo: lenguaje === 'rau' ? 'Nuevo script de Rau' : 'Nuevo script de Águila', etiqueta: 'Nombre del archivo', valor: base, aceptar: 'Crear script', validar: validarNombre });
    if (!nombre) return null;
  }
  const rel = nombreLibre('scripts', nombre.replace(/\.(agl|rau|ara)$/i, ''), lenguaje);
  const tipoNodo = nodo ? nodo.tipo : 'Nodo2D';
  let texto = op.texto;
  if (texto === undefined && lenguaje === 'rau') {
    // Todos los scripts de Rau se compilan juntos: la clase toma el nombre del archivo, que no se repite.
    texto = `# ${nombreBase(rel)} · lógica de ${nodo ? nodo.nombre : 'un nodo'}
clase ${claseParaArchivo(nombreBase(rel))} extiende ${tipoNodo}:

    cuando empieza():
        pasar

    cuando se_actualiza(delta):
        pasar
`;
  } else if (texto === undefined) {
    const clase = (nodo ? nodo.nombre : 'MiNodo').replace(/[^\p{L}\p{N}_]/gu, '') || 'MiNodo';
    texto = `# ${nombreBase(rel)} · lógica de ${nodo ? nodo.nombre : 'un nodo'}
clase ${clase} extiende ${tipoNodo}:

    cuando empieza():
        pasar

    cuando se_actualiza(delta):
        pasar
`;
  }
  await est.proyecto.escribir(rel, texto);
  await refrescarArchivos();
  log(`Script creado: ${rel}`);
  return rel;
}

export async function nuevoBlueprint(nodo, op = {}) {
  const base = (nodo ? nodo.nombre : 'logica').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9_]+/g, '_') || 'logica';
  let nombre = op.nombre || base;
  if (!op.sinPreguntar) {
    nombre = await pedirTexto({ titulo: 'Nuevo Blueprint', etiqueta: 'Nombre del Blueprint', valor: base, aceptar: 'Crear Blueprint', validar: validarNombre });
    if (!nombre) return null;
  }
  const rel = nombreLibre('blueprints', nombre.replace(/\.bp$/i, ''), 'bp');
  const bp = op.bp || blueprintVacio(sinExtension(rel), nodo ? nodo.tipo : 'Nodo2D');
  if (!op.bp) bp.grafos.eventos.nodos.push({ id: 'b' + Date.now().toString(36), def: 'ev_actualizar', x: 60, y: 60 });
  await est.proyecto.escribirJSON(rel, bp);
  await est.proyecto.escribir(generadoDe(rel), compilarBlueprint(bp, rel).codigo);
  await refrescarArchivos();
  log(`Blueprint creado: ${rel}`);
  return rel;
}

export async function nuevoMaterial() {
  const nombre = await pedirTexto({ titulo: 'Nuevo material', etiqueta: 'Nombre del material', valor: 'material', aceptar: 'Crear material', validar: validarNombre });
  if (!nombre) return;
  const rel = nombreLibre('materiales', nombre.replace(/\.mat$/i, ''), 'mat');
  await est.proyecto.escribirJSON(rel, materialBasico(sinExtension(rel), { color: '#C9BFAA' }));
  await refrescarArchivos();
  await abrirDocumento(rel);
}

export async function nuevaMalla(primitiva = 'cubo') {
  const nombre = await pedirTexto({ titulo: 'Nueva malla', etiqueta: 'Nombre de la malla', valor: primitiva, aceptar: 'Crear malla', validar: validarNombre });
  if (!nombre) return;
  const rel = nombreLibre('modelos', nombre.replace(/\.malla$/i, ''), 'malla');
  await est.proyecto.escribirJSON(rel, { formato: 'falcon-malla', version: 1, fuente: null, primitiva, ranuras: [{ nombre: 'cuerpo', material: '' }], colision: 'caja', empujable: false, peso: 10, sombras: true, escala: 1, eje_arriba: 'Y', lod: [{ nivel: 0, distancia: 0 }] });
  await refrescarArchivos();
  await abrirDocumento(rel);
}

// Abre cualquier archivo del proyecto en su editor.
export async function abrirArchivo(rel) {
  const t = tipoDocumento(rel);
  if (t) { await abrirDocumento(rel); return; }
  bus.emit('recursos:mostrar', rel);
}

export async function renombrarArchivo(rel) {
  const viejo = nombreBase(rel);
  const ext = viejo.includes('.') ? viejo.slice(viejo.lastIndexOf('.')) : '';
  const nuevo = await pedirTexto({ titulo: 'Renombrar', etiqueta: 'Nuevo nombre', valor: viejo.replace(ext, ''), aceptar: 'Renombrar', validar: validarNombre });
  if (!nuevo) return;
  const destino = (carpetaDe(rel) ? carpetaDe(rel) + '/' : '') + nuevo + (nuevo.endsWith(ext) ? '' : ext);
  return moverRecurso(rel, destino);
}

export async function moverRecurso(de, a) {
  if (est.trasladando || de === a) return false;
  est.trasladando = true;
  try {
    const ok = await trasladarRecurso(est.proyecto, est.archivos, est.docs, de, a, falcon.fs, afectados =>
      confirmar({ titulo: 'Mover recurso', mensaje: [de + ' → ' + a, 'Archivos con referencias que cambiarán (' + afectados.length + ')', ...afectados].join('\n'), aceptar: 'Mover' }));
    if (!ok) return false;
    const mover = ruta => ruta && recursos.trasladar(ruta, de, a) ? recursos.texto() : ruta;
    for (const k in est.ultimoDocDe) est.ultimoDocDe[k] = mover(est.ultimoDocDe[k]);
    for (const grupo of est.espacios) {
      grupo.abiertas = grupo.abiertas.map(mover);
      grupo.activo = mover(grupo.activo);
    }
    if (est._recursos) est._recursos.carpeta = mover(est._recursos.carpeta);
    bus.emit('docs:lista');
    for (const doc of est.docs) bus.emit('doc:cambio', { doc, op: { traslado: true } });
    est.ultimoTraslado = { de, a };
    log('Movido ' + de + ' → ' + a);
    await refrescarArchivos();
    return true;
  } catch (e) {
    log(e.message, 'error');
    avisar(e.message, 'error');
    return false;
  } finally { est.trasladando = false; }
}

export async function borrarArchivo(rel) {
  const ok = await confirmar({ titulo: `¿Mover «${nombreBase(rel)}» a la papelera?`, mensaje: 'Podrás recuperarlo desde la papelera del sistema.', aceptar: 'Mover a la papelera', peligro: true });
  if (!ok) return;
  await falcon.fs.borrar(est.proyecto.abs(rel));
  const d = documento(rel);
  if (d) cerrarDocumento(d);
  await refrescarArchivos();
  log(`Enviado a la papelera: ${rel}`, 'aviso');
}

export async function nuevaCarpeta(dentro = '') {
  const nombre = await pedirTexto({ titulo: 'Nueva carpeta', etiqueta: 'Nombre', valor: 'carpeta', aceptar: 'Crear', validar: validarNombre });
  if (!nombre) return;
  await falcon.fs.crearCarpeta(est.proyecto.abs((dentro ? dentro + '/' : '') + nombre));
  await refrescarArchivos();
}

// Importa archivos externos a una carpeta del proyecto. Sin carpeta, cada uno va a la suya (ver carpetaPara).
export async function importarArchivos(rutas, carpeta) {
  const p = est.proyecto;
  const hechos = [];
  for (const r of rutas) {
    const nombre = r.replace(/\\/g, '/').split('/').pop();
    const destinoCarpeta = carpeta || await carpetaPara(r);
    const en = (n) => (destinoCarpeta ? destinoCarpeta + '/' : '') + n;
    let destino = en(nombre);
    let i = 2;
    while (est.archivos.some(a => a.rel.toLowerCase() === destino.toLowerCase())) destino = en(/\.[^.]+$/.test(nombre) ? nombre.replace(/(\.[^.]+)$/, ` ${i++}$1`) : `${nombre} ${i++}`);
    bus.emit('importacion', { archivo: nombre, estado: 'importando', progreso: 30 });
    try {
      await falcon.fs.copiar(r, p.abs(destino));
      hechos.push(destino);
      bus.emit('importacion', { archivo: nombre, estado: 'importado', progreso: 100, rel: destino });
      log(`Importado: ${destino}`, 'ok');
    } catch (e) {
      bus.emit('importacion', { archivo: nombre, estado: 'error', progreso: 100, error: e.message });
      log(`No se pudo importar ${nombre}: ${e.message}`, 'error');
    }
  }
  await refrescarArchivos();
  return hechos;
}

export function carpetaPorDefecto(nombre) {
  const e = nombre.split('.').pop().toLowerCase();
  if (['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp'].includes(e)) return 'sprites';
  if (['glb', 'gltf'].includes(e)) return 'modelos';
  if (['wav', 'ogg', 'mp3'].includes(e)) return 'sonidos';
  if (['ttf', 'otf', 'woff', 'woff2'].includes(e)) return 'fuentes';
  if (['rau', 'ara', 'agl'].includes(e)) return 'scripts';
  if (e === 'bp') return 'blueprints';
  if (e === 'fscn') return 'escenas';
  if (e === 'mat') return 'materiales';
  if (e === 'malla') return 'modelos';
  return 'otros';
}

// La carpeta en la que se importa un archivo soltado o elegido, según lo que ya tiene el proyecto: las imágenes de un
// proyecto 3D van a «texturas», el audio largo a «música», y una carpeta soltada entera va a la raíz con su nombre.
export async function carpetaPara(ruta) {
  const info = await falcon.fs.info(ruta).catch(() => ({}));
  if (info.carpeta) return '';
  const nombre = ruta.replace(/\\/g, '/').split('/').pop();
  const existe = (c) => est.archivos.find(a => a.carpeta && a.rel.toLowerCase() === c);
  const base = carpetaPorDefecto(nombre);
  if (base === 'sprites' && existe('texturas') && !existe('sprites')) return 'texturas';
  if (base === 'sonidos' && info.tamano > 1.5e6) {
    const musica = existe('música') || existe('musica');
    if (musica) return musica.rel;
  }
  return base;
}

// Lo que el editor sabe usar. Lo demás también se puede importar (va a «otros»), pero se avisa.
export const EXTENSIONES_IMPORTABLES = ['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'glb', 'gltf', 'wav', 'ogg', 'mp3', 'ttf', 'otf', 'woff', 'woff2', 'rau', 'ara', 'agl', 'fscn', 'bp', 'mat', 'malla'];

export async function dialogoImportar(carpeta) {
  const rutas = await falcon.dialogo.archivos({
    titulo: 'Importar recursos', varios: true,
    filtros: [{ name: 'Recursos', extensions: EXTENSIONES_IMPORTABLES }],
  });
  if (rutas.length) return importarArchivos(rutas, carpeta);
  return [];
}

// ---------- Ajustes del proyecto ----------
export async function dialogoAjustesProyecto() {
  const p = est.proyecto;
  const d = structuredClone(p.datos);
  const escenas = est.archivos.filter(a => a.rel.endsWith('.fscn')).map(a => a.rel);
  const c = el(`<div>
    <div class="segmentado peq" style="margin-bottom:16px"><button data-t="general" class="activo">General</button><button data-t="controles">Controles</button><button data-t="sonido">Sonido</button><button data-t="graficos">Gráficos</button><button data-t="complementos">Complementos</button></div>
    <div data-p="general">
      <div class="fila"><label class="etiqueta-campo">Nombre del juego</label><input class="campo" data-k="nombre" value="${esc(d.nombre)}"></div>
      <div class="fila"><label class="etiqueta-campo">Escena principal</label><select class="campo" data-k="escena_principal">${escenas.map(e => `<option ${e === d.escena_principal ? 'selected' : ''}>${esc(e)}</option>`).join('')}</select></div>
      <div class="fila fila-flex"><div class="crece"><label class="etiqueta-campo">Resolución (ancho)</label><input class="campo mono" type="number" data-k="ancho" value="${esc(d.resolucion[0])}"></div><div class="crece"><label class="etiqueta-campo">Alto</label><input class="campo mono" type="number" data-k="alto" value="${esc(d.resolucion[1])}"></div></div>
      <div class="fila fila-flex"><div class="crece"><label class="etiqueta-campo">Gravedad</label><input class="campo mono" type="number" data-k="gravedad" value="${esc(d.gravedad)}"></div><div class="crece"><label class="etiqueta-campo">Color de fondo</label><input class="campo mono" data-k="fondo" value="${esc(d.fondo)}"></div></div>
      <div class="fila">${interruptor(d.filtro_pixel, 'Pixel art: imágenes nítidas por defecto', 'filtro_pixel')}</div>
    </div>
    <div data-p="controles" class="oculto">
      <p style="color:var(--texto-2);margin:0 0 10px;font-size:13px">Cada acción puede tener varias teclas. Pulsa «+» y después la tecla. Haz clic en una tecla para quitarla.</p>
      <div class="tabla-acciones"></div>
      <button class="btn texto peq" data-a="nueva-accion" style="margin-top:8px">${icono('mas', '', 14)}Nueva acción</button>
    </div>
    <div data-p="graficos" class="oculto">
      <div class="fila">${interruptor(d.lumbre !== false, 'Usar Lumbre: iluminación global, reflejos, espejos y exposición automática', 'lumbre')}</div>
      <p style="color:var(--texto-2);margin:-4px 0 14px;font-size:13px;line-height:1.5">Si la desactivas, todas las escenas usan la iluminación clásica (más ligera). Las sombras, la oclusión ambiental y el resplandor siguen funcionando. Con Lumbre activada, el jugador también puede apagarla en el menú de gráficos (<span class="kbd">F10</span>).</p>
      <div class="fila"><label class="etiqueta-campo">Calidad gráfica por defecto (escenas 3D)</label>
        <select class="campo" data-k="calidad_grafica">${[['automatica', 'Automática · según la tarjeta gráfica del jugador'], ...['baja', 'media', 'alta', 'ultra'].map(k => [k, `${CALIDADES[k].nombre} · ${CALIDADES[k].descripcion}`])].map(([k, t]) => `<option value="${k}" ${(d.calidad_grafica || 'automatica') === k ? 'selected' : ''}>${esc(t)}</option>`).join('')}</select></div>
      <label class="etiqueta-campo">Falcon RTX · ajustes de serie</label>
      <div class="niveles-rtx"></div>
      <p class="sin-rtx oculto" style="color:var(--aviso);margin:0 0 10px;font-size:13px">Falcon RTX no está instalado en este proyecto: instálalo en la pestaña Complementos.</p>
      <p style="color:var(--texto-2);margin:0 0 14px;font-size:13px;line-height:1.5">Con los que empieza el juego. Con el trazado desactivado se ve con Lumbre (en el juego 100 % Rau, sin sombras trazadas, luz rebotada ni reflejos); DLSS y FSR 3 trazan a menos resolución y la escalan (bajo rinde más, alto se ve mejor) y no van a la vez. El jugador los cambia en el menú de gráficos (<span class="kbd">F10</span>) y en tu propio menú de ajustes con <code>ajuste_grafico("dlss", "alto")</code>.</p>
      <div class="lector" style="font-size:13px;color:var(--texto-2);line-height:1.6">
        <p style="margin:0 0 8px">La iluminación global <b style="color:var(--verde)">Lumbre</b> se activa en el nodo <b>Entorno</b> de cada escena 3D y necesita calidad Media o superior. En Baja se usa la iluminación clásica, que funciona en cualquier equipo.</p>
        <table><tr><td>Baja</td><td>Sin iluminación global ni posproceso</td></tr><tr><td>Media</td><td>Lumbre con pocas sondas, oclusión a media resolución, resplandor y reflejos</td></tr><tr><td>Alta</td><td>Lumbre con más sondas y 2 rebotes, oclusión completa, sombras de 2048</td></tr><tr><td>Ultra</td><td>Sondas densas, actualización rápida, sombras de 4096 y resolución nativa</td></tr></table>
        <p style="margin:10px 0 0">Esta gráfica: <b class="mono gpu-detectada">…</b></p>
        <p style="margin:4px 0 0">El jugador puede cambiar la calidad con <span class="kbd">F10</span> y en «Automática» baja sola si el juego va lento.</p>
      </div>
    </div>
    <div data-p="complementos" class="oculto">
      <p style="color:var(--texto-2);margin:0 0 12px;font-size:13px;line-height:1.5">Lo que tu juego lleva para dibujarse con trazado de rayos. Se instala en este proyecto y va con él al exportar (para Windows x64).</p>
      <div class="complementos"></div>
    </div>
    <div data-p="sonido" class="oculto">
      ${['general', 'musica', 'efectos'].map(k => `<div class="fila"><label class="etiqueta-campo">Volumen ${k === 'general' ? 'general' : k === 'musica' ? 'de la música' : 'de los efectos'}</label><input type="range" class="deslizador" min="0" max="1" step="0.01" data-vol="${k}" value="${esc(d.volumen?.[k] ?? 1)}" style="--p:${Number(d.volumen?.[k] ?? 1) * 100}%"></div>`).join('')}
    </div>
  </div>`);
  const pintarAcciones = () => {
    const t = c.querySelector('.tabla-acciones');
    t.innerHTML = Object.entries(d.acciones).map(([a, teclas]) => `<div class="fila-accion" data-accion="${esc(a)}"><b class="mono" style="font-size:13px">${esc(a)}</b><div class="teclas">${teclas.map(k => `<span class="kbd" data-tecla="${esc(k)}" data-ayuda="Quitar">${esc(nombreTecla(k))}</span>`).join('')}</div><button class="btn-icono peq" data-mas>${icono('mas', '', 14)}</button></div>`).join('');
    $$('[data-tecla]', t).forEach(k => k.onclick = () => { const a = k.closest('[data-accion]').dataset.accion; d.acciones[a] = d.acciones[a].filter(x => x !== k.dataset.tecla); pintarAcciones(); });
    $$('[data-mas]', t).forEach(b => b.onclick = () => {
      const a = b.closest('[data-accion]').dataset.accion;
      b.innerHTML = '…';
      const h = (e) => { e.preventDefault(); e.stopPropagation(); window.removeEventListener('keydown', h, true); if (e.code !== 'Escape' && !d.acciones[a].includes(e.code)) d.acciones[a].push(e.code); pintarAcciones(); };
      window.addEventListener('keydown', h, true);
    });
  };
  pintarAcciones();
  pintarComplementos(c, d, p);
  detectarGPU().then(t => { const g = c.querySelector('.gpu-detectada'); if (g) g.textContent = t; });
  c.querySelector('[data-a=nueva-accion]').onclick = async () => {
    const n = await pedirTexto({ titulo: 'Nueva acción', etiqueta: 'Nombre (por ejemplo «disparar»)', valor: '', validar: (v) => !/^[\p{L}_][\p{L}\p{N}_]*$/u.test(v) ? 'Usa solo letras, números y _' : d.acciones[v] ? 'Ya existe' : null });
    if (n) { d.acciones[n] = []; pintarAcciones(); }
  };
  $$('[data-t]', c).forEach(b => b.onclick = () => { $$('[data-t]', c).forEach(x => x.classList.toggle('activo', x === b)); $$('[data-p]', c).forEach(p2 => p2.classList.toggle('oculto', p2.dataset.p !== b.dataset.t)); });
  const r = await dialogo({ titulo: 'Ajustes del proyecto', ancho: 620, contenido: c, botones: [{ texto: 'Cancelar', valor: false }, { texto: 'Guardar ajustes', tipo: 'principal', valor: true }] });
  if (!r) return;
  const v = (k) => c.querySelector(`[data-k=${k}]`).value;
  d.nombre = v('nombre').trim() || d.nombre;
  d.escena_principal = v('escena_principal');
  d.resolucion = [Math.max(160, Number(v('ancho')) || 1280), Math.max(120, Number(v('alto')) || 720)];
  d.gravedad = Number(v('gravedad')) || 0;
  d.fondo = v('fondo');
  d.filtro_pixel = c.querySelector('[data-campo=filtro_pixel]').checked;
  d.calidad_grafica = v('calidad_grafica');
  d.lumbre = c.querySelector('[data-campo=lumbre]').checked;
  // Los ajustes de Falcon RTX (pintarComplementos los deja en d.graficos) y, para lo de antes, su traducción.
  d.graficos = limpiarNiveles(d.graficos || nivelesDe(d), complementosDe(d));
  d.trazado_rayos = d.graficos.rtx !== 'desactivado';
  d.reescalado = escaladoDe(d.graficos).modo;
  d.volumen = Object.fromEntries($$('[data-vol]', c).map(i => [i.dataset.vol, Number(i.value)]));
  p.datos = d;
  await p.guardar();
  bus.emit('proyecto:ajustes');
  log('Ajustes del proyecto guardados', 'ok');
}

// ---------- Complementos (Ajustes del proyecto) ----------
// Falcon RTX y FSR van con el motor: instalarlos o quitarlos es decir si el proyecto los usa (y si se exportan con él).
// DLSS no: es de NVIDIA (59 MB) y se copia al proyecto, en complementos/dlss, desde un SDK descargado o desde NVIDIA.
const LICENCIA_DLSS = 'https://github.com/NVIDIA/DLSS/blob/main/LICENSE.txt';
const DLL_DLSS = 'complementos/dlss/nvngx_dlss.dll';

function pintarComplementos(c, d, p) {
  d.complementos = { ...complementosDe(d), ...(d.complementos || {}) };
  const caja = c.querySelector('.complementos');
  const estado = { dlssMB: 0, trabajando: '' };
  // Gráficos: los ajustes de serie de Falcon RTX (rtx, dlss y fsr, de «desactivado» a «alto»), según lo instalado.
  d.graficos = limpiarNiveles(d.graficos || nivelesDe(d), complementosDe(d));
  const pintarGraficos = () => {
    const k = complementosDe(d);
    d.graficos = limpiarNiveles(d.graficos, k);
    const filas = c.querySelector('.niveles-rtx');
    filas.innerHTML = Object.entries(AJUSTES_GRAFICOS).map(([a, nombre]) => `
      <div class="fila-nivel ${k[a] ? '' : 'apagada'}" data-ajuste="${a}">
        <span>${esc(nombre)}${k[a] ? '' : ' <small>· no instalado</small>'}</span>
        <div class="segmentado peq" role="radiogroup" aria-label="${esc(nombre)}">${Object.entries(NIVELES_GRAFICOS).map(([n, t]) =>
          `<button role="radio" aria-checked="${d.graficos[a] === n}" class="${d.graficos[a] === n ? 'activo' : ''}" data-nivel="${n}" ${k[a] ? '' : 'disabled'}>${esc(t)}</button>`).join('')}</div>
      </div>`).join('');
    $$('[data-nivel]', filas).forEach((b) => b.onclick = () => {
      const a = b.closest('[data-ajuste]').dataset.ajuste, n = b.dataset.nivel;
      const g = { ...d.graficos, [a]: n };
      // DLSS y FSR no van a la vez.
      if (a === 'dlss' && n !== 'desactivado') g.fsr = 'desactivado';
      if (a === 'fsr' && n !== 'desactivado') g.dlss = 'desactivado';
      d.graficos = g;
      pintarGraficos();
    });
    c.querySelector('.sin-rtx').classList.toggle('oculto', k.rtx);
  };
  const tarjeta = ({ id, ic, titulo, texto, requisitos, instalado, acciones, nota = '' }) => `
    <div class="complemento tarjeta ${instalado ? 'instalado' : ''}" data-complemento="${id}">
      <div class="ico">${icono(ic, '', 20)}</div>
      <div class="crece">
        <div class="cabeza"><b>${esc(titulo)}</b>${instalado ? '<span class="insignia verde">Instalado</span>' : ''}</div>
        <p>${esc(texto)}</p>
        <p class="req">${esc(requisitos)}</p>
        ${nota}
      </div>
      <div class="botones-complemento">${acciones}</div>
    </div>`;
  const pintar = () => {
    const k = complementosDe(d);
    const boton = (a, t, tipo = 'secundario', desactivado = false) => `<button class="btn ${tipo} peq" data-accion="${a}" ${desactivado || estado.trabajando ? 'disabled' : ''}>${esc(t)}</button>`;
    caja.innerHTML = [
      tarjeta({ id: 'rtx', ic: 'rayos', titulo: 'Falcon RTX', instalado: k.rtx,
        texto: 'Trazado de rayos por hardware escrito en Rau: sombras suaves, luz rebotada, reflejos y cristal.',
        requisitos: 'Va con el motor · 2,5 MB · Windows x64 con una gráfica con trazado de rayos',
        acciones: k.rtx ? boton('quitar-rtx', 'Quitar') : boton('instalar-rtx', 'Instalar', 'principal') }),
      tarjeta({ id: 'fsr', ic: 'escalar', titulo: 'FSR 3 · AMD FidelityFX', instalado: k.fsr,
        texto: 'Traza a menos resolución y la reconstruye con los fotogramas anteriores, y la afila. Para cualquier gráfica.',
        requisitos: 'Va con el motor · licencia MIT · necesita Falcon RTX',
        acciones: k.fsr ? boton('quitar-fsr', 'Quitar') : boton('instalar-fsr', 'Instalar', 'principal', !k.rtx) }),
      tarjeta({ id: 'dlss', ic: 'estrella', titulo: 'DLSS · NVIDIA', instalado: k.dlss,
        texto: 'Reescalado con IA de NVIDIA: más fotogramas con casi la calidad nativa y sin dientes de sierra.',
        requisitos: `${k.dlss && estado.dlssMB ? `${estado.dlssMB} MB en el proyecto` : '59 MB (nvngx_dlss.dll)'} · solo NVIDIA RTX · necesita Falcon RTX`,
        nota: `<p class="nota">${estado.trabajando ? esc(estado.trabajando) : `${k.dlss ? 'Según su' : 'Al instalarlo aceptas su'} <a href="#" data-accion="licencia-dlss">licencia</a>, el juego tiene que mostrar «NVIDIA DLSS» al empezar y en los créditos.`}</p>`,
        acciones: k.dlss ? boton('quitar-dlss', 'Quitar') : `${boton('dlss-sdk', 'Desde el SDK…', 'secundario', !k.rtx)}${boton('dlss-descargar', 'Descargar de NVIDIA', 'principal', !k.rtx)}` }),
    ].join('');
    $$('[data-accion]', caja).forEach((b) => b.onclick = (ev) => { ev.preventDefault(); accion(b.dataset.accion); });
    pintarGraficos();
  };
  const guardarDlss = async (si) => {
    d.complementos.dlss = si;
    p.datos.complementos = { ...complementosDe(p.datos), ...(p.datos.complementos || {}), dlss: si };
    await p.guardar();
  };
  const leerTamano = async () => {
    const i = await falcon.fs.info(p.abs(DLL_DLSS)).catch(() => ({}));
    estado.dlssMB = i.existe ? Math.round(i.tamano / 1048576) : 0;
    // Lo que manda es la DLL: si está, DLSS está instalado (y al revés).
    if (!!i.existe !== !!d.complementos.dlss) await guardarDlss(!!i.existe);
    pintar();
  };
  const instalarDlss = async (op) => {
    estado.trabajando = op.descargar ? 'Descargando DLSS de NVIDIA…' : 'Copiando DLSS desde el SDK…';
    pintar();
    const quitar = falcon.complementos.alProgreso(({ hecho, total }) => {
      const nota = caja.querySelector('[data-complemento=dlss] .nota');
      if (nota) nota.textContent = `Descargando DLSS de NVIDIA… ${total ? Math.round(hecho / total * 100) + ' %' : Math.round(hecho / 1048576) + ' MB'}`;
    });
    try {
      await falcon.complementos.dlss({ proyecto: p.ruta, ...op });
      log('DLSS instalado en el proyecto (complementos/dlss)', 'ok');
      avisar('DLSS instalado en el proyecto');
    } catch (e) {
      avisar('No se pudo instalar DLSS: ' + String(e.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, ''), 'error', 6000);
    } finally { quitar(); estado.trabajando = ''; }
    await refrescarArchivos();
    await leerTamano();
  };
  const accion = async (a) => {
    if (a === 'instalar-rtx' || a === 'quitar-rtx') d.complementos.rtx = a === 'instalar-rtx';
    if (a === 'instalar-fsr' || a === 'quitar-fsr') d.complementos.fsr = a === 'instalar-fsr';
    if (a === 'licencia-dlss') return falcon.sistema.abrirUrl(LICENCIA_DLSS);
    if (a === 'dlss-sdk') {
      const carpeta = await falcon.dialogo.carpeta({ titulo: 'La carpeta del SDK de DLSS (o la que tiene nvngx_dlss.dll)' });
      if (carpeta) await instalarDlss({ sdk: carpeta });
      return;
    }
    if (a === 'dlss-descargar') {
      const si = await confirmar({ titulo: 'Descargar DLSS de NVIDIA', mensaje: 'Se descargarán unos 59 MB de github.com/NVIDIA/DLSS (nvngx_dlss.dll y su licencia) a la carpeta complementos/dlss del proyecto. Al instalarlo aceptas la licencia del SDK de DLSS de NVIDIA.', aceptar: 'Descargar' });
      if (si) await instalarDlss({ descargar: true });
      return;
    }
    if (a === 'quitar-dlss') {
      if (!(await confirmar({ titulo: 'Quitar DLSS', mensaje: 'La carpeta complementos/dlss del proyecto irá a la papelera. El juego usará FSR o la resolución nativa.', aceptar: 'Quitar', peligro: true }))) return;
      await falcon.fs.borrar(p.abs('complementos/dlss'));
      await refrescarArchivos();
      return leerTamano();
    }
    pintar();
  };
  pintar();
  leerTamano();
}

// Nombre de la gráfica de este equipo y el nivel que elegiría «Automática».
async function detectarGPU() {
  try {
    const THREE = await import('three');
    const { detectarCalidad } = await import('../motor/graficos.js');
    const r = new THREE.WebGLRenderer({ canvas: document.createElement('canvas') });
    const { nivel, gpu } = detectarCalidad(r);
    r.dispose();
    r.forceContextLoss();
    const nombre = gpu.replace(/^ANGLE \(([^,]+), /, '').replace(/ \(0x[0-9a-f]+\).*$/i, '').replace(/ Direct3D.*$/, '');
    return `${nombre} → ${CALIDADES[nivel].nombre}`;
  } catch { return 'no se pudo detectar'; }
}

// ---------- Exportar ----------
export async function dialogoExportar() {
  anotarEvento('exportar_abierto');
  const p = est.proyecto;
  const info = est.info;
  const nativa = `${info.plataforma}-${info.arquitectura}`;
  const plats = [
    { id: 'win32-x64', nombre: 'Windows x86_64', desc: 'Carpeta con un .exe listo para compartir' },
    { id: 'win32-arm64', nombre: 'Windows arm64', desc: 'Carpeta con un .exe para portátiles Windows ARM (Snapdragon)' },
    { id: 'linux-x64', nombre: 'Linux x86_64', desc: 'Archivo .tar.gz con el ejecutable' },
    { id: 'linux-arm64', nombre: 'Linux arm64', desc: 'Portátiles ARM, consolas portátiles, Raspberry Pi' },
  ];
  // El juego entero en Rau (sin Electron), con trazado de rayos: de momento, juegos 3D y desde Windows.
  if (info.nativo && info.plataforma === 'win32' && p.datos.tipo === '3D') {
    plats.push({ id: 'win32-x64-rau', nombre: 'Windows x86_64 · 100 % Rau (beta)', desc: 'Un .exe nativo hecho solo con Rau, sin Electron y con trazado de rayos. Pesa unos 2 MB, pero necesita una gráfica con RTX. Aún no tiene animaciones ni partículas', sinDescarga: true });
  }
  const elegidas = new Set([plats.some(x => x.id === nativa) ? nativa : 'win32-x64']);
  const destinoDef = p.ruta + '/exportado';
  const c = el(`<div>
    <div class="fila"><label class="etiqueta-campo">Plataformas</label><div class="plataformas-exp">${plats.map(x => `
      <label class="plat-exp ${elegidas.has(x.id) ? 'activo' : ''}" data-p="${x.id}"><input type="checkbox" ${elegidas.has(x.id) ? 'checked' : ''}><div><b>${x.nombre}${x.id === nativa ? ' <small style="color:var(--verde)">· este equipo</small>' : ''}</b><span>${x.desc}${x.id !== nativa && !x.sinDescarga ? ' · la primera vez se descarga el motor (~100 MB)' : ''}</span></div></label>`).join('')}</div></div>
    <div class="fila fila-flex"><div class="crece"><label class="etiqueta-campo">Nombre del ejecutable</label><input class="campo" data-k="nombre" value="${esc(p.datos.exportacion?.nombre_ejecutable || p.datos.nombre)}"></div><div style="width:120px"><label class="etiqueta-campo">Versión</label><input class="campo mono" data-k="version" value="${esc(p.datos.exportacion?.version || '1.0.0')}"></div></div>
    <div class="fila"><label class="etiqueta-campo">Carpeta de destino</label><div class="fila-flex"><input class="campo mono" data-k="destino" value="${esc(destinoDef)}"><button class="btn secundario" data-a="examinar">Examinar</button></div></div>
    <div class="fila">${interruptor(!!p.datos.exportacion?.pantalla_completa, 'Abrir a pantalla completa', 'completa')}</div>
    <div class="fila">${interruptor(!!p.datos.exportacion?.licencia_publicacion, 'Tengo la licencia de publicación de este juego (20 €)', 'licencia')}<p style="color:var(--texto-2);font-size:12px;margin:6px 0 0">Sin licencia, la exportación es una versión de prueba con marca de agua y no se puede publicar (LICENSE, apartado 3 bis).</p></div>
    <div class="progreso-export oculto"><div class="fila-flex"><span class="cargando"></span><span class="txt-export" style="font-size:13px">Preparando…</span></div><div class="barra-progreso" style="margin-top:10px"><div style="width:0%"></div></div><div class="registro-export"></div></div>
  </div>`);
  $$('.plat-exp', c).forEach(l => l.querySelector('input').onchange = (e) => { if (e.target.checked) elegidas.add(l.dataset.p); else elegidas.delete(l.dataset.p); l.classList.toggle('activo', e.target.checked); });
  c.querySelector('[data-a=examinar]').onclick = async () => { const r = await falcon.dialogo.carpeta({ titulo: 'Carpeta de destino', ruta: c.querySelector('[data-k=destino]').value }); if (r) c.querySelector('[data-k=destino]').value = r.replace(/\\/g, '/'); };
  await dialogo({
    titulo: 'Exportar juego', sub: 'Crea una versión de tu juego que se abre sin Falcon engine.', ancho: 600, contenido: c,
    botones: [{ texto: 'Cerrar', valor: null }, {
      texto: 'Exportar', tipo: 'principal', icono: 'exportar', accion: async (dlg) => {
        if (!elegidas.size) { avisar('Elige al menos una plataforma.', 'aviso'); return false; }
        if (!await listoParaEjecutar()) return false;
        const prog = c.querySelector('.progreso-export');
        prog.classList.remove('oculto');
        $$('.acciones button', dlg).forEach(b => b.disabled = true);
        const reg = c.querySelector('.registro-export');
        const quitar = falcon.alProgresoExportar((pr) => {
          c.querySelector('.txt-export').textContent = pr.texto;
          c.querySelector('.barra-progreso div').style.width = Math.round(pr.porcentaje) + '%';
          if (pr.fase !== 'descarga' || pr.porcentaje === 0) reg.insertAdjacentHTML('beforeend', `<div>${esc(pr.plataforma)} · ${esc(pr.texto)}</div>`);
          reg.scrollTop = reg.scrollHeight;
        });
        p.datos.exportacion = { nombre_ejecutable: c.querySelector('[data-k=nombre]').value, version: c.querySelector('[data-k=version]').value, pantalla_completa: c.querySelector('[data-campo=completa]').checked, licencia_publicacion: c.querySelector('[data-campo=licencia]').checked };
        await p.guardar();
        const r = await falcon.exportar({
          proyecto: p.ruta, plataformas: [...elegidas], destino: c.querySelector('[data-k=destino]').value,
          nombre: p.datos.exportacion.nombre_ejecutable, version: p.datos.exportacion.version, pantallaCompleta: p.datos.exportacion.pantalla_completa, licenciaPublicacion: p.datos.exportacion.licencia_publicacion,
          icono: est.info.raizApp + '/recursos/icono.ico',
        });
        quitar();
        $$('.acciones button', dlg).forEach(b => b.disabled = false);
        c.querySelector('.cargando')?.remove();
        if (r.ok) {
          c.querySelector('.txt-export').textContent = '¡Exportación terminada!';
          for (const s of r.salidas) { reg.insertAdjacentHTML('beforeend', `<div style="color:var(--verde)">✓ ${esc(s.ruta)}</div>`); log(`Juego exportado: ${s.ruta}`, 'ok'); }
          anotarEvento('exportado');
          falcon.sistema.mostrarEnCarpeta(r.salidas[0].ruta);
        } else {
          c.querySelector('.txt-export').textContent = 'Error: ' + r.error;
          log('Error al exportar: ' + r.error, 'error');
        }
        return false;
      },
    }],
  });
}

// ---------- Ayuda ----------
export async function abrirGuia(id) {
  const { GUIAS } = await import('../ui/guias.js');
  const g = GUIAS.find(x => x.id === id);
  if (!g) return;
  await dialogo({ titulo: g.titulo, ancho: 720, contenido: `<div class="lector" style="font-size:14px;line-height:1.65;user-select:text">${g.html}</div>`, botones: [{ texto: 'Cerrar', tipo: 'principal', valor: true }] });
}

export async function acercaDe() {
  const i = est.info;
  await dialogo({
    titulo: 'Falcon engine',
    contenido: `<p style="color:var(--texto-2);margin:0 0 12px">Motor de videojuegos 2D y 3D con el lenguaje Rau.</p>
      <div class="lector"><table><tr><td>Versión</td><td>${esc(i.version)}</td></tr><tr><td>Sistema</td><td>${esc(i.plataforma)} ${esc(i.arquitectura)}</td></tr><tr><td>Electron</td><td>${esc(i.electron)}</td></tr><tr><td>Proyecto</td><td class="mono">${esc(est.proyecto.ruta)}</td></tr></table></div>`,
    botones: [{ texto: 'Cerrar', tipo: 'principal', valor: true }],
  });
}

// ---------- Nodos ----------
// Nombre único entre hermanos («Moneda», «Moneda2»…).
export function nombreUnico(padre, base) {
  documentos.iniciar_nombres();
  for (const hijo of padre.hijos) documentos.ocupado(hijo.nombre);
  documentos.nombre_unico(base);
  return documentos.texto();
}

export function seleccionar(ids, doc = est.activo) {
  if (!doc || doc.tipo !== 'escena') return;
  doc.seleccion = ids.filter(Boolean);
  bus.emit('seleccion', doc);
  const n = doc.nodoSel;
  if (n && est.juego.activo) falcon.juego.enviar({ tipo: 'observar', nombre: n.nombre });
}
