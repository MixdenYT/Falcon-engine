// La copia para Optimización es privada y efímera. El editor conserva su historial.
const {spawn} = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');

exports.registrarOptimizacion = ({ipcMain, raiz, autorizar}) => {
  const ocupados = new Set();
  ipcMain.handle('visor:optimizar',(e,rel,contenido)=>sesion(e,rel,contenido,false));
  ipcMain.handle('visor:ampliar',(e,rel,contenido)=>sesion(e,rel,contenido,true));
  async function sesion(e,rel,contenido,ampliar) {
    const wc=e.sender;
    const escena=autorizar(e,rel);
    if(!escena || ocupados.has(wc.id) || typeof contenido!=='string' || Buffer.byteLength(contenido)>67108864)
      throw Error('Guarda primero la escena y cierra cualquier ventana nativa anterior.');
    ocupados.add(wc.id);
    let trabajo;
    try {
      trabajo=await fs.mkdtemp(path.join(os.tmpdir(),'falcon-opt-'));
      const bandeja=path.join(trabajo,'escena.json');
      await fs.writeFile(bandeja,contenido,{flag:'wx'});
      const exe=path.join(raiz,'recursos','optimizador','Optimizacion.exe');
      const codigo=await new Promise((ok,fallo)=>{
        const args=['--bandeja='+bandeja,escena];
        if(ampliar) args.push('--visor-173');
        const proceso=spawn(exe,args,{windowsHide:true,stdio:'ignore',cwd:path.dirname(exe)});
        proceso.once('error',fallo);
        proceso.once('close',ok);
      });
      if(codigo!==0) throw Error('No se pudo abrir la escena en Rau. Revisa sus recursos.');
      try {
        return await fs.readFile(bandeja+'.salida','utf8');
      } catch(error) {
        if(error.code==='ENOENT') return null;
        throw error;
      }
    } finally {
      ocupados.delete(wc.id);
      if(trabajo) {
        for(const nombre of ['escena.json','escena.json.salida'])
          await fs.unlink(path.join(trabajo,nombre)).catch(()=>{});
        await fs.rmdir(trabajo).catch(()=>{});
      }
    }
  }
};
