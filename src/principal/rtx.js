// Falcon RTX: el visor nativo (falcon-rtx/, trazado de rayos por hardware con DLSS y FSR) como proceso
// hijo del juego. El juego le manda cada fotograma una línea de JSON por la entrada estándar y recibe el
// teclado y el ratón por la salida (protocolo en falcon-rtx/README.md). La página solo puede pedir el
// visor para su propio proyecto: el ejecutable y las rutas los decide este proceso.
const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

function ejecutable(raiz) {
  const nombre = process.platform === 'win32' ? 'falcon-rtx.exe' : 'falcon-rtx';
  // El instalador lo trae en resources/falcon-rtx (workflow de releases); en desarrollo, falcon-rtx/bin o falcon-rtx/dist.
  const candidatos = [process.env.FALCON_RTX_EXE, process.resourcesPath && path.join(process.resourcesPath, 'falcon-rtx', nombre),
    path.join(raiz, 'falcon-rtx', 'bin', nombre), path.join(raiz, 'falcon-rtx', 'dist', nombre)];
  for (const c of candidatos) if (c && fs.existsSync(c)) return c;
  return null;
}

/** `proyectoDe(evento)` devuelve la carpeta del proyecto de la página que llama, o nada si no puede pedirlo. */
function registrarRTX({ ipcMain, raiz, proyectoDe }) {
  const visores = new Map(); // id de webContents → proceso
  const parar = (id) => {
    const p = visores.get(id);
    if (!p) return;
    visores.delete(id);
    try { p.stdin.end('{"salir":true}\n'); } catch {}
    setTimeout(() => { try { p.kill(); } catch {} }, 1500);
  };
  ipcMain.handle('rtx:disponible', (e) => !!proyectoDe(e) && !!ejecutable(raiz));
  ipcMain.handle('rtx:iniciar', (e, op = {}) => {
    const proyecto = proyectoDe(e), exe = ejecutable(raiz);
    if (!proyecto) return { ok: false, motivo: 'No hay ningún proyecto abierto.' };
    if (!exe) return { ok: false, motivo: 'Falcon RTX no está instalado (falta el ejecutable falcon-rtx).' };
    const escena = String(op.escena || ''), abs = path.resolve(proyecto, escena);
    if (!/\.fscn$/i.test(escena) || !abs.startsWith(path.resolve(proyecto) + path.sep) || !fs.existsSync(abs)) return { ok: false, motivo: 'La escena no es un archivo .fscn del proyecto.' };
    const wc = e.sender, id = wc.id;
    parar(id);
    let p;
    // Para pruebas: FALCON_RTX_CAPTURA=archivo.png hace que el visor guarde una imagen a los pocos segundos y salga.
    const extra = process.env.FALCON_RTX_CAPTURA ? ['--captura=' + process.env.FALCON_RTX_CAPTURA] : [];
    // FALCON_RTX_LOG=archivo.txt guarda lo que dice el visor (su registro va por la salida de errores).
    const registro = process.env.FALCON_RTX_LOG ? fs.openSync(process.env.FALCON_RTX_LOG, 'w') : 'ignore';
    try { p = spawn(exe, [proyecto, escena, '--enlace', ...extra], { cwd: path.dirname(exe), stdio: ['pipe', 'pipe', registro] }); }
    catch (err) { return { ok: false, motivo: String(err.message || err) }; }
    visores.set(id, p);
    const avisar = (m) => { if (!wc.isDestroyed()) wc.send('rtx:de', m); };
    let resto = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      resto += d;
      for (let i; (i = resto.indexOf('\n')) >= 0;) {
        const linea = resto.slice(0, i);
        resto = resto.slice(i + 1);
        try { avisar(JSON.parse(linea)); } catch {}
      }
    });
    p.stdin.on('error', () => {});
    p.on('error', () => {});
    // Solo si es el visor en uso: al reabrirlo, la salida del anterior no debe cerrar el nuevo.
    p.on('exit', () => { if (visores.get(id) === p) { visores.delete(id); avisar({ cerrado: true }); } });
    wc.once('destroyed', () => parar(id));
    return { ok: true };
  });
  ipcMain.on('rtx:a', (e, linea) => {
    const p = visores.get(e.sender.id);
    if (p && typeof linea === 'string' && linea.length < 1e6 && !linea.includes('\n')) p.stdin.write(linea + '\n');
  });
  ipcMain.on('rtx:parar', (e) => parar(e.sender.id));
}

module.exports = { registrarRTX, ejecutable };
