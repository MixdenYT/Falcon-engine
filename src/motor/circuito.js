// Plantilla «Circuito y túnel de viento»: un óvalo tipo NASCAR para conducir tres coches distintos (Coche3D, con su
// física completa: suspensión, neumáticos, choques y aire; y cada uno con su motor, que es el que suena), unos boxes
// donde cambiar de uno a otro, una grada con público (personajes 2D) y un túnel de viento que mide la aerodinámica
// del coche elegido.
// Casi todo son nodos corrientes de la escena (cubos, cilindros y esferas que se colocan con su posición y su
// rotación): la pista, los coches y hasta el humo del túnel. La grada, con su público, es un modelo hecho en Blender.
// Todo se ve igual con Lumbre y con el trazado de rayos.
import { crearNodo } from './tipos.js';
import { datosProyecto, escenaVacia } from './proyecto.js';
import { leerPropio } from '../rau/puente.js';

const N = (tipo, nombre, props = {}, hijos = [], extra = {}) => Object.assign(crearNodo(tipo, nombre, props, hijos), extra);
const RAD = Math.PI / 180;
const R = (x) => Math.round(x * 1e4) / 1e4;
const caja = (nombre, posicion, rotacion, escala, color, extra = {}) => N('Malla3D', nombre, { posicion: posicion.map(R), rotacion: rotacion.map(R), escala: escala.map(R), malla: 'cubo', color, rugosidad: 0.9, ...extra });
const adorno = { colision: 'ninguna' };

// ---------- El óvalo ----------
// Visto desde arriba, con el centro en el origen: dos rectas a lo largo de z (la de meta en x > 0, que se recorre
// hacia −z) unidas por dos curvas de 180° a izquierdas. El borde de dentro va a ras del césped y la pista sube
// hacia el muro de fuera: poco en las rectas y mucho en las curvas, con un tramo al final de cada recta donde el
// peralte cambia poco a poco.
// La pista son losas (cubos girados). Una losa es plana, así que donde cambia el peralte queda un escalón entre una
// y la siguiente, mayor cuanto más cerca del muro (con estas medidas, de unos 2 cm a 4 m del borde de dentro y de
// 7 cm junto al muro): por eso ese tramo va en losas cortas, y por eso se nota en la suspensión. En las curvas el
// peralte no cambia y las losas casan sin escalón (son caras de un cono).
export const OVALO = {
  recta: 450,          // largo de cada recta (m)
  radio: 142,          // del borde de dentro de las curvas (m)
  ancho: 14,
  peralteRecta: 5,     // grados
  peralteCurva: 21,
  transicion: 168,     // largo del tramo donde cambia el peralte, al principio y al final de cada recta (m)
  losa: 3,             // largo de cada losa de ese tramo (m)
  gradosLosa: 5,       // lo que abarca cada losa de las curvas
  alturaMuro: 1.1,
};
const ALTO = 0.03;     // el borde de dentro de la pista, sobre el césped
const ASFALTO = ['#3B3E44', '#40434A'];
// Lo pintado de blanco, sin llegar a blanco: al sol, un blanco puro deslumbra (el resplandor de Lumbre).
const PINTURA = '#BFC2C7';

/** El punto de la pista a `d` metros del borde de dentro y `sobre` metros por encima, en la sección que pasa por (x, z) con ese rumbo y ese peralte (grados). */
function enPista([x, z], rumbo, peralte, d, sobre = 0) {
  const c = Math.cos(peralte * RAD), s = Math.sin(peralte * RAD), ux = Math.cos(rumbo * RAD), uz = -Math.sin(rumbo * RAD);
  return [x + ux * (d * c - sobre * s), ALTO + d * s + sobre * c, z + uz * (d * c - sobre * s)];
}

/**
 * Una losa de pista: un cubo de `ancho` × `grosor` × `largo` cuya cara de arriba pasa por el borde de dentro en
 * (x, z) y sube hacia fuera con ese peralte. `rumbo` dice hacia dónde queda fuera (0: hacia +x; 90: hacia −z).
 */
function losa(nombre, punto, rumbo, peralte, largo, { desde = 0, ancho = OVALO.ancho, grosor = 1, sobre = 0, color = ASFALTO[0], extra = {}, cabeceo = 0 } = {}) {
  return caja(nombre, enPista(punto, rumbo, peralte, desde + ancho / 2, sobre - grosor / 2), [cabeceo, rumbo, peralte], [ancho, grosor, largo], color, extra);
}

function pistaOvalo() {
  const o = OVALO, piezas = [];
  // Tan gruesas que por fuera llegan al suelo también en las curvas: la pista es un terraplén macizo.
  const grosor = o.ancho * Math.tan(o.peralteCurva * RAD) + 0.4;
  const n = Math.round(o.transicion / o.losa), llano = o.recta - 2 * o.transicion, curvas = Math.round(180 / o.gradosLosa);
  // La primera losa de cada curva toca la pista a media losa de la recta: la última de la recta se alarga hasta
  // donde se cruzan las dos caras, para que no quede un escalón al entrar ni al salir de la curva.
  const solape = (o.radio + o.ancho) * Math.tan(o.gradosLosa / 4 * RAD);
  const muro = (nombre, [x, y, z], rotacion, largo, k = 0) => piezas.push(caja(nombre, [x, y + o.alturaMuro - 1.5, z], rotacion, [0.5, 3, largo], k % 2 ? '#9DA2AA' : '#B3B8BF'));
  for (const [lado, rumbo, nombre] of [[1, 0, 'Meta'], [-1, 180, 'Contra']]) {
    const x = lado * o.radio;
    piezas.push(losa('Recta' + nombre, [x, 0], rumbo, o.peralteRecta, llano + 0.02, { grosor }));
    muro('Muro' + nombre, enPista([x, 0], rumbo, o.peralteRecta, o.ancho + 0.25), [0, rumbo, 0], llano);
    for (const fin of [-1, 1]) {
      for (let k = 0; k < n; k++) {
        const peralte = o.peralteRecta + (o.peralteCurva - o.peralteRecta) * (k + 0.5) / n;
        const z = fin * (llano / 2 + (k + 0.5) * o.losa);
        // Al crecer el peralte, el centro de la pista sube: cada losa cabecea lo justo para seguir esa cuesta (un 1 %)
        // y así casa con la anterior y la siguiente por el centro. Sin cabeceo casaban solo por el borde de dentro y
        // el escalón crecía hasta 7 cm junto al muro; ahora es nulo en el centro y de 1 a 2 cm en los carriles.
        const cuesta = Math.atan(o.ancho / 2 * Math.cos(peralte * RAD) * (o.peralteCurva - o.peralteRecta) * RAD / o.transicion) / RAD;
        piezas.push(losa(`Cambio${nombre}${fin < 0 ? 'N' : 'S'}${k}`, [x, z], rumbo, peralte, o.losa + 0.02, { grosor, color: ASFALTO[k % 2], cabeceo: -lado * fin * cuesta }));
      }
      // Y una cuña con el peralte de la curva, sin cabeceo, hasta donde empieza su primera losa.
      piezas.push(losa(`Cambio${nombre}${fin < 0 ? 'N' : 'S'}Fin`, [x, fin * (o.recta / 2 + solape / 2)], rumbo, o.peralteCurva, solape + 0.02, { grosor, color: ASFALTO[n % 2] }));
      // El muro de ese tramo es una sola pieza inclinada que sigue al borde de fuera, que sube y se mete hacia dentro.
      const a = enPista([x, fin * llano / 2], rumbo, o.peralteRecta, o.ancho + 0.25), b = enPista([x, fin * o.recta / 2], rumbo, o.peralteCurva, o.ancho + 0.25);
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], largo = Math.hypot(...d);
      muro(`MuroCambio${nombre}${fin < 0 ? 'N' : 'S'}`, a.map((v, i) => (v + b[i]) / 2), [-Math.asin(d[1] / largo) / RAD, Math.atan2(d[0], d[2]) / RAD, 0], largo);
    }
  }
  for (const [fin, nombre] of [[-1, 'Norte'], [1, 'Sur']]) {
    for (let k = 0; k < curvas; k++) {
      const rumbo = (fin < 0 ? 0 : 180) + (k + 0.5) * o.gradosLosa;
      const punto = [o.radio * Math.cos(rumbo * RAD), fin * o.recta / 2 - o.radio * Math.sin(rumbo * RAD)];
      const fuera = o.radio + o.ancho * Math.cos(o.peralteCurva * RAD);
      piezas.push(losa(`Curva${nombre}${k}`, punto, rumbo, o.peralteCurva, 2 * fuera * Math.tan(o.gradosLosa / 2 * RAD) + 0.02, { grosor, color: ASFALTO[k % 2] }));
      muro(`MuroCurva${nombre}${k}`, enPista(punto, rumbo, o.peralteCurva, o.ancho + 0.25), [0, rumbo, 0], 2 * (fuera + 0.5) * Math.tan(o.gradosLosa / 2 * RAD) + 0.02, k);
    }
  }
  // La línea de meta, pintada (no choca), y tres badenes en la contrarrecta, por la parte de dentro, para ver
  // trabajar la suspensión: quien no quiera pisarlos pasa por fuera.
  piezas.push(losa('LineaMeta', [o.radio, 0], 0, o.peralteRecta, 1.2, { grosor: 0.02, sobre: 0.02, color: PINTURA, extra: adorno }));
  for (let k = 0; k < 3; k++) piezas.push(losa('Baden' + (k + 1), [-o.radio, -20 + 14 * k], 180, o.peralteRecta, 0.9, { desde: 0.5, ancho: 6, grosor: 0.3, sobre: 0.045, color: '#E3B23C' }));
  return piezas;
}

