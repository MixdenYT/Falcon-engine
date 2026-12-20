// Los motores que suenan en un Coche3D («Motor» en su Inspector): los datos de cada uno para el simulador de
// src/motor/rau/motor_sonido.rau (cilindros, medidas, levas, orden de encendido, por dónde respira y sus escapes) y
// la respuesta al impulso de su escape (el timbre del tubo y del silencioso), que se genera aquí con una fórmula:
// no se usa ninguna grabación.
//
// El método de simulación es el de Engine Simulator, de Ange Yaghi (licencia MIT; THIRD_PARTY_NOTICES.md). Sus
// respuestas al impulso son grabaciones y no van aquí: las de este archivo son propias.

/**
 * `orden`: el orden de encendido (los cilindros se numeran desde 1). `escape`: a qué escape da cada cilindro (0 o 1,
 * en el orden de los cilindros). `tubos`: el largo de cada tubo primario (m), al que se suma `largo` (lo que queda
 * hasta la boca del escape). Las áreas son eficaces (m²) y los volúmenes, en m³.
 */
export const MOTORES = {
  v8: {
    nombre: 'V8 de 5,8 litros',
    descripcion: 'Ocho cilindros en V con el cigüeñal en cruz y un escape por bancada: cada lado enciende a destiempo, y de ahí su borboteo.',
    cilindros: 8, diametro: 0.1016, carrera: 0.0889, biela: 0.152, compresion: 11,
    levas: { centroEscape: 112, duraEscape: 292, centroAdmision: 108, duraAdmision: 286, avance: 32 },
    orden: [1, 8, 4, 3, 6, 5, 7, 2],
    escape: [0, 1, 0, 1, 0, 1, 0, 1],
    tubos: [0.78, 0.84, 0.9, 0.76, 0.86, 0.92, 0.8, 0.88], largo: 1.1, volumenTubo: 0.0011,
    respira: { escape: 0.00092, admision: 0.00125, primario: 0.0009, salida: 0.003, mariposa: 0.006, pleno: 0.004, colector: 0.003 },
    ralenti: 850, corte: 7200,
    respuesta: { largo: 1.9, reflejo: 0.62, brillo: 5200, cola: 0.07, modos: [[92, 0.05, 0.5], [185, 0.04, 0.35], [410, 0.03, 0.22], [980, 0.018, 0.16], [2100, 0.01, 0.1]], ruido: 0.16 },
    volumen: 1,
  },
  l4: {
    nombre: 'Cuatro en línea de 2,0 litros',
    descripcion: 'Cuatro cilindros que encienden cada media vuelta y un solo escape, con silencioso: un zumbido limpio que se afila al subir de vueltas.',
    cilindros: 4, diametro: 0.086, carrera: 0.086, biela: 0.144, compresion: 10.5,
    levas: { centroEscape: 110, duraEscape: 268, centroAdmision: 112, duraAdmision: 262, avance: 28 },
    orden: [1, 3, 4, 2],
    escape: [0, 0, 0, 0],
    tubos: [0.42, 0.46, 0.46, 0.42], largo: 2.6, volumenTubo: 0.00045,
    respira: { escape: 0.00066, admision: 0.00086, primario: 0.0008, salida: 0.0021, mariposa: 0.0031, pleno: 0.0026, colector: 0.0028 },
    ralenti: 900, corte: 7600,
    respuesta: { largo: 3.1, reflejo: 0.4, brillo: 3200, cola: 0.05, modos: [[130, 0.05, 0.45], [265, 0.035, 0.3], [620, 0.02, 0.2], [1400, 0.012, 0.1]], ruido: 0.1 },
    volumen: 0.85,
  },
  v12: {
    nombre: 'V12 de 6,0 litros',
    descripcion: 'Doce cilindros que encienden cada sesenta grados y dos escapes cortos: no borbotea, sube como un solo tono y arriba aúlla.',
    cilindros: 12, diametro: 0.089, carrera: 0.08, biela: 0.15, compresion: 11.8,
    levas: { centroEscape: 108, duraEscape: 286, centroAdmision: 106, duraAdmision: 280, avance: 30 },
    orden: [1, 7, 5, 11, 3, 9, 6, 12, 2, 8, 4, 10],
    escape: [0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1],
    tubos: [0.5, 0.52, 0.54, 0.54, 0.52, 0.5, 0.5, 0.52, 0.54, 0.54, 0.52, 0.5], largo: 1.3, volumenTubo: 0.0006,
    respira: { escape: 0.00076, admision: 0.001, primario: 0.00085, salida: 0.0028, mariposa: 0.0075, pleno: 0.005, colector: 0.0026 },
    ralenti: 950, corte: 8600,
    respuesta: { largo: 1.5, reflejo: 0.55, brillo: 6500, cola: 0.045, modos: [[240, 0.03, 0.3], [520, 0.022, 0.3], [1150, 0.014, 0.22], [2600, 0.008, 0.14]], ruido: 0.12 },
    volumen: 0.9,
  },
};

