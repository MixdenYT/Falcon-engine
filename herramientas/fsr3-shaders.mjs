// FSR 3 (el escalador temporal de AMD, FidelityFX SDK 1.1.4, MIT): compila sus pases para Vulkan
// (examples/native-rtx/ffx/fsr3upscaler/pases) con glslang en una sola permutación y escribe
// examples/native-rtx/fsr3_spv.rau con, por cada pase, su SPIR-V y sus enlaces («enlace:tipo:nombre», sacados del
// propio SPIR-V: así rayos.rau sabe qué recurso va en cada uno). Lo llama herramientas/rtx-nativo.mjs con GLSLANG.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';

// El orden de ffx_fsr3upscaler.cpp (fsr3upscalerDispatch).
export const PASES_FSR3 = ['prepare_inputs', 'luma_pyramid', 'shading_change_pyramid', 'shading_change', 'prepare_reactivity', 'luma_instability', 'accumulate', 'rcas'];

// Una permutación: sin medio flotante, LUT de Lanczos, vectores de movimiento a la resolución del trazado (y sin el
// temblor: rayos.comp los da del punto visto), profundidad al revés y con afilado (RCAS).
const OPCIONES = {
  FFX_GPU: 1, FFX_GLSL: 1, FFX_HALF: 0,
  FFX_FSR3UPSCALER_OPTION_UPSAMPLE_SAMPLERS_USE_DATA_HALF: 0, FFX_FSR3UPSCALER_OPTION_ACCUMULATE_SAMPLERS_USE_DATA_HALF: 0,
  FFX_FSR3UPSCALER_OPTION_REPROJECT_SAMPLERS_USE_DATA_HALF: 0, FFX_FSR3UPSCALER_OPTION_POSTPROCESSLOCKSTATUS_SAMPLERS_USE_DATA_HALF: 0,
  FFX_FSR3UPSCALER_OPTION_UPSAMPLE_USE_LANCZOS_TYPE: 2, FFX_FSR3UPSCALER_OPTION_REPROJECT_USE_LANCZOS_TYPE: 1,
  FFX_FSR3UPSCALER_OPTION_HDR_COLOR_INPUT: 0, FFX_FSR3UPSCALER_OPTION_LOW_RESOLUTION_MOTION_VECTORS: 1,
  FFX_FSR3UPSCALER_OPTION_JITTERED_MOTION_VECTORS: 0, FFX_FSR3UPSCALER_OPTION_INVERTED_DEPTH: 1,
  FFX_FSR3UPSCALER_OPTION_APPLY_SHARPENING: 1,
};

/** Los enlaces de un módulo SPIR-V: [{ enlace, tipo (VkDescriptorType), nombre }] por OpName, OpDecorate y los tipos. */
export function enlacesSpirv(palabras) {
  const nombres = new Map(), enlaces = new Map(), tipos = new Map(), punteros = new Map(), variables = [];
  const texto = (desde, hasta) => {
    const b = Buffer.alloc((hasta - desde) * 4);
    for (let i = desde; i < hasta; i++) b.writeUInt32LE(palabras[i], (i - desde) * 4);
    return b.toString('utf8').replace(/\0.*$/s, '');
  };
  for (let i = 5; i < palabras.length;) {
    const op = palabras[i] & 0xffff, n = palabras[i] >>> 16;
    const a = (k) => palabras[i + k];
    if (op === 5) nombres.set(a(1), texto(i + 2, i + n));                                // OpName
    else if (op === 71 && a(2) === 33) enlaces.set(a(1), a(3));                          // OpDecorate … Binding
    else if (op === 25) tipos.set(a(1), { clase: 'imagen', muestreada: a(7) });          // OpTypeImage (Sampled: 1 textura, 2 almacén)
    else if (op === 26) tipos.set(a(1), { clase: 'muestreador' });                        // OpTypeSampler
    else if (op === 30) tipos.set(a(1), { clase: 'estructura' });                         // OpTypeStruct
    else if (op === 32) punteros.set(a(1), { almacen: a(2), tipo: a(3) });               // OpTypePointer
    else if (op === 59) variables.push({ puntero: a(1), id: a(2), almacen: a(3) });     // OpVariable
    i += n || 1;
  }
  const r = [];
  for (const v of variables) {
    if (!enlaces.has(v.id)) continue;
    const t = tipos.get(punteros.get(v.puntero)?.tipo) || {};
    // VkDescriptorType: 0 muestreador, 2 imagen para muestrear, 3 imagen de almacén, 6 búfer de constantes.
    const tipo = t.clase === 'muestreador' ? 0 : t.clase === 'imagen' ? (t.muestreada === 2 ? 3 : 2) : v.almacen === 2 ? 6 : -1;
    if (tipo < 0) throw new Error(`enlace ${enlaces.get(v.id)} de tipo desconocido (${nombres.get(v.id)})`);
    r.push({ enlace: enlaces.get(v.id), tipo, nombre: nombres.get(v.id) || '' });
  }
  return r.sort((x, y) => x.enlace - y.enlace);
}

