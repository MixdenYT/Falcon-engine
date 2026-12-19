import test from 'node:test';
import assert from 'node:assert/strict';
import './dom.js';
import { Documento } from '../src/editor/estado.js';
import { visor } from '../src/editor/editor-rau.js';
import { recursos, trasladarRecurso, inspeccionar } from '../src/editor/referencias.js';
import { evaluarRau } from '../src/editor/consola-rau.js';

function entorno() {
  const ruta = 'día/uno.fscn';
  const datos = { escena_principal: ruta, editor: { abiertas: [ruta] } };
  const doc = new Documento(ruta, 'escena', { raiz: { nombre: 'día/a.png', props: { imagen: 'día/a.png' } } });
  const importacion = { 'día/a.png': { filas: 3 } };
  const disco = new Map([['j.talon', JSON.stringify(datos)], [ruta, doc.instantanea()], ['día/a.png', 'png'],
    ['.falcon/importacion.json', JSON.stringify(importacion)]]);
  const archivos = [{ rel: 'día', carpeta: true }, ...[...disco.keys()].map(rel => ({ rel }))];
  const p = { archivo: 'j.talon', rel: x => x, abs: x => x, datos, importacion,
    leer: async x => disco.get(x), leerJSON: async x => JSON.parse(disco.get(x)),
    escribir: async (x, t) => disco.set(x, t), existe: async x => disco.has(x) };
  const fs = { renombrar(de, a) {
    for (const [k,v] of [...disco]) if (k.startsWith(de + '/')) {
      disco.set(a + k.slice(de.length), v);
      disco.delete(k);
    }
  } };
  const mover = (aceptar = () => true) => trasladarRecurso(p, archivos, [doc], 'día', 'dos', fs, aceptar);
  return { p, disco, doc, mover, fs, archivos };
}

test('Mover una carpeta conserva textos, historial y cambios pendientes separados del disco', async () => {
  const { p, doc, mover } = entorno();
  doc.cambiar(d => { d.raiz.props.x = 2; });
  doc.cambiar(d => { d.raiz.props.x = 3; });
  doc.deshacer();
  await mover(lista => lista.includes('j.talon') && lista.includes(doc.rel));
  assert.equal(doc.rel, 'dos/uno.fscn');
  assert.equal(p.datos.escena_principal, doc.rel);
  assert.deepEqual((await p.leerJSON('j.talon')).editor.abiertas, [doc.rel]);
  assert.equal(p.importacion['dos/a.png'].filas, 3);
  assert.deepEqual((await p.leerJSON(doc.rel)).raiz.props, { imagen: 'dos/a.png' });
  assert.equal(doc.datos.raiz.nombre, 'día/a.png');
  assert.equal(doc.sucio, true);
  assert.equal(doc.datos.raiz.props.x, 2);
  doc.rehacer();
  assert.equal(doc.datos.raiz.props.imagen, 'dos/a.png');
  assert.equal(doc.datos.raiz.props.x, 3);
  doc.deshacer();
  doc.deshacer();
  assert.equal(doc.datos.raiz.props.imagen, 'dos/a.png');
  assert.equal(doc.datos.raiz.props.x, undefined);
});

test('Cancelar y fallar durante el traslado conservan el proyecto original', async () => {
  const { disco, mover, fs, doc } = entorno();
  const antes = new Map(disco);
  assert.equal(await mover(() => false), false);
  assert.deepEqual(disco, antes);
  fs.renombrar = () => { throw Error('ocupado'); };
  await assert.rejects(mover(), /ocupado/);
  assert.deepEqual(disco, antes);
  assert.equal(doc.rel, 'día/uno.fscn');
});

test('La inspección comunica errores de lectura y evita reemplazar ediciones externas', async () => {
  const { p, disco, mover, archivos } = entorno();
  await assert.rejects(mover(() => { disco.set('día/uno.fscn', '{'); return true; }), /modificó/);
  const fallos = await inspeccionar(p, archivos, []);
  assert.ok(fallos.some(f => f.escena === 'día/uno.fscn' && f.error));
  await assert.rejects(mover(), /JSON/);
});

test('Rau limita rutas, búsqueda por carpeta y calcula mipmaps no cuadrados', () => {
  for (const r of ['../b','a//b','a/.FALCON/b','generado/a.rau','/a','C:/a']) assert.ok(!recursos.ruta_valida(r));
  assert.ok(recursos.buscar('a/b/C.png','a','c.png',true));
  assert.ok(!recursos.buscar('aa/C.png','a','c.png',true));
  assert.equal(recursos.memoria(4,2,true), 44);
});

