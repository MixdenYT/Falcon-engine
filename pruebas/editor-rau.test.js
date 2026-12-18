import test from 'node:test';
import assert from 'node:assert/strict';
import './dom.js';
import { Documento, est, tipoDocumento } from '../src/editor/estado.js';
import { documentos, instanciaEditor, visor } from '../src/editor/editor-rau.js';
import { restarCajas } from '../src/motor/huecos.js';
import { Box3, Vector3 } from 'three';

test('Rau identifica documentos, modos y vistas del editor', () => {
  for (const [ext, tipo, modo, vista] of [
    ['FSCN', 'escena', '2D', 'escena2D'], ['mat', 'material', '3D', 'material'],
    ['malla', 'malla', '3D', 'malla'], ['bp', 'blueprint', 'blueprints', 'blueprints'],
    ...['ara', 'agl', 'rau'].map(ext => [ext, 'script', 'aguila', 'aguila']),
  ]) {
    assert.equal(tipoDocumento('mis archivos/día.' + ext), tipo);
    documentos.modo(tipo, '2D');
    assert.equal(documentos.texto(), modo);
    documentos.disposicion(false, modo, tipo, '2D');
    assert.equal(documentos.texto(), vista);
  }
  assert.equal(tipoDocumento('foto.png'), null);
  documentos.disposicion(true, '3D', 'escena', '3D');
  assert.equal(documentos.texto(), 'sencillo');
  documentos.disposicion(true, 'recursos', 'escena', '3D');
  assert.equal(documentos.texto(), 'recursos');
  assert.ok(new Documento('generado/n.rau', 'script', '').soloLectura);
});

test('historial Rau conserva 150 versiones por pestaña, rehace Unicode y descarta la rama anterior', () => {
  const d = new Documento('uno.rau', 'script', 'inicio');
  const otro = new Documento('dos.rau', 'script', 'independiente');
  for (let i = 1; i <= 160; i++) d.cambiar(() => { d.datos = '🦅ñ' + i; });
  assert.equal(d.historial.anteriores(), 150);
  for (let i = 0; i < 150; i++) assert.ok(d.deshacer());
  assert.equal(d.datos, '🦅ñ10');
  assert.equal(d.deshacer(), false);
  assert.ok(d.rehacer());
  assert.equal(d.datos, '🦅ñ11');
  d.cambiar(() => { d.datos = 'otra rama'; });
  assert.equal(d.rehacer(), false);
  assert.equal(otro.deshacer(), false);
  const h = instanciaEditor('Historial');
  assert.ok(h.iniciar('mover', 100));
  assert.equal(h.iniciar('mover', 999), false);
  assert.ok(h.iniciar('mover', 1899));
  assert.ok(h.iniciar('girar', 1900));
});

test('una escritura pendiente no oculta ediciones posteriores ni fusiona cambios a través del guardado', async t => {
  const proyecto = est.proyecto;
  t.after(() => { est.proyecto = proyecto; });
  let terminar;
  est.proyecto = { escribir: () => new Promise(resolve => { terminar = resolve; }) };
  const doc = new Documento('uno.rau', 'script', 'A');
  const cambiar = texto => doc.cambiar(() => { doc.datos = texto; }, { fusionar: 'arrastre' });
  cambiar('B');
  const escritura = doc.guardar();
  cambiar('C');
  terminar();
  await escritura;
  assert.equal(doc.sucio, true);
  assert.ok(doc.deshacer());
  assert.equal(doc.datos, 'B');
});

test('atajos, búsqueda y nombres únicos de nodos en Rau', () => {
  const k = instanciaEditor('Atajos');
  const tecla = (texto, mayus, codigo = 'KeyZ') => {
    k.resolver('', codigo, true, mayus, texto, true, 'escena', true, false);
    return k.texto();
  };
  assert.equal(tecla(true, false), '');
  assert.equal(tecla(false, true), 'rehacer');
  assert.equal(tecla(true, true, 'KeyS'), 'guardar_todo');
  assert.equal(tecla(false, false, 'Digit4'), 'aguila');
  const b = instanciaEditor('Busqueda');
  b.iniciar('nodo ÁRBOL', false);
  assert.ok(b.incluir('Árbol 7 Nodo'));
  assert.ok(!b.incluir('árbol'));
  assert.ok(!b.archivo('generado/a.rau', true));
  assert.ok(b.archivo('a.ARA', true));
  b.iniciar('a b', true);
  assert.ok(!b.incluir('b a'));
  for (let i = 0; i < 60; i++) assert.ok(b.incluir('A B'));
  assert.ok(!b.incluir('a b'));
  documentos.iniciar_nombres();
  for (const n of ['Árbol', 'Árbol2', 'Árbol3']) documentos.ocupado(n);
  documentos.nombre_unico('Árbol2');
  assert.equal(documentos.texto(), 'Árbol4');
  assert.equal(documentos.insertar_en(0, true, 4, 4), 3);
});

test('geometría Rau de visores 2D, 3D y malla', () => {
  for (const zoom of [0.05, 0.6, 1, 16]) {
    const p = visor.pantalla(-200, 980, 721, zoom);
    assert.ok(Math.abs(visor.mundo(p, 980, 721, zoom) + 200) < 1e-8);
  }
  assert.equal(visor.limitar(800, 200, 1, 0, 100), 50);
  assert.equal(visor.encajar(-48, 32), -32);
  assert.equal(visor.giro(0, 1, 0, 0, 1, true), 90);
  assert.equal(visor.escala(1, -110), 0.05);
  assert.equal(visor.transformar3(Math.PI / 2, false, true), 90);
  assert.equal(visor.transformar3(1.26, true, false), 1.5);
  assert.equal(visor.mirar(0, -900, true), 1.55);
  assert.equal(visor.orbita_eje(2, 0, 0, 2), 2);
  assert.equal(visor.capsula('cubo', 1, 2, 1), true);
});

test('recorte Rau conserva el volumen con huecos superpuestos y no modifica las cajas de entrada', () => {
  const caja = (x, x1) => new Box3(new Vector3(x, 0, 0), new Vector3(x1, 2, 2));
  const muro = caja(0, 10);
  const partes = restarCajas(muro, [caja(1, 5), caja(4, 7), caja(7, 8)]);
  assert.deepEqual(partes, [caja(0, 1), caja(8, 10)]);
  assert.deepEqual(muro, caja(0, 10));
  assert.deepEqual(restarCajas(muro, [muro]), []);
});
