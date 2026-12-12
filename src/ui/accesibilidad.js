// Accesibilidad compartida por el gestor y el editor: tamaño de la interfaz, contraste alto y menos animaciones.
// Los ajustes se guardan con los demás de la aplicación (falcon.app.datos().ajustes).

export const TAMANOS = [0.9, 1, 1.1, 1.25, 1.5];
export const NOMBRES_TAMANO = { 0.9: 'Compacto (90 %)', 1: 'Normal (100 %)', 1.1: 'Grande (110 %)', 1.25: 'Muy grande (125 %)', 1.5: 'Enorme (150 %)' };

/** Aplica los ajustes de accesibilidad a esta ventana. */
export function aplicarAccesibilidad(ajustes = {}) {
  const f = TAMANOS.includes(Number(ajustes.tamInterfaz)) ? Number(ajustes.tamInterfaz) : 1;
  window.falcon?.ventana?.zoom?.(f);
  const raiz = document.documentElement;
  raiz.classList.toggle('contraste-alto', !!ajustes.contrasteAlto);
  // Sin ajuste explícito, se sigue lo que diga el sistema (prefers-reduced-motion, en base.css).
  raiz.classList.toggle('menos-movimiento', !!ajustes.menosMovimiento);
}

/**
 * Ctrl + / Ctrl − / Ctrl 0 cambian el tamaño de la interfaz, como en un navegador, y lo recuerdan.
 * `alCambiar(texto, factor)` recibe el tamaño nuevo para avisar al usuario.
 */
export function atajosTamano(alCambiar) {
  document.addEventListener('keydown', async (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    const mas = e.key === '+' || e.key === '=' || e.code === 'NumpadAdd';
    const menos = e.key === '-' || e.code === 'NumpadSubtract';
    const cero = e.key === '0' || e.code === 'Numpad0';
    if (!mas && !menos && !cero) return;
    e.preventDefault();
    const datos = await window.falcon.app.datos();
    const a = datos.ajustes ||= {};
    const i = Math.max(0, TAMANOS.indexOf(Number(a.tamInterfaz) || 1));
    a.tamInterfaz = cero ? 1 : TAMANOS[Math.max(0, Math.min(TAMANOS.length - 1, i + (mas ? 1 : -1)))];
    await window.falcon.app.guardarDatos(datos);
    aplicarAccesibilidad(a);
    alCambiar?.(`Tamaño de la interfaz: ${NOMBRES_TAMANO[a.tamInterfaz]}`, a.tamInterfaz);
  }, true);
}
