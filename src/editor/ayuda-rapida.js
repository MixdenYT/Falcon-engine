// Ayuda que está siempre a la vista: la barra de estado (abajo) y la hoja de atajos de teclado (F1).
//
// La barra de estado dice, en una línea, qué se puede hacer donde está el ratón (el texto de ayuda de lo que tiene
// debajo o, si no hay, un consejo de la vista actual), si hay cambios sin guardar, y da acceso a la búsqueda, a los
// atajos y al tamaño de la interfaz.
import { el, esc, dialogo } from '../ui/componentes.js';
import { icono } from '../ui/iconos.js';
import { NOMBRES_TAMANO } from '../ui/accesibilidad.js';
import { est, bus } from './estado.js';

import { instanciaEditor, documentos, tablaRau } from './editor-rau.js';

const ayuda = instanciaEditor('Ayuda');
const PASOS = tablaRau(ayuda, ['sel', 'titulo', 'texto']);
const combinaciones = tablaRau(ayuda, ['grupo', 'tecla', 'accion'], 'cantidad_atajos', 'atajo');
export const ATAJOS = Object.entries(Object.groupBy(combinaciones, c => c.grupo))
  .map(([grupo, filas]) => [grupo, filas.map(f => [f.tecla, f.accion])]);

// Las teclas de una combinación van separadas por «|»; dos combinaciones que hacen lo mismo, por « · ».
const teclas = (t) => t.split(' · ').map(g => g.split('|').map(k => `<span class="kbd">${esc(k)}</span>`).join('<span class="mas-tecla">+</span>')).join(' <span class="o-tecla">o</span> ');
const seccion = ([titulo, lista]) => `<section><h3>${esc(titulo)}</h3><dl>${lista.map(([k, t]) => `<div><dt>${teclas(k)}</dt><dd>${esc(t)}</dd></div>`).join('')}</dl></section>`;

export function hojaAtajos() {
  // Dos columnas: las secciones pares a la izquierda y las impares a la derecha.
  const c = el(`<div class="hoja-atajos"><div>${ATAJOS.filter((_, i) => i % 2 === 0).map(seccion).join('')}</div><div>${ATAJOS.filter((_, i) => i % 2 === 1).map(seccion).join('')}</div></div>`);
  return dialogo({ titulo: 'Atajos de teclado', sub: 'No hace falta aprenderlos: todo está también en los menús. Ctrl P encuentra cualquier acción por su nombre.', contenido: c, ancho: 1000, botones: [{ texto: 'Cerrar', tipo: 'principal', valor: true }] });
}

/**
 * La barra de estado. `vista()` devuelve el nombre de la vista actual (escena2D, blueprints…);
 * `acciones` = { buscar, atajos, tamano }.
 */
export function crearBarraEstado(contenedor, vista, acciones) {
  const b = el(`<footer class="barra-estado" aria-label="Barra de estado">
    <span class="consejo" aria-live="off">${icono('info', '', 14)}<span class="txt"></span></span>
    <span class="guardado" role="status"></span>
    <button class="boton-estado" data-a="buscar">${icono('buscar', '', 13)}Buscar<span class="kbd">Ctrl P</span></button>
    <button class="boton-estado" data-a="atajos">${icono('teclado', '', 13)}Atajos<span class="kbd">F1</span></button>
    <button class="boton-estado" data-a="tamano" data-ayuda="Tamaño de la interfaz (Ctrl + y Ctrl −)">${icono('lupa', '', 13)}<span class="tam"></span></button>
  </footer>`);
  contenedor.append(b);
  const txt = b.querySelector('.consejo .txt');
  let sobre = '';
  const consejo = () => { ayuda.consejo(vista() || '', sobre || ''); txt.textContent = ayuda.texto(); };
  // Lo que tiene debajo el ratón: su texto de ayuda se queda abajo mientras se lee.
  document.addEventListener('mouseover', (e) => {
    const t = e.target.closest?.('[data-ayuda]');
    const nuevo = t && !b.contains(t) ? t.dataset.ayuda : '';
    if (nuevo !== sobre) { sobre = nuevo; consejo(); }
  });
  const guardado = () => {
    const sucios = est.docs.filter(d => d.sucio);
    const g = b.querySelector('.guardado');
    g.classList.toggle('sucio', sucios.length > 0);
    ayuda.guardado(sucios.length, sucios[0]?.rel || '');
    g.innerHTML = '<i></i>' + esc(ayuda.texto()) + (sucios.length ? ' · <span class="kbd">Ctrl S</span>' : '');
  };
  const tamano = (t) => { b.querySelector('.tam').textContent = (NOMBRES_TAMANO[t] || NOMBRES_TAMANO[1]).replace(/^.*\((.*)\)$/, '$1'); };
  b.querySelector('[data-a=buscar]').onclick = acciones.buscar;
  b.querySelector('[data-a=atajos]').onclick = acciones.atajos;
  b.querySelector('[data-a=tamano]').onclick = acciones.tamano;
  for (const ev of ['doc:cambio', 'doc:guardado', 'doc:sucio', 'docs:lista', 'doc:activo']) bus.on(ev, guardado);
  guardado();
  consejo();
  tamano(est.ajustes?.tamInterfaz || 1);
  return { el: b, consejo, guardado, tamano };
}

