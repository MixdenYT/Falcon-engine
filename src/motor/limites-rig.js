import * as THREE from 'three';

// Una sola pasada por los vértices al cargar. La actualización por pose solo recorre huesos.
export function prepararLimites(malla) {
  const g = malla.geometry, { position, skinIndex, skinWeight } = g.attributes;
  if (!skinIndex || !skinWeight || g.morphAttributes.position?.length || malla.bindMode !== THREE.AttachedBindMode) return null;
  const cajas = malla.skeleton.bones.map(() => new THREE.Box3());
  const v = new THREE.Vector3();
  for (let i = 0; i < position.count; i++) {
    v.fromBufferAttribute(position, i).applyMatrix4(malla.bindMatrix);
    let suma = 0;
    for (let j = 0; j < 4; j++) {
      const peso = skinWeight.getComponent(i, j);
      if (peso === 0) continue;
      const caja = cajas[skinIndex.getComponent(i, j)];
      if (!caja || peso < 0) return null;
      suma += peso;
      caja.expandByPoint(v);
    }
    if (!Number.isFinite(suma) || Math.abs(suma - 1) > 1e-5) return null;
  }
  const huesos = [];
  cajas.forEach((c, i) => {
    if (!c.isEmpty()) huesos.push({ i, centro: c.getCenter(new THREE.Vector3()), mitad: c.getSize(new THREE.Vector3()).multiplyScalar(0.5) });
  });
  return huesos.length ? { malla, huesos, matriz: new THREE.Matrix4(), centro: v, esfera: new THREE.Sphere() } : null;
}

export function actualizarLimites(datos, rau) {
  const { malla, huesos, matriz, centro, esfera } = datos;
  malla.frustumCulled = false;
  if (!rau || !malla.matrixWorld.determinant()) return;
  rau.empezar();
  for (const h of huesos) {
    matriz.multiplyMatrices(malla.bindMatrixInverse, malla.skeleton.bones[h.i].matrixWorld).multiply(malla.skeleton.boneInverses[h.i]);
    centro.copy(h.centro).applyMatrix4(matriz);
    const e = matriz.elements, s = h.mitad;
    rau.hueso(centro.x, centro.y, centro.z, e[0]*s.x, e[1]*s.x, e[2]*s.x, e[4]*s.y, e[5]*s.y, e[6]*s.y, e[8]*s.z, e[9]*s.z, e[10]*s.z);
  }
  esfera.center.set(rau.x(), rau.y(), rau.z());
  esfera.radius = rau.radio();
  if (!Number.isFinite(esfera.radius + esfera.center.lengthSq())) return;
  malla.boundingSphere = esfera;
  malla.frustumCulled = true;
}
