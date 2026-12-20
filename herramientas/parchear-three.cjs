// Parche mínimo de three.js (se aplica en postinstall; idempotente).
//
// WebGLRenderer.compile() recoge las luces de la escena pero no las rejillas de sondas (LightProbeGrid), que render()
// sí recoge. Por eso las variantes de shader que prepara compile/compileAsync no llevan la marca de rejilla y, en las
// escenas con GI, no sirven: los materiales se compilaban igualmente en el primer fotograma, con la imagen congelada
// (670–900 ms en una RTX 4070; docs/GRAPHICS_BASELINE.md, F2-05). El parche hace que compile recoja las rejillas igual
// que render y deja `renderer.compilaRejillas = true` para que Lumbre sepa que puede precompilar esas escenas.
//
// Si three.js cambia y el texto no aparece tal cual, avisa y no toca nada: el motor sigue funcionando, solo sin esta
// precompilación.
const fs = require('node:fs');
const path = require('node:path');

const archivo = path.resolve(__dirname, '../node_modules/three/build/three.module.js');
const MARCA = '/* falcon: compile recoge rejillas */';
const LUZ = 'if ( object.isLight && object.layers.test( camera.layers ) ) {';
const REJILLA = `if ( object.isLightProbeGrid && object.layers.test( camera.layers ) ) { ${MARCA} currentRenderState.pushLightProbeGrid( object ); } else `;
const COMPILE = 'this.compile = function ( scene, camera, targetScene = null ) {';
const BANDERA = `this.compilaRejillas = true; ${MARCA}\n\t\t`;

function parchear(texto) {
  if (texto.includes(MARCA)) return { texto, estado: 'ya aplicado' };
  const inicio = texto.indexOf(COMPILE);
  // Solo dentro de compile(): las dos recogidas de luces (targetScene y scene) están antes del bucle de materiales.
  const fin = inicio < 0 ? -1 : texto.indexOf('const materials = new Set();', inicio);
  if (inicio < 0 || fin < 0) return { texto, estado: 'no encontrado' };
  const cuerpo = texto.slice(inicio, fin);
  if (cuerpo.split(LUZ).length - 1 !== 2) return { texto, estado: 'no encontrado' };
  const nuevo = BANDERA + cuerpo.split(LUZ).join(REJILLA + LUZ);
  return { texto: texto.slice(0, inicio) + nuevo + texto.slice(fin), estado: 'aplicado' };
}

// Exponer los mismos materiales que usa bake(), sin capturar ni alterar el atlas.
function parchearSondas(texto) {
  const marca = 'LightProbeGridWebGL.materialesSondasFalcon';
  const fin = 'export { LightProbeGridWebGL };';
  if (texto.includes(marca)) return { texto, estado: 'ya aplicado' };
  if (![fin, 'function _ensureGPUResources( cubemapSize )', 'function _ensureRepackResources()',
    'let _shMaterial = null;', 'let _repackMaterials = null;'].every(s => texto.includes(s))) {
    return { texto, estado: 'no encontrado' };
  }
  const codigo = `${marca} = function ( cubemapSize ) {
  _ensureGPUResources( cubemapSize );
  _ensureRepackResources();
  return [ _shMaterial, ..._repackMaterials ];
};
`;
  return { texto: texto.replace(fin, codigo + fin), estado: 'aplicado' };
}

if (require.main === module) {
  if (!fs.existsSync(archivo)) { console.warn('parchear-three: no está three.js instalado; nada que hacer.'); process.exit(0); }
  const { texto, estado } = parchear(fs.readFileSync(archivo, 'utf8'));
  if (estado === 'aplicado') fs.writeFileSync(archivo, texto);
  if (estado === 'no encontrado') console.warn('parchear-three: AVISO, three.js ha cambiado y el parche no encaja; la precompilación de escenas con GI queda desactivada.');
  else console.log(`parchear-three: ${estado}.`);
  const sondas = path.resolve(__dirname, '../node_modules/three/examples/jsm/lighting/LightProbeGridWebGL.js');
  if (!fs.existsSync(sondas)) return;
  const cambio = parchearSondas(fs.readFileSync(sondas, 'utf8'));
  if (cambio.estado === 'aplicado') fs.writeFileSync(sondas, cambio.texto);
  console.log('parchear-three: sondas:', cambio.estado);
}

module.exports = { parchear, parchearSondas, MARCA };
