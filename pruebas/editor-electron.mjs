// Ejecutar con node pruebas/editor-electron.mjs en una sesión gráfica.
// Usa el modo de captura de Falcon sobre un proyecto temporal desechable.
import { mkdtempSync, writeFileSync, readFileSync, rmSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { spawnSync } from 'node:child_process';
import assert from 'node:assert/strict';
import { datosProyecto, escenaVacia } from '../src/motor/proyecto.js';
import { materialBasico } from '../src/motor/plantillas.js';
import { blueprintVacio } from '../src/motor/blueprints.js';
import { crearNodo } from '../src/motor/tipos.js';

async function probar() {
  const verificar = (condicion, paso) => { if (!condicion) throw Error(paso); };
  const esperar = async selector => {
    for (let i = 0; i < 200; i++) {
      if (document.querySelector(selector)) return;
      await new Promise(resolve => setTimeout(resolve, 50));
    }
    throw Error('No apareció ' + selector + ' ' + document.body.innerText.slice(-220));
  };
  await esperar('.visor-2d canvas');
  document.querySelector('.inferior [data-p="aguila"]').click();
  await esperar('.consola-entrada input');
  const entrada = document.querySelector('.consola-entrada input');
  entrada.value = '6 * 7';
  entrada.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter' }));
  await esperar('.consola-entrada input:enabled');
  const respuesta = document.querySelector('.inferior .registro').innerText;
  verificar(respuesta.includes('42'), respuesta);
  const { est, abrirDocumento } = window.__falconEditor;
  const { anadirNodo, moverNodo, duplicarNodos, eliminarNodos } = await import('falcon://app/src/editor/operaciones.js');
  const { crearInferior } = await import('falcon://app/src/editor/paneles/inferior.js');
  const { Animador3D } = await import('falcon://app/src/motor/animacion3d.js');
  const { Group, AnimationClip, NumberKeyframeTrack } = await import('three');
  const modelo = new Group();
  const clip = new AnimationClip('saltar', 1, [new NumberKeyframeTrack('.position[y]', [0,1], [0,2])]);
  const rig = new Animador3D(modelo, { saltar: clip });
  const cont = document.createElement('div');
  const panel = crearInferior(cont, { inicial: 'animacion', visor3D: { animador: () => rig, redibujar() {} } });
  const cursor = cont.querySelector('.fila-anim input');
  cursor.value = 0.5;
  cursor.dispatchEvent(new Event('input'));
  verificar(modelo.position.y === 1, 'posición intermedia de un clip 3D');
  panel.destruir();
  verificar(modelo.position.y === 0, 'restauración del modelo al cerrar la vista previa');
  rig.destruir();
  document.querySelector('.inferior [data-p="audio"]').click();
  await esperar('.inferior .mezclador');
  const mute = document.querySelector('.inferior .fila-anim [aria-pressed]');
  mute.click();
  verificar(mute.getAttribute('aria-pressed') === 'true', 'silenciar audio');
  const atajo = code => document.body.dispatchEvent(new KeyboardEvent('keydown', { code, ctrlKey: true, bubbles: true }));
  for (const dim of ['2D', '3D']) {
    const doc = await abrirDocumento(dim + '.fscn');
    await esperar('.visor-' + dim.toLowerCase() + ' canvas');
    const raiz = doc.datos.raiz;
    const n = anadirNodo(doc, 'Nodo' + dim, { padre: raiz.id, nombre: 'Torre' });
    duplicarNodos(doc, [n.id]);
    verificar(doc.nodoSel.nombre === 'Torre2', 'duplicar');
    verificar(!moverNodo(doc, n.id, 'inexistente'), 'destino inexistente');
    verificar(moverNodo(doc, doc.nodoSel.id, n.id), 'mover');
    verificar(!moverNodo(doc, n.id, doc.nodoSel.id), 'ciclo');
    eliminarNodos(doc, [n.id]);
    atajo('KeyZ');
    verificar(doc.datos.raiz.hijos[0].hijos.length === 1, 'deshacer');
    atajo('KeyY');
    verificar(!doc.datos.raiz.hijos.length, 'rehacer');
    doc.deshacer();
    await doc.guardar();
    verificar(!doc.sucio && est.modo === dim, 'guardar ' + dim);
  }
  const navegar = key => document.querySelector('.docs [role="tab"][aria-selected="true"]')
    .dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
  navegar('Home');
  await esperar('.visor-2d canvas');
  verificar(est.activo.rel === '2D.fscn', 'primera pestaña');
  navegar('ArrowLeft');
  await esperar('.visor-3d canvas');
  verificar(est.activo.rel === '3D.fscn', 'última pestaña');
  atajo('KeyP');
  await esperar('.paleta-comandos input');
  const campo = document.querySelector('.paleta-comandos input');
  campo.value = 'torre2 nodo';
  campo.dispatchEvent(new Event('input'));
  verificar(document.querySelectorAll('.paleta-comandos .item').length === 1, 'filtro');
  campo.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  await abrirDocumento('prueba.bp');
  await esperar('.grafo .pct');
  const porcentaje = document.querySelector('.grafo .pct');
  const antes = porcentaje.textContent;
  document.querySelector('.grafo [data-z="+"]').click();
  verificar(porcentaje.textContent !== antes, 'zoom de Blueprint');
  await abrirDocumento('prueba.mat');
  await esperar('.disp-material .grafo .nodo-g');
  verificar(document.querySelectorAll('.disp-material .grafo .nodo-g').length > 1, 'grafo de material');
  await abrirDocumento('prueba.rau');
  await esperar('.entrada-dic.receta');
  verificar(est.modo === 'aguila', 'editor de scripts');
  document.querySelector('[data-modo="recursos"]').click();
  await esperar('[data-alcance]');
  verificar(document.querySelector('.rejilla [data-rel]').tabIndex === 0, 'teclado de recursos');
  const { moverRecurso } = await import('falcon://app/src/editor/acciones.js');
  const traslado = moverRecurso('2D.fscn', 'Nivel.fscn');
  await esperar('.dialogo .acciones .principal');
  document.querySelector('.dialogo .acciones .principal').click();
  verificar(await traslado && est.proyecto.datos.escena_principal === 'Nivel.fscn', 'traslado de la escena inicial');
  document.querySelector('[data-revertir]').click();
  await esperar('.dialogo .acciones .principal');
  document.querySelector('.dialogo .acciones .principal').click();
  await esperar('.rejilla [data-rel="2D.fscn"]');
  verificar(est.proyecto.datos.escena_principal === '2D.fscn', 'revertir traslado');
  return 'editor-rau-ok';
}

const electron = process.env.FALCON_ELECTRON || createRequire(import.meta.url)('electron');
const tmp = mkdtempSync(join(tmpdir(), 'falcon-editor-'));
try {
  const guardar = (rel, datos) => writeFileSync(join(tmp, rel), JSON.stringify(datos));
  mkdirSync(join(tmp, 'datos'));
  guardar('datos/falcon-datos.json', { ajustes: { recorridoVisto: true } });
  guardar('proyecto.falcon', { ...datosProyecto('Prueba'), escena_principal: '2D.fscn' });
  for (const dim of ['2D', '3D']) guardar(dim + '.fscn', escenaVacia(dim, crearNodo('Nodo' + dim, 'Escena')));
  guardar('prueba.bp', blueprintVacio('Prueba'));
  guardar('prueba.mat', materialBasico('Prueba'));
  writeFileSync(join(tmp, 'prueba.rau'), 'clase Prueba extiende Nodo:\n    valor = 1\n');
  writeFileSync(join(tmp, 'guion.js'), '(' + probar.toString() + ')()');
  const r = spawnSync(electron, ['.', '--enable-unsafe-swiftshader', '--disable-dev-shm-usage',
    '--datos-prueba=' + join(tmp, 'datos'), '--captura=' + join(tmp, 'editor.png'),
    '--pagina=src/editor/editor.html?proyecto=' + encodeURIComponent(tmp),
    '--guion=' + join(tmp, 'guion.js')], { encoding: 'utf8', timeout: 60000 });
  assert.equal(r.status, 0, String(r.error || '') + r.stdout + r.stderr);
  assert.match(r.stdout, /\[guion\] "editor-rau-ok"/, r.stdout + r.stderr);
  for (const dim of ['2D', '3D']) {
    const escena = JSON.parse(readFileSync(join(tmp, dim + '.fscn'), 'utf8'));
    assert.equal(escena.raiz.hijos[0].hijos[0].nombre, 'Torre2');
  }
  console.log('Editor en Electron: escenas 2D y 3D, árbol, historial, guardado, paleta, grafos, scripts, consola Rau y traslado reversible correctos.');
} finally {
  rmSync(tmp, { recursive: true, force: true, maxRetries: 3 });
}
