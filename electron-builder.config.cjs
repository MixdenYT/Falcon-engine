// Standard updater artifacts; portable build:* scripts remain available.
const { repositorio } = require('./src/principal/actualizaciones');
const destino = repositorio(process.env.FALCON_RELEASE_REPOSITORY || require('./package.json').falconUpdates.repository);
// Windows usa latest.yml sin sufijo de arquitectura (electron-updater): ARM64 va en
// su propio canal latest-arm64.yml para no pisar el de x86_64, que es el que leen las 1.3.0.
const winArm64 = process.argv.includes('--arm64');
module.exports = {
  appId: 'com.falcon.engine', productName: 'Falcon Engine', asar: false,
  directories: { output: 'dist-actualizaciones' },
  files: ['src/**/*', 'recursos/**/*', '!recursos/cqb/fragmentos/**/*', 'package.json', 'LICENSE', 'THIRD_PARTY_NOTICES.md'],
  // electron-builder descarta carpetas «examples» de dependencias. Three.js usa
  // examples/jsm como biblioteca de ejecución (loaders, controles y posproceso).
  extraResources: [{ from: 'node_modules/three/examples/jsm', to: 'app/node_modules/three/examples/jsm', filter: ['**/*'] },
    // Falcon RTX, si el workflow lo ha compilado para esta plataforma (falcon-rtx/dist).
    ...(require('node:fs').existsSync('falcon-rtx/dist') ? [{ from: 'falcon-rtx/dist', to: 'falcon-rtx', filter: ['**/*'] }] : [])],
  afterPack: require('./herramientas/verificar-paquete.cjs'),
  extraFiles: [{ from: 'LICENSE', to: 'FALCON-LICENSE.txt' }, { from: 'THIRD_PARTY_NOTICES.md', to: 'FALCON-THIRD-PARTY-NOTICES.md' }],
  artifactName: 'Falcon-Engine-${version}-${os}-${arch}.${ext}',
  publish: [{ provider: 'github', ...destino, releaseType: 'release' }],
  win: {
    target: [{ target: 'nsis', arch: ['x64'] }], icon: 'recursos/icono.ico', verifyUpdateCodeSignature: true,
    artifactName: `Falcon-Engine-\${version}-windows-${winArm64 ? 'arm64' : 'x86_64'}.\${ext}`,
    publish: [{ provider: 'github', ...destino, releaseType: 'release', ...(winArm64 ? { channel: 'latest-arm64' } : {}) }],
  },
  nsis: {
    include: 'herramientas/comprobar-falcon.nsh',
    guid: '16a11410-a03d-5ad0-9101-ce1ae7aa5cb7',
    oneClick: false, allowToChangeInstallationDirectory: true, perMachine: false, deleteAppDataOnUninstall: false },
  linux: { target: ['AppImage'], icon: 'recursos/icono.png', category: 'Development', executableName: 'falcon-engine' },
};