// ---------- Los coches ----------
// Un Coche3D: el nodo es el centro del chasis (1,7 × 0,6 × 4 m, mirando hacia −z) y sus hijos son lo que se ve. La
// carrocería no choca (lo hace el chasis) y las ruedas las mueve el motor por su nombre. La física pone las ruedas en
// el mismo sitio en todos (ejes a 2,7 m, 1,6 m de vía, neumáticos de 66 cm): lo que cambia de un coche a otro es la
// carrocería, la masa, el motor (que también es el que suena), el cambio, los neumáticos y lo que le hace el aire.
const NEGRO = '#17181A', CRISTAL = '#16222E', BLANCO = '#C8CBD0';
const EJE = 1.35, VIA = 0.8, RADIO_RUEDA = 0.33, PASO_RUEDA = [EJE - 0.43, EJE + 0.43], ALTO_PASO = 0.74;

/**
 * Las piezas de una carrocería. Se dan con su altura sobre el suelo y `cg` (la altura del nodo, el centro del chasis)
 * las pasa a las del nodo. El perfil del coche (capó, parabrisas, techo, luneta, maletero) se hace con planchas: cajas
 * tumbadas cuya cara de fuera pasa por dos puntos (z, altura) del perfil, de delante atrás, y que crecen hacia dentro.
 */
function taller(cg) {
  const pieza = (nombre, [x, h, z], tam, color, extra = {}) => caja(nombre, [x, h - cg, z], extra.rotacion || [0, 0, 0], tam, color, { rugosidad: 0.35, metalico: 0.3, ...adorno, ...extra });
  const par = (nombre, [x, h, z], tam, color, extra = {}) => [-1, 1].map(l => pieza(nombre + (l < 0 ? 'I' : 'D'), [l * x, h, z], tam, color, extra.rotacion ? { ...extra, rotacion: [extra.rotacion[0], l * extra.rotacion[1], l * extra.rotacion[2]] } : extra));
  const tramo = (nombre, z0, z1, h0, h1, ancho, color, extra) => pieza(nombre, [0, (h0 + h1) / 2, (z0 + z1) / 2], [ancho, h1 - h0, z1 - z0], color, extra);
  const plancha = (nombre, ancho, [z1, h1], [z2, h2], grosor, color, extra = {}) => {
    const dz = z2 - z1, dh = h2 - h1, largo = Math.hypot(dz, dh);
    return pieza(nombre, [extra.x || 0, (h1 + h2) / 2 - dz / largo * grosor / 2, (z1 + z2) / 2 + dh / largo * grosor / 2], [ancho, largo, grosor], color, { ...extra, rotacion: [Math.atan2(dz, dh) / RAD, 0, 0] });
  };
  /**
   * La cabina: parabrisas de A a B, techo de B a C y luneta de C a D (puntos del perfil), sobre una cintura a la
   * altura `cintura`. Los cristales son planchas tan gruesas que llenan la cuña que queda bajo ellas (de lado se ve
   * cristal, no un hueco), con un marco del color del coche; entre los dos, la caja de las ventanillas.
   */
  const cabina = (A, B, C, D, ancho, cintura, color, techo = color) => {
    const hTecho = Math.min(B[1], C[1]) - 0.04;
    const corte = ([z1, h1], [z2, h2]) => z1 + (hTecho - h1) * (z2 - z1) / (h2 - h1);
    const zDelante = corte(A, B), zDetras = corte(C, D);
    const hasta = ([z1, h1], [z2, h2], z, h) => { const dz = z2 - z1, dh = h2 - h1; return ((z - z1) * dh - (h - h1) * dz) / Math.hypot(dz, dh); };
    const bajar = ([z, h]) => [z, h - 0.015];
    return [
      plancha('Parabrisas', ancho - 0.12, A, B, Math.max(0.2, hasta(A, B, zDelante, cintura) + 0.01), CRISTAL, { rugosidad: 0.08, metalico: 0.6 }),
      plancha('MarcoParabrisas', ancho, bajar(A), bajar(B), 0.06, color),
      plancha('Techo', ancho, B, C, 0.07, techo),
      plancha('Luneta', ancho - 0.12, C, D, Math.max(0.2, hasta(C, D, zDetras, cintura) + 0.01), CRISTAL, { rugosidad: 0.08, metalico: 0.6 }),
      plancha('MarcoLuneta', ancho, bajar(C), bajar(D), 0.06, color),
      tramo('Ventanillas', zDelante, zDetras, cintura - 0.02, hTecho, ancho - 0.06, CRISTAL, { rugosidad: 0.08, metalico: 0.6 }),
      // El montante entre las dos puertas.
      ...par('Montante', [ancho / 2 - 0.025, (cintura + hTecho) / 2, (zDelante + zDetras) / 2 + 0.1], [0.03, hTecho - cintura, 0.1], color),
    ];
  };
  /** Una rueda: neumático, llanta y radios (para ver cómo gira, y cómo se bloquea con el freno de mano). */
  const rueda = (nombre, x, z, { ancho = 0.28, llanta = '#C9CDD3', fondo = '#2A2C30', radios = 2 } = {}) => N('Nodo3D', nombre, { posicion: [x, R(RADIO_RUEDA - cg), z] }, [
    N('Malla3D', 'Neumatico', { rotacion: [0, 0, 90], escala: [2 * RADIO_RUEDA, ancho, 2 * RADIO_RUEDA], malla: 'cilindro', color: NEGRO, rugosidad: 0.95, ...adorno }),
    N('Malla3D', 'Llanta', { rotacion: [0, 0, 90], escala: [0.44, ancho + 0.02, 0.44], malla: 'cilindro', color: fondo, metalico: 0.6, rugosidad: 0.4, ...adorno }),
    N('Malla3D', 'Buje', { rotacion: [0, 0, 90], escala: [0.12, ancho + 0.06, 0.12], malla: 'cilindro', color: llanta, metalico: 0.8, rugosidad: 0.3, ...adorno }),
    ...Array.from({ length: radios }, (_, k) => caja('Radio' + (k + 1), [0, 0, 0], [k * 180 / radios, 0, 0], [ancho + 0.04, 0.42, 0.07], llanta, { metalico: 0.8, rugosidad: 0.3, ...adorno })),
  ]);
  const ruedas = (op) => [rueda('RuedaDI', -VIA, -EJE, op), rueda('RuedaDD', VIA, -EJE, op), rueda('RuedaTI', -VIA, EJE, op), rueda('RuedaTD', VIA, EJE, op)];
  return { pieza, par, tramo, plancha, cabina, ruedas };
}

