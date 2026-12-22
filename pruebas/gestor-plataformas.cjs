// Exclusivo de máquinas efímeras de Actions. Instala y ejecuta los binarios reales.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawnSync} = require('node:child_process');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'MixdenYT/Falcon-engine');
const win = process.platform === 'win32';
const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
const plataforma = (win ? 'windows-' : 'linux-') + arch;
const nombre = v => 'Falcon-Engine-' + v + '-' + plataforma + (win ? '.exe' : '.AppImage');
const salida = path.resolve('pruebas-instalador');
const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'gestor-'));
const instalacion = path.join(dir,'Falcon');
const perfil = path.join(dir,'perfil');
const ruta = f => path.join(salida,f).replaceAll('\\','/');
fs.mkdirSync(salida,{recursive:true});
const sha = f => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');
function ejecutar(exe, args, opts={}) {
  const r = spawnSync(exe, args, {encoding:'utf8',timeout:300000,maxBuffer:16000000,...opts});
  if (r.error || r.status) console.log(r.error, r.stdout?.slice(-2500), r.stderr?.slice(-2500));
  assert.ifError(r.error);
  assert.equal(r.status,0,exe);
  return r;
}
function instalar(paquete) {
  if (win) {
    ejecutar(paquete,['/S','/D='+instalacion],{windowsVerbatimArguments:true});
    const exe = path.join(instalacion,'Falcon Engine.exe');
    const pe = fs.readFileSync(exe);
    assert.equal(pe.readUInt16LE(pe.readUInt32LE(60)+4),0xaa64);
    assert.ok(fs.existsSync(path.join(instalacion,'resources','app-update.yml')));
    return exe;
  }
  const elf = fs.readFileSync(paquete);
  assert.equal(elf.readUInt32BE(),0x7f454c46);
  assert.equal(elf.readUInt16LE(18),arch==='arm64'?183:62);
  fs.chmodSync(paquete,0o755);
  return paquete;
}
function gestor(exe,version,descargar=false) {
  const prueba = ruta(version+'.js'), resultado = ruta(version+'.json');
  const codigo = '(' + (async (archivo,descargar) => {
    const api = window.falcon.actualizaciones;
    const esperar = ms => new Promise(r=>setTimeout(r,ms));
    let s = await api.estado();
    const fases = [s.fase];
    api.alCambiar(v=>{ if(fases.at(-1)!==v.fase)fases.push(v.fase); });
    const limite = Date.now()+210000;
    while (['reposo','comprobando'].includes(s.fase) && Date.now()<limite) {
      await esperar(250); s=await api.estado();
    }
    if (descargar && s.fase==='disponible') {
      if (!document.querySelector('[data-u=al-salir]')) {
        document.querySelector('[data-comunidad=actualizar]')?.click();
        await esperar(500);
      }
      const b = document.querySelector('[data-u=al-salir]');
      if(b && !b.disabled) {
        b.scrollIntoView({block:'center'});
        b.click();
        do { await esperar(300); s=await api.estado(); }
        while (!s.alSalir && s.fase!=='error' && Date.now()<limite);
      }
    }
    const info = {version:s.versionActual,canal:s.preferencias.canal,instalable:s.instalable,
      fase:s.fase,error:s.error, destino:s.release?.version,bytes:s.release?.tamano,alSalir:s.alSalir,fases};
    await window.falcon.fs.escribir(archivo, JSON.stringify(info));
    return info;
  }).toString() + ')(' + JSON.stringify(resultado) + ',' + descargar + ')';
  fs.writeFileSync(prueba,codigo);
  const args = ['--captura='+ruta(version+'.png'),'--pagina=src/gestor/gestor.html','--guion='+prueba,
    '--datos-prueba='+perfil,'--espera=2100','--tamano=1280x720','--disable-gpu'];
  if (!win) args.push('--no-sandbox','--ozone-platform=headless');
  const r = ejecutar(exe,args,{env:{...process.env,APPIMAGE_EXTRACT_AND_RUN:'1'}});
  console.log(r.stdout.slice(-1600),r.stderr.slice(-600));
  const s = JSON.parse(fs.readFileSync(resultado,'utf8'));
  console.log(plataforma,s);
  assert.equal(s.version,version);
  assert.ok(s.instalable);
  assert.equal(s.canal,'estable');
  assert.equal(s.fase,descargar?'descargada':'actualizada');
  if (descargar) { assert.ok(s.alSalir); assert.equal(s.destino,'1.8.2'); }
  return s;
}
async function preparar() {
  const paquete = path.resolve('dist-actualizaciones',nombre('1.8.2'));
  console.log(path.basename(paquete),sha(paquete));
  gestor(instalar(paquete),'1.8.2');
}
assert.equal(process.argv[2],'compilar');
preparar();
