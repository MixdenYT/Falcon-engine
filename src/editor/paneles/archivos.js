import { vigilarNombres } from './nombres-archivo.js';
// Panel «Archivos» (proyecto://): lista en árbol o cuadrícula de iconos.
import { est, bus } from '../estado.js';
import { abrirArchivo, renombrarArchivo, borrarArchivo, nuevaCarpeta, nuevaEscena, nuevoScript, nuevoBlueprint, nuevoMaterial, dialogoImportar } from '../acciones.js';
import { tipoRecurso, TIPOS_RECURSO, extension } from '../../motor/proyecto.js';
import { icono } from '../../ui/iconos.js';
import { el, esc, $, $$, menu } from '../../ui/componentes.js';
import { pistaSoltar } from '../soltar.js';

export function iconoArchivo(rel, carpeta) {
  if (carpeta) return { ic: 'carpeta', color: 'var(--texto-2)' };
  const t = tipoRecurso(rel);
  if (t === 'otro') return { ic: 'archivo', color: 'var(--texto-2)' };
  const d = TIPOS_RECURSO[t];
  const color = { escena: 'var(--turquesa)', blueprint: 'var(--verde)', script: 'var(--aviso)' }[t] || d.color;
  return { ic: t === 'escena' ? 'escena' : d.icono, color };
}

// Lo que hace el editor por su cuenta (el Rau de los Blueprints): solo se ve si se pide, para no confundir.
const INTERNAS = ['generado'];
const esInterna = (rel) => INTERNAS.some(c => rel === c || rel.startsWith(c + '/'));