// De serie americana: una berlina grande y cuadrada, con un V8 de 5,8 litros. Pesa, empuja mucho desde abajo y el
// aire la frena bastante; su alerón es una simple tabla.
function carroceriaStock(cg) {
  const { pieza, par, tramo, plancha, cabina, ruedas } = taller(cg), rojo = '#C62828', granate = '#A31F1F', ancho = 1.9;
  return [
    tramo('Bajos', -2.2, 2.2, 0.2, 0.78, 1.3, NEGRO, { rugosidad: 0.8, metalico: 0 }),
    tramo('Morro', -2.25, -PASO_RUEDA[1], 0.16, 0.8, ancho, rojo),
    tramo('AletaDelante', -PASO_RUEDA[1], -PASO_RUEDA[0], ALTO_PASO, 0.82, ancho, rojo),
    tramo('Puertas', -PASO_RUEDA[0], PASO_RUEDA[0], 0.16, 0.9, ancho, rojo),
    tramo('AletaDetras', PASO_RUEDA[0], PASO_RUEDA[1], ALTO_PASO, 0.9, ancho, rojo),
    tramo('Cola', PASO_RUEDA[1], 2.25, 0.2, 0.86, ancho, rojo),
    plancha('Capo', ancho - 0.06, [-2.25, 0.8], [-0.85, 0.92], 0.12, rojo),
    ...cabina([-0.85, 0.92], [-0.25, 1.3], [0.85, 1.3], [1.65, 0.93], 1.5, 0.9, rojo, granate),
    plancha('Maletero', ancho - 0.06, [1.65, 0.93], [2.25, 0.88], 0.12, rojo),
    // Dos franjas blancas de punta a punta, y el dorsal en el techo y en las puertas.
    ...[-0.24, 0.24].flatMap((x, k) => [
      plancha('FranjaCapo' + (k + 1), 0.2, [-2.25, 0.806], [-0.85, 0.926], 0.02, BLANCO, { x, rugosidad: 0.6, metalico: 0 }),
      plancha('FranjaMaletero' + (k + 1), 0.2, [1.65, 0.936], [2.25, 0.886], 0.02, BLANCO, { x, rugosidad: 0.6, metalico: 0 }),
    ]),
    pieza('Dorsal', [0, 1.305, 0.3], [0.8, 0.02, 0.8], BLANCO, { rugosidad: 0.9, metalico: 0 }),
    ...par('DorsalPuerta', [ancho / 2, 0.56, 0.05], [0.02, 0.4, 0.75], BLANCO, { rugosidad: 0.9, metalico: 0 }),
    pieza('Rejilla', [0, 0.5, -2.26], [1.25, 0.24, 0.04], NEGRO, { rugosidad: 0.7 }),
    ...par('Faro', [0.76, 0.66, -2.26], [0.3, 0.13, 0.04], '#CFCBB8', { rugosidad: 0.15, metalico: 0.5 }),
    pieza('Faldon', [0, 0.15, -2.3], [ancho + 0.04, 0.04, 0.3], NEGRO),
    pieza('Parachoques', [0, 0.36, 2.27], [ancho - 0.1, 0.16, 0.05], NEGRO, { rugosidad: 0.6 }),
    ...par('Piloto', [0.72, 0.7, 2.26], [0.36, 0.12, 0.04], '#C01818', { rugosidad: 0.2 }),
    plancha('Aleron', ancho - 0.16, [2.13, 0.87], [2.27, 1.07], 0.04, NEGRO),
    ...par('Escape', [ancho / 2, 0.22, 0.55], [0.1, 0.12, 0.1], '#8C9198', { malla: 'cilindro', rotacion: [0, 0, 90], metalico: 0.9, rugosidad: 0.3 }),
    ...par('Retrovisor', [0.82, 0.99, -0.55], [0.16, 0.09, 0.07], rojo),
    ...ruedas({ ancho: 0.3, llanta: '#E3B23C', radios: 2 }),
  ];
}

