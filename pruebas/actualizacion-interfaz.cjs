// Ejecutar con Electron desde la raíz. No accede a proyectos, GitHub ni al instalador.
const {app, BrowserWindow} = require('electron');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs');
const out = fs.mkdtempSync(path.join(app.getPath('temp'),'falcon-dialogo-'));
app.setPath('userData', out);
app.disableHardwareAcceleration();
app.whenReady().then(async()=>{
  for (const [width,height] of [[1100,680],[1280,720],[1440,900],[2560,1392]]) {
    const v=new BrowserWindow({width,height,show:false,useContentSize:true,frame:false,
      webPreferences:{sandbox:true,contextIsolation:true,backgroundThrottling:false,offscreen:true}});
    await v.loadFile(path.join(__dirname,'actualizacion-interfaz.html'));
    const pasos=await v.webContents.executeJavaScript(`(async()=>{ for(let i=0;i<80 && !window.resultado;i++)await new Promise(r=>setTimeout(r,25));return window.resultado;})()`);
    console.log(width,height,JSON.stringify(pasos));
    assert.equal(pasos.length,4);
    for(const paso of pasos) {
      assert.ok(paso.visible && paso.pie<=height && paso.alto<=1 && paso.ancho<=1);
      assert.equal(paso.boton,pasos[0].boton);
    }
    assert.ok(pasos[1].notas>0);
    assert.deepEqual(pasos.map(p=>p.notas),[0,320,320,320]);
    assert.deepEqual(pasos.map(p=>p.ocupado),[false,false,true,false]);
    assert.equal(pasos[0].texto.trim(),'Actualizar ahora');
    assert.equal(pasos[3].texto.trim(),'Reiniciar e instalar');
    v.destroy();
  }
  console.log('FALCON-DIALOGO-OK');
  app.exit(0);
}).catch(error=>{console.error(error);app.exit(1);});
app.on('window-all-closed',()=>{});
