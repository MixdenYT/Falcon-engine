// La lógica de un juego 3D de Falcon para el ejecutable nativo (100 % Rau): a partir de un proyecto y una escena,
// genera `logica3d.rau`, que crea los nodos de la escena y los objetos de sus scripts y Blueprints, y los avisa
// con `avisar`; y un módulo por cada clase (`clase_<nombre>.rau`). Los usa src/motor/nativo/anfitrion3d.rau.
//
// Esta herramienta es JavaScript solo en el momento de compilar: el juego que sale es Rau, y los Blueprints llegan
// ya convertidos a Rau con el mismo compilador que usa el editor.
import { readFileSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import '../pruebas/dom.js';
import { claseBlueprint, generadoDe } from '../src/motor/blueprints.js';
import { cargarCompiladorBlueprints, compilarBlueprint } from '../src/motor/blueprints-rau.js';
import { claseDe } from '../src/rau/puente.js';

const rau = (x) => { const t = String(Number(x)); return /^-?\d+$/.test(t) ? t + '.0' : t; };
const txt = (s) => JSON.stringify(String(s)).replace(/\{/g, '{{').replace(/\}/g, '}}');
const bool = (b) => (b ? 'verdadero' : 'falso');

// Lo que el anfitrión 3D nativo acepta pero no hace (métodos y propiedades de Nodo, y funciones): se avisa al compilar.
const SIN_EFECTO_METODOS = ['llamar', 'consultar', 'en_pared', 'en_techo', 'empujar', 'animar', 'parar_animacion',
  'poner', 'quitar', 'hay_mosaico', 'temblar', 'estallar', 'reproducir', 'parar', 'iniciar', 'animar_3d', 'equipar_arma', 'arma_dato', 'arma_libre', 'disparar_arma',
  'interactuar', 'objetivo_interaccion', 'mover_puerta', 'detectar', 'oir_disparo', 'recordar_objetivo', 'patrullar', 'investigar', 'buscar_cobertura', 'apuntar_a',
  'salto', 'velocidad_x', 'velocidad_y', 'velocidad_z', 'usa_gravedad', 'cuadro', 'voltear_h', 'imagen', 'zoom', 'emitiendo', 'opacidad'];
const SIN_EFECTO_FUNCIONES = ['disparar_rayo'];

/** La escena que se juega: la pedida o la principal del proyecto. */
export function escenaDelProyecto(proyecto, escena) {
  if (escena) return escena;
  const datos = JSON.parse(readFileSync(join(proyecto, 'proyecto.falcon'), 'utf8'));
  return datos.escena_principal;
}

/**
 * Genera los módulos de la lógica. Sin proyecto, una lógica vacía (el visor la necesita para compilar).
 * Devuelve `Map(nombre de archivo → texto)` y avisos (lo que no se ha podido llevar al ejecutable).
 */
export async function generarLogica3d(proyecto, escena) {
  const archivos = new Map(), avisos = [];
  // De cada escena, sus nodos: { id, nombre, tipo, padre, props, grupos, visible, clases: [{ c, exportados }] }.
  const escenas = [];
  const clases = new Map();   // nombre → { indice, codigo, base, modulo, decimales: Set }
  if (proyecto) {
    const rel = escenaDelProyecto(proyecto, escena);
    const datos = JSON.parse(readFileSync(join(proyecto, rel), 'utf8'));
    if (datos.tipo !== '3D') throw new Error(`${rel} no es una escena 3D`);
    let blueprintsListos = false;
    const claseDeRel = async (r) => {
      const ruta = join(proyecto, r);
      if (!existsSync(ruta)) { avisos.push(`falta ${r}: ese script no se ejecuta`); return null; }
      if (/\.bp$/i.test(r)) {
        if (!blueprintsListos) { await cargarCompiladorBlueprints(); blueprintsListos = true; }
        const c = compilarBlueprint(JSON.parse(readFileSync(ruta, 'utf8')), r);
        if (c.errores.length) { avisos.push(`${r}: ${c.errores[0].mensaje}`); return null; }
        return [claseBlueprint(r), c.codigo, generadoDe(r)];
      }
      const codigo = readFileSync(ruta, 'utf8').replace(/\r\n/g, '\n');
      const nombre = claseDe(codigo);
      if (!nombre) { avisos.push(`${r} no define ninguna clase: no se ejecuta`); return null; }
      return [nombre, codigo, r];
    };
    const visitar = async (n, padre, nodos) => {
      if (n.eliminado) return;
      const i = nodos.length + 1;   // el manejador que le dará `Logica3D.nuevo` (el 0 es «ningún nodo»)
      const nodo = { id: n.id || '', nombre: n.nombre || '', tipo: n.tipo || 'Nodo3D', padre, props: n.props || {}, grupos: n.grupos || [], visible: n.visible !== false, clases: [] };
      nodos.push(nodo);
      for (const r of [n.blueprint, n.script].filter(Boolean)) {
        const c = await claseDeRel(r);
        if (!c) continue;
        const [nombre, codigo, archivo] = c;
        if (!clases.has(nombre)) {
          const base = /^clase\s+\S+\s+extiende\s+([\p{L}_][\p{L}\p{N}_]*)/mu.exec(codigo)?.[1] || 'Nodo';
          // Los campos exportados que son decimales (su valor inicial lleva punto): así un 3 del Inspector va como 3.0.
          const decimales = new Set([...codigo.matchAll(/^\s*exportar\s+([\p{L}_][\p{L}\p{N}_]*)\s*(?::\s*decimal)?\s*=\s*(-?\d+\.\d*)/gmu)].map(m => m[1]));
          clases.set(nombre, { indice: clases.size, codigo: `# ${archivo}\n${codigo}`, base, modulo: `clase_${nombre.toLowerCase()}`, decimales });
        }
        nodo.clases.push({ c: clases.get(nombre), exportados: n.exportados || {} });
      }
      for (const h of n.hijos || []) await visitar(h, i, nodos);
    };
    // Todas las escenas 3D (cambiar_escena puede ir a cualquiera), la principal (o la pedida) primero.
    const todas = readdirSync(proyecto, { recursive: true }).map(r => String(r).replace(/\\/g, '/'))
      .filter(r => /\.fscn$/i.test(r) && !r.split('/').some(p => p.startsWith('.') || ['exportado', 'exportaciones', 'capturas'].includes(p))).sort();
    for (const r of [rel, ...todas.filter(x => x !== rel)]) {
      let d;
      try { d = r === rel ? datos : JSON.parse(readFileSync(join(proyecto, r), 'utf8')); } catch { continue; }
      if (d.tipo !== '3D' || !d.raiz) continue;
      const lista = [];
      await visitar(d.raiz, 0, lista);
      escenas.push({ rel: r, nodos: lista });
    }
  }
  if (!escenas.length) escenas.push({ rel: '', nodos: [] });
  const nodos = escenas[0].nodos;

  const lineasDe = (nodos) => {
  const lineas = [];
  nodos.forEach((n, k) => {
    const h = k + 1, p = n.props, v3 = (x, d) => (Array.isArray(x) ? [0, 1, 2].map(j => rau(x[j] ?? d)) : [rau(d), rau(d), rau(d)]);
    const [x, y, z] = v3(p.posicion, 0), [rx, ry, rz] = v3(p.rotacion, 0), [sx, sy, sz] = v3(p.escala, 1);
    lineas.push(`    h = m.nuevo(${txt(n.id)}, ${txt(n.nombre)}, ${txt(n.tipo)}, ${n.padre})`);
    lineas.push(`    m.transformacion(h, ${x}, ${y}, ${z}, ${rx}, ${ry}, ${rz}, ${sx}, ${sy}, ${sz})`);
    if (!n.visible) lineas.push('    m.visible[h] = falso');
    for (const [clave, valor] of Object.entries(p)) {
      if (['posicion', 'rotacion', 'escala'].includes(clave)) continue;
      if (typeof valor === 'number' && Number.isFinite(valor)) lineas.push(`    m.numeros[l3_clave(h, ${txt(clave)})] = ${rau(valor)}`);
      else if (typeof valor === 'string') lineas.push(`    m.textos[l3_clave(h, ${txt(clave)})] = ${txt(valor)}`);
      else if (typeof valor === 'boolean') lineas.push(`    m.booleanos[l3_clave(h, ${txt(clave)})] = ${bool(valor)}`);
    }
    for (const g of n.grupos) lineas.push(`    agregar(m.grupos[h], ${txt(g)})`);
    for (const { c, exportados } of n.clases) {
      lineas.push(`    k = crear_script(${c.indice}, h)`, `    agregar(m.script_clase[h], ${c.indice})`, `    agregar(m.script_objeto[h], k)`);
      for (const [campo, valor] of Object.entries(exportados)) {
        if (!/^[\p{L}_][\p{L}\p{N}_]*$/u.test(campo)) continue;
        const lit = typeof valor === 'boolean' ? bool(valor) : typeof valor === 'string' ? txt(valor) : typeof valor === 'number' ? (c.decimales.has(campo) ? rau(valor) : String(valor)) : null;
        if (lit === null) { avisos.push(`${n.nombre}: el valor «${campo}» del Inspector no es un número, un texto ni un sí/no; no llega al ejecutable`); continue; }
        lineas.push(`    objetos_${c.indice}[k].${campo} = ${lit}`);
      }
    }
  });
  return lineas;
  };

  // Los sonidos del proyecto (rutas relativas), para que `sonar("salto")` los encuentre como en src/motor/audio.js.
  const sonidos = !proyecto ? [] : readdirSync(proyecto, { recursive: true }).map(r => String(r).replace(/\\/g, '/'))
    .filter(r => /\.(wav|mp3|ogg)$/i.test(r) && !r.split('/').some(p => p.startsWith('.') || ['exportado', 'exportaciones', 'capturas', 'generado'].includes(p)))
    .sort();
  const lista = [...clases.entries()];
  const despacho = (nombre, params, evento, datos) => `func avisar_${nombre}(cl: entero, objeto: entero${params}):
${lista.length ? lista.map(([, k], i) => `    ${i ? 'sino si' : 'si'} cl == ${k.indice}:\n        avisar(objetos_${k.indice}[objeto], ${txt(evento)}${datos})`).join('\n') : '    pasar'}
`;
  archivos.set('logica3d.rau', `# Generado por herramientas/logica-nativa-3d.mjs${proyecto ? ' desde la escena del proyecto' : ' (sin proyecto: una escena vacía)'}: no editar.
# Los nodos de la escena, sus propiedades y los objetos de sus scripts y Blueprints, para el anfitrión 3D escrito en
# Rau (src/motor/nativo/anfitrion3d.rau): se crean con \`Clase(yo)\` y se avisan con \`avisar\`.
importar motor
importar anfitrion3d
${lista.map(([, k]) => `importar ${k.modulo}`).join('\n')}

# Los objetos de cada clase.
${lista.map(([c, k]) => `global objetos_${k.indice}: lista[${c}] = []`).join('\n')}

func nombre_clase(cl: entero) -> texto:
    nombres: lista[texto] = [${lista.map(([c]) => txt(c)).join(', ')}]
    si cl < 0 o cl >= largo(nombres):
        devolver ""
    devolver nombres[cl]

# Los sonidos del proyecto (rutas relativas a su carpeta).
func archivos_sonido() -> lista[texto]:
    a: lista[texto] = [${sonidos.map(txt).join(', ')}]
    devolver a

# Crea el objeto del script de la clase \`cl\` para el nodo \`yo\`; devuelve su número en la lista de su clase.
func crear_script(cl: entero, yo: entero) -> entero:
${lista.map(([c, k], i) => `    ${i ? 'sino si' : 'si'} cl == ${k.indice}:\n        agregar(objetos_${k.indice}, ${c}(${k.base}(yo)))\n        devolver largo(objetos_${k.indice}) - 1`).join('\n')}
    devolver -1

# Para crear(): el objeto \`hasta\` toma los valores de los campos exportados del objeto \`desde\` (de la misma clase).
func copiar_exportados(cl: entero, desde: entero, hasta: entero):
${lista.map(([, k], i) => {
    const campos = [...new Set([...k.codigo.matchAll(/^\s*exportar\s+([\p{L}_][\p{L}\p{N}_]*)/gmu)].map(m => m[1]))];
    return `    ${i ? 'sino si' : 'si'} cl == ${k.indice}:\n${campos.map(f => `        objetos_${k.indice}[hasta].${f} = objetos_${k.indice}[desde].${f}`).join('\n') || '        pasar'}`;
  }).join('\n') || '    pasar'}

${despacho('empieza', '', 'empieza', '')}
${despacho('se_actualiza', ', delta: decimal', 'se_actualiza', ', delta')}
${despacho('se_pulsa', ', accion: texto', 'se_pulsa', ', accion')}
${despacho('se_suelta', ', accion: texto', 'se_suelta', ', accion')}
${despacho('se_elimina', '', 'se_elimina', '')}
${despacho('toca', ', otro: entero', 'toca', ', Nodo(otro)')}
${despacho('deja_de_tocar', ', otro: entero', 'deja_de_tocar', ', Nodo(otro)')}
${despacho('recibe', ', senal: texto, datos: texto', 'recibe', ', senal, datos')}
${despacho('hace_clic', '', 'hace_clic', '')}
# Las escenas que hay (la primera es la principal).
func escenas_logica() -> lista[texto]:
    a: lista[texto] = [${escenas.map(e => txt(e.rel)).join(', ')}]
    devolver a

# Los nodos de la escena \`escena\` ("" es la principal), en orden (cada uno antes que sus hijos).
func nodos_logica(m: Logica3D, escena: texto):
${escenas.map((e, i) => `    ${i ? 'sino si' : 'si'} escena == ${txt(e.rel)}:\n        nodos_escena_${i}(m)`).join('\n')}
    sino:
        nodos_escena_0(m)
${escenas.map((e, i) => `
func nodos_escena_${i}(m: Logica3D):
    h = 0
    k = 0
${lineasDe(e.nodos).join('\n') || '    pasar'}`).join('\n')}
`);
  for (const [, k] of lista) archivos.set(`${k.modulo}.rau`, k.codigo);
  // Lo que el anfitrión nativo acepta pero todavía no hace (ver src/motor/nativo/anfitrion3d.rau): se avisa.
  for (const [nombre, k] of lista) {
    const usa = new Set();
    // Con `yo.` delante, o sueltos (dentro de la clase, los métodos del nodo se llaman sin `yo.`), menos los que el
    // propio script define.
    const propias = new Set([...k.codigo.matchAll(/^\s*func\s+([\p{L}_][\p{L}\p{N}_]*)/gmu)].map(m => m[1]));
    for (const m of k.codigo.matchAll(new RegExp(`\\.(${SIN_EFECTO_METODOS.join('|')})\\b|(?<![.\\p{L}\\p{N}_])(${[...SIN_EFECTO_METODOS, ...SIN_EFECTO_FUNCIONES].join('|')})\\s*\\(`, 'gu'))) {
      const n = m[1] || m[2];
      if (!propias.has(n)) usa.add(n);
    }
    if (usa.size) avisos.push(`${nombre} usa ${[...usa].map(u => `«${u}»`).join(', ')}, que el juego 100 % Rau todavía no hace: ahí no pasará nada`);
  }
  return { archivos, avisos, nodos: nodos.length, clases: lista.map(([c]) => c) };
}
