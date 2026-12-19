import { documentos, instanciaEditor } from './editor-rau.js';
// Editor de Falcon Engine: barra superior, modos, disposiciones y atajos.
import { est, bus, abrirDocumento, cargarDocumento, activarDocumento, documento, refrescarArchivos, log, cerrarDocumento } from './estado.js';
import * as A from './acciones.js';
import { cerrar as cerrarDoc } from './paneles/documentos.js';
import { duplicarNodos, copiarNodos, pegarNodos, eliminarNodos } from './operaciones.js';
import { Proyecto } from '../motor/proyecto.js';
import { necesitaConversion, renombrarScriptsAntiguos } from '../rau/convertir.js';
import { cargarCompiladorBlueprints, compilarBlueprint } from '../motor/blueprints-rau.js';
import { icono, logo } from '../ui/iconos.js';
import { abrirPaleta } from './paleta.js';
import { activarSoltarGlobal } from './soltar.js';
import { crearBarraEstado, hojaAtajos, mostrarRecorrido } from './ayuda-rapida.js';
import { aplicarAccesibilidad, atajosTamano, TAMANOS, NOMBRES_TAMANO } from '../ui/accesibilidad.js';
import { el, esc, $, $$, menuBajo, controlesVentana, barraArrastrable, activarGlobos, confirmar, avisar, pedirTexto, dialogo } from '../ui/componentes.js';

const falcon = window.falcon;
// Las vistas del editor. La ayuda dice, en una frase, para qué sirve cada una (se ve al pasar el ratón).
const MODOS = [
  { id: '2D', texto: '2D', icono: 'imagen', ayuda: 'Escenas 2D: coloca sprites, plataformas y personajes (Ctrl+1)' },
  { id: '3D', texto: '3D', icono: 'cubo', ayuda: 'Escenas 3D: coloca objetos, luces y cámaras (Ctrl+2)' },
  { id: 'blueprints', texto: 'Blueprints', icono: 'blueprint', ayuda: 'Da comportamiento a tus objetos uniendo bloques, sin escribir código (Ctrl+3)' },
  { id: 'aguila', texto: 'Rau', icono: 'codigo', ayuda: 'Da comportamiento escribiendo código en Rau, en español (Ctrl+4)' },
  { id: 'recursos', texto: 'Recursos', icono: 'carpeta', ayuda: 'Tus imágenes, sonidos y modelos: impórtalos y prepáralos (Ctrl+5)' },
];

let disposicion = null;
let nombreDisposicion = '';
let docDisposicion = null; // el documento para el que se hizo la vista
let cambiandoDisposicion = Promise.resolve();
let barraEstado = null;

async function iniciar() {
  activarGlobos();
  const q = new URLSearchParams(location.search);
  est.info = await falcon.app.info();
  const datosApp = await falcon.app.datos();
  est.ajustes = { autoguardado: true, intervaloAutoguardado: 2, tamFuenteCodigo: 14, cuadricula: 32, mostrarFps: true, ...(datosApp.ajustes || {}) };
  // Accesibilidad (tamaño de la interfaz, contraste, movimiento) y arrastrar archivos desde el escritorio.
  aplicarAccesibilidad(est.ajustes);
  atajosTamano((t, f) => { avisar(t); est.ajustes.tamInterfaz = f; barraEstado?.tamano(f); });
  activarSoltarGlobal();
  est.proyecto = new Proyecto(q.get('proyecto'));
  try { await est.proyecto.cargar(); }
  catch (e) {
    document.body.innerHTML = `<div style="padding:40px;font:15px Manrope;color:#F07A7A">No se pudo abrir el proyecto: ${esc(e.message)}<br><br><button class="btn secundario">Volver al gestor</button></div>`;
    document.querySelector('body button').onclick = () => falcon.app.gestor();
    return;
  }
  // El compilador de Blueprints (blueprints.wasm) se carga una vez; el editor compila en vivo y es síncrono.
  await cargarCompiladorBlueprints().catch((e) => log(e.message, 'error'));
  est.modoEditor = est.proyecto.datos.modo_editor === 'sencillo' ? 'sencillo' : 'avanzado';
  falcon.ventana.titulo(`${est.proyecto.datos.nombre} · Falcon engine`);
  await refrescarArchivos();
  A.escucharJuego();
  log(`Proyecto «${est.proyecto.datos.nombre}» cargado`);
  if (est.proyecto.esTalon) log('Proyecto de Talon Engine abierto sin conversión', 'ok');
  await renombrarAntiguos();
  await ofrecerConversion(false);

  // Documentos de la última sesión (un .ara de antes puede haber pasado a .rau).
  let sesion = null;
  try { sesion = JSON.parse(await est.proyecto.leer('.falcon/editor.json')); } catch {}
  if (Array.isArray(sesion?.espacios)) est.espacios = sesion.espacios.filter(e =>
    typeof e?.nombre === 'string' && Array.isArray(e.abiertas) && e.abiertas.every(r => typeof r === 'string'));
  const abiertas = (sesion && sesion.abiertas) || (est.proyecto.datos.editor && est.proyecto.datos.editor.abiertas) || [est.proyecto.datos.escena_principal].filter(Boolean);
  const existe = (rel) => est.archivos.some(a => a.rel === rel);
  const actual = (rel) => (rel && !existe(rel) && /\.ara$/i.test(rel) ? rel.replace(/\.ara$/i, '.rau') : rel);
  for (const rel of abiertas.map(actual)) if (existe(rel)) await abrirDocumento(rel, { activar: false });
  const activo = (sesion && sesion.activo && documento(actual(sesion.activo))) || est.docs[0] || null;
  if (activo) { est.activo = activo; est.modo = modoDeDoc(activo); }
  if (sesion && sesion.modo === 'recursos') est.modo = 'recursos';

  pintarBarra();
  barraEstado = crearBarraEstado($('#app'), () => nombreDisposicion, { buscar: () => abrirPaleta(menus()), atajos: () => hojaAtajos(), tamano: (e) => elegirTamano(e.currentTarget) });
  await relayout();
  document.querySelector('.cargando-editor')?.remove();
  // La primera vez que se abre el editor (en modo avanzado), el recorrido por sus zonas.
  if (est.modoEditor === 'avanzado' && !est.ajustes.recorridoVisto) setTimeout(() => recorrido(), 900);

  bus.on('doc:activo', (d) => { if (d) est.modo = modoDeDoc(d); pintarModos(); relayout(); guardarSesion(); });
  bus.on('docs:lista', guardarSesion);
  bus.on('juego:estado', pintarProbar);
  bus.on('proyecto:ajustes', () => { falcon.ventana.titulo(`${est.proyecto.datos.nombre} · Falcon engine`); pintarBarra(); });
  bus.on('recursos:mostrar', (rel) => { est.recursoSeleccionado = rel; irAModo('recursos'); });
  bus.on('ui:modo-editor', (m) => cambiarModoEditor(m));
  document.addEventListener('keydown', atajos, true);
  window.addEventListener('falcon:cerrar', alCerrar);
  iniciarAutoguardado();
}

