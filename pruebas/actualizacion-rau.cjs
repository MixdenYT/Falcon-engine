// Prueba de aceptación desde una instalación del gestor clásico en Windows x64.
// electron pruebas/actualizacion-rau.cjs <carpeta de Falcon anterior> <instalador esperado>
// Usa los módulos instalados con un perfil temporal. Nunca invoca al instalador.
const {app, net} = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const {createHash} = require('node:crypto');
const [instalacion, esperado] = process.argv.slice(2);
const recursos = path.resolve(instalacion, 'resources');
const origen = path.join(recursos, 'app');
const previo = require(path.join(origen, 'package.json'));
const destino = require('../package.json').version;
const salida = fs.mkdtempSync(path.join(path.dirname(path.resolve(esperado)), 'prueba-gestor-'));
const log = (...args) => fs.appendFileSync(path.join(salida, 'estado.log'), args.join(' ') + '\n');
app.setPath('userData', salida);
app.disableHardwareAcceleration();
const sha = f => createHash('sha512').update(fs.readFileSync(f)).digest('hex');
app.whenReady().then(async () => {
  assert.ok(require('semver').lt(previo.version, destino), 'Se necesita una versión anterior instalada');
  assert.equal(previo.name, 'falcon-engine');
  assert.equal(process.arch, 'x64');
  log('Gestor', previo.version, '->', destino);
  const {crearActualizaciones} = require(path.join(origen, 'src/principal/actualizaciones.js'));
  const lib = path.join(origen, 'node_modules/electron-updater/out');
  const {NsisUpdater} = require(path.join(lib, 'main.js'));
  const {ElectronHttpExecutor} = require(path.join(lib, 'electronHttpExecutor.js'));
  const updater = new NsisUpdater(null, {
    isPackaged: true, name: previo.productName, version: previo.version,
    appUpdateConfigPath: path.join(recursos, 'app-update.yml'),
    userDataPath: salida, baseCachePath: salida, whenReady: () => app.whenReady(),
    onQuit: () => assert.fail('No debe programarse la instalación'),
  });
  updater.httpExecutor = new ElectronHttpExecutor(() => {});
  updater.quitAndInstall = () => assert.fail('La prueba no puede instalar');
  updater.logger = {info: () => {}, warn: () => {}, error: e => log('Error', String(e).split('\n')[0].slice(0, 180))};
  const acciones = {};
  let fase = '';
  // El lanzador de prueba usa una copia aislada de Electron con el app-update.yml instalado.
  assert.equal(sha(path.join(process.resourcesPath, 'app-update.yml')), sha(path.join(recursos, 'app-update.yml')));
  const gestor = crearActualizaciones({
    app: {getPath: () => salida, getAppPath: () => origen, getVersion: () => previo.version, isPackaged: true},
    net, updater, entorno: {}, esGestor: () => true,
    ipcMain: {handle: (k, h) => { acciones[k] = h; }},
    publicar: s => {
      if (s.fase !== fase) log(s.fase, s.release?.version || '', s.error || '');
      fase = s.fase;
    },
  });
  assert(gestor.estado().instalable);
  assert.equal(gestor.estado().preferencias.canal, 'estable');
  const estado = await acciones['actualizaciones:comprobar']({}, true);
  assert.equal(estado.fase, 'disponible');
  assert.equal(estado.release.version, destino);
  assert.equal(estado.release.tamano, fs.statSync(esperado).size);
  const final = await acciones['actualizaciones:descargar']({});
  assert.equal(final.fase, 'descargada');
  assert.equal(updater.autoInstallOnAppQuit, false);
  const recibido = updater.downloadedUpdateHelper.file;
  assert(path.resolve(recibido).startsWith(salida + path.sep));
  assert.equal(sha(recibido), sha(esperado));
  log('FALCON-ACTUALIZACION-OK', fs.statSync(recibido).size, 'bytes', 'SHA512 coincide');
  app.exit(0);
}).catch(e => {
  log(String(e.stack || e).slice(0, 650));
  app.exit(1);
});
