// Ayudas del editor para los scripts de Rau (.rau): errores en vivo con el compilador de verdad
// (src/rau/puente.js), símbolos para la ruta, «Variables» y el autocompletado, y el diccionario.
// Devuelve lo mismo que `analizarCodigo` de Águila, así la disposición de scripts trata igual los dos lenguajes.

import { comprobarRau, errorDeCompilacion } from '../rau/puente.js';
import { ErrorAguila } from '../aguila/index.js';
import { TIPOS } from '../motor/tipos.js';
import { esScriptRau } from '../motor/proyecto.js';
import { instanciaEditor } from './editor-rau.js';
import { API_MOTOR } from '../rau/api-motor.js';

export const esRau = esScriptRau; // también los `.ara` de cuando Rau se llamaba Ara

const ID = '[\\p{L}_][\\p{L}\\p{N}_]*';
const RE_CLASE = new RegExp(`^clase\\s+(${ID})(?:\\s+extiende\\s+(${ID}))?\\s*:`, 'u');
const RE_CAMPO = new RegExp(`^    (exportar\\s+)?(${ID})\\s*(?::\\s*([^=]+?))?\\s*=(?!=)\\s*(.*)$`, 'u');
const RE_FUNC = new RegExp(`^(\\s*)func\\s+(${ID})\\s*\\(([^)]*)\\)`, 'u');
const RE_CUANDO = new RegExp(`^(\\s*)cuando\\s+(${ID})\\s*\\(([^)]*)\\)`, 'u');