function modoDeDoc(d) {
  documentos.modo(d.tipo, d.dim || '');
  return documentos.texto();
}

const sesionActual = () => ({ abiertas: est.docs.map(d => d.rel), activo: est.activo?.rel || null, modo: est.modo });
let escritura = Promise.resolve();
function persistirSesion() {
  clearTimeout(guardarSesion.t);
  const contenido = JSON.stringify({ ...sesionActual(), espacios: est.espacios }, null, 2);
  escritura = escritura.catch(() => {}).then(() => est.proyecto.escribir('.falcon/editor.json', contenido));
  return escritura;
}
function guardarSesion() {
  clearTimeout(guardarSesion.t);
  guardarSesion.t = setTimeout(() => persistirSesion().catch(e => log(e.message, 'error')), 400);
}

async function guardarEspacio() {
  const nombre = await pedirTexto({ titulo: 'Guardar espacio de trabajo', etiqueta: 'Nombre del grupo de pestañas', aceptar: 'Guardar' });
  if (!nombre) return;
  const previo = est.espacios.find(e => e.nombre === nombre);
  if (previo && !await confirmar({ titulo: 'Reemplazar espacio', mensaje: nombre, aceptar: 'Reemplazar' })) return;
  const anteriores = est.espacios;
  est.espacios = [...anteriores.filter(e => e !== previo), { nombre, ...sesionActual() }];
  try {
    await persistirSesion();
    avisar('Espacio guardado · ' + nombre, 'ok');
  } catch (e) { est.espacios = anteriores; avisar(e.message, 'error'); }
}

async function quitarEspacio() {
  const selector = el('<select class="campo" aria-label="Espacio de trabajo"></select>');
  est.espacios.forEach((g, i) => selector.add(new Option(g.nombre, String(i))));
  const ok = await dialogo({
    titulo: 'Eliminar espacio de trabajo', sub: 'Los archivos y las pestañas abiertas se conservarán.', contenido: selector,
    botones: [{ texto: 'Cancelar', valor: false }, { texto: 'Eliminar', tipo: 'peligro', valor: true }],
  });
  if (!ok) return;
  const anteriores = est.espacios;
  est.espacios = anteriores.filter((_, i) => i !== selector.selectedIndex);
  try { await persistirSesion(); }
  catch (e) { est.espacios = anteriores; avisar(e.message, 'error'); }
}

async function abrirEspacio(grupo) {
  const orden = instanciaEditor('Espacios');
  orden.iniciar(grupo.activo || '');
  const cargados = new Map(), faltan = [];
  for (const rel of new Set(grupo.abiertas)) {
    if (!est.archivos.some(a => !a.carpeta && a.rel === rel)) { faltan.push(rel); continue; }
    try {
      const d = documento(rel) || await cargarDocumento(rel);
      if (!d) { faltan.push(rel); continue; }
      cargados.set(rel, d);
      orden.incluir(rel, true, false);
    } catch { faltan.push(rel); }
  }
  if (faltan.length) { avisar('No se pudo restaurar el grupo · ' + faltan.join(', '), 'error'); return; }
  for (const d of est.docs) {
    orden.incluir(d.rel, false, d.sucio || !!d.escribiendo);
    cargados.set(d.rel, d);
  }
  const docs = Array.from({ length: orden.cantidad() }, (_, i) => { orden.ruta(i); return cargados.get(orden.texto()); });
  orden.seleccionar();
  est.docs.splice(0, est.docs.length, ...docs);
  bus.emit('docs:lista');
  activarDocumento(documento(orden.texto()));
  if (grupo.modo === 'recursos') await irAModo('recursos');
}


