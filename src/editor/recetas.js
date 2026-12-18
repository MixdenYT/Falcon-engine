// Adaptación del catálogo de Rau a los botones del diccionario del editor.
import { instanciaEditor } from './editor-rau.js';

const catalogo = instanciaEditor('Recetas');
export const RECETAS = Array.from({ length: catalogo.cantidad() }, (_, i) => {
  const ficha = {};
  for (const [j, clave] of ['id', 'dim', 'base', 'titulo', 'descripcion', 'codigo'].entries()) {
    catalogo.campo(i, j);
    const valor = catalogo.texto();
    if (valor) ficha[clave] = valor;
  }
  return ficha;
});

export const recetasPara = dim => RECETAS.filter((_, i) => catalogo.disponible(i, dim));

export function anadirReceta(textoScript, receta) {
  catalogo.insertar(textoScript.trimEnd(), receta.codigo);
  return catalogo.texto();
}