// Un turismo de carreras: compacto, de dos volúmenes, con un cuatro en línea de 2,0 litros que hay que llevar alto
// de vueltas. Es el más ligero y el que mejor frena y gira; en la recta le falta motor.
function carroceriaTurismo(cg) {
  const { pieza, par, tramo, plancha, cabina, ruedas } = taller(cg), azul = '#1565C0', ancho = 1.86;
  return [
    tramo('Bajos', -2, 1.95, 0.19, 0.7, 1.3, NEGRO, { rugosidad: 0.8, metalico: 0 }),
    tramo('Morro', -2.05, -PASO_RUEDA[1], 0.15, 0.72, ancho, azul),
    tramo('AletaDelante', -PASO_RUEDA[1], -PASO_RUEDA[0], ALTO_PASO, 0.78, ancho, azul),
    tramo('Puertas', -PASO_RUEDA[0], PASO_RUEDA[0], 0.15, 0.92, ancho, azul),
    tramo('AletaDetras', PASO_RUEDA[0], PASO_RUEDA[1], ALTO_PASO, 0.98, ancho, azul),
    tramo('Cola', PASO_RUEDA[1], 2, 0.22, 0.9, ancho, azul),
    plancha('Capo', ancho - 0.06, [-2.05, 0.74], [-1, 0.92], 0.12, azul),
    ...cabina([-1, 0.92], [-0.4, 1.38], [1.2, 1.36], [1.8, 0.98], 1.5, 0.92, azul, BLANCO),
    plancha('Porton', ancho - 0.06, [1.8, 0.98], [2, 0.9], 0.1, azul),
    // Las aletas ensanchadas, el faldón y una franja blanca por los bajos.
    ...par('PasoDelante', [ancho / 2 + 0.02, 0.77, -EJE], [0.06, 0.08, 0.92], NEGRO, { rugosidad: 0.7, metalico: 0 }),
    ...par('PasoDetras', [ancho / 2 + 0.02, 0.77, EJE], [0.06, 0.08, 0.92], NEGRO, { rugosidad: 0.7, metalico: 0 }),
    ...par('Taloneras', [ancho / 2, 0.24, 0], [0.04, 0.12, 2 * PASO_RUEDA[0]], BLANCO, { rugosidad: 0.6, metalico: 0 }),
    ...par('DorsalPuerta', [ancho / 2, 0.6, 0], [0.02, 0.36, 0.6], BLANCO, { rugosidad: 0.9, metalico: 0 }),
    plancha('FranjaCapo', 0.5, [-2.05, 0.746], [-1, 0.926], 0.02, BLANCO, { rugosidad: 0.6, metalico: 0 }),
    pieza('Rejilla', [0, 0.42, -2.06], [1.3, 0.3, 0.04], NEGRO, { rugosidad: 0.7 }),
    ...par('Faro', [0.7, 0.64, -2.06], [0.34, 0.1, 0.04], '#CFCBB8', { rugosidad: 0.15, metalico: 0.5 }),
    pieza('Faldon', [0, 0.13, -2.12], [ancho + 0.06, 0.04, 0.36], NEGRO),
    ...par('Piloto', [0.74, 0.8, 2.01], [0.26, 0.12, 0.04], '#C01818', { rugosidad: 0.2 }),
    pieza('Difusor', [0, 0.27, 1.98], [1.3, 0.14, 0.1], NEGRO, { rugosidad: 0.7 }),
    pieza('Escape', [0.4, 0.3, 2.04], [0.09, 0.14, 0.09], '#8C9198', { malla: 'cilindro', rotacion: [90, 0, 0], metalico: 0.9, rugosidad: 0.3 }),
    // El alerón, a la altura del techo, sobre dos soportes y con sus dos derivas.
    pieza('Aleron', [0, 1.44, 1.82], [1.66, 0.04, 0.34], NEGRO, { rotacion: [-8, 0, 0] }),
    ...par('SoporteAleron', [0.5, 1.28, 1.74], [0.04, 0.32, 0.16], NEGRO),
    ...par('DerivaAleron', [0.83, 1.42, 1.82], [0.03, 0.2, 0.42], azul),
    ...par('Retrovisor', [0.8, 1.02, -0.72], [0.16, 0.09, 0.07], BLANCO),
    ...ruedas({ ancho: 0.26, llanta: BLANCO, radios: 3 }),
  ];
}

// Un gran turismo de motor central: bajo, ancho y afilado, con un V12 de 6,0 litros que sube hasta 8.600 vueltas.
// El más rápido de los tres, y el que más aprieta el aire contra el suelo.
function carroceriaGT(cg) {
  const { pieza, par, tramo, plancha, cabina, ruedas } = taller(cg), amarillo = '#F2B01E', ancho = 1.96, aleta = ancho / 2 - 0.63;
  const lados = (nombre, z0, z1, h0, h1) => par(nombre, [0.63 + aleta / 2, (h0 + h1) / 2, (z0 + z1) / 2], [aleta, h1 - h0, z1 - z0], amarillo);
  return [
    tramo('Bajos', -2.2, 2.2, 0.15, 0.56, 1.3, NEGRO, { rugosidad: 0.8, metalico: 0 }),
    tramo('Morro', -2.25, -PASO_RUEDA[1], 0.11, 0.58, ancho, amarillo),
    // Las aletas de delante suben por encima del capó, que baja entre ellas hasta el morro.
    ...lados('AletaDelante', -PASO_RUEDA[1], -PASO_RUEDA[0], 0.72, 0.8),
    ...[-1, 1].map(l => plancha('SubidaAleta' + (l < 0 ? 'I' : 'D'), aleta, [-2.25, 0.58], [-PASO_RUEDA[1] + 0.02, 0.8], 0.2, amarillo, { x: l * (0.63 + aleta / 2) })),
    plancha('Capo', 1.28, [-2.25, 0.58], [-0.75, 0.8], 0.25, amarillo),
    tramo('Puertas', -PASO_RUEDA[0], PASO_RUEDA[0], 0.11, 0.8, ancho, amarillo),
    tramo('AletaDetras', PASO_RUEDA[0], PASO_RUEDA[1], 0.72, 0.92, ancho, amarillo),
    tramo('Cola', PASO_RUEDA[1], 2.25, 0.32, 0.88, ancho, amarillo),
    ...cabina([-0.75, 0.8], [0, 1.14], [0.75, 1.13], [1.55, 0.92], 1.44, 0.8, amarillo, NEGRO),
    plancha('TapaMotor', ancho - 0.06, [1.55, 0.92], [2.25, 0.88], 0.1, amarillo),
    // Una franja negra de punta a punta, las tomas de aire de los lados y las rejillas del motor.
    plancha('FranjaCapo', 0.34, [-2.25, 0.586], [-0.75, 0.806], 0.02, NEGRO, { rugosidad: 0.6, metalico: 0 }),
    plancha('FranjaMotor', 0.34, [1.55, 0.926], [2.25, 0.886], 0.02, NEGRO, { rugosidad: 0.6, metalico: 0 }),
    ...par('Toma', [ancho / 2, 0.5, 0.6], [0.03, 0.26, 0.56], NEGRO, { rugosidad: 0.8, metalico: 0 }),
    ...[0, 1, 2].map(k => plancha('Rejilla' + (k + 1), 0.9, [0.95 + 0.2 * k, 1.085 - 0.0525 * k], [1.05 + 0.2 * k, 1.059 - 0.0525 * k], 0.02, NEGRO, { rugosidad: 0.8, metalico: 0 })),
    pieza('Boca', [0, 0.3, -2.26], [1.4, 0.2, 0.04], NEGRO, { rugosidad: 0.7 }),
    ...par('Faro', [0.74, 0.5, -2.26], [0.36, 0.07, 0.04], '#CFCBB8', { rugosidad: 0.15, metalico: 0.5 }),
    pieza('Faldon', [0, 0.1, -2.3], [ancho + 0.06, 0.03, 0.34], NEGRO),
    pieza('Difusor', [0, 0.22, 2.2], [1.5, 0.2, 0.16], NEGRO, { rugosidad: 0.7 }),
    pieza('Pilotos', [0, 0.72, 2.26], [1.7, 0.05, 0.04], '#C01818', { rugosidad: 0.2 }),
    ...[-0.36, -0.2, 0.2, 0.36].map((x, k) => pieza('Escape' + (k + 1), [x, 0.46, 2.27], [0.1, 0.12, 0.1], '#8C9198', { malla: 'cilindro', rotacion: [90, 0, 0], metalico: 0.9, rugosidad: 0.3 })),
    pieza('Aleron', [0, 1.16, 2.08], [ancho - 0.06, 0.04, 0.4], NEGRO, { rotacion: [-10, 0, 0] }),
    ...par('SoporteAleron', [0.55, 1.02, 2.02], [0.04, 0.26, 0.2], NEGRO),
    ...par('DerivaAleron', [ancho / 2 - 0.03, 1.13, 2.08], [0.03, 0.24, 0.48], amarillo),
    ...par('Retrovisor', [0.8, 0.9, -0.5], [0.16, 0.08, 0.07], NEGRO),
    ...ruedas({ ancho: 0.34, llanta: '#B9BEC6', fondo: '#1F2125', radios: 3 }),
  ];
}

