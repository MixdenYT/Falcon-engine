import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import './dom.js';
import { Mundo, NodoVivo } from '../src/motor/mundo.js';
import { crearNodo } from '../src/motor/tipos.js';
import { grafica as g } from '../src/motor/graficos-rau.js';
import { nucleoRau } from '../src/motor/nucleo-rau.js';
import { compilarAtmosfera } from '../herramientas/compilar-atmosfera.mjs';

test('el programa GPU se reproduce desde el código Rau comprobado', async () => {
  const salida = await readFile(new URL('../src/motor/gpu/atmosfera.generado.js', import.meta.url), 'utf8');
  assert.equal(await compilarAtmosfera(), salida.replace(/\r/g, ''));
});

test('Rau separa sectores negativos, materiales, formas y sombras aunque haya colisiones', async () => {
  const referencia = new Map(), n = 4096;
  g.empezar(n);
  for (let i=0; i<n; i++) {
    const x = (i%37 - 18)*3, y = (i%9 - 4)*8, z = (i%5 - 2)*12;
    const k = [i%3,i%11,i%2,i%4<2,...[x,y,z].map(v=>Math.floor(v/24))].join('/');
    if (!referencia.has(k)) referencia.set(k, referencia.size);
    assert.equal(g.agrupar(i%3,i%11,i%2,i%4<2,x,y,z), referencia.get(k));
  }
  g.empezar(8);
  for (let i=0; i<8; i++) {
    assert.equal(g.agrupar(1,2,true,false,-0.01,0,0), 0);
    assert.equal(!!g.dibujar_lote(0), i===7);
  }
  assert.equal((await nucleoRau()).error(), null);
});

test('Rau mantiene la fracción de sondas y regula el coste tras un tirón', () => {
  assert.equal(g.cupo(false, 3, 0.5, 1, 2, 8, 0), 0);
  assert.equal(g.resto(), 0.75);
  assert.equal(g.cupo(false, 3, 0.5, 1, 2, 8, g.resto()), 1);
  assert.equal(g.resto(), 0.5);
  assert.equal(g.cupo(true, 3, 0.5, 1, 0.1, 8, 0), 64);
  assert.equal(g.reservar_inicial(5,true,12),3);
  assert.equal(g.regular(0.08,0.016,1,1),0.7);
  assert.equal(g.regular(0.08,0.016,1,4),1);
  assert.equal(g.regular(0.08,0.016,0.2,0),0.2);
  assert.equal(g.peso_sombra(2,10,true),28);
  assert.equal(g.preparar_sondas(true,true,2,false),0);
});

test('un script de juego en Rau controla el entorno y la humedad', async () => {
  const m = new Mundo({ proyecto: { datos:{ nombre:'Patio' } }, lienzo:{} });
  const entorno = crearNodo('Entorno','Atardecer');
  entorno.script = 'scripts/clima.rau';
  const suelo = crearNodo('Malla3D','Losa');
  m.raiz = new NodoVivo(m, crearNodo('Nodo3D','Escena',{},[entorno,suelo]), null);
  m.indiceSucio = true;
  m.textos = new Map([[entorno.script, `clase Clima extiende Entorno:
    cuando empieza():
        ssr_suelo = 0.7
        sombras_contacto = 0.6
        luz_volumetrica = 0.2
        instancias = falso
        nodo("Losa").humedad = 0.9
`]]);
  m.audio = { sonar() {}, pararNodo() {}, reproducirNodo() {} };
  await m.compilarRau();
  m.iniciarScripts(m.raiz);
  const p = m.buscarPorNombre('Atardecer').props;
  assert.deepEqual([p.ssr_suelo,p.sombras_contacto,p.luz_volumetrica,p.instancias], [0.7,0.6,0.2,false]);
  assert.equal(m.buscarPorNombre('Losa').props.humedad,0.9);
});