/** Los pasos de simulación por segundo para un audio a `frecuencia` Hz: la cuarta parte (unos 12 000). */
export const pasosDe = (frecuencia) => frecuencia / 4;

/** Prepara el simulador de Rau (`S`: nucleo.sonidoMotor) con ese motor, a `pasos` pasos por segundo. */
export function prepararMotor(S, motor, pasos) {
  const l = motor.levas, r = motor.respira;
  S.empezar(pasos);
  // El pleno y los colectores se miden antes de crear los cilindros, que nacen ya llenos de aire.
  S.respira(r.escape, r.admision, r.primario, r.salida, r.mariposa, r.pleno, r.colector);
  S.motor(motor.cilindros, motor.diametro, motor.carrera, motor.biela, motor.compresion, motor.corte);
  S.levas(l.centroEscape, l.duraEscape, l.centroAdmision, l.duraAdmision, l.avance);
  S.respira(r.escape, r.admision, r.primario, r.salida, r.mariposa, r.pleno, r.colector);
  const cada = 720 / motor.cilindros;
  motor.orden.forEach((cilindro, k) => {
    const c = cilindro - 1;
    S.cilindro(c, k * cada, motor.escape[c], motor.tubos[c] + motor.largo, motor.volumenTubo, 1);
  });
}

/**
 * La respuesta al impulso del escape de un motor, a `frecuencia` Hz: el golpe directo, sus rebotes en el tubo (de
 * vuelta cada 2·largo/340 s, invertidos, como en un tubo abierto), unas resonancias que se apagan y una cola de ruido;
 * todo filtrado (lo que deja pasar el silencioso) y con la misma energía en todos los motores. Siempre sale igual.
 */
export function respuestaEscape(motor, frecuencia) {
  const p = motor.respuesta, n = Math.ceil(frecuencia * (p.cola * 6 + 0.02)), h = new Float32Array(n);
  let semilla = 4321 + motor.cilindros;
  const azar = () => (semilla = (semilla * 16807) % 2147483647) / 2147483647;
  h[0] = 1;
  const vuelta = 2 * p.largo / 340 * frecuencia;
  for (let k = 1, a = -p.reflejo; k * vuelta < n && Math.abs(a) > 0.01; k++, a *= -p.reflejo) {
    // El rebote cae entre dos muestras: se reparte.
    const x = k * vuelta, i = Math.floor(x), f = x - i;
    h[i] += a * (1 - f); if (i + 1 < n) h[i + 1] += a * f;
  }
  for (const [hz, dura, fuerza] of p.modos) {
    const fase = azar() * Math.PI * 2;
    for (let i = 1; i < n; i++) h[i] += fuerza * Math.exp(-i / (dura * frecuencia)) * Math.sin(2 * Math.PI * hz * i / frecuencia + fase) * 0.2;
  }
  for (let i = 1; i < n; i++) h[i] += p.ruido * (azar() * 2 - 1) * Math.exp(-i / (p.cola * frecuencia)) * 0.35;
  // El silencioso: dos pasos de filtro de paso bajo seguidos.
  const k = 1 - Math.exp(-2 * Math.PI * p.brillo / frecuencia);
  for (let vez = 0; vez < 2; vez++) { let y = 0; for (let i = 0; i < n; i++) { y += (h[i] - y) * k; h[i] = y; } }
  let energia = 0;
  for (let i = 0; i < n; i++) energia += h[i] * h[i];
  const escala = 1 / Math.sqrt(energia);
  for (let i = 0; i < n; i++) h[i] *= escala;
  return h;
}
