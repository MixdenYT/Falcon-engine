// Adaptador de la escena y los controles originales. Rau conserva los recursos de GPU,
// calcula el recorte, ilumina, rasteriza y devuelve el cuadro completo.
import { Color, Matrix4, Sphere, Vector3 } from 'three';
import { avisar } from '../../ui/componentes.js';

const color = c => c?.isColor ? c.clone().convertLinearToSRGB().toArray() : [1,1,1];
const blanco = new Color(1,1,1);
export async function conectarVisor() {
  const api=window.falcon.visor;
  const token=await api.abrir();
  if (!token) throw Error('No se encontró el visor de Rau.');
  let ocupado=false, cerrado=false, turno=0, siguiente=1, limite=1024, maxLuces=8;
  const cache=new Map();
  const datos={};
  let desde=performance.now(), cuadros=0;
  function empaquetar(escena, camara, w, h, modo) {
    escena.scene.updateMatrixWorld(true);
    camara.updateMatrixWorld(true);
    const ordenes=[], luces=[], opacos=[], transparentes=[], ayudas=[];
    let total=0;
    function enviar(floats) {
      const bloque=Array.isArray(floats)?new Float32Array(floats):floats;
      total+=bloque.byteLength;
      if (total>268435456) throw Error('El lote de geometría supera 256 MiB.');
      ordenes.push(bloque);
    }
    function recurso(clave,version,tipo,cargar) {
      let r=cache.get(clave);
      if (!r) {
        r={id:siguiente++, tipo};
        cache.set(clave,r);
      }
      r.uso=turno;
      if (version!==r.version) { cargar(r.id); r.version=version; }
      return r.id;
    }
    function textura(m) {
      const t=m.map, im=t?.image;
      if (!im?.width || !im.height || im.data && im.data.length!==4*im.width*im.height) return 0;
      const escala=Math.min(1,limite/Math.max(im.width, im.height));
      const x=Math.max(1,Math.round(im.width*escala)), y=Math.max(1,Math.round(im.height*escala));
      return recurso('t'+t.source.uuid, t.source.version+':'+x+':'+y, -4,id=>{
        const cv=document.createElement('canvas');
        cv.width=x; cv.height=y;
        const c=cv.getContext('2d',{willReadFrequently:true});
        if (im.data) {
          const aux=document.createElement('canvas');
          aux.width=im.width;aux.height=im.height;
          aux.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(im.data),im.width,im.height),0,0);
          c.drawImage(aux,0,0,x,y);
        } else c.drawImage(im,0,0,x,y);
        const pixeles=c.getImageData(0,0,x,y).data;
        enviar([-1,id,x,y]); enviar(pixeles);
      });
    }
    function dibujar(o,m,matriz,grupo,tinte) {
      const g=o.geometry, {position:p,normal,uv,color:col}=g.attributes;
      if (!p || !m?.visible || m.opacity<=0) return;
      const desde=Math.max(g.drawRange.start,grupo?.start||0);
      const n=Math.min(g.index?.count??p.count,g.drawRange.start+g.drawRange.count,
        grupo ? grupo.start+grupo.count : Infinity)-desde;
      if (n<1 || n>5000000) return;
      const tipo=o.isPoints?0:o.isLineSegments?1:o.isLineLoop?2:o.isLine?3:4;
      const usaColor=!!(m.vertexColors && col);
      const version=[p.version,normal?.version,uv?.version,col?.version,g.index?.version].join('/');
      const id=recurso([g.id,tipo,desde,n,usaColor].join(':'),version,-3,id=>{
        enviar([-2,id,tipo+(usaColor?8:0),n]);
        const v=new Float32Array(12*n);
        for(let i=0,k=0;i<n;++i,k+=12) {
          const j=g.index?g.index.getX(desde+i):desde+i;
          v[k]=p.getX(j); v[k+1]=p.getY(j); v[k+2]=p.getZ(j);
          if(normal) {v[k+3]=normal.getX(j);v[k+4]=normal.getY(j);v[k+5]=normal.getZ(j);}
          if(uv) {v[k+6]=uv.getX(j);v[k+7]=uv.getY(j);}
          if(usaColor) {
            v[k+8]=Math.sqrt(col.getX(j));v[k+9]=Math.sqrt(col.getY(j));v[k+10]=Math.sqrt(col.getZ(j));
            v[k+11]=col.itemSize===4?col.getW(j):1;
          }
        }
        enviar(v);
      });
      const esfera=new Sphere();
      if(o.frustumCulled) {
        if(!g.boundingSphere)g.computeBoundingSphere();
        esfera.copy(g.boundingSphere).applyMatrix4(matriz);
      }
      const mapa=uv?textura(m):0;
      if (mapa && m.map.matrixAutoUpdate) m.map.updateMatrix();
      const a=m.map?.matrix.elements||[1,0,0,0,1,0,0,0,1], flip=m.map?.flipY;
      let padre=o;
      while(padre && padre.userData.nodoId===undefined)padre=padre.parent;
      const props=padre && escena.nodos.get(padre.userData.nodoId)?.props;
      const distancia=Math.min(5000,Math.max(0,Number(props?.distancia_dibujo)||0));
      const flags=(tipo!==4||m.isMeshBasicMaterial||!normal?1:0)+(!m.depthTest?2:0)+(!m.depthWrite?4:0)+(!o.castShadow?8:0)+(!o.receiveShadow?16:0);
      const rgb=color((m.color||blanco).clone().multiply(tinte||blanco));
      const em=m.emissive?m.emissive.clone().multiplyScalar(m.emissiveIntensity).toArray():[0,0,0];
      enviar([id,flags,mapa,tipo===4?Math.floor(n/3):0,...rgb,m.opacity,...matriz.elements,
        ...esfera.center.toArray(),esfera.radius,a[0],flip?-a[1]:a[1],a[3],flip?-a[4]:a[4],a[6],flip?1-a[7]:a[7],
        ...em,1,m.alphaTest||0,distancia]);
    }

    escena.scene.traverseVisible(o=>{
      if (o.isLight && !o.isHemisphereLight && !o.isAmbientLight && o.intensity>0) luces.push(o);
      if (!o.geometry || !o.material || !o.layers.test(camara.layers)) return;
      const lista=o.material.depthTest===false?ayudas:o.material.transparent?transparentes:opacos;
      lista.push(o);
    });
    luces.sort((a,b)=>Number(!!b.isDirectionalLight)-Number(!!a.isDirectionalLight) ||
      a.position.distanceToSquared(camara.position)-b.position.distanceToSquared(camara.position));
    luces.splice(maxLuces);
    const amb=Math.min(.92,Math.max(.1,.18+escena.hemi.intensity*.46));
    const fondo=new Color(escena.entornoProps?.horizonte || '#192721');
    enviar([w,h,modo,luces.length,...color(fondo),1,amb,amb,amb,1,...camara.projectionMatrix.elements,...camara.matrixWorldInverse.elements]);
    for(const l of luces) {
      const p=l.getWorldPosition(new Vector3());
      if(l.isDirectionalLight)p.sub(l.target.getWorldPosition(new Vector3())).normalize();
      const luz=l.color.clone().multiplyScalar(Math.min(4,l.intensity*(l.isDirectionalLight ? .37 : .24)));
      enviar([...p.toArray(),l.isDirectionalLight?0:1,...luz.toArray(),1,l.isDirectionalLight?0:.19,0,0,0]);
    }
    for (const o of [...opacos,...transparentes,...ayudas]) {
      function parte(matriz,tinte) {
        if(Array.isArray(o.material)) {
          for(const grupo of o.geometry.groups)dibujar(o,o.material[grupo.materialIndex],matriz,grupo,tinte);
        } else dibujar(o,o.material,matriz,null,tinte);
      }
      if(o.isInstancedMesh) {
        const mat=new Matrix4(), tinta=new Color();
        for(let i=0;i<o.count;i++){
          o.getMatrixAt(i,mat);
          if(o.instanceColor)o.getColorAt(i,tinta);
          parte(mat.premultiply(o.matrixWorld),tinta);
        }
      } else parte(o.matrixWorld,null);
    }
    for(const [clave,r] of cache) if(r.uso<turno-2){ enviar([r.tipo,r.id,0,0]); cache.delete(clave); }
    const paquete=new Uint8Array(total);
    let pos=0;
    for(const parte of ordenes) {
      paquete.set(new Uint8Array(parte.buffer,parte.byteOffset,parte.byteLength),pos);
      pos+=parte.byteLength;
    }
    return paquete;
  }

  async function cuadro(cv,escena,camara,modo,escala) {
    const rect=cv.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const k=Math.min(escala,4096/rect.width,4096/rect.height,Math.sqrt(8388608/(rect.width*rect.height)));
    const w=Math.max(1,Math.floor(rect.width*k)), h=Math.max(1,Math.floor(rect.height*k));
    const t=performance.now();
    const paquete=empaquetar(escena,camara,w,h,modo);
    const bytes=await api.cuadro(token,paquete);
    if(cerrado)return;
    if(!bytes || bytes.byteLength!==w*h*4+24)throw Error('El proceso de Rau dejó de responder.');
    if(cv.width!==w)cv.width=w;
    if(cv.height!==h)cv.height=h;
    cv.style.transform='scaleY(-1)';
    const pixeles=new Uint8ClampedArray(bytes.buffer,bytes.byteOffset+24,w*h*4);
    cv.getContext('2d',{alpha:false}).putImageData(new ImageData(pixeles,w,h),0,0);
    const [,envios,recortes,triangulos,mallas,mapas]=new Int32Array(bytes.buffer,bytes.byteOffset,6);
    cv.dataset.motor='Rau';
    cv.dataset.cuadro=String(turno);
    if (!cv.closest('.vista-camara')) {
      const ahora=performance.now();
      if(ahora-desde>500){ datos.fps=cuadros*1000/(ahora-desde);cuadros=0;desde=ahora; }
      cuadros++;
      let geometrias=0,texturas=0;
      for(const r of cache.values()) r.tipo===-3?geometrias++:texturas++;
      Object.assign(datos,{w,h,envios,recortes,triangulos,mallas,mapas,geometrias,texturas,k,ms:ahora-t,ultimo:ahora});
    }
  }
  return {
    datos,
    get ocupado(){return ocupado;},
    async pintar(cv,escena,camara,modo,calidad,previa,ayudantes,gizmo,texturas,luces) {
      if(ocupado || cerrado)return;
      ocupado=true;
      turno++;
      maxLuces = Math.max(1,Math.min(8,Math.floor(Number(luces)) || 8));
      limite=({baja:256,media:512,alta:1024,ultra:2048})[calidad]||1024;
      if (Number(texturas)>0) limite=Math.max(128,Math.min(limite,Number(texturas)));
      try {
        await cuadro(cv,escena,camara,({sin_luz:2,alambre:3,final:1})[modo]||0,
          (devicePixelRatio||1)*(({baja:.65,media:.85})[calidad] || 1));
        if(previa && !cerrado) {
          const ant=[ayudantes.visible,gizmo.visible];
          ayudantes.visible=gizmo.visible=false;
          let imagen;
          try {imagen=cuadro(previa.cv,escena,previa.camara,0,1);}
          finally {[ayudantes.visible,gizmo.visible]=ant;}
          await imagen;
        }
      } catch(e) {
        if(!cerrado)avisar('Visor Rau. '+e.message+' Puedes elegir el visor original en Sombreado.','error');
        cache.clear();
      } finally {ocupado=false;}
    },
    cerrar(){cerrado=true;api.cerrar(token);cache.clear();}
  };
}