// ---------- Barra superior ----------
function pintarBarra() {
  const app = $('#app');
  let barra = $('.barra-titulo', app);
  if (!barra) { barra = el('<header class="barra-titulo"></header>'); app.prepend(barra); barraArrastrable(barra); }
  barra.innerHTML = '';
  if (est.modoEditor === 'sencillo') {
    barra.append(el(`<span class="logo">${logo(24)}</span>`));
    barra.append(el(`<span class="nombre-proyecto">${esc(est.proyecto.datos.nombre)}</span>`));
    const sel = el(`<div class="modo-sencillo-sel">Modo<button data-m="sencillo" class="activo">Sencillo</button><button data-m="avanzado">Avanzado</button></div>`);
    $$('button', sel).forEach(b => b.onclick = () => cambiarModoEditor(b.dataset.m));
    barra.append(sel);
  } else {
    barra.append(el(`<span class="logo">${logo(24)}</span>`));
    const menus = el(`<nav class="menus">${['Escena', 'Proyecto', 'Depurar', 'Editor', 'Ayuda'].map(m => `<button data-menu="${m}">${m}</button>`).join('')}</nav>`);
    $$('button', menus).forEach(b => b.onclick = () => abrirMenu(b));
    barra.append(menus);
  }
  const centro = el('<div class="centro"><div class="segmentado modos"></div></div>');
  const laterales = el('<div class="laterales"><button class="btn peq" data-lado="izq" aria-expanded="false">Izquierda</button><button class="btn peq" data-lado="der" aria-expanded="false">Derecha</button></div>');
  const mostrarLado = lado => {
    $('#app').dataset.lado = lado;
    for (const b of $$('[data-lado]', laterales)) b.setAttribute('aria-expanded', String(b.dataset.lado === lado));
  };
  mostrarLado('');
  for (const b of $$('button', laterales)) b.onclick = () => mostrarLado($('#app').dataset.lado === b.dataset.lado ? '' : b.dataset.lado);
  barra.append(centro, laterales);
  barra.append(el('<div class="zona-probar" style="margin-left:auto;display:flex"></div>'));
  barra.append(controlesVentana());
  pintarModos();
  pintarProbar();
}

function pintarModos() {
  const cont = $('.modos');
  if (!cont) return;
  const sencillo = est.modoEditor === 'sencillo';
  cont.setAttribute('role', 'tablist');
  cont.setAttribute('aria-label', 'Vistas del editor');
  cont.innerHTML = MODOS.map(m => `<button data-modo="${m.id}" role="tab" aria-selected="${est.modo === m.id}" data-ayuda="${m.ayuda}" class="${est.modo === m.id ? 'activo' : ''}">${sencillo ? '' : icono(m.icono, '', 16)}${m.texto}</button>`).join('');
  const botones = [...$$('button', cont)];
  botones.forEach((b, i) => {
    b.tabIndex = b.dataset.modo === est.modo ? 0 : -1;
    b.onclick = () => {
      const abierto = $('.laterales [aria-expanded=true]');
      if (abierto) abierto.click();
      irAModo(b.dataset.modo);
    };
    b.onkeydown = e => {
      const destino = documentos.navegar(i, botones.length, e.key);
      if (destino < 0) return;
      e.preventDefault();
      e.stopPropagation();
      botones[destino].click();
      $('button[aria-selected=true]', cont)?.focus();
    };
  });
}

function pintarProbar() {
  const z = $('.zona-probar');
  if (!z) return;
  z.innerHTML = '';
  if (est.modoEditor === 'sencillo') {
    const l = el(`<button class="btn contorno peq" style="margin-right:8px" data-accion="lecciones">${icono('libro', '', 15)}Lecciones</button>`);
    l.onclick = () => bus.emit('curso:mostrar');
    const p = el(`<button class="btn principal peq" style="margin-right:14px;height:34px" data-accion="probar">${icono('play', '', 14)}${est.juego.activo ? 'Probando…' : 'Probar juego'}</button>`);
    p.onclick = () => est.juego.activo ? A.detener() : A.probar();
    if (est.juego.activo) p.innerHTML = `${icono('stop', '', 13)}Detener`;
    z.append(l, p);
    return;
  }
  if (est.juego.activo) {
    const c = el(`<div class="ejecutando">
      <button class="btn-icono" data-ayuda="${est.juego.pausado ? 'Seguir (F7)' : 'Pausar (F7)'}">${icono(est.juego.pausado ? 'play' : 'pausa', '', 15)}</button>
      <button class="detener">${icono('stop', '', 12)}Detener</button><span class="estado">Ejecutándose en otra ventana</span></div>`);
    c.querySelector('.btn-icono').onclick = () => A.pausarJuego();
    c.querySelector('.detener').onclick = () => A.detener();
    z.append(c);
    return;
  }
  const g = el(`<div class="probar">
    <button class="btn principal" data-accion="probar" data-ayuda="Probar el juego (F5)">${icono('play', '', 13)}Probar</button>
    <button class="btn-icono" data-a="pausa" data-ayuda="Pausar (F7)" disabled>${icono('pausa', '', 15)}</button>
    <button class="btn-icono" data-a="stop" data-ayuda="Detener (F8)" disabled>${icono('stop', '', 13)}</button>
    <button class="btn-icono" data-a="escena" data-ayuda="Probar la escena actual (F6)">${icono('pantalla', '', 16)}</button>
    ${A.puedeProbarNativo() ? `<button class="btn-icono" data-a="nativo" data-ayuda="Probar el juego 100 % Rau, con trazado de rayos (Mayús F5)">${icono('rayos', '', 16)}</button>` : ''}
    ${hayRtx() ? `<button class="btn-icono" data-a="rtx" data-ayuda="Probar con trazado de rayos por hardware (Rau)">${icono('rayos', '', 16)}</button>` : ''}</div>`);
  g.querySelector('[data-accion=probar]').onclick = () => A.probar();
  g.querySelector('[data-a=rtx]')?.addEventListener('click', () => A.probarConRtx());
  g.querySelector('[data-a=escena]').onclick = () => probarEscenaActual();
  const nativo = g.querySelector('[data-a=nativo]');
  // Compilar tarda unos segundos: el botón se apaga mientras tanto.
  if (nativo) nativo.onclick = async () => { nativo.disabled = true; try { await A.probarNativo(); } finally { nativo.disabled = false; } };
  z.append(g);
}

