// Plantilla «Circuito y túnel de viento»: un óvalo tipo NASCAR para conducir un Coche3D con su física completa
// (suspensión, neumáticos, choques y aire) y un túnel de viento que mide la aerodinámica de ese mismo coche.
// Todo son nodos corrientes de la escena (cubos, cilindros y esferas que se colocan con su posición y su rotación):
// la pista, el coche y hasta el humo del túnel, así que se ven igual con Lumbre y con el trazado de rayos.
import { crearNodo } from './tipos.js';
import { datosProyecto, escenaVacia } from './proyecto.js';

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

/** El punto de la pista a `d` metros del borde de dentro y `sobre` metros por encima, en la sección que pasa por (x, z) con ese rumbo y ese peralte (grados). */
function enPista([x, z], rumbo, peralte, d, sobre = 0) {
  const c = Math.cos(peralte * RAD), s = Math.sin(peralte * RAD), ux = Math.cos(rumbo * RAD), uz = -Math.sin(rumbo * RAD);
  return [x + ux * (d * c - sobre * s), ALTO + d * s + sobre * c, z + uz * (d * c - sobre * s)];
}

/**
 * Una losa de pista: un cubo de `ancho` × `grosor` × `largo` cuya cara de arriba pasa por el borde de dentro en
 * (x, z) y sube hacia fuera con ese peralte. `rumbo` dice hacia dónde queda fuera (0: hacia +x; 90: hacia −z).
 */
function losa(nombre, punto, rumbo, peralte, largo, { desde = 0, ancho = OVALO.ancho, grosor = 1, sobre = 0, color = ASFALTO[0], extra = {} } = {}) {
  return caja(nombre, enPista(punto, rumbo, peralte, desde + ancho / 2, sobre - grosor / 2), [0, rumbo, peralte], [ancho, grosor, largo], color, extra);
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
        const peralte = o.peralteRecta + (o.peralteCurva - o.peralteRecta) * (k + 0.5) / n, mas = k === n - 1 ? solape : 0;
        const z = fin * (llano / 2 + (k + 0.5) * o.losa + mas / 2);
        piezas.push(losa(`Cambio${nombre}${fin < 0 ? 'N' : 'S'}${k}`, [x, z], rumbo, peralte, o.losa + mas + 0.02, { grosor, color: ASFALTO[k % 2] }));
      }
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
  piezas.push(losa('LineaMeta', [o.radio, 0], 0, o.peralteRecta, 1.2, { grosor: 0.02, sobre: 0.02, color: '#D6D6D6', extra: adorno }));
  for (let k = 0; k < 3; k++) piezas.push(losa('Baden' + (k + 1), [-o.radio, -20 + 14 * k], 180, o.peralteRecta, 0.9, { desde: 0.5, ancho: 6, grosor: 0.3, sobre: 0.045, color: '#E3B23C' }));
  return piezas;
}

// ---------- El coche ----------
// Un Coche3D: el nodo es el centro del chasis (1,7 × 0,6 × 4 m, mirando hacia −z) y sus hijos son lo que se ve. La
// carrocería no choca (lo hace el chasis) y las ruedas las mueve el motor por su nombre. Los números son los de un
// coche de carreras de turismos: pesado y bajo, con un motor grande, marchas largas, neumáticos que agarran mucho
// y un alerón que carga más el eje de detrás que el de delante.
function coche(posicion, rotacion, props = {}) {
  const pieza = (nombre, pos, tam, color, extra = {}) => caja(nombre, pos, extra.rotacion || [0, 0, 0], tam, color, { rugosidad: 0.35, metalico: 0.3, ...adorno, ...extra });
  const rueda = (nombre, x, z) => N('Nodo3D', nombre, { posicion: [x, -0.12, z] }, [
    N('Malla3D', 'Neumatico', { rotacion: [0, 0, 90], escala: [0.66, 0.28, 0.66], malla: 'cilindro', color: '#17181A', rugosidad: 0.95, ...adorno }),
    // Una marca en la llanta, para ver cómo gira (y cómo se bloquea con el freno de mano).
    N('Malla3D', 'Llanta', { rotacion: [0, 0, 90], escala: [0.4, 0.3, 0.4], malla: 'cilindro', color: '#C9CDD3', metalico: 0.8, rugosidad: 0.3, ...adorno }),
    pieza('Marca', [0, 0.1, 0], [0.31, 0.16, 0.06], '#E3B23C'),
  ]);
  return N('Coche3D', 'Coche', { posicion: posicion.map(R), rotacion: rotacion.map(R), masa: 1400, centro_gravedad: 0.45, par_motor: 320, relacion_final: 3, agarre: 1.25, area_frontal: 2.2, cx: 0.42, cz_delante: 0.2, cz_detras: 0.32, ...props }, [
    pieza('Carroceria', [0, 0.05, 0], [1.64, 0.6, 4.1], '#C62828'),
    pieza('Morro', [0, -0.03, -2.12], [1.5, 0.4, 0.3], '#C62828'),
    pieza('Cabina', [0, 0.55, 0.25], [1.36, 0.42, 1.9], '#B71C1C'),
    pieza('Parabrisas', [0, 0.53, -0.86], [1.3, 0.5, 0.06], '#1B2A38', { rotacion: [-58, 0, 0], rugosidad: 0.1 }),
    pieza('Luneta', [0, 0.53, 1.34], [1.3, 0.5, 0.06], '#1B2A38', { rotacion: [62, 0, 0], rugosidad: 0.1 }),
    pieza('Dorsal', [0, 0.77, 0.25], [0.7, 0.02, 0.9], '#D6D6D6', { rugosidad: 0.9, metalico: 0 }),
    pieza('Aleron', [0, 0.5, 1.98], [1.6, 0.34, 0.05], '#1A1A1A', { rotacion: [-25, 0, 0] }),
    pieza('Faldon', [0, -0.27, -2.2], [1.6, 0.04, 0.3], '#1A1A1A'),
    rueda('RuedaDI', -0.8, -1.35), rueda('RuedaDD', 0.8, -1.35), rueda('RuedaTI', -0.8, 1.35), rueda('RuedaTD', 0.8, 1.35),
  ]);
}