export function crearArchivos(contenedor, op = {}) {
  const inicial = op.modo || 'lista';
  let modo = est._modoArchivos?.[inicial] || inicial;
  const raiz = el(`<section class="panel panel-archivos" style="flex:1" aria-label="Archivos del proyecto">
    <div class="cab-panel"><h3 id="tit-archivos">Archivos</h3><span class="mono sub-ruta"></span>
      <button class="btn texto peq cambiar-vista"></button>
      <button class="btn texto peq btn-importar" data-ayuda="Copia imágenes, sonidos o modelos a tu proyecto. También puedes arrastrarlos desde tu escritorio.">${icono('subir', '', 15)}Importar</button></div>
    <div class="filtro"><div class="buscador">${icono('buscar', '', 15)}<input class="campo" placeholder="Buscar archivos" aria-label="Buscar archivos"></div></div>
    <div class="desplazable"><div class="${modo === 'cuadricula' ? 'cuadricula-archivos' : 'lista-archivos'}" role="tree" aria-labelledby="tit-archivos"></div>
      ${pistaSoltar()}</div></section>`);
  contenedor.append(raiz);
  const cont = raiz.querySelector(modo === 'cuadricula' ? '.cuadricula-archivos' : '.lista-archivos');
  const nombres = vigilarNombres(cont);
  const vista = raiz.querySelector('.cambiar-vista');
  const ruta = raiz.querySelector('.sub-ruta');
  vista.onclick = () => {
    modo = modo === 'lista' ? 'cuadricula' : 'lista';
    (est._modoArchivos ||= {})[inicial] = modo;
    if (modo === 'lista' && carpetaActual) {
      let sub = '';
      for (const parte of carpetaActual.split('/')) {
        sub = sub ? sub+'/'+parte : parte;
        abiertas.add(sub);
      }
    }
    pintar();
    cont.querySelector('.sel')?.scrollIntoView({block:'nearest'});
  };
  const abiertas = op.abiertas || (est._carpetasAbiertas ||= new Set(['escenas', 'blueprints', 'scripts']));
  let carpetaActual = '';
  let seleccionado = null;
  let busqueda = '';
  raiz.querySelector('.btn-importar').onclick = () => dialogoImportar();
  raiz.querySelector('.filtro input').oninput = (e) => { busqueda = e.target.value.trim().toLowerCase(); pintar(); };

  function hijos(dir) {
    return est.archivos.filter(a => {
      const i = a.rel.lastIndexOf('/');
      return (i < 0 ? '' : a.rel.slice(0, i)) === dir && (est.verInternas || !esInterna(a.rel)) && !a.nombre.startsWith('.');
    }).sort((a, b) => (b.carpeta - a.carpeta) || a.nombre.localeCompare(b.nombre, 'es'));
  }

  // Con búsqueda, una lista plana de los archivos que coinciden, con su carpeta al lado.
  function pintarBusqueda() {
    const r = est.archivos.filter(a => !a.carpeta && (est.verInternas || !esInterna(a.rel)) && a.rel.toLowerCase().includes(busqueda)).slice(0, 200);
    if (!r.length) { cont.append(el(`<div class="vacio-texto">Ningún archivo se llama así.</div>`)); return; }
    for (const a of r) {
      const { ic, color } = iconoArchivo(a.rel);
      const carpeta = a.rel.includes('/') ? a.rel.slice(0, a.rel.lastIndexOf('/')) : '';
      cont.append(el(`<div class="fila-archivo ${seleccionado === a.rel ? 'sel' : ''}" role="treeitem" tabindex="-1" data-rel="${esc(a.rel)}" draggable="true" data-ayuda="${esc(a.rel)}" aria-label="${esc(a.nombre)}"><span style="color:${color}">${icono(ic, '', 15)}</span><span class="nombre-archivo" data-nombre="${esc(a.nombre)}">${esc(a.nombre)}</span><span class="donde">${esc(carpeta)}</span></div>`));
    }
  }

  function pintar() {
    cont.innerHTML = '';
    const malla = modo === 'cuadricula';
    cont.className = malla && !busqueda ? 'cuadricula-archivos' : 'lista-archivos';
    vista.innerHTML = icono(malla ? 'lista' : 'cuadricula', '', 16);
    vista.dataset.ayuda = malla ? 'Ver como lista' : 'Ver como cuadrícula';
    vista.setAttribute('aria-label',vista.dataset.ayuda);
    ruta.textContent = malla && !busqueda && carpetaActual ? carpetaActual + '/' : '';
    ruta.dataset.ayuda = ruta.textContent;
    if (busqueda) { pintarBusqueda(); enfocable(); return; }
    if (modo === 'cuadricula') {
      if (carpetaActual) {
        const arriba = el(`<div class="icono-archivo"><div class="caja">${icono('flechaArriba', '', 22)}</div><span>..</span></div>`);
        arriba.ondblclick = arriba.onclick = () => { carpetaActual = carpetaActual.includes('/') ? carpetaActual.slice(0, carpetaActual.lastIndexOf('/')) : ''; pintar(); };
        cont.append(arriba);
      }
      for (const a of hijos(carpetaActual)) {
        const { ic, color } = iconoArchivo(a.rel, a.carpeta);
        const it = el(`<div class="icono-archivo ${seleccionado === a.rel ? 'sel' : ''}" role="treeitem" tabindex="-1" data-rel="${esc(a.rel)}" data-soltar="carpeta:${esc(a.carpeta ? a.rel : carpetaActual)}" draggable="${!a.carpeta}" data-ayuda="${esc(a.rel)}" aria-label="${esc(a.nombre)}"><div class="caja" style="color:${color}">${icono(ic, '', 22)}</div><span class="nombre-archivo" data-nombre="${esc(a.nombre)}">${esc(a.nombre)}</span></div>`);
        it.dataset.carpeta = a.carpeta ? '1' : '';
        cont.append(it);
      }
      enfocable();
      return;
    }
    const visitar = (dir, nivel) => {
      for (const a of hijos(dir)) {
        if (a.carpeta) {
          const abierta = abiertas.has(a.rel);
          const n = est.archivos.filter(x => !x.carpeta && x.rel.startsWith(a.rel + '/')).length;
          // Cada carpeta es también un sitio donde soltar archivos del escritorio.
          const f = el(`<div class="fila-archivo" role="treeitem" aria-expanded="${abierta}" tabindex="-1" data-rel="${esc(a.rel)}" data-carpeta="1" data-ayuda="${esc(a.rel)}" aria-label="${esc(a.nombre)}" data-soltar="carpeta:${esc(a.rel)}" style="padding-left:min(${8 + nivel * 16}px,35%)">${icono(abierta ? 'carpetaAbierta' : 'carpeta', '', 16)}<span class="nombre-archivo" data-nombre="${esc(a.nombre)}">${esc(a.nombre)}</span>${n ? `<span class="cuenta">${n}</span>` : ''}</div>`);
          cont.append(f);
          if (abierta) visitar(a.rel, nivel + 1);
        } else {
          const { ic, color } = iconoArchivo(a.rel);
          const f = el(`<div class="fila-archivo ${seleccionado === a.rel ? 'sel' : ''}" role="treeitem" tabindex="-1" data-rel="${esc(a.rel)}" draggable="true" data-soltar="carpeta:${esc(dir)}" style="padding-left:min(${8 + nivel * 16}px,35%)" data-ayuda="${esc(a.rel)}" aria-label="${esc(a.nombre)}"><span style="color:${color}">${icono(ic, '', 15)}</span><span class="nombre-archivo" data-nombre="${esc(a.nombre)}">${esc(a.nombre)}</span></div>`);
          cont.append(f);
        }
      }
    };
    visitar('', 0);
    if (!cont.children.length) cont.append(el(`<div class="vacio-texto">El proyecto aún no tiene archivos.</div>`));
    enfocable();
  }

  // Teclado: una sola fila del árbol se alcanza con Tab (la seleccionada o la primera); las flechas mueven por él.
  function enfocable() {
    nombres.ajustar();
    const filas = [...cont.querySelectorAll('[data-rel]')];
    const actual = filas.find(f => f.classList.contains('sel')) || filas[0];
    if (actual) actual.tabIndex = 0;
  }
  cont.addEventListener('keydown', (e) => {
    const f = e.target.closest('[data-rel]');
    if (!f) return;
    const filas = [...cont.querySelectorAll('[data-rel]')];
    const i = filas.indexOf(f);
    const ir = (j) => { const g = filas[Math.max(0, Math.min(filas.length - 1, j))]; if (!g) return; f.tabIndex = -1; g.tabIndex = 0; g.focus(); };
    if (e.key === 'ArrowDown') { e.preventDefault(); ir(i + 1); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); ir(i - 1); }
    else if (e.key === 'Home') { e.preventDefault(); ir(0); }
    else if (e.key === 'End') { e.preventDefault(); ir(filas.length - 1); }
    else if (f.dataset.carpeta && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
      e.preventDefault();
      const abrir = e.key === 'ArrowRight';
      if (abrir !== abiertas.has(f.dataset.rel)) { abrir ? abiertas.add(f.dataset.rel) : abiertas.delete(f.dataset.rel); pintar(); cont.querySelector(`[data-rel="${CSS.escape(f.dataset.rel)}"]`)?.focus(); }
    } else if (e.key === 'Enter') {
      e.preventDefault();
      if (f.dataset.carpeta && modo === 'cuadricula') { carpetaActual = f.dataset.rel; pintar(); cont.querySelector('[data-rel]')?.focus(); }
      else if (f.dataset.carpeta) f.click(); else abrirArchivo(f.dataset.rel);
    } else if (e.key === ' ') { e.preventDefault(); f.click(); }
    else if (e.key === 'F2') { e.preventDefault(); renombrarArchivo(f.dataset.rel); }
    else if (e.key === 'Delete') { e.preventDefault(); borrarArchivo(f.dataset.rel); }
  });

  cont.addEventListener('click', (e) => {
    const f = e.target.closest('[data-rel]');
    if (!f) return;
    const rel = f.dataset.rel;
    if (f.dataset.carpeta) {
      if (modo === 'cuadricula') return;
      abiertas.has(rel) ? abiertas.delete(rel) : abiertas.add(rel);
      pintar();
      return;
    }
    seleccionado = rel;
    $$('.sel', cont).forEach(x => x.classList.remove('sel'));
    f.classList.add('sel');
    bus.emit('archivo:seleccionado', rel);
  });
  cont.addEventListener('dblclick', (e) => {
    const f = e.target.closest('[data-rel]');
    if (!f) return;
    if (f.dataset.carpeta) { if (modo === 'cuadricula') { carpetaActual = f.dataset.rel; pintar(); } return; }
    abrirArchivo(f.dataset.rel);
  });
  cont.addEventListener('dragstart', (e) => {
    const f = e.target.closest('[data-rel]');
    if (!f || f.dataset.carpeta) return;
    e.dataTransfer.setData('text/falcon-archivo', f.dataset.rel);
    e.dataTransfer.effectAllowed = 'copy';
  });
  raiz.querySelector('.desplazable').addEventListener('contextmenu', (e) => {
    e.preventDefault();
    const f = e.target.closest('[data-rel]');
    const rel = f ? f.dataset.rel : null;
    const carpeta = f && f.dataset.carpeta ? rel : (rel && rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/')) : carpetaActual);
    menu(e.clientX, e.clientY, [
      ...(rel && !f.dataset.carpeta ? [
        { texto: 'Abrir', icono: 'carpetaAbierta', accion: () => abrirArchivo(rel) },
        { texto: 'Renombrar…', icono: 'lapiz', accion: () => renombrarArchivo(rel) },
        { texto: 'Mostrar en la carpeta', icono: 'carpeta', accion: () => window.falcon.sistema.mostrarEnCarpeta(est.proyecto.abs(rel)) },
        { texto: 'Mover a la papelera', icono: 'papelera', peligro: true, accion: () => borrarArchivo(rel) },
        '-',
      ] : rel ? [
        { texto: 'Renombrar…', icono: 'lapiz', accion: () => renombrarArchivo(rel) },
        { texto: 'Mover a la papelera', icono: 'papelera', peligro: true, accion: () => borrarArchivo(rel) },
        '-',
      ] : []),
      { texto: 'Nueva escena 2D', icono: 'imagen', accion: () => nuevaEscena('2D') },
      { texto: 'Nueva escena 3D', icono: 'cubo', accion: () => nuevaEscena('3D') },
      { texto: 'Nuevo script de Rau', icono: 'codigo', accion: async () => { const r = await nuevoScript(null); if (r) abrirArchivo(r); } },
      { texto: 'Nuevo Blueprint', icono: 'blueprint', accion: async () => { const r = await nuevoBlueprint(null); if (r) abrirArchivo(r); } },
      { texto: 'Nuevo material', icono: 'material', accion: () => nuevoMaterial() },
      { texto: 'Nueva carpeta', icono: 'carpeta', accion: () => nuevaCarpeta(carpeta || '') },
      { texto: 'Importar archivos…', icono: 'importar', accion: () => dialogoImportar(carpeta || undefined) },
      '-',
      { texto: est.verInternas ? 'Ocultar los archivos internos' : 'Mostrar los archivos internos (generado)', icono: est.verInternas ? 'ojoCerrado' : 'ojo', accion: () => { est.verInternas = !est.verInternas; bus.emit('archivos'); } },
    ]);
  });

  pintar();
  const quitar = [bus.on('archivos', pintar)];
  return { el: raiz, pintar, destruir() { nombres.cerrar(); quitar.forEach(f => f()); } };
}
