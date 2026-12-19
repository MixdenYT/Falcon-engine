// Adaptador de los tipos que exporta el compilador de Rau. El editor tiene
// memoria propia para que cambiar de juego no borre las pestañas abiertas.
import { cargar } from '../rau/rau.mjs';
import { compilado, leerPropio, runtimeRau } from '../rau/puente.js';

const [modulo, runtime] = await Promise.all([leerPropio('../editor/rau/editor.wasm', false), runtimeRau()]);
const rau = await cargar(modulo, { runtime: compilado(runtime) });
const E = rau.exports;
const liberar = new FinalizationRegistry(({ clase, id }) => E[clase + '.soltar'](id));
const entradas = { texto: rau.textoNuevo, entero: BigInt, decimal: Number, booleano: Boolean };
const salidas = { entero: Number, decimal: Number, booleano: Boolean };

export function instanciaEditor(clase) {
  const descriptor = rau.juego.clases.find(c => c.nombre === clase);
  const instancia = { id: E[clase + '.crear'](0) };
  const objeto = {};
  liberar.register(instancia, { clase, id: instancia.id });
  for (const { nombre, params, retorno, exportacion } of descriptor.funciones) {
    const llamar = E[exportacion], convertir = salidas[retorno];
    objeto[nombre] = (...args) => {
      const valor = llamar(instancia.id, ...params.map((tipo, i) => entradas[tipo](args[i])));
      const error = rau.error();
      if (error) {
        rau.limpiarError();
        throw new Error(clase + '.' + nombre + ': ' + error.mensaje);
      }
      if (convertir) return convertir(valor);
    };
  }
  // Las funciones de clase solo exportan resultados numéricos. El texto se
  // lee prestado del campo de la instancia, que conserva su propiedad.
  if (E[clase + '.leer.salida']) objeto.texto = () => rau.leerTexto(E[clase + '.leer.salida'](instancia.id));
  return objeto;
}

export const documentos = instanciaEditor('Documentos');
export const visor = instanciaEditor('Visores');

// Lee tablas de texto declaradas por las clases de Rau, sin duplicar los datos.
export function tablaRau(instancia, claves, cantidad = 'cantidad', leer = 'campo') {
  return Array.from({ length: instancia[cantidad]() }, (_, i) => {
    const fila = {};
    claves.forEach((clave, j) => {
      instancia[leer](i, j);
      const valor = instancia.texto();
      if (valor) fila[clave] = valor;
    });
    return fila;
  });
}

export const curso = instanciaEditor('Curso');
export const LECCIONES = tablaRau(curso, ['id', 'titulo', 'descripcion', 'codigo']);
const pasos = tablaRau(curso, ['id', 'texto', 'pista', 'foco', 'coach', 'regla', 'evento', 'solucion'], 'cantidad_pasos', 'paso');
pasos.forEach((paso, i) => { paso.indice = i; });
for (const l of LECCIONES) l.pasos = pasos.filter(p => p.id === l.id);

const catalogo = instanciaEditor('Recetas');
export const RECETAS = tablaRau(catalogo, ['id', 'dim', 'base', 'titulo', 'descripcion', 'codigo']);
export const recetasPara = dim => RECETAS.filter((_, i) => catalogo.disponible(i, dim));
export function anadirReceta(textoScript, receta) {
  catalogo.insertar(textoScript, receta.codigo);
  return catalogo.texto();
}

const conexiones = instanciaEditor('Grafo');

// La paleta y la conexión automática comparten el mismo criterio.
export function pinPreferido(desde, definicion, compatibles) {
  const salida = desde.lado === 's';
  let mejor = null;
  for (const pin of salida ? definicion.entradas : definicion.salidas) {
    if (pin.conectable === false) continue;
    const permitido = salida ? compatibles(desde.tipo, pin.t) : compatibles(pin.t, desde.tipo);
    const puntos = conexiones.prioridad(desde.tipo, pin.t, desde.pin === pin.n, permitido);
    if (puntos >= 0 && (!mejor || puntos > mejor.puntos)) mejor = { pin, puntos };
  }
  return mejor;
}