// El trazado de rayos en Rau solo dibuja escenas 3D y, de momento, solo hay trazador para Windows x64 (src/principal/rtx.js).
const hayRtx = () => !!est.info?.rtx && est.proyecto?.datos.tipo === '3D';

function probarEscenaActual() {
  const d = est.activo && est.activo.tipo === 'escena' ? est.activo : est.docs.find(x => x.tipo === 'escena');
  A.probar(d ? d.rel : undefined);
}

// ---------- Modos ----------
export async function irAModo(modo) {
  est.modo = modo;
  if (modo === 'recursos') { pintarModos(); await relayout(); guardarSesion(); return; }
  const tipos = { '2D': (d) => d.tipo === 'escena' && d.dim === '2D', '3D': (d) => (d.tipo === 'escena' && d.dim === '3D') || d.tipo === 'material' || d.tipo === 'malla', blueprints: (d) => d.tipo === 'blueprint', aguila: (d) => d.tipo === 'script' };
  const filtro = tipos[modo];
  if (est.activo && filtro(est.activo)) { pintarModos(); await relayout(); return; }
  const ultimoRel = est.ultimoDocDe[modo === '2D' ? 'escena2D' : modo === '3D' ? 'escena3D' : modo === 'blueprints' ? 'blueprint' : 'script'];
  let d = (ultimoRel && documento(ultimoRel)) || est.docs.find(filtro);
  if (!d) {
    // Busca un archivo adecuado: el de la lógica del nodo seleccionado, la escena principal, o el primero.
    const sel = est.activo && est.activo.nodoSel;
    let rel = null;
    if (modo === 'blueprints') rel = sel && sel.blueprint || est.archivos.find(a => a.rel.endsWith('.bp'))?.rel;
    else if (modo === 'aguila') rel = sel && sel.script || est.archivos.find(a => /\.(rau|agl)$/.test(a.rel) && !a.rel.startsWith('generado/'))?.rel;
    else {
      const principal = est.proyecto.datos.escena_principal;
      const candidatas = est.archivos.filter(a => a.rel.endsWith('.fscn')).map(a => a.rel);
      if (principal) candidatas.unshift(principal);
      for (const c of candidatas) {
        try { const e = JSON.parse(await est.proyecto.leer(c)); if ((e.tipo || '2D') === modo) { rel = c; break; } } catch {}
      }
    }
    if (rel) d = await abrirDocumento(rel, { activar: false });
  }
  if (d) activarDocumento(d);
  else { est.activo = null; bus.emit('doc:activo-vacio'); pintarModos(); await relayout(); }
}

function nombreDeDisposicion() {
  const d = est.activo;
  documentos.disposicion(est.modoEditor === 'sencillo', est.modo, d?.tipo || '', d?.dim || '');
  return documentos.texto();
}

async function relayout() {
  cambiandoDisposicion = cambiandoDisposicion.then(async () => {
    const nombre = nombreDeDisposicion();
    // Las escenas cambian de documento solas (sus visores y paneles escuchan `doc:activo`); las vistas de scripts,
    // Blueprints, materiales y mallas se hacen para un documento, así que con otro se rehacen (si no, al pasar de un
    // script a otro se seguía viendo y editando el primero).
    const sigue = nombre.startsWith('escena') || nombre === 'sencillo' || nombre === 'recursos' || docDisposicion === est.activo;
    if (nombre === nombreDisposicion && disposicion && sigue) { disposicion.alCambiarDoc && disposicion.alCambiarDoc(); return; }
    if (disposicion) disposicion.destruir();
    $$('#app > :not(.barra-titulo):not(.barra-estado)').forEach(x => x.remove());
    const cont = $('#app');
    nombreDisposicion = nombre;
    docDisposicion = est.activo;
    try {
      if (nombre === 'escena2D' || nombre === 'escena3D') { const m = await import('./disposiciones/escena.js'); disposicion = await m.crearDisposicionEscena(cont, nombre.slice(-2)); }
      else if (nombre === 'blueprints') { const m = await import('./disposiciones/blueprints.js'); disposicion = await m.crearDisposicionBlueprints(cont); }
      else if (nombre === 'aguila') { const m = await import('./disposiciones/aguila.js'); disposicion = await m.crearDisposicionAguila(cont); }
      else if (nombre === 'recursos') { const m = await import('./disposiciones/recursos.js'); disposicion = await m.crearDisposicionRecursos(cont); }
      else if (nombre === 'material') { const m = await import('./disposiciones/material.js'); disposicion = await m.crearDisposicionMaterial(cont); }
      else if (nombre === 'malla') { const m = await import('./disposiciones/malla.js'); disposicion = await m.crearDisposicionMalla(cont); }
      else if (nombre === 'sencillo') { const m = await import('./disposiciones/sencillo.js'); disposicion = await m.crearDisposicionSencilla(cont); }
    } catch (e) {
      console.error(e);
      cont.append(el(`<div style="padding:30px;color:var(--error)">Error al mostrar esta vista: ${esc(e.message)}</div>`));
      disposicion = { destruir() {} };
    }
    pintarModos();
    pintarCursoFlotante();
    barraEstado?.consejo();
  }).catch(e => console.error(e));
  return cambiandoDisposicion;
}

