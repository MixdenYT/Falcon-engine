// Escenas patrón de la línea base gráfica (GFX-00). Son datos: la página las monta con el código real
// del motor (render2d.js, escena3d.js, lumbre.js). Todo es estático para que las capturas se repitan.
// tolerancia: fracción máxima de píxeles distintos. Con la semilla fija de pagina.html todas dan 0 px entre ejecuciones;
// 0,05 % solo cubre redondeos.
// cuadros: fotogramas medidos (por defecto 60).

const nodo = (id, tipo, props = {}, hijos = []) => ({ id, nombre: id, tipo, props, hijos, visible: true });

// Celdas de mosaico: un suelo con un escalón.
const celdas = {};
for (let x = -6; x <= 6; x++) celdas[`${x},3`] = 0;
for (let x = 2; x <= 4; x++) celdas[`${x},2`] = 0;

// Partículas congeladas: el render solo las dibuja; la simulación vive en Mundo.
const particulas = Array.from({ length: 24 }, (_, i) => ({ x: Math.cos(i * 0.7) * (20 + i * 2), y: Math.sin(i * 1.3) * 18, vida: 1 + (i % 4), max: 4 }));

export const ESCENAS = {
  S01: {
    nombre: 'Render 2D', tipo: '2d', tolerancia: 0.0005,
    camara: { x: 0, y: 20, zoom: 1.6 },
    raiz: nodo('raiz', 'Escena', {}, [
      nodo('fondo', 'Fondo', { color: '#16324A', color2: '#0B1A26' }),
      nodo('suelo', 'Mosaicos', { tam_celda: 16, color: '#2E5E3E', color_borde: '#6FBF73', celdas }),
      nodo('plataforma', 'Plataforma', { posicion: [-50, 0], ancho: 60, alto: 12, color: '#7A5230', color_borde: '#B98B57' }),
      // Escala, rotación y alpha; z invertida respecto al orden de los hijos para probar el orden de dibujo.
      nodo('estrella', 'Sprite', { posicion: [0, -10], forma: 'estrella', ancho: 28, alto: 28, color: '#F2C14E', rotacion: 20, escala: [1.4, 0.8], z: 2 }),
      nodo('jugador', 'Sprite', { posicion: [8, -4], forma: 'personaje', ancho: 24, alto: 32, color: '#4EA8F2', z: 1 }),
      nodo('fantasma', 'Sprite', { posicion: [-30, -24], forma: 'circulo', ancho: 22, alto: 22, color: '#E84B3C', opacidad: 0.5 }),
      // Atlas 2×2: se dibuja el fotograma 3.
      nodo('atlas', 'Sprite', { posicion: [40, -18], imagen: 'recursos/cqb/texturas/pared.png', ancho: 24, alto: 24, cuadro: 3 }),
      Object.assign(nodo('chispas', 'Particulas2D', { posicion: [0, 0], color: '#FFD27A', tam: 3 }), { _particulas: particulas }),
      // Texto con Manrope, la fuente del motor: la página la carga desde node_modules para no depender del sistema.
      nodo('hud', 'Interfaz', {}, [
        nodo('panel', 'PanelUI', { posicion: [8, 8], ancho: 90, alto: 20, color: '#000000', opacidad: 0.6 }),
        nodo('etiqueta', 'Etiqueta', { posicion: [104, 10], texto: 'Puntos: 120 · ñandú', tam: 14, fondo: true }),
        nodo('boton', 'Boton', { posicion: [290, 172], ancho: 84, alto: 34, texto: 'Jugar', color: '#4FD68A' }),
      ]),
    ]),
    // Atlas 2×2 de la imagen del sprite.
    ajustes: { 'recursos/cqb/texturas/pared.png': { columnas: 2, filas: 2, filtro: 'pixel' } },
  },
  S02: {
    nombre: 'PBR Lab', tipo: '3d', calidad: 'baja', tolerancia: 0.0005,
    camara: { pos: [0, 2.6, 7.5], mira: [0, 0.6, 0], fov: 45 },
    // Rejilla de esferas: metálico por filas, rugosidad por columnas. Delante, tres con material propio (.mat):
    // emisión, transparencia y relieve (mapa de normales generado como en las plantillas).
    materiales: {
      'materiales/emisor.mat': { color: '#3A2A1A', rugosidad: 0.6, emision: '#FF8A3D' },
      'materiales/vidrio.mat': { color: '#A9C8D9', rugosidad: 0.05, metalico: 0.1, opacidad: 0.35, superficie: 'transparente' },
      'materiales/relieve.mat': { color: '#C9BFAA', rugosidad: 0.7, relieve: 'texturas/relieve.png' },
    },
    relieves: ['texturas/relieve.png'],
    raiz: nodo('raiz', 'Escena', {}, [
      nodo('entorno', 'Entorno', { cielo: '#1B2A3A', horizonte: '#6B7C8C', ambiente: 0.4 }),
      nodo('sol', 'Luz3D', { tipo_luz: 'direccional', intensidad: 2.5, sombras: true, posicion: [4, 8, 5], rotacion: [-50, 35, 0] }),
      nodo('suelo', 'Malla3D', { malla: 'plano', escala: [12, 1, 8], color: '#8A8F8C', rugosidad: 0.9 }),
      ...[0, 1].flatMap(f => [0, 1, 2, 3].map(c => nodo(`esfera_${f}_${c}`, 'Malla3D', {
        malla: 'esfera', posicion: [-2.25 + c * 1.5, 0.6 + f * 1.3, 0], escala: [1, 1, 1],
        color: f ? '#D9A441' : '#C0392B', metalico: f, rugosidad: [0.05, 0.35, 0.65, 0.95][c],
      }))),
      ...['emisor', 'vidrio'].map((m, i) => nodo(`esfera_${m}`, 'Malla3D', {
        malla: 'esfera', posicion: [-1.6 + i * 1.6, 0.4, 1.6], escala: [0.7, 0.7, 0.7], material: `materiales/${m}.mat`,
      })),
      // El relieve se ve en un bloque de caras planas; en una esfera pequeña no cambiaba ningún píxel.
      nodo('bloque_relieve', 'Malla3D', { malla: 'cubo', posicion: [2.3, 0.65, 2.6], rotacion: [0, -30, 0], escala: [1.3, 1.3, 1.3], material: 'materiales/relieve.mat' }),
    ]),
  },
  S03: {
    nombre: 'Lumbre Interior', tipo: '3d', calidad: 'media', tolerancia: 0.0005,
    camara: { pos: [0, 1.6, 3.6], mira: [0, 1.2, -1], fov: 60 },
    // Movimiento (interpolado por número de fotograma, de 0 al último, calentamiento incluido): la cámara se desplaza y la
    // bombilla cruza la habitación. Prueba lo que se rehace al moverse: sombras, sondas de GI que cambian y reflejos.
    movimiento: {
      camara: { pos: [[0, 1.6, 3.6], [-0.8, 1.5, 3.0]], mira: [[0, 1.2, -1], [0.4, 1.1, -1.5]] },
      objetos: { bombilla: [[-1.5, 2.4, -1], [1.6, 2.2, -0.4]] },
    },
    // Habitación cerrada con una ventana, una bombilla y un objeto rojo que debe teñir el suelo por GI.
    raiz: nodo('raiz', 'Escena', {}, [
      nodo('entorno', 'Entorno', { cielo: '#8EC3F0', horizonte: '#DDE8F0', ambiente: 0.5, iluminacion_global: true, exposicion_automatica: false }),
      nodo('sol', 'Luz3D', { tipo_luz: 'direccional', intensidad: 3, sombras: true, posicion: [6, 6, -6], rotacion: [-35, 135, 0] }),
      nodo('bombilla', 'Luz3D', { tipo_luz: 'puntual', intensidad: 3, alcance: 8, sombras: true, color: '#FFD9A0', posicion: [-1.5, 2.4, -1] }),
      nodo('suelo', 'Malla3D', { malla: 'cubo', posicion: [0, -0.1, -1], escala: [6, 0.2, 6], color: '#C8C2B8' }),
      nodo('techo', 'Malla3D', { malla: 'cubo', posicion: [0, 3.1, -1], escala: [6, 0.2, 6], color: '#C8C2B8' }),
      nodo('pared_fondo', 'Malla3D', { malla: 'cubo', posicion: [0, 1.5, -4], escala: [6, 3, 0.2], color: '#B8C4C8' }),
      nodo('pared_izq', 'Malla3D', { malla: 'cubo', posicion: [-3, 1.5, -1], escala: [0.2, 3, 6], color: '#B8C4C8' }),
      // Pared derecha partida en dos para dejar una ventana por la que entra el sol.
      nodo('pared_der_a', 'Malla3D', { malla: 'cubo', posicion: [3, 1.5, -2.9], escala: [0.2, 3, 2.2], color: '#B8C4C8' }),
      nodo('pared_der_b', 'Malla3D', { malla: 'cubo', posicion: [3, 1.5, 0.9], escala: [0.2, 3, 2.2], color: '#B8C4C8' }),
      nodo('caja_roja', 'Malla3D', { malla: 'cubo', posicion: [0.8, 0.5, -1.8], escala: [1, 1, 1], color: '#D23A2E' }),
      nodo('columna', 'Malla3D', { malla: 'cilindro', posicion: [-1, 1, -2.4], escala: [0.5, 2, 0.5], color: '#E0E0E0', rugosidad: 0.3 }),
    ]),
  },
  S04: {
    nombre: 'Lumbre Exterior', tipo: '3d', calidad: 'media', tolerancia: 0.0005,
    camara: { pos: [0, 2.2, 12], mira: [0, 1, 0], fov: 55 },
    // Sol bajo, cielo, niebla y objetos a 5–60 m. La posición del sol no cuenta (Lumbre lo mueve tras la cámara); su rotación sí. «Vegetación» son conos: el motor no tiene sistema de vegetación.
    // Sin cascadas: Lumbre usa un único mapa de sombra del sol que sigue a la cámara.
    raiz: nodo('raiz', 'Escena', {}, [
      nodo('entorno', 'Entorno', { cielo: '#4A86C5', horizonte: '#E8D2B0', ambiente: 0.6, niebla: true, densidad: 0.02, iluminacion_global: true, exposicion_automatica: false }),
      nodo('sol', 'Luz3D', { tipo_luz: 'direccional', intensidad: 3, color: '#FFE2B8', sombras: true, posicion: [10, 6, 4], rotacion: [-25, 60, 0] }),
      nodo('suelo', 'Malla3D', { malla: 'plano', escala: [140, 1, 140], color: '#6E8B4E', rugosidad: 0.95 }),
      nodo('casa', 'Malla3D', { malla: 'cubo', posicion: [-3, 1.5, 0], escala: [4, 3, 4], color: '#C9B79C' }),
      nodo('tejado', 'Malla3D', { malla: 'cono', posicion: [-3, 3.8, 0], escala: [5.5, 1.6, 5.5], color: '#8E3B2E' }),
      ...Array.from({ length: 18 }, (_, i) => nodo(`arbol_${i}`, 'Malla3D', {
        malla: 'cono', posicion: [((i * 7) % 13 - 6) * 3, 1.5, -5 - i * 3], escala: [1.4, 3, 1.4], color: '#2F5A2A',
      })),
    ]),
  },
  S05: {
    nombre: 'Reflections', tipo: '3d', calidad: 'media', tolerancia: 0.0005,
    camara: { pos: [0, 2, 6.5], mira: [0, 0.8, 0], fov: 55 },
    // Sonda de reflejo, espejo plano («agua») y curvo. No hay SSR en el motor: no se prueba.
    // El metal rojo queda fuera de pantalla, a la derecha; hoy ningún espejo lo llega a mostrar (ver GRAPHICS_BASELINE.md).
    raiz: nodo('raiz', 'Escena', {}, [
      nodo('entorno', 'Entorno', { cielo: '#20324A', horizonte: '#9AA8B8', ambiente: 0.5, iluminacion_global: true, exposicion_automatica: false }),
      nodo('sol', 'Luz3D', { tipo_luz: 'direccional', intensidad: 2.5, sombras: true, posicion: [5, 8, 6], rotacion: [-45, 30, 0] }),
      nodo('suelo', 'Malla3D', { malla: 'cubo', posicion: [0, -0.1, 0], escala: [12, 0.2, 12], color: '#7D756B' }),
      nodo('agua', 'Malla3D', { malla: 'plano', posicion: [0, 0.01, 1.2], escala: [5, 1, 2.5], color: '#2A4F66', metalico: 0, rugosidad: 0.05, reflejo: 'plano' }),
      nodo('bola_espejo', 'Malla3D', { malla: 'esfera', posicion: [-1.6, 0.9, -0.8], escala: [1.6, 1.6, 1.6], color: '#E6E6E6', metalico: 1, rugosidad: 0.05, reflejo: 'curvo' }),
      nodo('bola_metal', 'Malla3D', { malla: 'esfera', posicion: [1.4, 0.7, -0.6], escala: [1.2, 1.2, 1.2], color: '#C8A050', metalico: 1, rugosidad: 0.3 }),
      nodo('pilar', 'Malla3D', { malla: 'cubo', posicion: [0, 1, -2.2], escala: [0.6, 2, 0.6], color: '#3F7FBF' }),
      nodo('fuera', 'Malla3D', { malla: 'cubo', posicion: [6.5, 0.8, 1], escala: [1, 1.6, 1], color: '#D23A2E', metalico: 1, rugosidad: 0.2 }),
    ]),
  },
  S06: {
    nombre: 'Stress Scene', tipo: '3d', calidad: 'media', tolerancia: 0.0005, cuadros: 30,
    camara: { pos: [0, 18, 30], mira: [0, 0, 0], fov: 60 },
    // 1.600 mallas que se agrupan automáticamente al dibujar y 16 bombillas.
    // Sin partículas 3D ni streaming: no existen en el motor.
    raiz: nodo('raiz', 'Escena', {}, [
      nodo('entorno', 'Entorno', { cielo: '#101820', horizonte: '#33404C', ambiente: 0.4, exposicion_automatica: false }),
      nodo('sol', 'Luz3D', { tipo_luz: 'direccional', intensidad: 1.5, sombras: true, posicion: [10, 20, 10], rotacion: [-60, 45, 0] }),
      nodo('suelo', 'Malla3D', { malla: 'plano', escala: [60, 1, 60], color: '#555A5E' }),
      ...Array.from({ length: 1600 }, (_, i) => nodo(`c${i}`, 'Malla3D', {
        malla: ['cubo', 'esfera', 'cilindro'][i % 3], posicion: [(i % 40) - 19.5, 0.35 + ((i * 7) % 5) * 0.1, Math.floor(i / 40) - 19.5],
        escala: [0.6, 0.6, 0.6], color: ['#C0392B', '#2E86DE', '#F1C40F'][i % 3], metalico: i % 3 === 2 ? 1 : 0, rugosidad: 0.5,
      })),
      ...Array.from({ length: 16 }, (_, i) => nodo(`luz${i}`, 'Luz3D', {
        tipo_luz: 'puntual', intensidad: 2, alcance: 8, sombras: i < 2, color: ['#FFB070', '#70B0FF'][i % 2], posicion: [(i % 4) * 10 - 15, 2.5, Math.floor(i / 4) * 10 - 15],
      })),
    ]),
  },
  // S07 Native Runtime no es una escena de navegador: es pruebas/nativo-2d.test.js (Windows + compilador de Rau).

  // Plantillas reales: el proyecto se crea en memoria como en el gestor y se mide su escena principal con su
  // propia cámara, sin ejecutar scripts (solo el coste de dibujar lo que el usuario ve al abrirla).
  P01: { nombre: 'Plantilla Shooter · Base abierta', tipo: '3d', plantilla: 'shooter_tercera', calidad: 'media', tolerancia: 0.0005 },
  P02: { nombre: 'Plantilla Shooter · CQB', tipo: '3d', plantilla: 'shooter_primera', calidad: 'media', tolerancia: 0.0005 },
  P03: { nombre: 'Plantilla Mazmorra 3D', tipo: '3d', plantilla: 'mazmorra', calidad: 'media', tolerancia: 0.0005 },
  P04: { nombre: 'Plantilla Pruebas de iluminación', tipo: '3d', plantilla: 'pruebas_luz', calidad: 'media', tolerancia: 0.0005 },
  P05: { nombre: 'Patio después de la lluvia', tipo: '3d', plantilla: 'patio_lluvia', calidad: 'media', tolerancia: 0.0005 },
};
