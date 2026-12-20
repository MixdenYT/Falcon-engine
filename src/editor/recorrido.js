// El recorrido por el editor: la primera vez (y desde Ayuda), seis pasos que iluminan cada zona y dicen para qué sirve,
// pensado para quien abre un motor de juegos por primera vez. Se mueve con Siguiente / Atrás, las flechas o Intro, y
// Esc lo cierra. Se recuerda que ya se ha visto en los datos de la app (`ajustes.recorridoVisto`).
import { el } from '../ui/componentes.js';

const PASOS = [
  { sel: '.modos', titulo: 'Las vistas del editor', texto: '2D y 3D para colocar tu nivel, Blueprints para programar con bloques, Rau para escribir código y Recursos para tus archivos. También con Ctrl 1 … 5.' },
  { sel: '.col-izq .panel:first-child', titulo: 'Lo que hay en tu escena', texto: 'Cada cosa de tu nivel es un nodo: el jugador, el suelo, una luz… Con el botón + añades más; arrastrándolos cambias quién va dentro de quién.' },
  { sel: '.panel.visor', titulo: 'Tu escena', texto: 'Aquí colocas y mueves las cosas. Puedes arrastrar imágenes, sonidos y modelos 3D desde tu escritorio y se quedan en el proyecto.' },
  { sel: '.col-der .panel', titulo: 'El Inspector', texto: 'Cambia cómo es lo que tengas seleccionado: su posición, su color, su velocidad… Sin nada seleccionado te propone los siguientes pasos.' },
  { sel: '.panel-archivos', titulo: 'Los archivos del proyecto', texto: 'Tus imágenes, sonidos, escenas y scripts, ordenados en carpetas. Busca por nombre o pulsa Importar para traer más.' },
  { sel: '.zona-probar', titulo: 'Pruébalo cuando quieras', texto: 'Probar (F5) abre tu juego en otra ventana. Si te pierdes: F1 enseña los atajos y Ctrl P busca cualquier acción.' },
];

let activo = null;

/** Enseña el recorrido. `alTerminar()` se llama al acabarlo o saltarlo. */
export function mostrarRecorrido(alTerminar = () => {}) {
  if (activo) return;
  const pasos = PASOS.filter((p) => document.querySelector(p.sel));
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
    const w = 340, h = tarjeta.offsetHeight || 190, an = innerWidth, al = innerHeight, sep = 18;
    let x, y;
    if (r.right + sep + w < an) { x = r.right + sep; y = r.top; }
    else if (r.left - sep - w > 0) { x = r.left - sep - w; y = r.top; }
    else if (r.bottom + sep + h < al) { x = r.left; y = r.bottom + sep; }
    else { x = r.left; y = r.top - sep - h; }
    tarjeta.style.left = `${Math.max(12, Math.min(x, an - w - 12))}px`;
    tarjeta.style.top = `${Math.max(12, Math.min(y, al - h - 12))}px`;
    capa.querySelector('[data-a=siguiente]').focus();
  }
  const ir = (d) => { i += d; if (i >= pasos.length) cerrar(); else { i = Math.max(0, i); pintar(); } };
  function teclas(e) {
    if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); cerrar(); }
    else if (e.key === 'ArrowRight') { e.preventDefault(); ir(1); }
    else if (e.key === 'ArrowLeft') { e.preventDefault(); ir(-1); }
    else if (e.key === 'Tab') {
      // El foco se queda en la tarjeta.
      const b = [...tarjeta.querySelectorAll('button:not([hidden])')];
      const k = b.indexOf(document.activeElement);
      e.preventDefault();
      b[(k + (e.shiftKey ? -1 : 1) + b.length) % b.length].focus();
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
