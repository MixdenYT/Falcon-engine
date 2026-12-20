import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { rotuloArchivo } from '../src/editor/paneles/nombres-archivo.js';

test('Archivos conserva nombres cortos, extensiones y variantes con el mismo prefijo', () => {
  const texto = (s,doble=true) => rotuloArchivo(s,11,n => Array.from(n).length,doble);
  assert.equal(texto('roca.glb'),'roca.glb');
  assert.equal(texto('casa_piedra.glb').replace('\n',''),'casa_piedra.glb');
  for(const sufijo of ['Albedo.png','Normal.png','01.rau','02.rau']) {
    const s = 'MaterialesPiedra_Exterior_Suelo_2K_'+sufijo;
    assert.ok(texto(s).endsWith(sufijo));
    assert.ok(texto(s).split('\n').every(l=>l.length<=11));
    assert.ok(texto(s,false).endsWith(sufijo.slice(-8)));
    assert.ok(texto(s,false).length<=11);
  }
  assert.equal(texto('a'.repeat(160)+'.glb').split('\n').length,2);
  assert.ok(!texto('piedra🌄'.repeat(40)+'.png').includes('�'));
});

const visor = fileURLToPath(new URL('../recursos/visor-rau/Visor3D.exe',import.meta.url));
const win = {skip:process.platform!=='win32'};
const I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1];
const cab=(w,h,luces=0)=>[w,h,0,luces,.04,.05,.06,1,.8,.8,.8,1,...I,...I];
const v=(x,y)=>[x,y,0,0,0,1,0,0,1,1,1,1];
const triangulo=[-2,1,4,3,...v(-.8,-.7),...v(.8,-.7),...v(0,.8)];
const pintar=x=>[1,1,0,1,0,1,0,1,...I,x,0,0,1,1,0,0,1,0,0,0,0,0,1,0,0];
function enviar(...cuadros) {
  const partes=cuadros.map(f=>{
    const b=Buffer.alloc(4+4*f.length);
    b.writeUInt32LE(4*f.length);
    f.forEach((v,i)=>b.writeFloatLE(v,4+4*i));
    return b;
  });
  return spawnSync(visor,[],{input:Buffer.concat([...partes,Buffer.alloc(4)]),windowsHide:true,timeout:15000});
}
test('Visor Rau dibuja, redimensiona, reutiliza la malla y recorta sin recargarla',win,()=>{
  const {status,stdout:b}=enviar([...cab(128,96),...triangulo,...pintar(0)],
    [...cab(64,64),...pintar(0),...pintar(100)]);
  assert.equal(status,0);
  const estadisticas=k=>Array.from({length:6},(_,i)=>b.readUInt32LE(k+4*i));
  assert.deepEqual(estadisticas(0),[49152,1,0,1,1,0]);
  assert.deepEqual(estadisticas(49176),[16384,1,1,1,0,0]);
  for(const p of [24+4*(48*128+64),49176+24+4*(32*64+32)]) {
    assert.ok(b[p+1]>240 && b[p]<10 && b[p+2]<10);
  }
});
test('Visor Rau rechaza luces y geometrías truncadas',win,()=>{
  for(const f of [cab(96,96,1),[...cab(64,64),-2,1,4,10]]) {
    const r=enviar(f); assert.equal(r.status,32); assert.equal(r.stdout.length,0);
  }
});
