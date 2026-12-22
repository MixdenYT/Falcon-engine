// Exclusivo de máquinas efímeras de Actions. Instala y ejecuta los binarios reales.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const {spawn,spawnSync} = require('node:child_process');
assert.equal(process.env.GITHUB_ACTIONS, 'true');
assert.equal(process.env.RUNNER_ENVIRONMENT, 'github-hosted');
assert.equal(process.env.GITHUB_REPOSITORY, 'MixdenYT/Falcon-engine');
const win = process.platform === 'win32';
const arch = process.arch === 'x64' ? 'x86_64' : process.arch;
const plataforma = (win ? 'windows-' : 'linux-') + arch;
const nombre = v => 'Falcon-Engine-' + v + '-' + plataforma + (win ? '.exe' : '.AppImage');
const salida = path.resolve('pruebas-instalador');
const dir = fs.mkdtempSync(path.join(process.env.RUNNER_TEMP, 'gestor-'));
const instalacion = path.join(dir,'Falcon Engine');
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
      if (!document.querySelector('[data-u=actualizar]')) {
        document.querySelector('[data-comunidad=actualizar]')?.click();
        await esperar(500);
      }
      const b = document.querySelector('[data-u=actualizar]');
      if(b && !b.disabled) {
        b.scrollIntoView({block:'center'});
        // Aplazar el reinicio hasta que se haya registrado la descarga en disco.
        window.confirm = () => false;
        b.click();
        do { await esperar(300); s=await api.estado(); }
        while (!['descargada','error'].includes(s.fase) && Date.now()<limite);
      }
    }
    const info = {version:s.versionActual,canal:s.preferencias.canal,instalable:s.instalable,
      fase:s.fase,error:s.error, destino:s.release?.version,bytes:s.release?.tamano,fases};
    await window.falcon.fs.escribir(archivo, JSON.stringify(info));
    if (descargar && s.fase==='descargada' && s.release?.version==='1.8.2') {
      await esperar(400);
      const boton = document.querySelector('[data-u=actualizar]');
      if (!boton || boton.disabled || !boton.textContent.includes('instalar')) throw Error('Sin acción de instalación');
      window.confirm = () => true;
      boton.click();
      await esperar(3500);
    }
    return info;
  }).toString() + ')(' + JSON.stringify(resultado) + ',' + descargar + ')';
  fs.writeFileSync(prueba,codigo);
  const args = ['--captura='+ruta(version+'.png'),'--pagina=src/gestor/gestor.html','--guion='+prueba,
    '--datos-prueba='+perfil,'--espera=2100','--tamano=1280x720','--disable-gpu'];
  if (!win) args.push('--no-sandbox','--ozone-platform=headless');
  // El reinicio automático y la captura siguiente extraen el mismo AppImage en CI sin FUSE.
  // Dar a cada proceso un directorio temporal independiente evita que uno borre los ficheros del otro.
  const env = {...process.env};
  if (!win) {
    env.APPIMAGE_EXTRACT_AND_RUN = '1';
    env.TMPDIR = fs.mkdtempSync(path.join(dir,'appimage-'));
  }
  console.log('Arrancando',version,plataforma);
  // El instalador interactivo puede heredar las tuberías de la sesión que acaba de cerrarse.
  // Los registros en archivos permiten esperar solo al proceso del gestor.
  const log = path.join(dir,'falcon-'+version+'.log');
  const fd = fs.openSync(log,'w');
  try {
    ejecutar(exe,args,{env,stdio:['ignore',fd,fd]});
  } finally {
    fs.closeSync(fd);
    const lineas = fs.readFileSync(log,'utf8').split(/\r?\n/);
    console.log(lineas.filter(l => /Full:|New version|Install on|Executing:|\[guion\]|downloaded to/.test(l)).slice(-10).join('\n'));
    if (!fs.existsSync(resultado)) console.log(lineas.slice(-15).join('\n'));
  }
  const s = JSON.parse(fs.readFileSync(resultado,'utf8'));
  if (s.fase === 'error') console.error(fs.readFileSync(log,'utf8').slice(-1700));
  console.log(plataforma,s);
  assert.equal(s.version,version);
  assert.ok(s.instalable);
  assert.equal(s.canal,'estable');
  assert.equal(s.fase,descargar?'descargada':'actualizada');
  if (descargar) { assert.ok(s.fases.includes('descargando')); assert.equal(s.destino,'1.8.2'); }
  return s;
}
async function preparar() {
  const paquete = path.resolve('dist-actualizaciones',nombre('1.8.2'));
  console.log(path.basename(paquete),sha(paquete));
  gestor(instalar(paquete),'1.8.2');
}
const deOrigen = {
  'linux-x86_64': '07ece94de32baf1f21fda1831ce4f4ddca267fdb6167453bbff45790d961647a',
  'linux-arm64': '8eebae6ff90f1a0b6f593af43e514de24cf66e1c8d2625344be602921650c40e',
  'windows-arm64': '5d5a7860da14e3a9ee3305df52c17f36ccec16064f8c9b3395b372ce9e321ab4'
};
const deDestino = {
  'linux-x86_64': 'c56f836e70cfb5d2364a02264720374e62c6be22fd723e7af3b2f976b32e434d',
  'linux-arm64': 'bfb9b6de6d5a7cbcbf0d0f18a6869d3a6c6d3f656f1425f2c6bc825fe08ad846',
  'windows-arm64': '7bec97bbb56198bf4166c563d807333a28ccef30fe287b797a6dd56f261e1a37'
};
async function comprobar() {
  const viejo = path.join(dir,nombre('1.7.0'));
  ejecutar('curl',['--fail','--silent','--show-error','--location','--retry','3',
    '--connect-timeout','20','--speed-time','30','--speed-limit','4096','-o',viejo,
    'https://github.com/MixdenYT/Falcon-engine/releases/download/v1.7.0/'+nombre('1.7.0')]);
  assert.equal(sha(viejo),deOrigen[plataforma]);
  console.log('Origen verificado',nombre('1.7.0'));
  const anterior = instalar(viejo);
  // El diálogo de NSIS aparece en cuanto el gestor entrega la descarga al instalador.
  const asistente = win && new Promise((ok,fallo)=>{
    const proceso = spawn('powershell.exe',['-NoProfile','-NonInteractive','-File',
      path.resolve('pruebas/confirmar-nsis.ps1'),deDestino[plataforma],instalacion],
      {stdio:'inherit',timeout:245000,windowsHide:true});
    proceso.once('error',fallo);
    proceso.once('exit',ok);
  });
  const recibido = gestor(anterior,'1.7.0',true);
  const pausa = ms=>new Promise(r=>setTimeout(r,ms));
  let nuevo;
  if(win) {
    // Solo interactúa con el NSIS cuyo hash se verificó en la compilación Windows ARM.
    assert.equal(await asistente,0);
    nuevo=anterior;
  } else {
    nuevo = path.join(dir,nombre('1.8.2'));
    for(let i=0;i<30 && !fs.existsSync(nuevo);i++) await pausa(500);
    console.log('Archivos tras actualizar',fs.readdirSync(dir));
    assert.equal(fs.statSync(nuevo).size,recibido.bytes);
    assert.equal(sha(nuevo),deDestino[plataforma]);
    assert.ok(fs.statSync(nuevo).mode & 0o111);
    await pausa(8000);
  }
  gestor(nuevo,'1.8.2');
  console.log('ACTUALIZACIÓN DESDE EL GESTOR OK',plataforma,'1.7.0 -> 1.8.2');
}
if (process.argv[2]==='compilar') preparar();
else {assert.equal(process.argv[2],'comprobar'); comprobar();}
