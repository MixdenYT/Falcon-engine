// Arrastrar archivos desde el escritorio (o el Explorador) a cualquier parte del editor.
//
// Mientras se arrastra, un aviso dice qué va a pasar según lo que haya debajo del ratón:
//  · el visor 2D o 3D: se importan y se colocan en la escena (los visores lo hacen con `importarSoltados`);
//  · una carpeta del panel Archivos: se importan ahí;
//  · cualquier otro sitio: se importan y cada archivo va a su carpeta (imágenes a «sprites», sonidos a «sonidos»…).
// Al terminar, un aviso resume dónde ha ido cada cosa.
import { el, esc, avisar } from '../ui/componentes.js';
import { icono } from '../ui/iconos.js';
import { est, bus, log } from './estado.js';
import { importarArchivos, EXTENSIONES_IMPORTABLES } from './acciones.js';

const esArrastreDeArchivos = (e) => !!e.dataTransfer && [...e.dataTransfer.types].includes('Files');

/** Qué hará soltar sobre `objetivo`: lo dice el atributo `data-soltar` más cercano. */
function destinoDe(objetivo) {
  const z = objetivo && objetivo.closest && objetivo.closest('[data-soltar]');
  if (!z) return { tipo: 'proyecto' };
  const v = z.dataset.soltar;
  if (v === 'escena') return { tipo: 'escena', el: z };
  if (v.startsWith('carpeta:')) return { tipo: 'carpeta', carpeta: v.slice(8), el: z };
  return { tipo: v, el: z };
}

function textoDestino(d) {
  if (d.tipo === 'escena') return { titulo: 'Suelta para añadirlo a la escena', sub: 'Se copia al proyecto y aparece donde lo sueltes.' };
  if (d.tipo === 'campo') return { titulo: 'Suelta para usarlo en este campo', sub: 'Se copia al proyecto y se asigna aquí.' };
  if (d.tipo === 'carpeta') return { titulo: `Suelta para importar en «${d.carpeta || 'proyecto'}»`, sub: 'Se copia a esa carpeta del proyecto.' };
  return { titulo: 'Suelta para importar a tu proyecto', sub: 'Cada archivo va a su carpeta: imágenes a sprites, sonidos a sonidos, modelos a modelos…' };
}

/**
 * Importa lo soltado (archivos o carpetas del sistema) y devuelve las rutas del proyecto que se han creado.
 * `carpeta` fuerza la carpeta de destino; sin ella, cada archivo va a la suya.
 */
export async function importarSoltados(dataTransfer, carpeta) {
  if (!est.proyecto) return [];
  const archivos = [...(dataTransfer?.files || [])];
  const rutas = archivos.map(f => window.falcon.fs.rutaDeArchivo(f)).filter(Boolean);
  if (!rutas.length) return [];
  const raros = rutas.filter(r => /\.[^./\\]+$/.test(r) && !EXTENSIONES_IMPORTABLES.includes(r.split('.').pop().toLowerCase()));
  const hechos = await importarArchivos(rutas, carpeta);
  resumir(hechos, raros);
  return hechos;
}

function resumir(hechos, raros) {
  if (!hechos.length) { avisar('No se ha podido importar nada. Mira el panel Salida para ver por qué.', 'error', 5000); return; }
  const porCarpeta = new Map();
  for (const r of hechos) { const c = r.includes('/') ? r.slice(0, r.lastIndexOf('/')) : 'la raíz del proyecto'; porCarpeta.set(c, (porCarpeta.get(c) || 0) + 1); }
  const partes = [...porCarpeta].map(([c, n]) => `${n} en ${c}`);
  avisar(`${hechos.length === 1 ? 'Importado' : `${hechos.length} archivos importados`}: ${partes.join(', ')}.`, 'ok', 4500);
  if (raros.length) {
    const nombres = raros.map(r => r.replace(/\\/g, '/').split('/').pop());
    log(`Falcon no sabe usar ${nombres.join(', ')}: se ha copiado a «otros», pero no se puede añadir a una escena.`, 'aviso');
  }
  bus.emit('archivos:importados', hechos);
}

/** Activa el arrastre de archivos del sistema en toda la ventana. Llamar una vez. */
export function activarSoltarGlobal() {
  const capa = el(`<div class="capa-soltar oculto" aria-hidden="true"><div class="tarjeta-soltar">
    <span class="caja">${icono('subir', '', 26)}</span>
    <div><b></b><span></span></div></div></div>`);
  document.body.append(capa);
  let resaltado = null, ultimo = '';

  const pintar = (d) => {
    const clave = d.tipo + (d.carpeta || '');
    if (resaltado !== d.el) { resaltado?.classList.remove('soltar-encima'); resaltado = d.el || null; resaltado?.classList.add('soltar-encima'); }
    if (clave === ultimo) return;
    ultimo = clave;
    const t = textoDestino(d);
    capa.querySelector('b').textContent = t.titulo;
    capa.querySelector('span:last-child').textContent = t.sub;
    capa.dataset.destino = d.tipo;
  };
  const ocultar = () => {
    capa.classList.add('oculto');
    resaltado?.classList.remove('soltar-encima');
    resaltado = null;
    ultimo = '';
  };

  document.addEventListener('dragover', (e) => {
    if (!esArrastreDeArchivos(e)) return;
    e.preventDefault();   // sin esto, la ventana abriría el archivo en vez de importarlo
    e.dataTransfer.dropEffect = 'copy';
    if (!est.proyecto) return;
    capa.classList.remove('oculto');
    pintar(destinoDe(e.target));
  });
  // Al salir de la ventana el último dragleave llega sin elemento de destino.
  document.addEventListener('dragleave', (e) => { if (!e.relatedTarget) ocultar(); });
  window.addEventListener('blur', ocultar);
  document.addEventListener('drop', async (e) => {
    if (!esArrastreDeArchivos(e)) return;
    const d = destinoDe(e.target);
    ocultar();
    // Si lo ha recogido un visor o el modo Recursos, ya está.
    if (e.defaultPrevented && d.tipo !== 'carpeta') return;
    e.preventDefault();
    await importarSoltados(e.dataTransfer, d.tipo === 'carpeta' ? (d.carpeta || '') : undefined);
  });
  document.addEventListener('dragend', ocultar);
}

/** Un texto de ayuda para zonas vacías que aceptan archivos. */
export function pistaSoltar(texto = 'Arrastra aquí archivos desde tu escritorio') {
  return `<div class="pista-soltar">${icono('subir', '', 16)}<span>${esc(texto)}</span></div>`;
}
