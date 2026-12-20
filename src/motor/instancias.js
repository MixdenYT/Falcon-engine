import * as THREE from 'three';
import { grafica } from './graficos-rau.js';
import { PRIMITIVAS } from './escena3d.js';

// Sustitución temporal, solo durante los pases de cámara. La selección, los
// rayos, las capturas de Lumbre y la física siguen viendo las mallas reales.
export class Instancias {
  lotes = new Map();
  ocultas = [];
  activas = [];

  preparar(scene, mallas) {
    grafica.empezar(mallas.size);
    const grupos = [];
    for (const [o, reg] of mallas) {
      const m = o.material, u = o.userData;
      const forma = PRIMITIVAS.indexOf(u.forma);
      if (forma < 0 || !m?.userData) continue;
      if (!grafica.compatible(!!reg.dinamica, !!m.userData.comun, m.transparent, !!m.map,
          !!u.espejo, !!u.firmaHuecos, o.children.length, o.renderOrder, o.layers.mask,
          !!(o.isInstancedMesh || o.isSkinnedMesh || o.customDepthMaterial || o.customDistanceMaterial),
          o.matrixWorld.determinant())) continue;
      let p = o;
      while (p && p !== scene && p.visible && !p.renderOrder) p = p.parent;
      if (p !== scene) continue;
      const e = o.matrixWorld.elements;
      const id = grafica.agrupar(forma, m.id, o.castShadow, o.receiveShadow, e[12], e[13], e[14]);
      if (id >= 0) (grupos[id] ||= []).push(o);
    }
    // Los índices de Rau solo valen durante esta llamada. La caché GPU se
    // identifica por la malla base para sobrevivir a cambios de orden.
    const visibles = new Map();
    grupos.forEach((g, id) => { if (grafica.dibujar_lote(id)) visibles.set(g[0], g); });
    for (const [clave, lote] of this.lotes) {
      const grupo = visibles.get(clave);
      if (!grupo || grupo.length > lote.instanceMatrix.count || lote.material !== clave.material ||
          lote.geometry !== clave.geometry || lote.castShadow !== clave.castShadow || lote.receiveShadow !== clave.receiveShadow) {
        lote.dispose();
        this.lotes.delete(clave);
      }
    }
    for (const [clave, grupo] of visibles) {
      const base = grupo[0];
      let lote = this.lotes.get(clave);
      if (!lote) {
        lote = new THREE.InstancedMesh(base.geometry, base.material, grupo.length);
        lote.castShadow = base.castShadow;
        lote.receiveShadow = base.receiveShadow;
        lote.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
        this.lotes.set(clave, lote);
      }
      lote.count = grupo.length;
      for (let i = 0; i < grupo.length; i++) {
        const o = grupo[i];
        lote.setMatrixAt(i, o.matrixWorld);
        this.ocultas.push(o);
        o.visible = false;
      }
      lote.instanceMatrix.needsUpdate = true;
      lote.computeBoundingSphere();
      this.activas.push(lote);
      scene.add(lote);
    }
  }

  restaurar() {
    for (const o of this.ocultas) o.visible = true;
    for (const lote of this.activas) lote.removeFromParent();
    this.ocultas.length = this.activas.length = 0;
  }

  liberar() {
    this.restaurar();
    for (const lote of this.lotes.values()) lote.dispose();
    this.lotes.clear();
  }
}
