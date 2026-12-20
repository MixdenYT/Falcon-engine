import * as THREE from 'three';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { grafica } from './graficos-rau.js';
import { fragmentoRau } from './gpu/atmosfera.generado.js';

// La profundidad y las normales del GTAO se leen antes del bloom y del mapeo de tonos.
// Las tres opciones comparten una sola escritura HDR y no vuelven a dibujar geometría.
export function crearAtmosfera() {
  const uniformes = {};
  for (const k of ['tDiffuse', 'prof', 'normales', 'mapaSol', 'proy', 'inversa', 'mundo',
    'sombra', 'haciaSol', 'colorSol', 'ssr', 'contacto', 'volumen']) uniformes[k] = { value: null };
  return new ShaderPass({
    uniforms: uniformes,
    vertexShader: `
      varying vec2 uvEscena;
      void main(){ uvEscena = uv; gl_Position = vec4(position.xy, 0., 1.); }
    `,
    fragmentShader: `
      uniform sampler2D tDiffuse, prof, normales;
      uniform highp sampler2DShadow mapaSol;
      uniform mat4 proy, inversa, mundo, sombra;
      uniform vec3 haciaSol, colorSol;
      uniform float ssr, contacto, volumen;
      varying vec2 uvEscena;
      vec3 vista(vec2 uv, float z){
        vec4 p = inversa * vec4(vec3(uv, z)*2.-1., 1.);
        return p.xyz / p.w;
      }
      // Operaciones de dispositivo para gpu/atmosfera.rau.
      vec4 base;
      float punto_gpu(vec3 a,vec3 b){return dot(a,b);}
      vec3 mover_gpu(vec3 p,vec3 d,float t){return p+d*t;}
      vec3 proyectar_gpu(vec3 p){
        vec4 c=proy*vec4(p,1.);
        return vec3(c.xy/c.w*.5+.5,c.w>0. && abs(c.z)<=c.w ? 1. : 0.);
      }
      bool valido_gpu(vec3 p){return p.z>0.;}
      float borde_gpu(vec3 p){
        vec2 d=min(p.xy,1.-p.xy);
        return smoothstep(0.,.075,min(d.x,d.y));
      }
      float profundidad_gpu(vec3 p){return vista(p.xy,texture2D(prof,p.xy).r).z;}
      float z_gpu(vec3 p){return p.z;}
      vec3 impacto_gpu(vec3 p,float f){return vec3(p.xy,f);}
      vec3 cero_gpu(){return vec3(0.);}
      float profundidad_actual(){return texture2D(prof,uvEscena).r;}
      vec3 posicion_gpu(){return vista(uvEscena,profundidad_actual());}
      vec3 normal_gpu(){return normalize(texture2D(normales,uvEscena).xyz*2.-1.);}
      vec3 sol_gpu(){return haciaSol;}
      float vertical_gpu(vec3 n){return (mat3(mundo)*n).y;}
      vec3 unitario_gpu(vec3 p){return normalize(p);}
      vec3 reflejar_gpu(vec3 v,vec3 n){return reflect(v,n);}
      float longitud_gpu(vec3 p){return length(p);}
      vec3 escalar_gpu(vec3 p,float f){return p*f;}
      float ruido_gpu(){return fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711,.005837))));}
      float visibilidad_gpu(vec3 p){
        vec3 q=(sombra*mundo*vec4(p,1.)).xyz;
        if(all(greaterThan(q,vec3(0.))) && all(lessThan(q,vec3(1.)))) return texture(mapaSol,q);
        return 0.;
      }
      float cuarta_gpu(float t){return pow(t,4.);}
      float exponencial_gpu(float t){return exp(t);}
      float suave_gpu(float a,float b,float t){return smoothstep(a,b,t);}
      float fuerza_contacto(){return contacto;}
      float fuerza_reflejo(){return ssr;}
      float fuerza_volumen(){return volumen;}
      void oscurecer_gpu(float t){base.rgb*=t;}
      void mezclar_gpu(vec3 p,float t){base.rgb=mix(base.rgb,texture2D(tDiffuse,p.xy).rgb,t);}
      void iluminar_gpu(float t){base.rgb+=colorSol*t;}
      ${fragmentoRau}
      void main(){
        base=texture2D(tDiffuse,uvEscena);
        fragmento();
        gl_FragColor=base;
      }
    `,
  });
}

const limitar = v => grafica.intensidad(Number(v) || 0);
export function ajustarAtmosfera(paso, ao, cam, luces, ent) {
  const sol = [...luces.keys()].find(l => l.isDirectionalLight && l.visible && l.intensity > 0 && l.castShadow && l.shadow.map?.depthTexture?.compareFunction != null);
  const u = paso.uniforms;
  u.ssr.value = limitar(ent.ssr_suelo);
  u.contacto.value = sol ? limitar(ent.sombras_contacto) : 0;
  u.volumen.value = sol ? limitar(ent.luz_volumetrica) : 0;
  paso.enabled = !!grafica.usar_atmosfera(!!cam.isPerspectiveCamera, !!sol, u.ssr.value, u.contacto.value, u.volumen.value);
  if (!paso.enabled) return;
  u.prof.value = ao.depthTexture;
  u.normales.value = ao.normalTexture;
  u.proy.value = cam.projectionMatrix;
  u.inversa.value = cam.projectionMatrixInverse;
  u.mundo.value = cam.matrixWorld;
  u.mapaSol.value = sol?.shadow.map.depthTexture ?? null;
  u.sombra.value = sol?.shadow.matrix ?? new THREE.Matrix4();
  u.haciaSol.value = new THREE.Vector3();
  u.colorSol.value = new THREE.Color();
  if (sol) {
    u.haciaSol.value.setFromMatrixPosition(sol.matrixWorld).sub(new THREE.Vector3().setFromMatrixPosition(sol.target.matrixWorld)).transformDirection(cam.matrixWorldInverse);
    u.colorSol.value.copy(sol.color).multiplyScalar(grafica.fuerza_solar(sol.intensity));
  }
}
