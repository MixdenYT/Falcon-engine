// Generado desde gpu/atmosfera.rau por compilar-nucleo-rau.mjs.
export const fragmentoRau = `
vec3 trazar(vec3 p, vec3 direccion, float alcance, int pasos) {
  float anterior = 0.0;
  for (int indice=0; indice<24; ++indice) {
    if (indice >= pasos) {
      break;
    }
    float t = float(indice + 1) / float(pasos);
    float actual = alcance * t * t + 0.025;
    vec3 q = mover_gpu(p, direccion, actual);
    vec3 uv = proyectar_gpu(q);
    if (! valido_gpu(uv)) {
      break;
    }
    float f = borde_gpu(uv);
    if (f <= 0.0) {
      break;
    }
    float delta = profundidad_gpu(uv) - z_gpu(q);
    if (delta > 0.001 && delta < 0.08 + actual - anterior) {
      if (pasos > 8) {
        float izq = anterior;
        float der = actual;
        for (int j=0; j<5; ++j) {
          float mitad = (izq + der) * 0.5;
          vec3 muestra = mover_gpu(p, direccion, mitad);
          vec3 u = proyectar_gpu(muestra);
          if (profundidad_gpu(u) > z_gpu(muestra)) {
            der = mitad;
            uv = u;
          }
          else {
            izq = mitad;
          }
        }
        t = sqrt(der / alcance);
      }
      return impacto_gpu(uv, f * max(0.0, 1.0 - t * t));
    }
    anterior = actual;
  }
  return cero_gpu();
}
void fragmento() {
  vec3 p = posicion_gpu();
  vec3 n = normal_gpu();
  vec3 sol = sol_gpu();
  vec3 vista = unitario_gpu(p);
  if (profundidad_actual() < 0.99999) {
    if (fuerza_contacto() > 0.0 && punto_gpu(n, sol) > 0.0) {
      vec3 oclusion = trazar(mover_gpu(p, n, 0.025), sol, 0.48, 8);
      oscurecer_gpu(1.0 - z_gpu(oclusion) * fuerza_contacto() * 0.48);
    }
    float suelo = suave_gpu(0.86, 0.99, vertical_gpu(n));
    if (fuerza_reflejo() > 0.0 && suelo > 0.0) {
      vec3 impacto = trazar(mover_gpu(p, n, 0.045), reflejar_gpu(vista, n), 12.0, 24);
      float fresnel = 0.14 + 0.86 * cuarta_gpu(1.0 - min(1.0, max(0.0, -punto_gpu(vista, n))));
      mezclar_gpu(impacto, fuerza_reflejo() * suelo * z_gpu(impacto) * fresnel);
    }
  }
  if (fuerza_volumen() > 0.0) {
    float distancia = min(longitud_gpu(p), 42.0);
    vec3 paso = escalar_gpu(vista, distancia / 16.0);
    float luz = 0.0;
    float ruido = ruido_gpu();
    for (int i=0; i<16; ++i) {
      luz += visibilidad_gpu(escalar_gpu(paso, float(i) + ruido));
    }
    float fase = 0.28 + 0.72 * cuarta_gpu(max(punto_gpu(vista, sol), 0.0));
    iluminar_gpu(fuerza_volumen() * fase * (1.0 - exponencial_gpu(-distancia * 0.055)) * luz / 16.0);
  }
}
`;