/**
 * Los tres coches de la plantilla, por orden (el 1, el 2 y el 3 de los boxes): su nodo, lo que dice de él el
 * salpicadero y sus números. `centro_gravedad` es la altura a la que queda el nodo sobre el suelo.
 */
export const COCHES = [
  { nombre: 'Stock', cartel: 'Stock V8', color: '#C62828', carroceria: carroceriaStock, props: { motor: 'v8', masa: 1400, centro_gravedad: 0.45, par_motor: 320, relacion_final: 3, agarre: 1.25, area_frontal: 2.2, cx: 0.42, cz_delante: 0.2, cz_detras: 0.32 } },
  { nombre: 'Turismo', cartel: 'Turismo 2.0', color: '#1565C0', carroceria: carroceriaTurismo, props: { motor: 'l4', masa: 1050, centro_gravedad: 0.45, par_motor: 215, relacion_final: 3.7, agarre: 1.35, area_frontal: 2, cx: 0.36, cz_delante: 0.16, cz_detras: 0.26 } },
  { nombre: 'GT', cartel: 'GT V12', color: '#F2B01E', carroceria: carroceriaGT, props: { motor: 'v12', masa: 1250, centro_gravedad: 0.42, par_motor: 400, relacion_final: 3.1, agarre: 1.45, area_frontal: 1.9, cx: 0.34, cz_delante: 0.32, cz_detras: 0.5 } },
];

function coche(cual, posicion, rotacion, props = {}) {
  const c = COCHES[cual];
  return N('Coche3D', c.nombre, { posicion: posicion.map(R), rotacion: rotacion.map(R), ...c.props, ...props }, c.carroceria(c.props.centro_gravedad), { grupos: ['coches'] });
}

// ---------- Los boxes ----------
// Por dentro de la recta de meta: una explanada a ras del borde de dentro de la pista (se entra y se sale por donde
// se quiera), tres garajes y una plaza pintada delante de cada uno, con el color de su coche y tantas rayas como su
// número. El script (boxes.rau) deja cambiar de coche dentro de la explanada.
export const BOXES = { x0: 103.5, largo: 140, plaza: 123, plazas: [16, 0, -16] };

function boxes() {
  const o = OVALO, b = BOXES, ancho = o.radio - b.x0, pintura = { rugosidad: 0.8, ...adorno };
  const piezas = [
    caja('CalleBoxes', [b.x0 + ancho / 2, ALTO - 0.25, 0], [0, 0, 0], [ancho, 0.5, b.largo], '#565A60'),
    caja('LineaBoxes', [o.radio - 0.8, ALTO + 0.002, 0], [0, 0, 0], [0.2, 0.02, b.largo], PINTURA, pintura),
    // Los garajes: la pared del fondo, los tabiques, la cubierta y un rótulo del color de cada coche.
    caja('FondoGarajes', [b.x0 + 0.7, 2.4, 0], [0, 0, 0], [0.4, 4.8, 49], '#AEB3BA'),
    ...[-24, -8, 8, 24].map((z, k) => caja('Tabique' + (k + 1), [b.x0 + 6.5, 2.25, z], [0, 0, 0], [12, 4.5, 0.4], '#AEB3BA')),
    caja('Cubierta', [b.x0 + 7, 4.65, 0], [0, 0, 0], [14, 0.3, 49.4], '#9AA0A8'),
  ];
  b.plazas.forEach((z, k) => {
    const color = COCHES[k].color;
    piezas.push(caja('Rotulo' + (k + 1), [b.x0 + 12.8, 4, z], [0, 0, 0], [0.3, 1, 15.6], color, adorno));
    piezas.push(N('Nodo3D', 'Plaza' + (k + 1), { posicion: [b.plaza, ALTO, z] }, [
      caja('Izquierda', [0, 0.002, -1.4], [0, 0, 0], [5.4, 0.02, 0.14], color, pintura),
      caja('Derecha', [0, 0.002, 1.4], [0, 0, 0], [5.4, 0.02, 0.14], color, pintura),
      caja('Tope', [-2.7, 0.002, 0], [0, 0, 0], [0.14, 0.02, 2.94], color, pintura),
      ...Array.from({ length: k + 1 }, (_, r) => caja('Raya' + (r + 1), [3.6, 0.002, (r - k / 2) * 0.45], [0, 0, 0], [1.1, 0.02, 0.18], PINTURA, pintura)),
    ]));
  });
  return N('Nodo3D', 'Boxes', {}, piezas, { script: 'scripts/boxes.rau' });
}

// ---------- La grada ----------
// Por fuera del muro de la recta de meta. Es un solo modelo, hecho en Blender (herramientas/grada: `node
// herramientas/grada/hacer.mjs` lo rehace): diez escalones con sus escaleras, la barandilla, la cubierta, las
// pancartas y el público, que son personajes 2D (una textura con transparencia en planos, de pie en cada escalón).
// Su origen está en el suelo, en el centro del borde de delante, y su x se aleja de la pista.
const GRADA = { x: 160, modelo: 'modelos/grada.glb' };

function grada() {
  return N('Malla3D', 'Grada', { posicion: [GRADA.x, 0, 0], malla: GRADA.modelo, colision: 'caja' });
}

const etiqueta = (nombre, y, tam, texto, color = '#F4F6F8', extra = {}) => N('Etiqueta', nombre, { posicion: [36, y], tam, texto, color, ...extra });

