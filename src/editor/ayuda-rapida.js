// Ayuda que está siempre a la vista: la barra de estado (abajo) y la hoja de atajos de teclado (F1).
//
// La barra de estado dice, en una línea, qué se puede hacer donde está el ratón (el texto de ayuda de lo que tiene
// debajo o, si no hay, un consejo de la vista actual), si hay cambios sin guardar, y da acceso a la búsqueda, a los
// atajos y al tamaño de la interfaz.
import { el, esc, dialogo } from '../ui/componentes.js';
import { icono } from '../ui/iconos.js';
import { NOMBRES_TAMANO } from '../ui/accesibilidad.js';
import { est, bus } from './estado.js';

// Un consejo por vista: lo primero que conviene saber en ella.
const CONSEJOS = {
  escena2D: 'Arrastra imágenes o sonidos desde tu escritorio a la escena · Clic derecho en la escena para añadir un nodo',
  escena3D: 'Arrastra modelos 3D desde tu escritorio a la escena · Clic derecho y WASD para moverte por ella',
  blueprints: 'Clic derecho o Espacio en el lienzo para añadir un bloque · Une las salidas con las entradas arrastrando',
  aguila: 'Ctrl+Espacio sugiere funciones · Pasa el ratón por una palabra para ver qué hace · F5 prueba el juego',
  recursos: 'Arrastra archivos aquí para importarlos · Doble clic para abrir',
  material: 'Une los bloques con la salida para cambiar el aspecto · La vista previa se actualiza sola',
  malla: 'Selecciona caras o vértices y muévelos con el gizmo',
  sencillo: 'Sigue las lecciones de la derecha · F5 prueba tu juego',
};

export const ATAJOS = [
  ['Lo básico', [
    ['F5', 'Probar el juego'], ['F6', 'Probar la escena abierta'], ['Mayús|F5', 'Probar 3D 100 % Rau, con trazado de rayos'], ['F7', 'Pausar o seguir'], ['F8', 'Detener la prueba'],
    ['Ctrl|S', 'Guardar'], ['Ctrl|Mayús|S', 'Guardar todo'], ['Ctrl|Z', 'Deshacer'], ['Ctrl|Y', 'Rehacer'],
  ]],
  ['En la escena', [
    ['Q', 'Seleccionar'], ['W', 'Mover'], ['E', 'Rotar'], ['R', 'Escalar'], ['B', 'Pincel de mosaicos (2D)'], ['F', 'Centrar la vista en lo seleccionado'],
    ['Ctrl|D', 'Duplicar'], ['Ctrl|C · Ctrl|V', 'Copiar y pegar'], ['Supr', 'Eliminar'], ['Flechas', 'Mover lo seleccionado (con Mayús, más rápido)'],
    ['Clic derecho|WASD', 'Volar por la escena 3D'], ['F2', 'Renombrar el nodo (en el árbol)'],
  ]],
  ['Encontrar cosas', [
    ['Ctrl|P', 'Buscar una acción, un archivo o un nodo'], ['Ctrl|Mayús|F', 'Buscar texto en todos los scripts'], ['F1', 'Esta lista de atajos'],
  ]],
  ['Código de Rau', [
    ['Ctrl|Espacio', 'Sugerencias'], ['Ctrl|F', 'Buscar en el archivo'], ['Ctrl|/', 'Comentar o descomentar líneas'],
  ]],
  ['Ventana', [
    ['Ctrl|+', 'Agrandar la interfaz'], ['Ctrl|−', 'Achicar la interfaz'], ['Ctrl|0', 'Tamaño normal'], ['Ctrl|1…5', 'Cambiar de vista (2D, 3D, Blueprints, Rau, Recursos)'], ['Ctrl|W', 'Cerrar la pestaña'],
  ]],
];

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
  const consejo = () => { txt.textContent = sobre || CONSEJOS[vista()] || ''; };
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
    g.innerHTML = sucios.length
      ? `<i></i>${sucios.length === 1 ? `Sin guardar: ${esc(sucios[0].rel.split('/').pop())}` : `${sucios.length} archivos sin guardar`} · <span class="kbd">Ctrl S</span>`
      : `<i></i>Todo guardado`;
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