let activo = null;

/** Enseña el recorrido. `alTerminar()` se llama al acabarlo o saltarlo. */
export function mostrarRecorrido(alTerminar = () => {}) {
  if (activo) return;
  const pasos = PASOS.filter(p => document.querySelector(p.sel)?.getClientRects().length);
  if (!pasos.length) return;
  const capa = el(`<div class="recorrido" role="dialog" aria-modal="true" aria-labelledby="recorrido-titulo">
    <div class="foco-recorrido"></div>
    <div class="tarjeta-recorrido" tabindex="-1">
      <div class="paso-recorrido"></div>
      <h3 id="recorrido-titulo"></h3>
      <p></p>
      <div class="botones-recorrido"><button class="btn secundario peq" data-a="saltar">Saltar</button><span class="crece"></span><button class="btn secundario peq" data-a="atras">Atrás</button><button class="btn principal peq" data-a="siguiente">Siguiente</button></div>
    </div></div>`);
  document.body.append(capa);
  const foco = capa.querySelector('.foco-recorrido'), tarjeta = capa.querySelector('.tarjeta-recorrido');
  const anterior = document.activeElement;
  let i = 0;
  const cerrar = () => {
    capa.remove();
    document.removeEventListener('keydown', teclas, true);
    window.removeEventListener('resize', pintar);
    activo = null;
    anterior?.focus?.();
    alTerminar();
  };
  function pintar() {
    const p = pasos[i], zona = document.querySelector(p.sel);
    if (!zona) { cerrar(); return; }
    const r = zona.getBoundingClientRect(), m = 6;
    Object.assign(foco.style, { left: `${r.left - m}px`, top: `${r.top - m}px`, width: `${r.width + 2 * m}px`, height: `${r.height + 2 * m}px` });
    capa.querySelector('.paso-recorrido').textContent = `Paso ${i + 1} de ${pasos.length}`;
    capa.querySelector('h3').textContent = p.titulo;
    capa.querySelector('p').textContent = p.texto;
    capa.querySelector('[data-a=atras]').hidden = i === 0;
    capa.querySelector('[data-a=siguiente]').textContent = i === pasos.length - 1 ? '¡A crear!' : 'Siguiente';
    // La tarjeta, al lado de la zona donde quepa (derecha, izquierda, debajo o encima), dentro de la ventana.
    const limites = [r.left, r.top, r.right, r.bottom, tarjeta.offsetWidth, tarjeta.offsetHeight, innerWidth, innerHeight];
    tarjeta.style.left = ayuda.coordenada(true, ...limites) + 'px';
    tarjeta.style.top = ayuda.coordenada(false, ...limites) + 'px';
    capa.querySelector('[data-a=siguiente]').focus();
  }
  const ir = (d) => { i = ayuda.avanzar(i, d, pasos.length); if (i < 0) cerrar(); else pintar(); };
  function teclas(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); ir(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); ir(-1); }
    else if (e.key === 'Tab') {
      // El foco se queda en la tarjeta.
      const b = [...tarjeta.querySelectorAll('button:not([hidden])')];
      const k = b.indexOf(document.activeElement);
      e.preventDefault();
      b[documentos.navegar(k, b.length, e.shiftKey ? 'ArrowLeft' : 'ArrowRight')]?.focus();
    }
  }
  capa.querySelector('[data-a=saltar]').onclick = cerrar;
  capa.querySelector('[data-a=atras]').onclick = () => ir(-1);
  capa.querySelector('[data-a=siguiente]').onclick = () => ir(1);
  document.addEventListener('keydown', teclas, true);
  window.addEventListener('resize', pintar);
  activo = { cerrar };
  pintar();
}