// Tarjeta del curso cuando, en modo Sencillo, se está en Blueprints, Rau o Recursos.
async function pintarCursoFlotante() {
  document.querySelector('.curso-flotante')?.remove();
  if (est.modoEditor !== 'sencillo' || nombreDisposicion === 'sencillo') return;
  const c = await import('./curso.js');
  c.cargarCurso();
  c.iniciarRevisiones();
  const pintar = () => {
    document.querySelector('.curso-flotante')?.remove();
    if (est.modoEditor !== 'sencillo' || nombreDisposicion === 'sencillo') return;
    const l = c.leccionActual(), i = c.pasoActual();
    const paso = i >= 0 ? l.pasos[i] : null;
    const t = el(`<div class="curso-flotante"><div class="curso-cab"><span>${esc(l.titulo)}</span><span>${paso ? `Paso ${i + 1} de ${l.pasos.length}` : '¡Hecho!'}</span></div>
      <p>${esc(paso ? paso.texto : 'Lección completada. Vuelve al nivel para seguir.')}</p>
      <div class="fila-flex"><button class="btn principal peq" data-a="volver">${icono('flechaIzquierda', '', 14)}Volver al nivel</button>${paso && paso.pista ? '<button class="btn fantasma peq" data-a="pista">Pista</button>' : ''}</div>
      <div class="pista-flotante oculto">${esc(paso && paso.pista || '')}</div></div>`);
    document.body.append(t);
    t.querySelector('[data-a=volver]').onclick = () => irAModo(est.proyecto.datos.tipo === '3D' ? '3D' : '2D');
    const p = t.querySelector('[data-a=pista]');
    if (p) p.onclick = () => t.querySelector('.pista-flotante').classList.toggle('oculto');
  };
  pintar();
  if (!pintarCursoFlotante.escuchando) { pintarCursoFlotante.escuchando = true; bus.on('curso:cambio', pintar); }
}

async function cambiarModoEditor(m) {
  if (m === est.modoEditor) return;
  est.modoEditor = m;
  est.proyecto.datos.modo_editor = m;
  await est.proyecto.guardar();
  if (m === 'sencillo' && (!est.activo || est.activo.tipo !== 'escena')) {
    const d = est.docs.find(x => x.tipo === 'escena') || (est.proyecto.datos.escena_principal && await abrirDocumento(est.proyecto.datos.escena_principal, { activar: false }));
    if (d) { est.activo = d; est.modo = modoDeDoc(d); }
  }
  pintarBarra();
  nombreDisposicion = '';
  await relayout();
}

