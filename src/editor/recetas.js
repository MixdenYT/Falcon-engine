// Recetas de Rau: lo que más se hace en un juego (moverse, recoger, ganar…), listo para añadir a un script con un clic.
// Cada una es uno o varios eventos (`cuando …`) que se añaden al final de la clase, así funcionan estén donde estén el
// cursor y el resto del código. `dim`: solo para proyectos 2D o 3D (sin `dim`, para los dos). `base`: el tipo de nodo
// con el que se prueba que compila (pruebas/recetas.test.js); el script puede ser de otro tipo que tenga lo que usa.
export const RECETAS = [
  {
    id: 'mover2d', dim: '2D', base: 'Nodo2D', titulo: 'Moverse con las flechas o WASD',
    descripcion: 'El nodo anda en las cuatro direcciones con las acciones «izquierda», «derecha», «arriba» y «abajo». Cambia 200.0 para que vaya más rápido o más lento (píxeles por segundo).',
    codigo: 'cuando se_actualiza(delta):\n    yo.x += eje("izquierda", "derecha") * 200.0 * delta\n    yo.y += eje("arriba", "abajo") * 200.0 * delta',
  },
  {
    id: 'mover3d', dim: '3D', base: 'Nodo3D', titulo: 'Moverse con las flechas o WASD',
    descripcion: 'El nodo anda por el suelo con las acciones «izquierda», «derecha», «arriba» y «abajo». Cambia 4.0 para que vaya más rápido o más lento (metros por segundo).',
    codigo: 'cuando se_actualiza(delta):\n    yo.x += eje("izquierda", "derecha") * 4.0 * delta\n    yo.z += eje("arriba", "abajo") * 4.0 * delta',
  },
  {
    id: 'girar2d', dim: '2D', base: 'Nodo2D', titulo: 'Girar sin parar',
    descripcion: 'Da vueltas todo el rato: 90 grados por segundo. Con un número negativo gira hacia el otro lado.',
    codigo: 'cuando se_actualiza(delta):\n    yo.rotacion += 90.0 * delta',
  },
  {
    id: 'girar3d', dim: '3D', base: 'Nodo3D', titulo: 'Girar sin parar',
    descripcion: 'Da vueltas sobre sí mismo todo el rato: 90 grados por segundo. Queda bien en monedas y objetos que se pueden recoger.',
    codigo: 'cuando se_actualiza(delta):\n    yo.rotacion_y += 90.0 * delta',
  },
  {
    id: 'recoger', base: 'Nodo', titulo: 'Recoger al tocarlo (una moneda)',
    descripcion: 'Cuando el jugador lo toca, suma un punto, suena «moneda» y desaparece. El jugador tiene que llamarse «Jugador» y el sonido, moneda.wav (o cambia los nombres).',
    codigo: 'cuando toca(otro):\n    si otro.nombre == "Jugador":\n        ganar_puntos(1)\n        sonar("moneda")\n        yo.eliminar()',
  },
  {
    id: 'marcador', base: 'Etiqueta', titulo: 'Enseñar los puntos (en una Etiqueta)',
    descripcion: 'Pon este script en una Etiqueta: escribe los puntos que lleva el jugador y se actualiza solo.',
    codigo: 'cuando se_actualiza(delta):\n    yo.texto = "Puntos: " + texto(puntos())',
  },
  {
    id: 'meta', base: 'Nodo', titulo: 'Ganar al llegar (una meta)',
    descripcion: 'Cuando el jugador lo toca, se gana la partida y sale la pantalla de «¡Has ganado!».',
    codigo: 'cuando toca(otro):\n    si otro.nombre == "Jugador":\n        ganar_partida()',
  },
  {
    id: 'pinchos', base: 'Nodo', titulo: 'Perder al tocarlo (pinchos, lava…)',
    descripcion: 'Cuando el jugador lo toca, se pierde la partida y sale la pantalla de «Fin de la partida».',
    codigo: 'cuando toca(otro):\n    si otro.nombre == "Jugador":\n        perder_partida()',
  },
  {
    id: 'interruptor', base: 'Nodo', titulo: 'Encender y apagar con E',
    descripcion: 'Cada vez que se pulsa la acción «accion» (la tecla E) aparece o desaparece. En una luz, la enciende y la apaga.',
    codigo: 'cuando se_pulsa("accion"):\n    yo.visible = no yo.visible',
  },
  {
    id: 'esperar', base: 'Nodo', titulo: 'Hacer algo un rato después',
    descripcion: 'Espera dos segundos desde que empieza el juego y después lo esconde. Cambia lo que va detrás de «esperar» por lo que quieras que pase.',
    codigo: 'cuando empieza():\n    esperar(2.0)\n    yo.visible = falso',
  },
  {
    id: 'musica', base: 'Nodo', titulo: 'Música de fondo',
    descripcion: 'Al empezar el juego suena la música en bucle. Cambia «cancion» por el nombre de tu archivo (de la carpeta música).',
    codigo: 'cuando empieza():\n    musica("cancion")',
  },
];

/** Las recetas que tienen sentido en un proyecto 2D o 3D. */
export const recetasPara = (dim) => RECETAS.filter((r) => !r.dim || r.dim === dim);

/**
 * El texto del script con la receta añadida al final de la clase (sangría de 4 espacios), separada por una línea en
 * blanco. Si el script no tiene clase, la receta va tal cual al final.
 */
export function anadirReceta(textoScript, receta) {
  const conClase = /^clase\s/m.test(textoScript);
  const bloque = receta.codigo.split('\n').map((l) => (conClase ? '    ' : '') + l).join('\n');
  const base = textoScript.replace(/\s+$/, '');
  return (base ? base + '\n\n' : '') + bloque + '\n';
}
