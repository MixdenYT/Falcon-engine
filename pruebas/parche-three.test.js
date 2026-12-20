import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const requerir = createRequire(import.meta.url);
const { parchear, parchearSondas, MARCA } = requerir('../herramientas/parchear-three.cjs');

test('el parche de sondas se aplica una sola vez y omite versiones desconocidas', () => {
  const fuente = readFileSync(requerir.resolve('three/addons/lighting/LightProbeGridWebGL.js'), 'utf8');
  const original = fuente.replace(/LightProbeGridWebGL\.materialesSondasFalcon = function[\s\S]*?\n};\n/, '');
  const una = parchearSondas(original);
  assert.equal(una.estado, 'aplicado');
  assert.deepEqual(parchearSondas(una.texto), { texto: una.texto, estado: 'ya aplicado' });
  const incompatible = original.replace('function _ensureRepackResources()', 'function otra()');
  assert.deepEqual(parchearSondas(incompatible), { texto: incompatible, estado: 'no encontrado' });
});

test('las sondas reutilizan la proyección y las siete capas del atlas', async () => {
  const { LightProbeGridWebGL: Grid } = await import('three/addons/lighting/LightProbeGridWebGL.js');
  const materiales = Grid.materialesSondasFalcon(8);
  assert.equal(materiales[0].defines.CUBEMAP_SIZE, 8);
  assert.deepEqual(materiales.slice(1).map(m => m.defines.TEXTURE_INDEX), [0,1,2,3,4,5,6]);
  Grid.materialesSondasFalcon(8).forEach((m, i) => assert.equal(m, materiales[i]));
  assert.equal(Grid.materialesSondasFalcon(16)[0].defines.CUBEMAP_SIZE, 16);
});

// Trozo con la forma de WebGLRenderer.compile de three.js 0.186.
const COMPILE = `
		this.compile = function ( scene, camera, targetScene = null ) {
			targetScene.traverseVisible( function ( object ) {
				if ( object.isLight && object.layers.test( camera.layers ) ) {
					currentRenderState.pushLight( object );
				}
			} );
			if ( scene !== targetScene ) {
				scene.traverseVisible( function ( object ) {
					if ( object.isLight && object.layers.test( camera.layers ) ) {
						currentRenderState.pushLight( object );
					}
				} );
			}
			const materials = new Set();
		};
		function projectObject() {
			if ( object.isLight && object.layers.test( camera.layers ) ) {}
		}`;

test('el parche de three.js recoge las rejillas de sondas en las dos pasadas de compile y nada más', () => {
  const { texto, estado } = parchear(COMPILE);
  assert.equal(estado, 'aplicado');
  assert.equal(texto.split('currentRenderState.pushLightProbeGrid( object )').length - 1, 2);
  assert.match(texto, /this\.compilaRejillas = true;/);
  // Fuera de compile (projectObject) no se toca.
  assert.match(texto.slice(texto.indexOf('function projectObject')), /\{\s*if \( object\.isLight && object\.layers/);
});

test('el parche de three.js es idempotente y no toca un texto que no reconoce', () => {
  const una = parchear(COMPILE).texto;
  assert.deepEqual(parchear(una), { texto: una, estado: 'ya aplicado' });
  assert.equal(parchear('const x = 1;').estado, 'no encontrado');
  assert.equal(parchear(COMPILE.replace('const materials = new Set();', '')).estado, 'no encontrado');
});

test('el parche encaja con la versión de three.js instalada', () => {
  // Si three.js cambia y deja de encajar, esta prueba avisa: la precompilación de escenas con GI se desactivaría.
  const texto = readFileSync(requerir.resolve('three').replace(/three\.cjs$/, 'three.module.js'), 'utf8');
  assert.notEqual(parchear(texto).estado, 'no encontrado');
  assert.ok(MARCA.length > 0);
});