// ---------- Menús ----------
// Los menús de la barra superior. También los usa la paleta de comandos (Ctrl+P).
function menus() {
  const d = est.activo;
  const esEscena = d && d.tipo === 'escena';
  return {
    Escena: [
      { texto: 'Nueva escena 2D', icono: 'imagen', accion: () => A.nuevaEscena('2D') },
      { texto: 'Nueva escena 3D', icono: 'cubo', accion: () => A.nuevaEscena('3D') },
      { texto: 'Abrir escena…', icono: 'carpetaAbierta', accion: abrirEscenaDialogo },
      '-',
      { texto: 'Guardar', icono: 'guardar', atajo: 'Ctrl S', accion: () => A.guardar(), desactivado: !d },
      { texto: 'Guardar todo', atajo: 'Ctrl Mayús S', accion: () => A.guardarTodo() },
      { texto: 'Usar como escena principal', icono: 'check', desactivado: !esEscena, accion: async () => { est.proyecto.datos.escena_principal = d.rel; await est.proyecto.guardar(); log(`Escena principal: ${d.rel}`, 'ok'); } },
      '-',
      { texto: 'Cerrar pestaña', atajo: 'Ctrl W', accion: () => d && cerrarDoc(d), desactivado: !d },
    ],
    Proyecto: [
      { texto: 'Ajustes del proyecto…', icono: 'ajustes', accion: () => A.dialogoAjustesProyecto() },
      { texto: 'Exportar juego…', icono: 'exportar', accion: () => A.dialogoExportar() },
      '-',
      { texto: 'Importar recursos…', icono: 'importar', accion: () => A.dialogoImportar() },
      { texto: 'Abrir la carpeta del proyecto', icono: 'carpeta', accion: () => falcon.sistema.mostrarEnCarpeta(est.proyecto.ruta) },
      { texto: 'Volver al gestor de proyectos', icono: 'flechaIzquierda', accion: volverAlGestor },
    ],
    Depurar: [
      { texto: 'Probar', icono: 'play', atajo: 'F5', accion: () => A.probar() },
      { texto: 'Probar la escena actual', icono: 'pantalla', atajo: 'F6', accion: probarEscenaActual },
      // El juego entero compilado con Rau a un .exe con trazado de rayos (solo 3D en Windows x64).
      ...(A.puedeProbarNativo() ? [{ texto: 'Probar 100 % Rau con trazado de rayos (beta)', icono: 'play', atajo: 'Mayús F5', accion: () => A.probarNativo() }] : []),
      ...(hayRtx() ? [{ texto: 'Probar con trazado de rayos', icono: 'rayos', accion: () => A.probarConRtx() }] : []),
      { texto: est.juego.pausado ? 'Seguir' : 'Pausar', icono: 'pausa', atajo: 'F7', desactivado: !est.juego.activo, accion: () => A.pausarJuego() },
      { texto: 'Detener', icono: 'stop', atajo: 'F8', desactivado: !est.juego.activo, accion: () => A.detener() },
      '-',
      { texto: 'Ver colisiones en el juego', marcado: !!est._colisiones, accion: () => { est._colisiones = !est._colisiones; A.enviarAlJuego({ tipo: 'colisiones', valor: est._colisiones }); } },
      { texto: 'Comprobar todos los scripts', icono: 'check', accion: () => A.comprobarScripts() },
      { texto: 'Compilar todos los Blueprints', icono: 'blueprint', accion: compilarTodos },
      { texto: 'Convertir los scripts de Águila a Rau…', icono: 'codigo', desactivado: !necesitaConversion(est.archivos.map(a => a.rel)), accion: () => ofrecerConversion(true) },
    ],
    Editor: [
      { texto: 'Deshacer', icono: 'deshacer', atajo: 'Ctrl Z', desactivado: !d || !d.historial.anteriores(), accion: () => d.deshacer() },
      { texto: 'Rehacer', icono: 'rehacer', atajo: 'Ctrl Y', desactivado: !d || !d.historial.siguientes(), accion: () => d.rehacer() },
      '-',
      { texto: 'Duplicar', atajo: 'Ctrl D', desactivado: !esEscena || !d.seleccion.length, accion: () => duplicarNodos(d) },
      { texto: 'Copiar', atajo: 'Ctrl C', desactivado: !esEscena || !d.seleccion.length, accion: () => copiarNodos(d) },
      { texto: 'Pegar', atajo: 'Ctrl V', desactivado: !esEscena || !est.portapapeles, accion: () => pegarNodos(d) },
      { texto: 'Eliminar', atajo: 'Supr', desactivado: !esEscena || !d.seleccion.length, accion: () => eliminarNodos(d) },
      '-',
      { texto: 'Guardar espacio de trabajo…', desactivado: !est.docs.length, accion: guardarEspacio },
      est.espacios.length ? { texto: 'Eliminar espacio de trabajo…', accion: quitarEspacio } : null,
      ...est.espacios.map(e => ({ texto: 'Abrir espacio · ' + e.nombre, accion: () => abrirEspacio(e) })),
      '-',
      { texto: 'Modo Sencillo', marcado: est.modoEditor === 'sencillo', accion: () => cambiarModoEditor('sencillo') },
      { texto: 'Ajustes de Falcon engine…', icono: 'ajustes', accion: () => { avisar('Los ajustes generales están en el gestor de proyectos › Ajustes.', 'aviso'); } },
    ],
    Ayuda: [
      { texto: 'Primeros pasos', icono: 'libro', accion: () => A.abrirGuia('primeros-pasos') },
      { texto: 'El lenguaje Rau', icono: 'codigo', accion: () => A.abrirGuia('rau') },
      { texto: 'Blueprints paso a paso', icono: 'blueprint', accion: () => A.abrirGuia('blueprints') },
      { texto: 'Atajos de teclado', icono: 'boton', accion: () => A.abrirGuia('atajos') },
      { texto: 'Exportar tu juego', icono: 'exportar', accion: () => A.abrirGuia('exportar') },
      { texto: 'Tu juego 100 % Rau (beta)', icono: 'rayos', accion: () => A.abrirGuia('nativo') },
      { texto: 'Iluminación global · Lumbre', icono: 'sol', accion: () => A.abrirGuia('lumbre') },
      { texto: 'Controles 3D · primera y tercera persona', icono: 'persona', accion: () => A.abrirGuia('controles3d') },
      { texto: 'Curso «Mi primer juego» (modo Sencillo)', icono: 'estrella', accion: () => cambiarModoEditor('sencillo') },
      { texto: 'Recorrido por el editor', icono: 'info', accion: () => recorrido() },
      '-',
      { texto: 'Atajos de teclado', icono: 'teclado', atajo: 'F1', accion: () => hojaAtajos() },
      { texto: 'Buscar acción, archivo o nodo…', icono: 'buscar', atajo: 'Ctrl P', accion: () => abrirPaleta(menus()) },
      { texto: 'Buscar en todos los scripts…', atajo: 'Ctrl Mayús F', accion: () => abrirPaleta(menus(), '# ') },
      '-',
      { texto: 'Acerca de Falcon engine', icono: 'info', accion: () => A.acercaDe() },
    ],
  };
}
function abrirMenu(b) { menuBajo(b, menus()[b.dataset.menu]); }

async function abrirEscenaDialogo() {
  const escenas = est.archivos.filter(a => a.rel.endsWith('.fscn'));
  const r = await dialogo({
    titulo: 'Abrir escena', contenido: `<div style="display:flex;flex-direction:column;gap:4px">${escenas.map(e => `<button class="btn fantasma" style="justify-content:flex-start" data-r="${esc(e.rel)}">${icono('escena', '', 16)}${esc(e.rel)}</button>`).join('') || '<div class="vacio-texto">No hay escenas.</div>'}</div>`,
    botones: [{ texto: 'Cancelar', valor: null }],
    alAbrir: (dl, cerrar) => $$('[data-r]', dl).forEach(x => x.onclick = () => cerrar(x.dataset.r)),
  });
  if (r) abrirDocumento(r);
}