function tipoDeValor(v) {
  v = v.trim();
  if (/^-?\d+\.\d*$/.test(v)) return 'decimal';
  if (/^-?\d+$/.test(v)) return 'entero';
  if (/^"/.test(v)) return 'texto';
  if (/^(verdadero|falso)\b/.test(v)) return 'sí/no';
  if (/^\[/.test(v)) return 'lista';
  return 'valor';
}

/** El valor de un literal sencillo (para el Inspector), o undefined. */
function valorLiteral(v) {
  v = v.replace(/\s+#.*$/, '').trim();
  if (/^-?\d+(\.\d*)?$/.test(v)) return Number(v);
  if (v === 'verdadero' || v === 'falso') return v === 'verdadero';
  if (/^"(?:\\.|[^"\\])*"$/.test(v)) { try { return JSON.parse(v); } catch { return v.slice(1, -1); } }
  return undefined;
}

const nombresParams = (p) => p.split(',').map((x) => x.split(':')[0].trim()).filter(Boolean);

/** Clase, campos, funciones, eventos y bloques (para la ruta) de un script de Rau, sin compilarlo. */
export function simbolosRau(texto) {
  const lineas = texto.replace(/\r\n?/g, '\n').split('\n');
  const s = { clase: null, base: null, variables: [], funciones: [], eventos: [] };
  const bloques = [];
  const abrir = (titulo, desde, sangria) => {
    for (const b of bloques) if (b.hasta === Infinity && b.sangria >= sangria) b.hasta = desde - 1;
    bloques.push({ titulo, desde, hasta: Infinity, sangria });
  };
  lineas.forEach((l, i) => {
    const n = i + 1;
    let m;
    if ((m = RE_CLASE.exec(l))) {
      if (!s.clase) { s.clase = m[1]; s.base = m[2] || 'Nodo'; }
      abrir(`clase ${m[1]}`, n, 0);
    } else if ((m = RE_FUNC.exec(l))) {
      s.funciones.push({ nombre: m[2], params: nombresParams(m[3]), linea: n });
      abrir(`${m[2]}()`, n, m[1].length);
    } else if ((m = RE_CUANDO.exec(l))) {
      const params = m[3].split(',').map((x) => x.trim()).filter(Boolean);
      const literal = params[0] && /^(".*"|-?\d+(\.\d+)?|verdadero|falso)$/.test(params[0]);
      s.eventos.push({ evento: m[2], filtro: literal ? params[0].replace(/^"|"$/g, '') : null, params: literal ? params.slice(1) : params, linea: n });
      abrir(`cuando ${m[2]}`, n, m[1].length);
    } else if (s.clase && (m = RE_CAMPO.exec(l))) {
      if (!s.variables.some((v) => v.nombre === m[2])) {
        const tipo = m[3] ? m[3].trim().replace(/^booleano$/, 'sí/no') : tipoDeValor(m[4]);
        s.variables.push({ nombre: m[2], tipo, valor: valorLiteral(m[4]), exportar: !!m[1], linea: n });
      }
    } else if (l.trim() && !/^\s/.test(l) && !l.startsWith('#')) {
      for (const b of bloques) if (b.hasta === Infinity) b.hasta = n - 1;
    }
  });
  for (const b of bloques) if (b.hasta === Infinity) b.hasta = lineas.length;
  return { simbolos: s, bloques };
}

// Textos de los demás .rau del proyecto (todos se compilan juntos). Se vacía cuando cambian los archivos.
const cache = new Map();
export function olvidarTextosRau() { cache.clear(); }

/**
 * Analiza un script de Rau compilándolo con el resto de scripts .rau del proyecto.
 * @param {string} texto  El texto actual (aunque no esté guardado).
 * @param {string} rel  Su ruta.
 * @param {{ archivos: Array<{rel}>, docs: Array<{rel, tipo, datos}>, leer(rel): Promise<string> }} proyecto
 * @returns {Promise<{errores, avisos, simbolos, bloques}>} como `analizarCodigo` de Águila
 */
export async function analizarRau(texto, rel, proyecto) {
  const { simbolos, bloques } = simbolosRau(texto);
  const textos = new Map([[rel, texto]]);
  for (const a of proyecto.archivos) {
    if (!esRau(a.rel) || a.rel === rel || a.rel.startsWith('generado/')) continue;
    const abierto = proyecto.docs.find((d) => d.rel === a.rel && d.tipo === 'script');
    if (abierto) { textos.set(a.rel, abierto.datos); continue; }
    if (!cache.has(a.rel)) {
      try { cache.set(a.rel, await proyecto.leer(a.rel)); } catch { cache.set(a.rel, ''); }
    }
    textos.set(a.rel, cache.get(a.rel));
  }
  const errores = [], avisos = [];
  let lista;
  try { lista = await comprobarRau(textos); }
  catch (e) { lista = [{ archivo: rel, linea: 0, columna: 1, linea_fin: 0, columna_fin: 1, mensaje: `no se pudo cargar el compilador de Rau: ${e.message || e}`, nota: null }]; }
  for (const e of lista) {
    if (e.archivo === rel) {
      const err = errorDeCompilacion(e);
      // «¿Quisiste decir…?» y el botón «Arreglar» para los nombres mal escritos.
      const s = sugerirRau(e, texto, simbolos);
      if (s) { err.explicacion = s.explicacion; err.arreglo = s.arreglo; }
      errores.push(err);
    } else {
      avisos.push(new ErrorAguila(`hay un error en ${e.archivo || 'otro script'}${e.linea ? ` (línea ${e.linea})` : ''}: ${e.mensaje}`, {
        tipo: 'aviso', archivo: rel, linea: 0,
        explicacion: 'Todos los scripts de Rau del proyecto se compilan juntos: mientras uno tenga errores, ninguno se puede ejecutar.',
      }));
    }
  }
  if (!simbolos.clase && !errores.length) {
    avisos.push(new ErrorAguila('este script no define ninguna clase, así que no se puede poner en un nodo', {
      tipo: 'aviso', archivo: rel, linea: 1, explicacion: 'Un script de Rau para un nodo es «clase Nombre extiende TipoDeNodo:» con sus campos, «cuando» y funciones.',
    }));
  }
  return { errores, avisos, simbolos, bloques };
}

/** La clase de un script nuevo a partir del nombre del archivo: «enemigo_volador» → «EnemigoVolador». */
export function claseParaArchivo(nombre) {
  let c = nombre.replace(/\.(rau|ara)$/i, '').split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((p) => p[0].toUpperCase() + p.slice(1)).join('');
  if (!/^\p{L}/u.test(c)) c = 'Script' + c;
  // No puede llamarse como un tipo de nodo de motor.rau («sprite.rau» → «SpriteScript»).
  return TIPOS[c] || c === 'Nodo' ? c + 'Script' : c;
}

/** Palabras de Rau para el diccionario del editor. */
export const PALABRAS_RAU = [
  { nombre: 'clase', titulo: 'clase Nombre extiende Tipo:', descripcion: 'El script de un nodo. «extiende» dice qué tipo de nodo es (Personaje2D, Sprite…).', ejemplo: 'clase Jugador extiende Personaje2D:\n    cuando empieza():\n        imprimir("¡Hola!")' },
  { nombre: 'exportar', titulo: 'exportar nombre = valor', descripcion: 'Un campo que se puede cambiar desde el Inspector.', ejemplo: 'exportar velocidad = 200.0' },
  { nombre: 'cuando', titulo: 'cuando evento(datos):', descripcion: 'Lo que hace el nodo cuando pasa algo. Con un texto, solo para esa acción.', ejemplo: 'cuando se_pulsa("saltar"):\n    saltar()' },
  { nombre: 'func', titulo: 'func nombre(dato: tipo) -> tipo:', descripcion: 'Una función de la clase. Los datos llevan su tipo: entero, decimal, texto, booleano o un tipo de nodo.', ejemplo: 'func curar(cantidad: entero):\n    vida += cantidad' },
  { nombre: 'devolver', titulo: 'devolver valor', descripcion: 'Termina la función y da un resultado.', ejemplo: 'func esta_vivo() -> booleano:\n    devolver vida > 0' },
  { nombre: 'si', titulo: 'si / sino', descripcion: 'Hace algo solo si se cumple una condición.', ejemplo: 'si vida <= 0:\n    perder_partida()\nsino:\n    imprimir("sigue")' },
  { nombre: 'mientras', titulo: 'mientras condición:', descripcion: 'Repite mientras se cumpla la condición.', ejemplo: 'mientras vida < 100:\n    vida += 1' },
  { nombre: 'para', titulo: 'para x en lista:', descripcion: 'Recorre una lista o un rango de números.', ejemplo: 'para enemigo en grupo("enemigos"):\n    enemigo.eliminar()' },
  { nombre: 'esperar', titulo: 'esperar(segundos)', descripcion: 'Pausa este evento sin parar el juego.', ejemplo: 'esperar(1.5)\nimprimir("ha pasado segundo y medio")' },
  { nombre: 'imprimir', titulo: 'imprimir(valor, …)', descripcion: 'Escribe en la consola de Salida.', ejemplo: 'imprimir("vida:", vida)' },
  { nombre: 'tipos', titulo: 'entero, decimal, texto, booleano', descripcion: 'Rau comprueba los tipos al compilar: 3 es entero y 3.0 es decimal. Convierte con entero(x), decimal(x) y texto(x).', ejemplo: 'monedas = 0\nvelocidad = 220.0\nmensaje = "Monedas: " + texto(monedas)' },
];

const completar = instanciaEditor('Completar');
completar.catalogo(true);
const FUNCIONES_RAU = completar.texto().split(' ');
completar.catalogo(false);
const palabras = completar.texto().split(' ');
const opciones = [];
function registrar(item, tipo = '') {
  completar.registrar(item.nombre, item.tipo, tipo);
  opciones.push(item);
}
const firma = (nombre, params) => nombre + '(' + params.map(p => p.nombre).join(', ') + ')';
const llamada = (nombre, params, retorno) => ({
  nombre, tipo: 'funcion', etiqueta: firma(nombre, params), insertar: nombre + '()',
  cursorAtras: params.length ? 1 : 0, desc: retorno || 'Función de Rau',
});
for (const [tipo, superior] of Object.entries(API_MOTOR.tipos)) completar.padre(tipo, superior || '');
for (const [clave, tipo] of Object.entries(API_MOTOR.propiedades)) {
  const [base, nombre] = clave.split('.');
  registrar({ nombre, tipo: 'variable', desc: tipo }, base);
}
for (const tabla of [API_MOTOR.metodos, API_MOTOR.funciones]) {
  for (const [clave, firmas] of Object.entries(tabla)) {
    const [nombre, base] = clave.split('.').reverse();
    const f = firmas[0];
    registrar(llamada(nombre, f.params, f.retorno), base);
  }
}
for (const [nombre, params] of Object.entries(API_MOTOR.eventos)) {
  registrar({ nombre, tipo: 'evento', insertar: firma(nombre, params) + ':', etiqueta: firma(nombre, params), desc: 'Evento de Rau' });
}
for (const nombre of FUNCIONES_RAU) registrar(llamada(nombre, [{ nombre: '…' }]));
for (const nombre of palabras) registrar({ nombre, tipo: 'palabra', desc: 'Palabra de Rau' });

export function completarRau(texto, prefijo, { objeto, linea, columna }) {
  const { simbolos, bloques } = simbolosRau(texto);
  const aqui = texto.split('\n')[linea - 1]?.slice(0, columna) || '';
  const evento = /^\s*cuando\s+[\p{L}_\d]*$/u.test(aqui);
  const bloque = bloques.findLast(b => b.desde <= linea && linea <= b.hasta);
  const local = [...simbolos.eventos, ...simbolos.funciones].find(f => f.linea === bloque?.desde);
  const receptor = objeto === 'yo' ? simbolos.base || 'Nodo' :
    objeto === 'otro' ? 'Nodo' : simbolos.variables.find(v => v.nombre === objeto)?.tipo || objeto || '';
  const cantidad = completar.buscar(prefijo, receptor, evento);
  const lista = [];
  if (!evento && (!objeto || objeto === 'yo')) {
    if (!objeto) {
      for (const p of local?.params || []) lista.push({ nombre: p.split(':')[0].trim(), tipo: 'variable', desc: 'Parámetro' });
      if (simbolos.clase) lista.push({ nombre: 'yo', tipo: 'variable', desc: simbolos.base });
    }
    for (const v of simbolos.variables) lista.push({ nombre: v.nombre, tipo: 'variable', desc: v.tipo });
    for (const f of simbolos.funciones) lista.push(llamada(f.nombre, f.params.map(nombre => ({ nombre })), 'Función de este script'));
  }
  for (let i = 0; i < cantidad; i++) lista.push(opciones[completar.resultado(i)]);
  const vistos = new Set(), resultado = [];
  for (const item of lista) {
    const orden = completar.puntuar(item.nombre);
    if (orden < 0 || vistos.has(item.nombre)) continue;
    vistos.add(item.nombre);
    resultado.push({ ...item, orden });
  }
  return resultado.sort((a,b) => a.orden - b.orden);
}

const miembros = () => [...Object.keys(API_MOTOR.propiedades), ...Object.keys(API_MOTOR.metodos)].map((k) => k.split('.')[1]);

/** Sin tildes ni mayúsculas, para comparar. */
export const normal = (s) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

const sugerencias = instanciaEditor('Sugerencias');
export const distancia = sugerencias.distancia;

export function parecido(nombre, candidatos) {
  sugerencias.iniciar(nombre, normal(nombre));
  for (const c of candidatos) if (sugerencias.candidato(c, normal(c))) break;
  return sugerencias.texto() || null;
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
  const categoria = completar.diagnostico(e.mensaje);
  if (!categoria) return null;
  const nombre = completar.texto();
  let candidatos;
  if (categoria === 1) candidatos = miembros();
  else if (categoria === 2) candidatos = [...Object.keys(API_MOTOR.funciones), ...FUNCIONES_RAU, ...simbolos.funciones.map((f) => f.nombre)];
  else if (categoria === 3) candidatos = Object.keys(API_MOTOR.eventos);
  else candidatos = nombresDelScript(texto, simbolos);
  const s = parecido(nombre, candidatos);
  if (!s) {
    // Dentro de una clase, «la variable no está definida» casi siempre es un campo que falta: la nota del compilador
    // (sobre las variables del nivel superior) despista al empezar.
    if (categoria === 4 && simbolos.clase) return { explicacion: `Si «${nombre}» es un dato del nodo, declárala arriba en la clase (por ejemplo «${nombre} = 0.0»); si es de este evento, dale un valor antes de usarla.`, arreglo: null };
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
