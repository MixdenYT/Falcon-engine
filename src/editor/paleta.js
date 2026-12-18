import { instanciaEditor } from './editor-rau.js';
// Paleta de comandos del editor: un solo cuadro para llegar a todo sin buscar por los menús.
//  · Ctrl+P: acciones de los menús, archivos del proyecto y nodos de la escena abierta.
//  · Ctrl+Mayús+F (o escribir «#» delante): busca el texto dentro de todos los scripts del proyecto.
import { el, esc } from '../ui/componentes.js';
import { est } from './estado.js';
import * as A from './acciones.js';
import { irAError } from './paneles/inferior.js';
import { recorrer } from '../motor/tipos.js';

const comandos = instanciaEditor('Busqueda');
let abierta = null;

// Todo lo que se puede elegir sin escribir «#».
function entradas(menus) {
  const r = [];
  for (const [menu, items] of Object.entries(menus)) {
    for (const i of items) if (i && i !== '-' && i.accion && !i.desactivado) r.push({ cat: 'Acción', texto: `${menu} › ${i.texto}`, nota: i.atajo || '', hacer: i.accion });
  }
  const d = est.activo;
  if (d && d.tipo === 'escena' && d.datos?.raiz) {
    recorrer(d.datos.raiz, (n) => { if (!n.eliminado) r.push({ cat: 'Nodo', texto: n.nombre, nota: n.tipo, hacer: () => A.seleccionar([n.id], d) }); });
  }
  for (const a of est.archivos) if (!a.carpeta && comandos.archivo(a.rel, false)) r.push({ cat: 'Archivo', texto: a.rel, nota: '', hacer: () => A.abrirArchivo(a.rel) });
  return r;
}

// Las líneas de los scripts que contienen el texto.
async function buscarEnScripts(texto, vigente) {
  const r = [];
  if (texto.length < 2) return r;
  const filtro = instanciaEditor('Busqueda');
  filtro.iniciar(texto, true);
  for (const a of est.archivos) {
    if (!vigente() || filtro.completa()) break;
    if (a.carpeta || !filtro.archivo(a.rel, true)) continue;
    let fuente = '';
    try { fuente = await est.proyecto.leer(a.rel); } catch { continue; }
    if (!vigente()) break;
    const lineas = fuente.split('\n');
    for (let i = 0; i < lineas.length && !filtro.completa(); i++) {
      if (filtro.incluir(lineas[i])) r.push({ cat: 'Script', texto: lineas[i].trim().slice(0, 90), nota: `${a.rel}:${i + 1}`, hacer: () => irAError(a.rel, i + 1) });
    }
  }
  return r;
}

/** Abre la paleta. `menus` es el objeto de menús del editor ({ Escena: [...], ... }); `inicial`, lo ya escrito. */
export function abrirPaleta(menus, inicial = '') {
  if (abierta) { abierta.remove(); abierta = null; }
  const p = el(`<div class="paleta-nodos paleta-comandos"><input class="campo" placeholder="Acción, archivo o nodo…   # para buscar en los scripts" spellcheck="false"><div class="lista"></div></div>`);
  const campo = p.querySelector('input'), lista = p.querySelector('.lista');
  const todas = entradas(menus);
  let visibles = [], foco = 0, turno = 0;
  const cerrar = () => { p.remove(); abierta = null; document.removeEventListener('mousedown', fuera, true); };
  const fuera = (e) => { if (!p.contains(e.target)) cerrar(); };
  const pintar = () => {
    lista.innerHTML = visibles.length ? '' : '<div class="cat">Nada coincide</div>';
    visibles.forEach((x, i) => {
      const fila = el(`<div class="item ${i === foco ? 'foco' : ''}"><span class="cat" style="padding:0;min-width:56px">${esc(x.cat)}</span><span style="flex:1;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${esc(x.texto)}</span><span style="color:var(--texto-3);font-size:12px;white-space:nowrap">${esc(x.nota)}</span></div>`);
      fila.onclick = () => { cerrar(); x.hacer(); };
      lista.append(fila);
    });
    lista.querySelector('.foco')?.scrollIntoView({ block: 'nearest' });
  };
  const filtrar = async () => {
    const t = campo.value.trim(), mio = ++turno;
    if (t.startsWith('#')) {
      const r = await buscarEnScripts(t.slice(1).trim(), () => mio === turno && abierta === p);
      if (mio !== turno) return;   // ya se ha escrito otra cosa
      visibles = r;
    } else {
      // Todas las palabras escritas tienen que estar, en cualquier orden.
      comandos.iniciar(t.replace(/\s+/gu, ' '), false);
      visibles = [];
      for (const x of todas) {
        if (comandos.incluir(x.texto + ' ' + x.nota + ' ' + x.cat)) visibles.push(x);
        if (comandos.completa()) break;
      }
    }
    foco = 0;
    pintar();
  };
  campo.oninput = filtrar;
  campo.onkeydown = (e) => {
    if (e.key === 'Escape') { e.preventDefault(); cerrar(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); foco = comandos.foco(foco, visibles.length, true); pintar(); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); foco = comandos.foco(foco, visibles.length, false); pintar(); }
    else if (e.key === 'Enter') { e.preventDefault(); const x = visibles[foco]; if (x) { cerrar(); x.hacer(); } }
    e.stopPropagation();
  };
  document.body.append(p);
  abierta = p;
  document.addEventListener('mousedown', fuera, true);
  campo.value = inicial;
  campo.focus();
  filtrar();
}
