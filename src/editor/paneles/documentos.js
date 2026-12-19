// Pestañas de documentos abiertos (nivel1 · menu · jugador.bp …).
import { est, bus, activarDocumento, cerrarDocumento } from '../estado.js';
import { documentos, instanciaEditor } from '../editor-rau.js';
import { guardar } from '../acciones.js';
import { icono } from '../../ui/iconos.js';
import { el, esc, confirmar, menu } from '../../ui/componentes.js';

const espacios = instanciaEditor('Espacios');
const ETQ_DOC = { material: 'Material', malla: 'Malla' };

export function crearPestanas(contenedor, op = {}) {
  const raiz = el('<div class="docs" role="tablist" aria-label="Documentos abiertos"></div>');
  contenedor.append(raiz);
  const pintar = () => {
    const anterior = raiz.contains(document.activeElement);
    raiz.innerHTML = '';
    for (const [indice, d] of est.docs.entries()) {
      documentos.icono_pestana(d.tipo, d.dim || '');
      const actual = d === est.activo;
      const p = el(`<div class="doc ${d === est.activo ? 'activo' : ''}" role="tab" aria-selected="${actual}" tabindex="${actual || (!est.activo && !indice) ? 0 : -1}" aria-label="${esc(d.rel)}${d.sucio ? ', sin guardar' : ''}" title="${esc(d.rel)}">
        ${icono(documentos.texto(), '', 15)}<span>${esc(d.titulo)}</span>${ETQ_DOC[d.tipo] ? `<span class="tipo-doc">${ETQ_DOC[d.tipo]}</span>` : ''}
        ${d.sucio ? '<span class="sucio" title="Sin guardar"></span>' : ''}
        <span class="cerrar-doc" aria-label="Cerrar">${icono('cerrar', '', 13)}</span></div>`);
      p.onclick = (e) => { if (e.target.closest('.cerrar-doc')) cerrar(d); else activarDocumento(d); };
      p.onkeydown = async e => {
        if (e.altKey && !e.ctrlKey && !e.metaKey && ['ArrowLeft', 'ArrowRight'].includes(e.key)) {
          e.preventDefault();
          e.stopPropagation();
          const destino = espacios.mover(indice, est.docs.length, e.key === 'ArrowRight');
          if (indice !== destino) {
            est.docs.splice(indice, 1);
            est.docs.splice(destino, 0, d);
            bus.emit('docs:lista');
            raiz.querySelectorAll('.doc')[destino].focus();
          }
          return;
        }
        if (e.altKey || e.ctrlKey || e.metaKey) return;
        const siguiente = documentos.navegar(indice, est.docs.length, e.key);
        if (siguiente < 0 && !['Delete', 'Enter', ' '].includes(e.key)) return;
        e.preventDefault();
        e.stopPropagation();
        if (e.key === 'Delete') await cerrar(d);
        else activarDocumento(est.docs[siguiente < 0 ? indice : siguiente]);
        requestAnimationFrame(() => document.querySelector('.docs .doc.activo')?.focus());
      };
      p.onauxclick = (e) => { if (e.button === 1) cerrar(d); };
      p.oncontextmenu = (e) => {
        e.preventDefault();
        menu(e.clientX, e.clientY, [
          { texto: 'Guardar', icono: 'guardar', atajo: 'Ctrl S', accion: () => guardar(d), desactivado: !d.sucio },
          { texto: 'Cerrar', icono: 'cerrar', accion: () => cerrar(d) },
          { texto: 'Cerrar las demás', accion: async () => { for (const x of [...est.docs]) if (x !== d && !await cerrar(x)) break; } },
          '-',
          { texto: 'Mostrar en la carpeta', icono: 'carpeta', accion: () => window.falcon.sistema.mostrarEnCarpeta(est.proyecto.abs(d.rel)) },
        ]);
      };
      raiz.append(p);
    }
    if (op.nuevo !== false) {
      const b = el(`<button class="nuevo-doc" data-ayuda="Nuevo">${icono('mas', '', 16)}</button>`);
      b.onclick = () => op.alNuevo ? op.alNuevo(b) : null;
      raiz.append(b);
    }
    if (op.derecha) { const d = el('<div class="derecha"></div>'); raiz.append(d); op.derecha(d); }
    const act = raiz.querySelector('.doc.activo');
    if (anterior) act?.focus({ preventScroll: true });
    if (act) act.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  };
  pintar();
  const quitar = [bus.on('docs:lista', pintar), bus.on('doc:activo', pintar), bus.on('doc:sucio', pintar), bus.on('doc:guardado', pintar)];
  return { el: raiz, pintar, destruir: () => quitar.forEach(f => f()) };
}

export async function cerrar(d) {
  if (d.sucio) {
    const r = await confirmar({ titulo: `¿Guardar los cambios de «${d.titulo}»?`, mensaje: 'Si no los guardas, se perderán.', aceptar: 'Guardar', cancelar: 'Cancelar', tercero: 'No guardar' });
    if (r === false) return false;
    if (r === true) {
      await guardar(d);
      if (d.sucio) return false;
    }
  }
  cerrarDocumento(d);
  return true;
}
