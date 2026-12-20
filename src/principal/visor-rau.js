// Sólo conecta la ventana del editor con su propio ejecutable y sus dos tuberías.
const {spawn} = require('node:child_process');
const path = require('node:path');
const fs = require('node:fs');

exports.registrarVisor = function ({ipcMain, raiz, autorizar}) {
  const exe = path.join(raiz, 'recursos', 'visor-rau', 'Visor3D.exe');
  const canales = new Map();
  function cerrar(c) {
    if (canales.get(c.id) !== c) return;
    canales.delete(c.id);
    c.wc.removeListener('destroyed', c.fin);
    c.wc.removeListener('did-start-navigation', c.navegar);
    c.wc.removeListener('render-process-gone', c.fin);
    clearTimeout(c.reloj);
    c.pendiente?.(null);
    c.pendiente = null;
    c.hijo.stdin.destroy();
    if (c.hijo.exitCode === null) c.hijo.kill();
  }
  ipcMain.handle('visor:abrir', e => {
    if (!autorizar(e) || process.platform !== 'win32' || !fs.existsSync(exe)) return null;
    const wc = e.sender, id = wc.id;
    if (canales.has(id)) cerrar(canales.get(id));
    const hijo = spawn(exe, [], { windowsHide:true, stdio:['pipe','pipe','ignore'] });
    const c = {id,wc,hijo,token:require('node:crypto').randomUUID()};
    canales.set(id,c);
    c.fin = () => cerrar(c);
    c.navegar = (_, url, interna, principal) => { if (!interna && principal) cerrar(c); };
    wc.once('destroyed',c.fin);
    wc.once('render-process-gone',c.fin);
    wc.on('did-start-navigation',c.navegar);
    hijo.once('exit',c.fin);
    hijo.once('error',c.fin);
    hijo.stdin.on('error',c.fin);
    hijo.stdout.on('error',c.fin);
    hijo.stdout.on('data', datos => {
      if (!c.pendiente || datos.length+c.pos>c.salida.length) return cerrar(c);
      c.salida.set(datos,c.pos);
      c.pos+=datos.length;
      if (c.pos!==c.salida.length) return;
      if (c.salida.readUInt32LE(0)!==c.pos-24) return cerrar(c);
      clearTimeout(c.reloj);
      const resolver = c.pendiente;
      c.pendiente=null;
      resolver(c.salida);
      c.salida=null;
    });
    return c.token;
  });
  ipcMain.handle('visor:cuadro', (e,token,paquete) => {
    const c=canales.get(e.sender.id);
    if (!autorizar(e) || !c || c.token!==token || c.pendiente ||
        !(paquete instanceof Uint8Array) || paquete.length<176 || paquete.length%4 ||
        paquete.length>268435456) return null;
    const b=Buffer.from(paquete.buffer,paquete.byteOffset,paquete.byteLength);
    const w=b.readFloatLE(0), h=b.readFloatLE(4);
    if (![w,h].every(n=>Number.isInteger(n) && n>0 && n<=4096) || w*h>8388608) return null;
    const longitud=Buffer.alloc(4);
    longitud.writeUInt32LE(b.length);
    return new Promise(resolver=>{
      c.pendiente=resolver;
      c.reloj=setTimeout(c.fin,20000);
      c.salida=Buffer.alloc(24+w*h*4);
      c.pos=0;
      c.hijo.stdin.write(longitud);
      c.hijo.stdin.write(b);
    });
  });
  ipcMain.on('visor:cerrar',(e,token)=>{
    const c=canales.get(e.sender.id);
    if (c && c.token===token) cerrar(c);
  });
};
