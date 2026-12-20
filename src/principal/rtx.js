// Falcon RTX en el juego: el trazado de rayos escrito en Rau (examples/native-rtx/rayos.rau, compilado a
// recursos/rau-rtx/falcon-rayos.exe) como proceso hijo sin ventana. El juego le manda en cada fotograma lo que ha
// cambiado (una orden por línea por la entrada estándar) y una «f»; el trazador deja la imagen en un archivo temporal
// y avisa con «ARCHIVO n ancho alto bytes». Este proceso la lee y se la pasa a la página, que la pinta en su lienzo,
// debajo de la interfaz: sin ventanas nuevas. Protocolo: examples/native-rtx/README.md, «Enlace con el juego».
// Ese camino copia la imagen entera varias veces entre procesos (a 2560×1440, 14,7 MB por fotograma: unos 25 por
// segundo). Si se puede, la imagen no sale de la gráfica: el trazador la deja en texturas compartidas («COMPARTIDA»),
// este proceso las abre (sharedTexture de Electron) y se las da a la página una sola vez, y de cada fotograma solo viaja
// en cuál está («TEXTURA n ancho alto índice»). El archivo queda de respaldo.
// La página solo puede pedir el trazador para su propio proyecto: el ejecutable y las rutas los decide este proceso.
const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');
const { spawn } = require('node:child_process');

/** El trazador de Rau, o null (de momento solo hay para Windows x64). */
function ejecutable(raiz) {
  if (process.platform !== 'win32' || process.arch !== 'x64') return null;
  const candidatos = [process.env.FALCON_RAU_RTX, path.join(raiz, 'recursos', 'rau-rtx', 'falcon-rayos.exe')];
  for (const c of candidatos) if (c && fs.existsSync(c)) return c;
  return null;
}

/**
 * Con DLSS instalado en el proyecto (complementos/dlss/nvngx_dlss.dll, Ajustes del proyecto › Complementos): NGX solo
 * busca la DLL en la carpeta del programa, así que el trazador se lanza desde una carpeta de los datos del editor con
 * los dos (se copian solo si han cambiado). Si no se puede (el de antes sigue abierto), se usa el normal y DLSS no está.
 */
function conDlss(exe, proyecto, datos) {
  const dll = path.join(proyecto, 'complementos', 'dlss', 'nvngx_dlss.dll');
  if (!datos || !fs.existsSync(dll)) return exe;
  const dir = path.join(datos, 'rau-rtx-dlss');
  const copiar = (de, a) => {
    const s = fs.statSync(de);
    let d = null;
    try { d = fs.statSync(a); } catch {}
    if (!d || d.size !== s.size || d.mtimeMs < s.mtimeMs) fs.copyFileSync(de, a);
  };
  try {
    fs.mkdirSync(dir, { recursive: true });
    copiar(dll, path.join(dir, 'nvngx_dlss.dll'));
    copiar(exe, path.join(dir, 'falcon-rayos.exe'));
    return path.join(dir, 'falcon-rayos.exe');
  } catch { return exe; }
}

/**
 * Las texturas compartidas del trazador (los manejadores que ha dejado en este proceso), abiertas y dadas a la página.
 * Si algo falla se dice y el trazador sigue con el archivo: solo cambia a las texturas cuando la página se lo pide.
 */
async function compartir(t, wc, serie, ancho, alto, manejadores, avisar) {
  try {
    const { sharedTexture } = require('electron');
    if (!sharedTexture?.importSharedTexture) return;
    for (let k = 0; k < manejadores.length; k++) {
      if (wc.isDestroyed() || t.serie !== serie) return;
      const ntHandle = Buffer.alloc(8);
      ntHandle.writeBigUInt64LE(BigInt(manejadores[k]));
      // La imagen ya lleva su curva de color (sRGB), como la del archivo.
      const importada = sharedTexture.importSharedTexture({ textureInfo: {
        pixelFormat: 'bgra', codedSize: { width: ancho, height: alto }, visibleRect: { x: 0, y: 0, width: ancho, height: alto },
        colorSpace: { primaries: 'bt709', transfer: 'srgb', matrix: 'rgb', range: 'full' }, handle: { ntHandle },
      } });
      t.compartidas.push(importada);
      await sharedTexture.sendSharedTexture({ frame: wc.mainFrame, importedSharedTexture: importada }, { serie, indice: k, total: manejadores.length, ancho, alto });
    }
  } catch (err) { avisar({ registro: 'compartida: no (' + String(err?.message || err) + ')' }); }
}