// ---------- Los scripts ----------
const SCRIPTS = {
  salpicadero: `# salpicadero.rau · lo que marca el coche: velocidad, marcha, régimen y lo que le hace el aire
clase Salpicadero extiende Interfaz:
    punta = 0.0

    cuando se_pulsa("reiniciar"):
        reiniciar_nivel()

    cuando se_pulsa("accion"):
        cambiar_escena("tunel")

    cuando se_actualiza(delta):
        coche = conducido()
        punta = maximo(punta, coche.velocidad_kmh)
        yo.hijo("Velocidad").texto = texto(redondear(coche.velocidad_kmh)) + " km/h"
        yo.hijo("Motor").texto = texto(coche.marcha) + "ª · " + texto(redondear(coche.rpm / 100.0) * 100) + " rpm · punta " + texto(redondear(punta)) + " km/h"
        # La resistencia y la carga crecen con el cuadrado de la velocidad: a 200 km/h son cuatro veces las de 100.
        yo.hijo("Aire").texto = "Aire: frena " + texto(redondear(coche.resistencia_aire)) + " N · aprieta " + texto(redondear(coche.carga_aerodinamica)) + " N"

    # El coche que se conduce: el que tiene los controles (boxes.rau los pasa de uno a otro).
    func conducido() -> Nodo:
        para c en grupo("coches"):
            si c.leer_texto("controles") == "coche":
                devolver c
        devolver nodo("Stock")
`,
  boxes: `# boxes.rau · tres coches y unos boxes para cambiar de uno a otro
# Se conduce un coche cada vez: el que tiene «Controles: coche». Los otros dos esperan en su plaza con el freno de
# mano echado y «Solo con lógica». Dentro de la explanada de boxes y con el coche casi parado, las teclas 1, 2 y 3
# pasan los mandos al coche de ese número; el que se deja se queda donde está. La cámara y el sonido del motor siguen
# solos al coche que se conduce. El coche elegido se recuerda: con R se vuelve a la salida con él, y es el que se
# lleva al túnel de viento.
clase Boxes extiende Nodo3D:
    exportar velocidad_maxima = 8.0
    coches: lista[Nodo] = []
    carteles: lista[texto] = [${COCHES.map(c => JSON.stringify(c.cartel)).join(', ')}]
    actual = 0

    cuando empieza():
        coches = [${COCHES.map(c => `nodo("${c.nombre}")`).join(', ')}]
        elegido = entero(cargar_numero("coche_elegido", 0.0))
        si elegido > 0 y elegido < largo(coches):
            # El elegido sale desde la línea de meta (donde la escena tiene al primero) y el primero se va a su plaza.
            primero = coches[0]
            otro = coches[elegido]
            plaza = yo.hijo("Plaza1")
            otro.mover_a(primero.x, primero.y, primero.z)
            otro.rotacion_x = primero.rotacion_x
            otro.rotacion_y = primero.rotacion_y
            otro.rotacion_z = primero.rotacion_z
            primero.mover_a(plaza.x, plaza.y + 0.6, plaza.z)
            primero.rotacion_x = 0.0
            primero.rotacion_y = -90.0
            primero.rotacion_z = 0.0
            actual = elegido
        conducir(actual)

    cuando se_pulsa("coche_1"):
        pedir(0)

    cuando se_pulsa("coche_2"):
        pedir(1)

    cuando se_pulsa("coche_3"):
        pedir(2)

    cuando se_actualiza(delta):
        coche = coches[actual]
        aviso = nodo("Aviso")
        si no en_boxes(coche):
            aviso.texto = ""
        sino si abs(coche.velocidad_kmh) > velocidad_maxima:
            aviso.texto = "Boxes · para el coche para cambiarlo"
        sino:
            aviso.texto = "Boxes · 1 " + carteles[0] + " · 2 " + carteles[1] + " · 3 " + carteles[2]

    # Si un coche está dentro de la explanada de boxes (el nodo CalleBoxes: su posición y su tamaño).
    func en_boxes(coche: Nodo) -> booleano:
        calle = yo.hijo("CalleBoxes")
        devolver abs(coche.x - calle.x) < calle.escala_x / 2.0 y abs(coche.z - calle.z) < calle.escala_z / 2.0

    func pedir(cual: entero):
        coche = coches[actual]
        si cual != actual y en_boxes(coche) y abs(coche.velocidad_kmh) <= velocidad_maxima:
            conducir(cual)

    # Pasa los mandos al coche número \`cual\` (0, 1 o 2) y deja los demás parados.
    func conducir(cual: entero):
        para k en rango(largo(coches)):
            coche = coches[k]
            si k == cual:
                coche.cambiar_texto("controles", "coche")
                coche.freno_mano = 0.0
            sino:
                coche.cambiar_texto("controles", "ninguno")
                coche.acelerador = 0.0
                coche.freno = 0.0
                coche.volante = 0.0
                coche.freno_mano = 1.0
        actual = cual
        guardar_numero("coche_elegido", decimal(cual))
        nodo("Modelo").texto = carteles[cual]
`,
  tunel: `# tunel.rau · el túnel de viento: regula el viento y enseña lo que mide la balanza
# El coche está sujeto a la balanza (su propiedad «Sujeto a la balanza»): no avanza, pero su suspensión sigue libre.
# Las fuerzas son las mismas que lo frenan y lo aprietan en el circuito: allí el viento relativo es la velocidad del
# coche y aquí es el viento del túnel. En la balanza está el coche elegido en los boxes del circuito; los otros dos
# esperan detrás del ventilador, y con 1, 2 y 3 se cambia de coche.
clase Tunel extiende Interfaz:
    exportar viento_kmh = 150.0
    exportar viento_maximo = 320.0
    coches: lista[Nodo] = []
    carteles: lista[texto] = [${COCHES.map(c => JSON.stringify(c.cartel)).join(', ')}]
    actual = 0

    cuando empieza():
        coches = [${COCHES.map(c => `nodo("${c.nombre}")`).join(', ')}]
        elegido = entero(cargar_numero("coche_elegido", 0.0))
        si elegido > 0 y elegido < largo(coches):
            # El elegido cambia su sitio con el que la escena tiene en la balanza.
            primero = coches[0]
            otro = coches[elegido]
            ox = otro.x
            oy = otro.y
            oz = otro.z
            otro.mover_a(primero.x, primero.y, primero.z)
            primero.mover_a(ox, oy, oz)
            primero.cambiar_booleano("sujeto", falso)
            otro.cambiar_booleano("sujeto", verdadero)
            actual = elegido
        para k en rango(largo(coches)):
            si k != actual:
                coches[k].freno_mano = 1.0
        yo.hijo("Modelo").texto = carteles[actual] + " · 1, 2 y 3 cambian de coche"

    cuando se_pulsa("accion"):
        cambiar_escena("circuito")

    cuando se_pulsa("coche_1"):
        poner_en_balanza(0)

    cuando se_pulsa("coche_2"):
        poner_en_balanza(1)

    cuando se_pulsa("coche_3"):
        poner_en_balanza(2)

    # Otro coche a la balanza: se recuerda cuál y la escena empieza de nuevo con él.
    func poner_en_balanza(cual: entero):
        si cual != actual:
            guardar_numero("coche_elegido", decimal(cual))
            reiniciar_nivel()

    cuando se_actualiza(delta):
        viento_kmh = limitar(viento_kmh + eje("abajo", "arriba") * 60.0 * delta, 0.0, viento_maximo)
        coche = coches[actual]
        v = viento_kmh / 3.6
        # El coche mira hacia −z: el aire que va hacia +z le llega de frente.
        coche.viento_z = v
        # Fuerza = ½ · densidad del aire · coeficiente · área frontal · v². De lo que mide la balanza salen los coeficientes.
        empuje = 0.5 * 1.225 * coche.leer_numero("area_frontal") * v * v
        cx = 0.0
        cz = 0.0
        si empuje > 1.0:
            cx = coche.resistencia_aire / empuje
            cz = coche.carga_aerodinamica / empuje
        yo.hijo("Viento").texto = "Viento: " + texto(redondear(viento_kmh)) + " km/h (" + dos(v) + " m/s)"
        yo.hijo("Resistencia").texto = "Resistencia: " + texto(redondear(coche.resistencia_aire)) + " N · Cx " + dos(cx)
        yo.hijo("Carga").texto = "Carga aerodinámica: " + texto(redondear(coche.carga_aerodinamica)) + " N · Cz " + dos(cz) + " (sustentación " + dos(0.0 - cz) + ")"
        yo.hijo("Ruedas").texto = "Sobre las ruedas: delante " + texto(redondear(coche.peso_delante)) + " N · detrás " + texto(redondear(coche.peso_detras)) + " N"
        yo.hijo("Potencia").texto = "Potencia para vencer al aire a esa velocidad: " + texto(redondear(coche.resistencia_aire * v / 1000.0)) + " kW"

    # Un número con dos decimales.
    func dos(x: decimal) -> texto:
        devolver texto_numero(decimal(redondear(x * 100.0)) / 100.0)
`,
  humo: `# humo.rau · los hilos de humo del túnel de viento
# Cada trazo (los hijos de este nodo) va con el aire, apuntando hacia donde sopla, y al salir por el fondo vuelve a
# entrar por su sitio de la boca.
# Es una aproximación para ver por dónde pasa el aire, no una simulación de fluidos: el aire rodea un elipsoide del
# tamaño del coche apoyado en el suelo (el flujo ideal alrededor de una esfera, estirado a esas medidas), sin
# rozamiento, sin remolinos y sin estela detrás. El color dice la velocidad del aire en ese punto: azul donde se
# frena (delante del morro), blanco a la del viento y rojo donde se acelera (por encima del techo), que es también
# donde menos presión hay. Las fuerzas que mide el túnel no salen de aquí: las calcula la física del coche.
clase Humo extiende Nodo3D:
    exportar entrada = -13.0
    exportar salida = 13.0
    # El humo se mueve a esta parte de la velocidad del viento: a la de verdad no se podría seguir con la vista.
    exportar ritmo = 0.2
    # Medio ancho, alto y medio largo del elipsoide que hace de coche (m).
    exportar medio_ancho = 1.15
    exportar alto = 1.5
    exportar medio_largo = 2.6
    bolas: lista[Nodo] = []
    # De cada trazo: por dónde entra, dónde está, la velocidad del aire ahí (1: la del viento) y hacia dónde va (grados).
    ex: lista[decimal] = []
    ey: lista[decimal] = []
    px: lista[decimal] = []
    py: lista[decimal] = []
    pz: lista[decimal] = []
    rapidez: lista[decimal] = []
    sube: lista[decimal] = []
    tuerce: lista[decimal] = []

    cuando empieza():
        bolas = yo.hijos
        para b en bolas:
            agregar(ex, b.x)
            agregar(ey, b.y)
            agregar(px, b.x)
            agregar(py, b.y)
            agregar(pz, entrada)
            agregar(rapidez, 1.0)
            agregar(sube, 0.0)
            agregar(tuerce, 0.0)
            # En la escena cada hilo es una fila recta de trazos: aquí cada uno recorre con el aire lo que le toca.
            recorrer(largo(px) - 1, b.z - entrada)
        colocar()

    cuando se_actualiza(delta):
        camino = viento() * ritmo * delta
        para i en rango(largo(bolas)):
            recorrer(i, camino)
        colocar()

    # El viento del túnel: el que tunel.rau le da al coche que está en la balanza.
    func viento() -> decimal:
        para c en grupo("coches"):
            si c.leer_booleano("sujeto"):
                devolver c.viento_z
        devolver 0.0

    # Lleva el trazo \`i\` con el aire \`camino\` metros (medidos lejos del coche), en pasos cortos.
    func recorrer(i: entero, camino: decimal):
        pasos = entero(camino / 0.05) + 1
        para k en rango(pasos):
            paso(i, camino / pasos)
            si pz[i] > salida:
                px[i] = ex[i]
                py[i] = ey[i]
                pz[i] -= salida - entrada

    func paso(i: entero, d: decimal):
        # En las medidas del elipsoide el coche es una esfera de radio 1 con el centro en el suelo: (ax, ay, az) es
        # el trazo en esas medidas. (No se llaman x, y, z: en una clase de nodo esos nombres son la posición del nodo.)
        ax = px[i] / medio_ancho
        ay = py[i] / alto
        az = pz[i] / medio_largo
        r = raiz(ax * ax + ay * ay + az * az)
        si r < 1.0:
            # Un trazo que se ha metido en el coche sale a su superficie.
            r = maximo(r, 0.001)
            ax /= r
            ay /= r
            az /= r
            px[i] = ax * medio_ancho
            py[i] = ay * alto
            pz[i] = az * medio_largo
            r = 1.0
        # Aire ideal alrededor de una esfera, con el viento hacia +z: v = z·(1 + 1/(2r³)) − p·3z/(2r⁵).
        r3 = r * r * r
        k = 1.5 * az / (r3 * r * r)
        vx = -k * ax * medio_ancho / medio_largo
        vy = -k * ay * alto / medio_largo
        vz = 1.0 + 0.5 / r3 - k * az
        px[i] += vx * d
        py[i] = maximo(0.02, py[i] + vy * d)
        pz[i] += vz * d
        rapidez[i] = raiz(vx * vx + vy * vy + vz * vz)
        # El trazo es alargado en su eje z: se tumba y se tuerce para apuntar hacia donde va el aire.
        sube[i] = -atan2(vy, raiz(vx * vx + vz * vz)) * 180.0 / PI
        tuerce[i] = atan2(vx, vz) * 180.0 / PI

    func colocar():
        para i en rango(largo(bolas)):
            b = bolas[i]
            b.mover_a(px[i], py[i], pz[i])
            b.rotacion_x = sube[i]
            b.rotacion_y = tuerce[i]
            si rapidez[i] < 1.0:
                b.color = mezclar_color("#2F6BFF", "#F4F6F8", rapidez[i])
            sino:
                b.color = mezclar_color("#F4F6F8", "#FF3B30", limitar((rapidez[i] - 1.0) * 2.5, 0.0, 1.0))
`,
};

