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