/** `proyectoDe(evento)` devuelve la carpeta del proyecto de la página que llama, o nada si no puede pedirlo. */
function registrarRTX({ ipcMain, raiz, proyectoDe, datos }) {
  const trazadores = new Map(); // id de webContents → { p, archivo, fd }
  let series = 0;               // cada arranque del trazador tiene la suya: lo de uno anterior no se confunde
  const soltar = (t) => { for (const c of t.compartidas.splice(0)) try { c.release(); } catch {} };
  const parar = (id) => {
    const t = trazadores.get(id);
    if (!t) return;
    trazadores.delete(id);
    try { t.p.stdin.end('q\n'); } catch {}
    soltar(t);
    setTimeout(() => {
      try { t.p.kill(); } catch {}
      try { if (t.fd >= 0) fs.closeSync(t.fd); } catch {}
      try { if (t.huesos >= 0) fs.closeSync(t.huesos); } catch {}
      for (const r of [t.archivo, ...t.mallas]) fs.rm(r, { force: true }, () => {});
    }, 1500);
  };
  ipcMain.handle('rtx:disponible', (e) => !!proyectoDe(e) && !!ejecutable(raiz));
  ipcMain.handle('rtx:iniciar', (e, op = {}) => {
    const proyecto = proyectoDe(e), exe = ejecutable(raiz);
    if (!proyecto) return { ok: false, motivo: 'No hay ningún proyecto abierto.' };
    if (!exe) return { ok: false, sinTrazador: true, motivo: 'El trazado de rayos en Rau, de momento, solo está para Windows x64.' };
    const escena = String(op.escena || ''), abs = path.resolve(proyecto, escena);
    if (!/\.fscn$/i.test(escena) || !abs.startsWith(path.resolve(proyecto) + path.sep) || !fs.existsSync(abs)) return { ok: false, motivo: 'La escena no es un archivo .fscn del proyecto.' };
    // El tamaño de la imagen: el del lienzo del juego, dentro de lo que admite el trazador.
    const ancho = Math.min(7680, Math.max(320, Math.round(Number(op.ancho) || 1280)));
    const alto = Math.min(4320, Math.max(180, Math.round(Number(op.alto) || 720)));
    const wc = e.sender, id = wc.id;
    parar(id);
    const archivo = path.join(os.tmpdir(), `falcon-rtx-${process.pid}-${id}-${Date.now()}.bin`);
    let p;
    const lanzar = conDlss(exe, proyecto, datos);
    // Para depurar: FALCON_RTX_DEPURAR=1 escribe en la consola del proceso principal qué se lanza y lo que dice.
    const depurar = process.env.FALCON_RTX_DEPURAR ? (t) => console.log('[rtx]', t) : null;
    depurar?.(lanzar);
    // `compartir`: la página sabe pintar texturas compartidas; el trazador las crea para este proceso (su número).
    const opciones = [proyecto, escena, '--enlace', `--tamano=${ancho}x${alto}`, '--fotogramas=' + archivo];
    if (op.compartir === true) opciones.push('--compartir=' + process.pid);
    try { p = spawn(lanzar, opciones, { cwd: path.dirname(lanzar), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); }
    catch (err) { return { ok: false, motivo: String(err.message || err) }; }
    const t = { p, archivo, fd: -1, mallas: [], huesos: -1, compartidas: [], serie: ++series };
    // Los huesos de las mallas dinámicas van en binario por un archivo (orden «H»): el trazador los lee tal cual.
    try { t.huesos = fs.openSync(archivo + '.huesos', 'w+'); t.mallas.push(archivo + '.huesos'); p.stdin.write(`H ${archivo}.huesos\n`); } catch {}
    trazadores.set(id, t);
    const avisar = (m) => { if (!wc.isDestroyed()) wc.send('rtx:de', m); };
    let resto = '', registro = '';
    p.stdout.setEncoding('utf8');
    p.stdout.on('data', (d) => {
      resto += d;
      for (let i; (i = resto.indexOf('\n')) >= 0;) {
        const linea = resto.slice(0, i).trim();
        resto = resto.slice(i + 1);
        // «ARCHIVO n ancho alto bytes desde»: el fotograma está en el archivo a partir de `desde` (hay dos huecos alternos).
        const f = /^ARCHIVO (\d+) (\d+) (\d+) (\d+)(?: (\d+))?$/.exec(linea);
        if (f && trazadores.get(id) === t) {
          const [, n, w, h, bytes, desde] = f.map(Number);
          try {
            if (t.fd < 0) t.fd = fs.openSync(archivo, 'r');
            const datos = Buffer.allocUnsafe(bytes);
            fs.readSync(t.fd, datos, 0, bytes, desde || 0);
            if (!wc.isDestroyed()) wc.send('rtx:fotograma', { n, ancho: w, alto: h, datos });
          } catch (err) { avisar({ registro: 'No se pudo leer el fotograma: ' + err.message }); }
          continue;
        }
        // «TEXTURA n ancho alto índice»: el fotograma está en esa textura compartida; a la página solo se le dice cuál.
        const x = /^TEXTURA (\d+) (\d+) (\d+) (\d+)$/.exec(linea);
        if (x) {
          if (trazadores.get(id) === t && !wc.isDestroyed()) wc.send('rtx:textura', { serie: t.serie, n: +x[1], ancho: +x[2], alto: +x[3], indice: +x[4] });
          continue;
        }
        const c = /^COMPARTIDA (\d+) (\d+)((?: \d+){1,8})$/.exec(linea);
        if (c) {
          if (trazadores.get(id) === t) void compartir(t, wc, t.serie, +c[1], +c[2], c[3].trim().split(' ').map(Number), avisar);
          continue;
        }
        const l = /^LISTO (\d+) (\d+)$/.exec(linea);
        if (l) { avisar({ listo: true, ancho: +l[1], alto: +l[2] }); continue; }
        if (linea) { depurar?.(linea); registro = (registro + linea + '\n').slice(-4000); avisar({ registro: linea }); }
      }
    });
    p.stderr.setEncoding('utf8');
    p.stderr.on('data', (d) => { registro = (registro + d).slice(-4000); });
    p.stdin.on('error', () => {});
    p.on('error', (err) => avisar({ registro: 'No se pudo abrir el trazador: ' + err.message }));
    // Solo si es el trazador en uso: al reabrirlo, la salida del anterior no debe cerrar el nuevo.
    p.on('exit', (codigo) => {
      if (trazadores.get(id) !== t) return;
      trazadores.delete(id);
      soltar(t);
      try { if (t.fd >= 0) fs.closeSync(t.fd); } catch {}
      try { if (t.huesos >= 0) fs.closeSync(t.huesos); } catch {}
      t.huesos = -1;
      for (const r of [archivo, ...t.mallas]) fs.rm(r, { force: true }, () => {});
      avisar({ cerrado: true, codigo, registro: registro.trim().split('\n').slice(-4).join(' · ') });
    });
    wc.once('destroyed', () => parar(id));
    return { ok: true, ancho, alto };
  });
  // Varias órdenes de una vez, una por línea. Solo llegan al trazador de esa misma página.
  ipcMain.on('rtx:a', (e, texto) => {
    const t = trazadores.get(e.sender.id);
    if (t && typeof texto === 'string' && texto.length < 1e6) t.p.stdin.write(texto.endsWith('\n') ? texto : texto + '\n');
  });
  // Una malla dinámica (un personaje con huesos, un modelo con su textura; src/motor/rtx.js, archivoMalla): va a un
  // archivo temporal y el trazador la lee con la orden «M». Solo al trazador de esa misma página.
  ipcMain.handle('rtx:malla', (e, clave, datos) => {
    const t = trazadores.get(e.sender.id);
    const bytes = datos instanceof ArrayBuffer ? Buffer.from(datos) : ArrayBuffer.isView(datos) ? Buffer.from(datos.buffer, datos.byteOffset, datos.byteLength) : null;
    if (!t || !/^g\d+$/.test(String(clave)) || !bytes || bytes.length < 64 || bytes.length > 96 * 1024 * 1024) return false;
    const ruta = `${t.archivo}.${clave}.malla`;
    try { fs.writeFileSync(ruta, bytes); } catch { return false; }
    t.mallas.push(ruta);
    t.p.stdin.write(`M ${clave} ${ruta}\n`);
    return true;
  });
  // Los huesos de un fotograma (números de 32 bits), al archivo de huesos a partir de `desde` (cuatro huecos de 1 MiB
  // que se alternan: hay hasta dos fotogramas en camino). Las órdenes «h» que los nombran llegan después por rtx:a.
  ipcMain.on('rtx:huesos', (e, desde, datos) => {
    const t = trazadores.get(e.sender.id);
    if (!t || t.huesos < 0 || !ArrayBuffer.isView(datos) || !Number.isInteger(desde) || desde < 0 || desde + datos.byteLength > 4 * 1048576) return;
    try { fs.writeSync(t.huesos, Buffer.from(datos.buffer, datos.byteOffset, datos.byteLength), 0, datos.byteLength, desde); } catch {}
  });
  ipcMain.on('rtx:parar', (e) => parar(e.sender.id));
}

module.exports = { registrarRTX, ejecutable, conDlss };