test('Rau traza el salto discreto y delimita pinceles en coordenadas negativas', () => {
  const t = visor.vuelo(420,1200);
  assert.ok(Math.abs(visor.salto_y(420,1200,t)) < 1e-6);
  assert.equal(visor.vuelo(420,0), 0);
  assert.equal(visor.salto_y(420,1200,1/60), -400/60);
  visor.pincel(-1,-1,1,true);
  assert.equal(visor.texto().split(';').filter(Boolean).length, 5);
  visor.pincel(-1,-1,1,false);
  assert.equal(visor.texto().split(';').filter(Boolean).length, 9);
});

test('Consola Rau compila, imprime, limita la salida y comunica errores', async () => {
  assert.equal(await evaluarRau('6 * 7'), '42');
  assert.equal(await evaluarRau('imprimir("día")'), 'día');
  await assert.rejects(evaluarRau('si :'));
  await assert.rejects(evaluarRau('imprimir("' + 'a'.repeat(16500) + '")'), /límite/);
});

test('El nivel de detalle reduce una esfera sin dejar bordes abiertos ni alterar la original', async () => {
  const { IcosahedronGeometry } = await import('three');
  const { mergeVertices } = await import('three/addons/utils/BufferGeometryUtils.js');
  const { vistaLod } = await import('../src/editor/lod.js');
  const original = mergeVertices(new IcosahedronGeometry(1, 6).deleteAttribute('uv').deleteAttribute('normal'));
  const cantidad = original.index.count;
  original.addGroup(0, cantidad, 2);
  const g = await vistaLod(original, 2);
  assert.equal(original.index.count, cantidad);
  assert.ok(g.index.count < cantidad && g.index.count > 0);
  assert.equal(g.groups[0].materialIndex, 2);
  assert.equal(g.groups[0].count, g.index.count);
  const aristas = new Map();
  for (let i = 0; i < g.index.count; i++) {
    const a = g.index.array[i], b = g.index.array[i % 3 === 2 ? i - 2 : i + 1];
    const k = [a,b].sort().join(',');
    aristas.set(k, (aristas.get(k) || 0) + 1);
  }
  assert.ok([...aristas.values()].every(n => n === 2));
  assert.equal(visor.diferencia_ms(30,60), 1000/60);
});

test('El reloj Rau conserva el exceso al repetir un clip y el mezclador separa canales', async () => {
  const { instanciaEditor } = await import('../src/editor/editor-rau.js');
  const m = instanciaEditor('Multimedia');
  assert.equal(m.avanzar(4.5, 2, 5, 1), 2.5);
  assert.equal(m.avanzar(2, 2, 5, -0.5), 4.5);
  assert.equal(m.avanzar(2, 2, 2, 1), 2);
  assert.equal(m.cuadro(9.5, 4), 3);
  assert.equal(m.cuadro(-1, 4), 0);
  assert.ok(m.musica('Música/fondo.wav'));
  assert.ok(!m.musica('sonidos/golpe.wav'));
  assert.equal(m.volumen(0.5, 0.8, false), 0.4);
  assert.equal(m.volumen(0.5, 0.8, true), 0);
  assert.equal(m.volumen(2, 1, false), 1);
});

test('El traslado sigue manifiestos de animación 3D y deja intactos otros JSON', async () => {
  const { p, disco, mover, archivos, doc } = entorno();
  doc.datos.raiz.props.animaciones_3d = 'día/rig.json';
  disco.set(doc.rel, doc.instantanea());
  const texto = JSON.stringify({ clips: { correr: 'día/correr.glb' } });
  for (const rel of ['día/rig.json', 'ajeno.json']) {
    disco.set(rel, texto);
    archivos.push({ rel });
  }
  const problemas = await inspeccionar(p, archivos, []);
  assert.ok(problemas.some(f => f.ruta === 'día/correr.glb'));
  await mover();
  assert.equal((await p.leerJSON('dos/rig.json')).clips.correr, 'dos/correr.glb');
  assert.equal(doc.datos.raiz.props.animaciones_3d, 'dos/rig.json');
  assert.equal(disco.get('ajeno.json'), texto);
});