// ---------- Las escenas ----------
export function escenaCircuito() {
  const o = OVALO, b = BOXES;
  // En la recta de meta, un poco antes de la línea, a 4,5 m del borde de dentro y tumbado como la pista.
  const salida = enPista([o.radio, 24], 0, o.peralteRecta, 4.5, 0.5);
  // Los otros dos esperan en su plaza de boxes, de morro a la pista.
  const aparcado = (k) => coche(k, [b.plaza, ALTO + COCHES[k].props.centro_gravedad + 0.08, b.plazas[k]], [0, -90, 0], { controles: 'ninguno' });
  return escenaVacia('3D', N('Nodo3D', 'Circuito', {}, [
    N('Entorno', 'Entorno', { cielo: '#5F97D8', horizonte: '#D5E3EE', ambiente: 0.7 }),
    N('Luz3D', 'Sol', { posicion: [200, 300, 120], rotacion: [-52, 35, 0], tipo_luz: 'sol', intensidad: 2.8, color: '#FFF3E0' }),
    N('Nodo3D', 'Pista', {}, [
      caja('Cesped', [0, -0.5, 0], [0, 0, 0], [900, 1, 1300], '#4E7F45'),
      ...pistaOvalo(),
    ]),
    boxes(),
    grada(),
    coche(0, salida, [0, 0, o.peralteRecta]),
    aparcado(1),
    aparcado(2),
    // La cámara la lleva el coche que se conduce («Cámara: orbital» en su Inspector): este nodo solo da el campo de
    // visión y la vista del editor.
    N('Camara3D', 'Camara', { posicion: [salida[0], salida[1] + 2.6, salida[2] + 7.5], rotacion: [-11, 0, 0], fov: 68 }),
    N('Interfaz', 'Salpicadero', {}, [
      etiqueta('Modelo', 552, 20, COCHES[0].cartel, '#FFD08A'),
      etiqueta('Velocidad', 584, 54, '0 km/h'),
      etiqueta('Motor', 648, 22, '1ª · 900 rpm', '#D7DCE2'),
      etiqueta('Aire', 684, 18, 'Aire: frena 0 N · aprieta 0 N', '#9FD0FF'),
      N('Etiqueta', 'Aviso', { posicion: [640, 64], tam: 20, color: '#FFE08A', alineacion: 'centro', texto: '' }),
      N('Etiqueta', 'Ayuda', { posicion: [640, 28], tam: 15, color: '#F4F6F8', alineacion: 'centro', texto: 'W acelera · S frena y marcha atrás · A y D giran · Espacio freno de mano · ratón gira la cámara, rueda la acerca · R a la salida · E al túnel · en boxes, 1 2 3 cambian de coche' }),
    ], { script: 'scripts/salpicadero.rau' }),
  ]));
}

