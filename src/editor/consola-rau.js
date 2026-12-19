import { compiladorRau, runtimeRau, compilado } from '../rau/puente.js';
import { ejecutar } from '../rau/rau.mjs';

// Cada orden tiene un entorno independiente, sin el puente del proyecto.
export async function evaluarRau(codigo) {
  const { compilador } = await compiladorRau();
  const compilar = texto => compilador.compilar([['consola.rau', 'func evaluar() -> entero:\n    ' + texto + '\n    devolver 0\nglobal resultado = evaluar()\n']]);
  let r = compilar('imprimir(' + codigo + ')');
  if (!r.ok) r = compilar(codigo);
  if (!r.ok) throw Error(r.errores.map(e => e.mensaje).join('\n'));
  let salida = '';
  const { error } = await ejecutar(r.modulo, {
    runtime: compilado(await runtimeRau()),
    escribir(t) {
      if (salida.length + t.length > 16384) throw Error('Se superó el límite de salida.');
      salida += t;
    },
  });
  if (error) throw Error(error.mensaje);
  return salida.trimEnd();
}

if (typeof WorkerGlobalScope !== 'undefined') self.onmessage = async ({ data }) => {
  try { self.postMessage({ texto: await evaluarRau(data) }); }
  catch (e) { self.postMessage({ error: e.message }); }
};
