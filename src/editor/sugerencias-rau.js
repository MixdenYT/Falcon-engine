// «¿Quisiste decir…?» para los errores de Rau: cuando el compilador dice que un nombre no existe (una propiedad, un
// método, una función, una variable o un evento), se busca el que más se le parece y se ofrece cambiarlo con un clic
// (el botón «Arreglar» del panel de Problemas). Lo más común al empezar son las erratas y las tildes (`posición`).
import { API_MOTOR } from '../rau/api-motor.js';

/** Las funciones que trae Rau (docs/ESPECIFICACION.md §7), las que tiene sentido usar en un juego. */
export const FUNCIONES_RAU = ['imprimir', 'texto', 'entero', 'decimal', 'abs', 'raiz', 'potencia', 'minimo', 'maximo', 'piso', 'techo', 'redondear',
  'sen', 'cos', 'tan', 'asen', 'acos', 'atan', 'atan2', 'largo', 'agregar', 'ordenar', 'invertir', 'sacar', 'contiene', 'claves', 'valores', 'tiene',
  'quitar', 'mayusculas', 'minusculas', 'recortar', 'reemplazar', 'dividir', 'unir', 'aleatorio', 'aleatorio_entre', 'esperar', 'rango'];

const miembros = () => [...Object.keys(API_MOTOR.propiedades), ...Object.keys(API_MOTOR.metodos)].map((k) => k.split('.')[1]);

/** Sin tildes ni mayúsculas, para comparar. */
export const normal = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** Distancia de edición (con trasposición de dos letras seguidas, la errata más típica). */
export function distancia(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** El candidato que más se parece a `nombre` (sin contar tildes ni mayúsculas), si se parece lo bastante. */
export function parecido(nombre, candidatos) {
  const n = normal(nombre);
  let mejor = null, dm = Infinity;
  for (const c of new Set(candidatos)) {
    if (c === nombre) continue;
    const dd = distancia(n, normal(c));
    if (dd < dm) { dm = dd; mejor = c; }
  }
  return mejor !== null && dm <= Math.min(2, Math.max(1, Math.floor(n.length / 3))) ? mejor : null;
}

/** Los nombres que puede usar un script (para las variables): campos, parámetros, lo que se asigna y los de los eventos. */
function nombresDelScript(texto, simbolos) {
  const s = new Set(['yo', ...simbolos.variables.map((v) => v.nombre)]);
  for (const f of simbolos.funciones) f.params.forEach((p) => s.add(p));
  for (const e of simbolos.eventos) e.params.forEach((p) => s.add(p.split(':')[0].trim()));
  for (const m of texto.matchAll(/^\s*([\p{L}_][\p{L}\p{N}_]*)\s*(?::[^=\n]+)?=(?!=)/gmu)) s.add(m[1]);
  for (const m of texto.matchAll(/\bpara\s+([\p{L}_][\p{L}\p{N}_]*)\s+en\b/gu)) s.add(m[1]);
  return [...s];
}

/**
 * Para un error del compilador de Rau (`{ mensaje, linea, columna, columna_fin }`), lo que hay que decirle al
 * estudiante y cómo arreglarlo: `{ explicacion, arreglo }`, o null si no es un nombre desconocido o no se parece a nada.
 */
export function sugerirRau(e, texto, simbolos) {
  const m = /^el tipo `[^`]+` no tiene (?:la propiedad|el método) `([^`]+)`$/.exec(e.mensaje)
    || /^la función `([^`]+)` no existe$/.exec(e.mensaje)
    || /^la variable `([^`]+)` no está definida$/.exec(e.mensaje)
    || /^el evento `([^`]+)` no existe$/.exec(e.mensaje);
  if (!m) return null;
  const nombre = m[1];
  let candidatos;
  if (/no tiene/.test(e.mensaje)) candidatos = miembros();
  else if (/^la función/.test(e.mensaje)) candidatos = [...Object.keys(API_MOTOR.funciones), ...FUNCIONES_RAU, ...simbolos.funciones.map((f) => f.nombre)];
  else if (/^el evento/.test(e.mensaje)) candidatos = Object.keys(API_MOTOR.eventos);
  else candidatos = nombresDelScript(texto, simbolos);
  const s = parecido(nombre, candidatos);
  if (!s) {
    // Dentro de una clase, «la variable no está definida» casi siempre es un campo que falta: la nota del compilador
    // (sobre las variables del nivel superior) despista al empezar.
    if (/^la variable/.test(e.mensaje) && simbolos.clase) return { explicacion: `Si «${nombre}» es un dato del nodo, declárala arriba en la clase (por ejemplo «${nombre} = 0.0»); si es de este evento, dale un valor antes de usarla.`, arreglo: null };
    return null;
  }
  const tildes = normal(nombre) === normal(s) ? ' Los nombres del motor van sin tildes.' : '';
  // El nombre está justo en el tramo que marca el compilador; si no, se busca en la línea.
  const linea = texto.replace(/\r\n?/g, '\n').split('\n')[e.linea - 1] || '';
  let desde = e.columna - 1;
  if (linea.slice(desde, desde + nombre.length) !== nombre) desde = linea.indexOf(nombre);
  return {
    explicacion: `¿Quisiste decir «${s}»?${tildes}`,
    arreglo: desde >= 0 ? { titulo: `Cambiar por «${s}»`, cambios: [{ linea: e.linea, desde, hasta: desde + nombre.length, texto: s }] } : null,
  };
}
