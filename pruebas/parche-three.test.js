import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const requerir = createRequire(import.meta.url);
const { parchear, MARCA } = requerir('../herramientas/parchear-three.cjs');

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
