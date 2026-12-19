import { MeshoptSimplifier } from 'three/addons/libs/meshopt_simplifier.module.js';
import { visor } from './editor-rau.js';

// Conserva los grupos de material y las costuras de la malla de origen.
export async function vistaLod(g, nivel) {
  const pos = g.attributes.position;
  if (!nivel || !MeshoptSimplifier.supported || !pos || pos.isInterleavedBufferAttribute ||
      !(pos.array instanceof Float32Array) || g.drawRange.start || Number.isFinite(g.drawRange.count)) return g;
  await MeshoptSimplifier.ready;
  const indices = g.index?.array ?? Uint32Array.from({ length: pos.count }, (_, i) => i);
  const grupos = g.groups.length ? g.groups : [{ start: 0, count: indices.length, materialIndex: 0 }];
  const nuevos = [], rangos = [];
  for (const { start, count, materialIndex } of grupos) {
    if (count % 3 || start + count > indices.length) return g;
    const objetivo = visor.indices_lod(count, nivel);
    const original = Uint32Array.from(indices.subarray(start, start + count));
    const [reducido] = objetivo < count ?
      MeshoptSimplifier.simplify(original, pos.array, pos.itemSize, objetivo, nivel === 1 ? 0.02 : 0.05, ['LockBorder']) : [original];
    const tramo = reducido.length ? reducido : original;
    rangos.push([nuevos.length, tramo.length, materialIndex]);
    for (const i of tramo) nuevos.push(i);
  }
  if (nuevos.length >= indices.length) return g;
  const copia = g.clone();
  copia.clearGroups();
  if (g.groups.length) for (const grupo of rangos) copia.addGroup(...grupo);
  copia.setIndex(nuevos);
  return copia;
}