/**
 * Rau se llamaba Ara: en un proyecto anterior, los scripts `.ara` pasan a `.rau` (el código no cambia) y las escenas
 * los usan con el nombre nuevo. Lo que no se puede renombrar se sigue ejecutando como Rau.
 */
async function renombrarAntiguos() {
  const datos = est.proyecto.datos;
  if ('conversion_ara' in datos) { // la conversión de Águila aplazada, con el nombre de antes
    if (!('conversion_rau' in datos)) datos.conversion_rau = datos.conversion_ara;
    delete datos.conversion_ara;
    await est.proyecto.guardar();
  }
  if (!est.archivos.some(a => !a.carpeta && /\.ara$/i.test(a.rel))) return;
  for (const d of est.docs) if (d.sucio) await d.guardar();
  const res = await renombrarScriptsAntiguos({
    archivos: est.archivos.filter(a => !a.carpeta).map(a => a.rel),
    leer: (rel) => est.proyecto.leer(rel),
    escribir: (rel, texto) => est.proyecto.escribir(rel, texto),
    renombrar: (de, a) => falcon.fs.renombrar(est.proyecto.abs(de), est.proyecto.abs(a)),
  });
  await refrescarArchivos();
  if (res.renombrados.length) {
    const escenas = res.escenas.length ? ` y ${res.escenas.length} escena(s) actualizadas` : '';
    log(`Ara ahora se llama Rau: ${res.renombrados.length} script(s) .ara renombrados a .rau${escenas}. El código no cambia.`, 'aviso');
  }
  for (const rel of res.quedan) log(`${rel}: no se ha renombrado a .rau porque ya hay un archivo con ese nombre. Se sigue ejecutando como Rau.`, 'aviso', { archivo: rel });
}

/**
 * Si el proyecto tiene scripts de Águila, explica la conversión a Rau y la hace si se acepta. Al abrir el proyecto
 * solo se pregunta una vez (si se rechaza, queda anotado en el proyecto y se puede hacer desde el menú Depurar).
 */
async function ofrecerConversion(pedida) {
  if (!necesitaConversion(est.archivos.map(a => a.rel))) return;
  if (!pedida && est.proyecto.datos.conversion_rau === 'rechazada') return;
  const agls = est.archivos.filter(a => /\.agl$/i.test(a.rel) && !a.rel.startsWith('generado/'));
  const r = await dialogo({
    titulo: 'Pasar el proyecto a Rau',
    ancho: 560,
    contenido: `<p>Falcon engine usa ahora <b>Rau</b>: los scripts se compilan a WebAssembly y van decenas de veces más rápido que con Águila, también en los juegos exportados.</p>
      <p>Este proyecto tiene ${agls.length} script(s) de Águila. Al convertirlo:</p>
      <ul>
        <li>Cada <code>.agl</code> pasa a ser un <code>.rau</code> con el mismo nombre, y las escenas lo usan.</li>
        <li>Los originales se guardan antes en <code>.falcon/copia-aguila-…</code> y van a la papelera.</li>
        <li>Lo que no se pueda convertir se queda en Águila y sigue funcionando; <code>CONVERSION_RAU.md</code> explica por qué.</li>
        <li>Los Blueprints ya se compilan a Rau: no hay que hacer nada con ellos.</li>
      </ul>`,
    botones: [{ texto: 'Ahora no', tipo: 'secundario', valor: false }, { texto: 'Convertir a Rau', tipo: 'principal', valor: true }],
  });
  if (!r) {
    if (!pedida) { est.proyecto.datos.conversion_rau = 'rechazada'; await est.proyecto.guardar(); log('Conversión a Rau aplazada: está en el menú Depurar.', 'aviso'); }
    return;
  }
  const { convertirProyecto } = await import('../rau/convertir.js');
  const { comprobarRau } = await import('../rau/puente.js');
  const { claseBlueprint } = await import('../motor/blueprints.js');
  // Las escenas abiertas se guardan antes, para convertir lo último.
  for (const d of est.docs) if (d.sucio) await d.guardar();
  const res = await convertirProyecto({
    archivos: est.archivos.filter(a => !a.carpeta).map(a => a.rel),
    leer: (rel) => est.proyecto.leer(rel),
    escribir: (rel, datos) => est.proyecto.escribir(rel, datos),
    borrar: (rel) => falcon.fs.borrar(est.proyecto.abs(rel)),
    comprobar: (textos) => comprobarRau(textos),
    clasesBlueprint: est.archivos.filter(a => a.rel.endsWith('.bp')).map(a => claseBlueprint(a.rel)),
  });
  delete est.proyecto.datos.conversion_rau;
  await est.proyecto.guardar();
  // Las escenas abiertas cambiaron en disco: se vuelven a abrir.
  for (const d of [...est.docs]) if (d.tipo === 'escena' || /\.agl$/i.test(d.rel)) { const rel = d.rel; await cerrarDocumento(d, { forzar: true }); if (d.tipo === 'escena') await abrirDocumento(rel, { activar: false }); }
  await refrescarArchivos();
  log(`Conversión a Rau: ${res.convertidos.length} script(s) convertidos, ${res.quedan.length} siguen en Águila. Detalles en CONVERSION_RAU.md.`, res.quedan.length ? 'aviso' : 'ok');
  for (const q of res.quedan) log(`${q.agl}: ${q.problemas[0].mensaje}`, 'aviso', { archivo: q.agl, linea: q.problemas[0].linea });
  avisar(res.quedan.length ? `Convertidos ${res.convertidos.length}; ${res.quedan.length} siguen en Águila (mira CONVERSION_RAU.md).` : 'Proyecto convertido a Rau.', res.quedan.length ? 'aviso' : 'ok');
  if (est.activo) await relayout();
}