/** Compila los pases y escribe fsr3_spv.rau. Devuelve [{ pase, palabras, enlaces }]. */
export function compilarFsr3({ glslang, ejemplo, build }) {
  const ffx = join(ejemplo, 'ffx');
  mkdirSync(build, { recursive: true });
  const pases = [], funciones = [];
  for (const pase of PASES_FSR3) {
    const fuente = join(ffx, 'fsr3upscaler', 'pases', `ffx_fsr3upscaler_${pase}_pass.glsl`), destino = join(build, `fsr3_${pase}.spv`);
    const c = spawnSync(glslang, ['-V', '--target-env', 'vulkan1.2', '-S', 'comp', '-I' + ffx, ...Object.entries(OPCIONES).map(([k, v]) => `-D${k}=${v}`), fuente, '-o', destino], { encoding: 'utf8' });
    if (c.status !== 0) throw new Error(`FSR 3, ${pase}: ${c.stdout}${c.stderr}`);
    const b = readFileSync(destino), palabras = [];
    for (let i = 0; i < b.length; i += 4) palabras.push(b.readUInt32LE(i));
    const enlaces = enlacesSpirv(palabras);
    pases.push({ pase, palabras, enlaces });
    const filas = [];
    for (let i = 0; i < palabras.length; i += 16) filas.push('        ' + palabras.slice(i, i + 16).join(', '));
    funciones.push(`func fsr3_${pase}() -> lista[entero]:\n    devolver [\n${filas.join(',\n')}\n    ]\n`);
    funciones.push(`# ${enlaces.length} enlaces: «enlace:tipo:nombre» (tipo: el VkDescriptorType).\nfunc fsr3_enlaces_${pase}() -> lista[texto]:\n    devolver [${enlaces.map(e => `"${e.enlace}:${e.tipo}:${e.nombre}"`).join(', ')}]\n`);
  }
  writeFileSync(join(ejemplo, 'fsr3_spv.rau'), `# Generado con \`node herramientas/fsr3-shaders.mjs\` (lo llama rtx-nativo.mjs con GLSLANG) · no editar a mano.\n# FSR 3 de AMD (el escalador temporal del FidelityFX SDK 1.1.4, licencia MIT: ffx/LICENSE.txt) compilado a SPIR-V,\n# en palabras de 32 bits, y los enlaces de cada pase.\n${funciones.join('\n')}`);
  return pases;
}

// Desde la consola: muestra los enlaces de cada pase.
if (process.argv[1] && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const ejemplo = join(import.meta.dirname, '..', 'examples', 'native-rtx');
  const pases = compilarFsr3({ glslang: process.env.GLSLANG || 'glslang', ejemplo, build: join(ejemplo, 'build') });
  for (const p of pases) console.log(`${p.pase} (${p.palabras.length} palabras): ${p.enlaces.map(e => `${e.enlace}:${e.tipo}:${e.nombre}`).join(' ')}`);
}
