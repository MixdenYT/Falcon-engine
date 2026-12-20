// Traducción exclusiva del programa interno de Lumbre, validado primero por Rau.
// No procesa archivos de los juegos ni pretende aceptar todo el lenguaje.
import { readFile } from 'node:fs/promises';
import { compiladorRau } from '../src/rau/puente.js';

const tipos = { VectorGPU: 'vec3', decimal: 'float', entero: 'int', booleano: 'bool' };
const operadores = { decimal:'float', minimo:'min', maximo:'max', raiz:'sqrt', no:'!', y:'&&', o:'||' };
function expresion(s) {
  if (!/^[\w .+*/(),<>=!-]+$/.test(s)) throw Error('Expresión GPU no admitida: ' + s);
  return s.replace(/\b(decimal|minimo|maximo|raiz|no|y|o)\b/g, k => operadores[k]);
}

export async function compilarAtmosfera() {
  const { compilador } = await compiladorRau();
  const fuente = (await readFile(new URL('../src/motor/gpu/atmosfera.rau', import.meta.url), 'utf8')).replace(/\r/g, '');
  const r = compilador.compilar([['atmosfera.rau', fuente]]);
  if (!r.ok) throw Error(JSON.stringify(r.errores));
  const salida = [];
  let profundidad = 0;
  function cerrar(n) {
    while (profundidad > n) salida.push('  '.repeat(--profundidad) + '}');
  }
  for (const linea of fuente.split('\n')) {
    const s = linea.trim();
    if (!s || s.startsWith('#') || s.startsWith('externa ') || s === 'clase Atmosfera extiende Raster:') continue;
    const n = (linea.length - linea.trimStart().length) / 4 - 1;
    if (!Number.isInteger(n) || n < 0 || n > profundidad) throw Error('Sangría GPU: ' + linea);
    cerrar(n);
    let m, gl;
    if ((m = /^func (\w+)\((.*)\)(?: -> (\w+))?:$/.exec(s))) {
      const args = m[2].replace(/(\w+): (\w+)/g, (_, nombre, tipo) => tipos[tipo] + ' ' + nombre);
      gl = (m[3] ? tipos[m[3]] : 'void') + ' ' + m[1] + '(' + args + ') {';
    } else if ((m = /^para (\w+) en rango\((\d+)\):$/.exec(s))) {
      gl = 'for (int ' + m[1] + '=0; ' + m[1] + '<' + m[2] + '; ++' + m[1] + ') {';
    } else if ((m = /^si (.*):$/.exec(s))) gl = 'if (' + expresion(m[1]) + ') {';
    else if (s === 'sino:') gl = 'else {';
    else if (s === 'romper') gl = 'break;';
    else if (s.startsWith('devolver ')) gl = 'return ' + expresion(s.slice(9)) + ';';
    else if ((m = /^(\w+): (\w+) = (.+)$/.exec(s))) gl = tipos[m[2]] + ' ' + m[1] + ' = ' + expresion(m[3]) + ';';
    else if (/^\w+(?: \+?= |\()/.test(s)) gl = expresion(s) + ';';
    else throw Error('Instrucción GPU no admitida: ' + s);
    salida.push('  '.repeat(n) + gl);
    if (gl.endsWith('{')) profundidad++;
  }
  cerrar(0);
  return '// Generado desde gpu/atmosfera.rau por compilar-nucleo-rau.mjs.\nexport const fragmentoRau = `\n' + salida.join('\n') + '\n`;\n';
}
