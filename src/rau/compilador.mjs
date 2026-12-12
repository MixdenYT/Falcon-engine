// El compilador de Rau dentro de JavaScript (navegador, Node o Electron). Lleva dentro el runtime, así que compilar
// y ejecutar no necesita nada más:
//
//   import { crearCompilador } from './compilador.mjs';
//   import { cargar } from './rau.mjs';
//   const rau = await crearCompilador(bytesDelCompilador);
//   const r = rau.compilar([['motor.rau', textoMotor], ['jugador.rau', textoJugador]]);
//   if (!r.ok) mostrar(r.errores);           // [{ archivo, linea, columna, linea_fin, columna_fin, mensaje, nota, ... }]
//   else await cargar(r.modulo, { runtime: rau.runtime, ... });
//
// El compilador es `rau_compilador.wasm`: el escrito en Rau (`compilador/web.rau`), compilado a WebAssembly por sí
// mismo con `herramientas/compilador-rau.sh`.

import { cargar } from './rau.mjs';

/** Instancia el compilador (los bytes de `rau_compilador.wasm`, o el módulo ya compilado). */
export async function crearCompilador(bytes) {
  const modulo = bytes instanceof WebAssembly.Module ? bytes : await WebAssembly.compile(bytes);
  return deRau(modulo);
}

/**
 * El compilador escrito en Rau: un programa de Rau que atiende un pedido cada vez que se ejecuta. Los archivos que
 * lee y escribe son los de aquí: los del proyecto y los del pedido (`:orden`, `:entrada`, `:resultado`, `:modulo`).
 */
async function deRau(modulo) {
  const runtime = WebAssembly.Module.customSections(modulo, 'rau.runtime')[0];
  if (!runtime) throw new Error('al compilador le falta su runtime (la sección `rau.runtime`): hazlo con herramientas/compilador-rau.sh');
  const decodificador = new TextDecoder();
  const pedido = new Map();
  let proyecto = new Map();
  const sistema = {
    leerArchivo: (ruta) => pedido.get(ruta) ?? proyecto.get(ruta) ?? null,
    existeArchivo: (ruta) => pedido.has(ruta) || proyecto.has(ruta),
    escribirArchivo: (ruta, datos) => { pedido.set(ruta, datos); },
    escribirError: () => {},
  };
  const rau = await cargar(modulo, { runtime, sistema, escribir: () => {} });
  /** Atiende un pedido y devuelve lo que dejó escrito: `{ resultado, modulo }`. */
  const pedir = (orden, entrada = '') => {
    pedido.clear();
    pedido.set(':orden', orden);
    pedido.set(':entrada', entrada);
    rau.principalYa();
    const error = rau.error();
    if (error) {
      rau.limpiarError();
      throw new Error(`error interno del compilador de Rau: ${error.mensaje}`);
    }
    // Lo que quedara en ciclos se libera ahora, no cuando el recolector quiera: la memoria no crece de un pedido a otro.
    rau.vivos();
    const resultado = pedido.get(':resultado');
    return { resultado: resultado ? decodificador.decode(resultado) : '', modulo: pedido.get(':modulo') ?? null };
  };
  return {
    runtime: pedir('runtime').modulo,
    compilar(archivos) {
      proyecto = new Map(archivos.map(([clave, texto]) => [clave, texto]));
      try {
        const { resultado, modulo: hecho } = pedir(['compilar', ...proyecto.keys()].join('\n'));
        const r = JSON.parse(resultado);
        r.modulo = r.ok ? hecho : null;
        return r;
      } catch (e) {
        const error = { archivo: '', linea: 0, columna: 0, linea_fin: 0, columna_fin: 0, inicio: 0, fin: 0, mensaje: e.message, etiqueta: '', nota: null };
        return { ok: false, errores: [error], archivos: [], modulo: null };
      } finally {
        proyecto = new Map();
      }
    },
    formatear(codigo) {
      try {
        const { resultado } = pedir('formatear', codigo);
        return { ok: resultado[0] === '1', texto: resultado.slice(1) };
      } catch (e) {
        return { ok: false, texto: e.message };
      }
    },
  };
}

/**
 * Sitúa una posición del programa completo (un error de ejecución) en su archivo, con `archivos` del resultado de
 * `compilar` y los textos: `{ archivo, linea, columna }` (desde 1), o `null`.
 */
export function situar(posicion, archivos, textos) {
  if (posicion == null) return null;
  let f = null;
  for (const a of archivos) if (a.base <= posicion) f = a;
  if (!f) return null;
  const t = textos[f.clave] ?? '';
  const antes = new TextDecoder().decode(new TextEncoder().encode(t).slice(0, posicion - f.base));
  const lineas = antes.split('\n');
  return { archivo: f.clave, linea: lineas.length, columna: [...lineas[lineas.length - 1]].length + 1 };
}
