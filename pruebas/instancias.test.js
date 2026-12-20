import test from 'node:test';
import assert from 'node:assert/strict';
import { Escena3D, THREE, aplicarHumedad, materialPropio } from '../src/motor/escena3d.js';
import { Instancias } from '../src/motor/instancias.js';
import { crearAtmosfera, ajustarAtmosfera } from '../src/motor/atmosfera.js';

async function serie(cantidad) {
  const e = new Escena3D({}), mallas = new Map(), piezas = [];
  for (let i = 0; i < cantidad; i++) {
    const padre = await e.crearMalla({ props: { malla: 'cubo', color: '#334455' } });
    padre.position.x = i;
    e.scene.add(padre);
    piezas.push(padre.userData.malla);
    mallas.set(padre.userData.malla, { dinamica: false });
  }
  e.scene.updateMatrixWorld();
  return { scene: e.scene, mallas, piezas };
}

test('las instancias conservan transformaciones, separación por sector y visibilidad', async () => {
  const {scene, mallas, piezas} = await serie(10);
  const i = new Instancias();
  piezas[9].parent.visible = false;
  piezas[8].parent.position.x = 25;
  scene.updateMatrixWorld();
  i.preparar(scene, mallas);
  assert.equal(i.activas.length, 1);
  const lote = i.activas[0], matriz = new THREE.Matrix4();
  assert.equal(lote.count, 8);
  lote.getMatrixAt(6, matriz);
  assert.ok(matriz.equals(piezas[6].matrixWorld));
  assert.equal(piezas[8].visible, true);
  i.restaurar();
  assert.equal(lote.parent, null);
  assert.ok(piezas.every(o => o.visible));
  assert.equal(piezas[9].parent.visible, false);
  let liberado = false;
  lote.addEventListener('dispose', () => { liberado = true; });
  materialPropio(piezas[0]).color.set('#abcdef');
  i.preparar(scene, mallas);
  assert.ok(liberado);
  assert.equal(i.lotes.size, 0);
});

test('excluye recortes, espejos, personajes, escalas negativas y piezas eliminadas', async () => {
  const {scene, mallas, piezas} = await serie(13);
  piezas[0].userData.firmaHuecos = 'corte';
  piezas[1].userData.espejo = {};
  mallas.get(piezas[2]).dinamica = true;
  piezas[3].scale.x = -1;
  piezas[4].parent.removeFromParent();
  scene.updateMatrixWorld();
  const i = new Instancias();
  i.preparar(scene, mallas);
  assert.equal(i.activas[0].count, 8);
  assert.ok(piezas.slice(0,5).every(o => o.visible));
  i.liberar();
  assert.ok(piezas.every(o => o.visible));
});

test('humedad reversible sin modificar los demás materiales ni la metalicidad', async () => {
  const e = new Escena3D({});
  const props = { color:'#6688AA', rugosidad:0.6, metalico:0.2 };
  const seco = await e.materialNodo({ props });
  const mojado = await e.materialNodo({ props:{...props,humedad:1} });
  assert.notEqual(mojado,seco);
  assert.ok(mojado.roughness < seco.roughness && mojado.color.r < seco.color.r);
  assert.equal(mojado.metalness, seco.metalness);
  const copia = mojado.clone();
  aplicarHumedad(copia, props);
  assert.ok(copia.color.equals(seco.color));
  assert.equal(copia.roughness,seco.roughness);
});

test('sin sol solo se activa el reflejo en perspectiva', () => {
  const paso = crearAtmosfera(), cam = new THREE.PerspectiveCamera();
  ajustarAtmosfera(paso, {}, cam, new Map(), { luz_volumetrica:1, sombras_contacto:1 });
  assert.equal(paso.enabled, false);
  ajustarAtmosfera(paso, {}, cam, new Map(), { ssr_suelo:1 });
  assert.equal(paso.enabled, true);
  ajustarAtmosfera(paso, {}, new THREE.OrthographicCamera(), new Map(), { ssr_suelo:1 });
  assert.equal(paso.enabled, false);
  paso.dispose();
});