const etiqueta = (nombre, y, tam, texto, color = '#F4F6F8', extra = {}) => N('Etiqueta', nombre, { posicion: [36, y], tam, texto, color, ...extra });

// ---------- Los scripts ----------
const SCRIPTS = {
  camara: `# camara.rau · cámara de persecución: va detrás del coche y gira con él, con un poco de retraso
clase CamaraCoche extiende Camara3D:
    exportar distancia = 7.5
    exportar altura = 2.6
    rumbo = 0.0

    cuando empieza():
        rumbo = nodo("Coche").rotacion_y

    cuando se_actualiza(delta):
        coche = nodo("Coche")
        # rotacion_y es hacia dónde mira el coche (su −z es delante). La cámara lo alcanza poco a poco y no se inclina
        # con él: así se ve cómo se tumba en el peralte y cómo se cruza cuando derrapa.
        falta = coche.rotacion_y - rumbo
        mientras falta > 180.0:
            falta -= 360.0
        mientras falta < -180.0:
            falta += 360.0
        rumbo += falta * minimo(1.0, 5.0 * delta)
        yo.mover_a(coche.x + seno(rumbo) * distancia, coche.y + altura, coche.z + coseno(rumbo) * distancia)
        yo.rotacion_y = rumbo
        yo.rotacion_x = -11.0
`,
  salpicadero: `# salpicadero.rau · lo que marca el coche: velocidad, marcha, régimen y lo que le hace el aire
clase Salpicadero extiende Interfaz:
    punta = 0.0

    cuando se_pulsa("reiniciar"):
        reiniciar_nivel()

    cuando se_pulsa("accion"):
        cambiar_escena("tunel")

    cuando se_actualiza(delta):
        coche = nodo("Coche")
        punta = maximo(punta, coche.velocidad_kmh)
        yo.hijo("Velocidad").texto = texto(redondear(coche.velocidad_kmh)) + " km/h"
        yo.hijo("Motor").texto = texto(coche.marcha) + "ª · " + texto(redondear(coche.rpm / 100.0) * 100) + " rpm · punta " + texto(redondear(punta)) + " km/h"
        # La resistencia y la carga crecen con el cuadrado de la velocidad: a 200 km/h son cuatro veces las de 100.
        yo.hijo("Aire").texto = "Aire: frena " + texto(redondear(coche.resistencia_aire)) + " N · aprieta " + texto(redondear(coche.carga_aerodinamica)) + " N"
`,
  tunel: `# tunel.rau · el túnel de viento: regula el viento y enseña lo que mide la balanza
# El coche está sujeto a la balanza (su propiedad «Sujeto a la balanza»): no avanza, pero su suspensión sigue libre.
# Las fuerzas son las mismas que lo frenan y lo aprietan en el circuito: allí el viento relativo es la velocidad del
# coche y aquí es el viento del túnel.
clase Tunel extiende Interfaz:
    exportar viento_kmh = 150.0
    exportar viento_maximo = 320.0

    cuando se_pulsa("accion"):
        cambiar_escena("circuito")

    cuando se_actualiza(delta):
        viento_kmh = limitar(viento_kmh + eje("abajo", "arriba") * 60.0 * delta, 0.0, viento_maximo)
        coche = nodo("Coche")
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
        camino = nodo("Coche").viento_z * ritmo * delta
        para i en rango(largo(bolas)):
            recorrer(i, camino)
        colocar()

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
  const o = OVALO;
  // En la recta de meta, un poco antes de la línea, a 4,5 m del borde de dentro y tumbado como la pista.
  const salida = enPista([o.radio, 24], 0, o.peralteRecta, 4.5, 0.5);
  return escenaVacia('3D', N('Nodo3D', 'Circuito', {}, [
    N('Entorno', 'Entorno', { cielo: '#5F97D8', horizonte: '#D5E3EE', ambiente: 0.7 }),
    N('Luz3D', 'Sol', { posicion: [200, 300, 120], rotacion: [-52, 35, 0], tipo_luz: 'sol', intensidad: 2.8, color: '#FFF3E0' }),
    N('Nodo3D', 'Pista', {}, [
      caja('Cesped', [0, -0.5, 0], [0, 0, 0], [900, 1, 1300], '#4E7F45'),
      ...pistaOvalo(),
      caja('Tribuna', [o.radio + o.ancho + 26, 6, 0], [0, 0, -18], [14, 12, 160], '#8E949C'),
      caja('Boxes', [o.radio - 30, 2, 0], [0, 0, 0], [10, 4, 90], '#DADDE2'),
    ]),
    coche(salida, [0, 0, o.peralteRecta]),
    N('Camara3D', 'Camara', { posicion: [salida[0], salida[1] + 2.6, salida[2] + 7.5], rotacion: [-11, 0, 0], fov: 68 }, [], { script: 'scripts/camara.rau' }),
    N('Interfaz', 'Salpicadero', {}, [
      etiqueta('Velocidad', 584, 54, '0 km/h'),
      etiqueta('Motor', 648, 22, '1ª · 900 rpm', '#D7DCE2'),
      etiqueta('Aire', 684, 18, 'Aire: frena 0 N · aprieta 0 N', '#9FD0FF'),
      N('Etiqueta', 'Ayuda', { posicion: [640, 70], tam: 15, color: '#F4F6F8', alineacion: 'centro', texto: 'W acelera · S frena y marcha atrás · A y D giran · Espacio freno de mano · R vuelve a la salida · E va al túnel de viento' }),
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
    ]),
    coche([0, 0.5, 0], [0, 0, 0], { controles: 'ninguno', sujeto: true }),
    N('Nodo3D', 'Humo', {}, humo, { script: 'scripts/humo.rau' }),
    N('Camara3D', 'Camara', { posicion: [-7.2, 2.3, -2.6], rotacion: [-11, -113, 0], fov: 55 }),
    N('Interfaz', 'Panel', {}, [
      etiqueta('Viento', 40, 34, 'Viento: 150 km/h'),
      etiqueta('Resistencia', 86, 22, 'Resistencia: 0 N', '#FFD08A'),
      etiqueta('Carga', 118, 22, 'Carga aerodinámica: 0 N', '#9FD0FF'),
      etiqueta('Ruedas', 150, 18, 'Sobre las ruedas:', '#D7DCE2'),
      etiqueta('Potencia', 178, 18, 'Potencia:', '#D7DCE2'),
      N('Etiqueta', 'Ayuda', { posicion: [640, 694], tam: 15, color: '#F4F6F8', alineacion: 'centro', texto: 'W o ↑ más viento · S o ↓ menos viento · E vuelve al circuito · humo azul: aire frenado · rojo: aire acelerado' }),
    ], { script: 'scripts/tunel.rau' }),
  ]));
}

export async function plantillaCircuito(nombre) {
  const datos = datosProyecto(nombre, '3D');
  datos.escena_principal = 'escenas/circuito.fscn';
  datos.gravedad = 18;
  datos.acciones.reiniciar = ['KeyR'];
  const archivos = {
    'escenas/circuito.fscn': escenaCircuito(),
    'escenas/tunel.fscn': escenaTunel(),
    'scripts/camara.rau': SCRIPTS.camara,
    'scripts/salpicadero.rau': SCRIPTS.salpicadero,
    'scripts/tunel.rau': SCRIPTS.tunel,
    'scripts/humo.rau': SCRIPTS.humo,
  };
  return { datos, archivos, importacion: {}, carpetas: ['escenas', 'modelos', 'materiales', 'texturas', 'blueprints', 'scripts', 'generado', 'sonidos', 'música'], abrir: ['escenas/circuito.fscn', 'escenas/tunel.fscn'] };
}
