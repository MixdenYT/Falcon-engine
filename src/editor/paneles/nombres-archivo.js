// Solo se acorta la etiqueta. La ruta original se conserva en data-rel, la ayuda y el nombre accesible.
const grafemas = new Intl.Segmenter('es', {granularity:'grapheme'});

export function rotuloArchivo(nombre, ancho, medir, dosLineas) {
  if (!ancho || medir(nombre) <= ancho) return nombre;
  const letras = Array.from(grafemas.segment(nombre), s => s.segment);
  const tomar = (tope, tramo) => {
    let a = 0, b = tope;
    while (a < b) {
      const m = Math.ceil((a + b) / 2);
      if (medir(tramo(m)) <= ancho) a = m;
      else b = m - 1;
    }
    return a;
  };
  const inicio = n => letras.slice(0,n).join('');
  const final = n => letras.slice(letras.length-n).join('');
  if (dosLineas) {
    let corte = tomar(letras.length,inicio);
    // Si cabe completo, preferir una separación natural antes de la extensión o entre palabras.
    const resto = n => letras.slice(n).join('');
    if (medir(resto(corte)) <= ancho) {
      for (let i=corte; i>0 && medir(resto(i))<=ancho; i--) {
        if (/[ _.-]/u.test(letras[i-1]) || letras[i] === '.') { corte=i; break; }
      }
      return inicio(corte).trimEnd()+'\n'+resto(corte).trimStart();
    }
    const ultima = nombre.split(/[ _-]/u).at(-1);
    if (ultima && ultima !== nombre && medir(ultima)<=ancho)
      return inicio(tomar(corte, k=>inicio(k)+'…')).replace(/[ _.-]+$/u,'')+'…\n'+ultima;
    const n = tomar(letras.length-corte, k => '…'+final(k));
    return inicio(corte).trimEnd()+'\n…'+final(n);
  }
  const n = tomar(Math.min(12,letras.length-1), k => inicio(2)+'…'+final(k));
  const m = tomar(letras.length-n, k => inicio(k)+'…'+final(n));
  return inicio(m)+'…'+final(n);
}

export function vigilarNombres(contenedor) {
  const pincel = document.createElement('canvas').getContext('2d');
  let pendiente;
  function componer() {
    const nombres = [...contenedor.querySelectorAll('.nombre-archivo')];
    if (!nombres.length) return;
    const anchos = nombres.map(n => n.clientWidth);
    const estilo = getComputedStyle(nombres[0]);
    pincel.font = estilo.fontWeight+' '+estilo.fontSize+' '+estilo.fontFamily;
    const medir = s => pincel.measureText(s).width;
    const doble = contenedor.classList.contains('cuadricula-archivos');
    nombres.forEach((n,i) => {
      const texto = rotuloArchivo(n.dataset.nombre, anchos[i]-1, medir, doble);
      if (n.textContent !== texto) n.textContent = texto;
    });
  }
  function ajustar() {
    cancelAnimationFrame(pendiente);
    pendiente = requestAnimationFrame(componer);
  }
  const ro = new ResizeObserver(ajustar);
  ro.observe(contenedor);
  document.fonts.ready.then(ajustar);
  return {ajustar, cerrar() { ro.disconnect(); cancelAnimationFrame(pendiente); }};
}