export function escenaTunel() {
  // Nueve hilos de humo: cinco por el centro, a distintas alturas (pasan por encima del coche), y cuatro a media
  // altura, a los lados (lo rodean). Cada hilo es una fila de trazos (esferas estiradas); humo.rau los lleva con el aire.
  const hilos = [[0, 0.35], [0, 0.7], [0, 1.05], [0, 1.45], [0, 1.9], [-0.45, 0.6], [0.45, 0.6], [-1, 0.6], [1, 0.6]];
  const humo = [];
  hilos.forEach(([x, y], h) => { for (let k = 0; k < 40; k++) humo.push(N('Malla3D', `Humo${h + 1}_${k + 1}`, { posicion: [x, y, R(-13 + k * 0.65)], escala: [0.05, 0.05, 0.42], malla: 'esfera', color: '#F4F6F8', rugosidad: 1, sombras: false, ...adorno })); });
  return escenaVacia('3D', N('Nodo3D', 'Tunel', {}, [
    N('Entorno', 'Entorno', { cielo: '#161B20', horizonte: '#2A323A', ambiente: 0.9, exposicion_automatica: false }),
    N('Luz3D', 'Foco', { posicion: [-6, 9, -4], rotacion: [-55, -60, 0], tipo_luz: 'sol', intensidad: 2.2, color: '#FFFFFF' }),
    // Abierto por el lado de la cámara, como una maqueta cortada, para ver el coche de perfil.
    N('Nodo3D', 'Sala', {}, [
      caja('Suelo', [0, -0.2, 0], [0, 0, 0], [9, 0.4, 32], '#59616B'),
      caja('Balanza', [0, 0.005, 0], [0, 0, 0], [2.4, 0.01, 4.8], '#6F7884', adorno),
      caja('Pared', [4.65, 2.1, 0], [0, 0, 0], [0.3, 4.2, 32], '#232A31'),
      caja('Techo', [0.15, 4.35, 0], [0, 0, 0], [9.3, 0.3, 32], '#2C343C'),
      caja('Boca', [0, 2.1, -16.15], [0, 0, 0], [9, 4.2, 0.3], '#39424C', adorno),
      N('Malla3D', 'Ventilador', { posicion: [0, 2.1, 16.2], rotacion: [90, 0, 0], escala: [3.9, 0.3, 3.9], malla: 'cilindro', color: '#1B2026', ...adorno }),
      N('Malla3D', 'Buje', { posicion: [0, 2.1, 16], rotacion: [90, 0, 0], escala: [0.9, 0.5, 0.9], malla: 'cilindro', color: '#E3B23C', metalico: 0.6, rugosidad: 0.4, ...adorno }),
      // Donde esperan los coches que no están en la balanza.
      caja('Antesala', [0, -0.2, 25], [0, 0, 0], [9, 0.4, 14], '#4A525C'),
    ]),
    coche(0, [0, 0.5, 0], [0, 0, 0], { controles: 'ninguno', sujeto: true }),
    coche(1, [-2.2, 0.5, 25], [0, 0, 0], { controles: 'ninguno' }),
    coche(2, [2.2, 0.5, 25], [0, 0, 0], { controles: 'ninguno' }),
    N('Nodo3D', 'Humo', {}, humo, { script: 'scripts/humo.rau' }),
    N('Camara3D', 'Camara', { posicion: [-7.2, 2.3, -2.6], rotacion: [-11, -113, 0], fov: 55 }),
    N('Interfaz', 'Panel', {}, [
      etiqueta('Viento', 40, 34, 'Viento: 150 km/h'),
      etiqueta('Resistencia', 86, 22, 'Resistencia: 0 N', '#FFD08A'),
      etiqueta('Carga', 118, 22, 'Carga aerodinámica: 0 N', '#9FD0FF'),
      etiqueta('Ruedas', 150, 18, 'Sobre las ruedas:', '#D7DCE2'),
      etiqueta('Potencia', 178, 18, 'Potencia:', '#D7DCE2'),
      etiqueta('Modelo', 210, 18, COCHES[0].cartel, '#FFD08A'),
      N('Etiqueta', 'Ayuda', { posicion: [640, 694], tam: 15, color: '#F4F6F8', alineacion: 'centro', texto: 'W o ↑ más viento · S o ↓ menos viento · 1 2 3 cambian de coche · E vuelve al circuito · humo azul: aire frenado · rojo: aire acelerado' }),
    ], { script: 'scripts/tunel.rau' }),
  ]));
}

export async function plantillaCircuito(nombre) {
  const datos = datosProyecto(nombre, '3D');
  datos.escena_principal = 'escenas/circuito.fscn';
  datos.gravedad = 18;
  datos.acciones.reiniciar = ['KeyR'];
  // Las teclas de los boxes: 1, 2 y 3 (también las del teclado numérico).
  COCHES.forEach((c, k) => { datos.acciones['coche_' + (k + 1)] = ['Digit' + (k + 1), 'Numpad' + (k + 1)]; });
  const archivos = {
    'escenas/circuito.fscn': escenaCircuito(),
    'escenas/tunel.fscn': escenaTunel(),
    'scripts/salpicadero.rau': SCRIPTS.salpicadero,
    'scripts/boxes.rau': SCRIPTS.boxes,
    'scripts/tunel.rau': SCRIPTS.tunel,
    'scripts/humo.rau': SCRIPTS.humo,
    [GRADA.modelo]: await leerPropio('../motor/modelos/grada.glb', false),
  };
  return { datos, archivos, importacion: {}, carpetas: ['escenas', 'modelos', 'materiales', 'texturas', 'blueprints', 'scripts', 'generado', 'sonidos', 'música'], abrir: ['escenas/circuito.fscn', 'escenas/tunel.fscn'] };
}
