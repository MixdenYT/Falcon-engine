// Publicación complementaria. Los artefactos originales de Windows x64 permanecen intactos.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const {execFileSync} = require('node:child_process');
const {createHash} = require('node:crypto');
const {verificarDirectorio} = require('./verificar-release.cjs');
const repo = 'MixdenYT/Falcon-engine';
const dir = 'instaladores';
const manifiesto = 'SHA256SUMS-1.8.2.txt';
const arm = 'Falcon-Engine-1.8.2-windows-arm64.exe';
const paquetes = ['Falcon-Engine-1.8.2-linux-x86_64.AppImage','Falcon-Engine-1.8.2-linux-arm64.AppImage',arm,arm+'.blockmap'];
const canales = ['latest-linux.yml','latest-linux-arm64.yml','latest-arm64.yml'];
const suma = nombre => createHash('sha256').update(fs.readFileSync(dir+'/'+nombre)).digest('hex');
const gh = (...args) => execFileSync('gh',args,{encoding:'utf8'});
function obtener() {
  const r = JSON.parse(gh('api','repos/'+repo+'/releases/latest'));
  assert.equal(r.id,490528239);
  assert.equal(r.tag_name,'v1.8.2');
  assert(!r.draft && !r.prerelease && !r.immutable);
  return new Map(r.assets.map(a=>[a.name,a]));
}
function validar(remoto,nombre,hash) {
  const a=remoto.get(nombre);
  assert.ok(a && a.state==='uploaded',nombre);
  assert.equal(a.digest,'sha256:'+hash,nombre);
  console.log('SHA256 OK',nombre,hash);
}
function verificar() {
  const remoto = obtener();
  const original = fs.readFileSync(dir+'/SHA256SUMS.txt','utf8');
  validar(remoto,'SHA256SUMS.txt',suma('SHA256SUMS.txt'));
  for(const linea of original.trim().split(/\r?\n/)){
    const [hash,nombre] = linea.split('  ');
    validar(remoto,nombre,hash);
    if(!nombre.endsWith('.zip')) assert.equal(suma(nombre),hash);
  }
  assert.equal(suma(paquetes[0]),'c56f836e70cfb5d2364a02264720374e62c6be22fd723e7af3b2f976b32e434d');
  assert.equal(suma(paquetes[1]),'bfb9b6de6d5a7cbcbf0d0f18a6869d3a6c6d3f656f1425f2c6bc825fe08ad846');
  assert.equal(suma(arm),'7bec97bbb56198bf4166c563d807333a28ccef30fe287b797a6dd56f261e1a37');
  const archivos = verificarDirectorio(dir,'1.8.2');
  assert.equal(archivos.length,11);
  const sumas = fs.readFileSync(dir+'/SHA256SUMS.txt','utf8');
  fs.writeFileSync(dir+'/'+manifiesto,sumas+original.trim().split(/\r?\n/).find(l=>l.endsWith('  Falcon-Rau-Windows-x64.zip'))+'\n');
  fs.writeFileSync(dir+'/SHA256SUMS.txt',original);
}
assert.equal(process.env.GITHUB_REPOSITORY,repo);
assert.equal(process.env.GITHUB_REF,'refs/heads/release/1.8.2-plataformas');
verificar();
if(process.argv[2]==='publicar') {
  // Se publican los canales solo después de comprobar los binarios y su mapa.
  for(const grupo of [paquetes,[manifiesto],canales]){
    const remoto = obtener();
    for(const n of grupo) {
      if(remoto.has(n)) validar(remoto,n,suma(n));
      else gh('release','upload','v1.8.2',dir+'/'+n,'--repo',repo);
    }
    const publicados=obtener();
    for(const n of grupo) validar(publicados,n,suma(n));
  }
}