async function compilarTodos() {
  const { generadoDe } = await import('../motor/blueprints.js');
  for (const a of est.archivos.filter(x => x.rel.endsWith('.bp'))) {
    const d = documento(a.rel);
    const bp = d ? d.datos : await est.proyecto.leerJSON(a.rel);
    const r = compilarBlueprint(bp, a.rel);
    await est.proyecto.escribir(generadoDe(a.rel), r.codigo);
    log(r.errores.length ? `${a.nombre}: ${r.errores[0].mensaje}` : `${a.nombre} compilado a Rau sin errores`, r.errores.length ? 'error' : 'ok');
  }
  await refrescarArchivos();
}

async function volverAlGestor() {
  if (!(await preguntarSinGuardar())) return;
  if (est.juego.activo) A.detener();
  falcon.app.gestor();
}

async function preguntarSinGuardar() {
  if (!A.haySinGuardar()) return true;
  const r = await confirmar({ titulo: 'Hay cambios sin guardar', mensaje: 'Algunos archivos tienen cambios. ¿Quieres guardarlos antes de salir?', aceptar: 'Guardar y salir', cancelar: 'Cancelar', tercero: 'Salir sin guardar' });
  if (r === false) return false;
  if (r === true) return A.guardarTodo();
  return true;
}

async function alCerrar(e) {
  if (!A.haySinGuardar()) { if (est.juego.activo) A.detener(); return; }
  e.preventDefault();
  if (await preguntarSinGuardar()) { if (est.juego.activo) A.detener(); falcon.ventana.cerrar(); }
}

// ---------- Atajos ----------
const teclado = instanciaEditor('Atajos');
const accionesTeclado = {
  nativo: A.probarNativo, probar: A.probar, escena: probarEscenaActual, ayuda: hojaAtajos,
  pausar: () => { if (est.juego.activo) A.pausarJuego(); },
  detener: () => { if (est.juego.activo) A.detener(); },
  guardar: A.guardar, guardar_todo: A.guardarTodo,
  paleta: () => abrirPaleta(menus()), buscar: () => abrirPaleta(menus(), '# '),
  cerrar: () => { if (est.activo) cerrarDoc(est.activo); },
  deshacer: () => est.activo.deshacer(), rehacer: () => est.activo.rehacer(),
  duplicar: () => duplicarNodos(est.activo), copiar: () => copiarNodos(est.activo),
  pegar: () => pegarNodos(est.activo), eliminar: () => eliminarNodos(est.activo),
  ...Object.fromEntries(MODOS.map(m => [m.id, () => irAModo(m.id)])),
};

function atajos(e) {
  const d = est.activo;
  const consumir = teclado.resolver(e.key, e.code, e.ctrlKey || e.metaKey, e.shiftKey,
    !!e.target.closest?.('input, textarea, select, [contenteditable]'), est.modoEditor === 'avanzado',
    d?.tipo || '', !!d?.seleccion.length, !!e.target.closest?.('canvas'));
  if (consumir) e.preventDefault();
  accionesTeclado[teclado.texto()]?.();
}

// El recorrido por las zonas del editor, en la vista de escena (es donde están todas). Se recuerda que ya se vio.
async function recorrido() {
  if (est.modoEditor === 'sencillo') await cambiarModoEditor('avanzado');
  if (!nombreDisposicion.startsWith('escena')) await irAModo(est.proyecto.datos.tipo === '3D' ? '3D' : '2D');
  mostrarRecorrido(async () => {
    if (est.ajustes.recorridoVisto) return;
    est.ajustes.recorridoVisto = true;
    const datos = await falcon.app.datos();
    (datos.ajustes ||= {}).recorridoVisto = true;
    await falcon.app.guardarDatos(datos);
  });
}

// Tamaño de la interfaz desde la barra de estado: se aplica al momento y se recuerda.
function elegirTamano(boton) {
  menuBajo(boton, TAMANOS.map(t => ({ texto: NOMBRES_TAMANO[t], icono: (est.ajustes.tamInterfaz || 1) === t ? 'check' : 'vacio', accion: async () => {
    const datos = await falcon.app.datos();
    (datos.ajustes ||= {}).tamInterfaz = t;
    await falcon.app.guardarDatos(datos);
    est.ajustes.tamInterfaz = t;
    aplicarAccesibilidad(est.ajustes);
    barraEstado?.tamano(t);
  } })));
}

function iniciarAutoguardado() {
  setInterval(async () => {
    if (!est.ajustes.autoguardado || !A.haySinGuardar()) return;
    await A.guardarTodo();
    log('Guardado automático');
  }, Math.max(1, est.ajustes.intervaloAutoguardado || 2) * 60000);
}

window.__falconEditor = { est, bus, irAModo, A, abrirDocumento, cambiarModoEditor };
iniciar();
