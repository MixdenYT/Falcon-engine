# Falcon nativo RTX: una escena de Falcon con trazado de rayos por hardware, desde Rau

Un `.exe` de Windows x64 (unos 1,1 MB) **hecho solo con Rau**, sin Electron, sin JavaScript y sin Rust, que carga una escena 3D de Falcon (`.fscn`) y la dibuja con trazado de rayos por hardware (Vulkan). Es el principio del render de los juegos exportados 100 % en Rau.

| Archivo | Qué hace |
|---|---|
| `rayos.rau` | El programa: ventana Win32, Vulkan por la FFI de Rau (`externa "vulkan-1.dll" func …`; las funciones de las extensiones, con `vkGetDeviceProcAddr` y `rau:indirecta`), una BLAS por forma y una TLAS con una instancia por pieza, la cadena de intercambio y la cámara |
| `escena.rau` | Lee el `.fscn` y los `.mat`: mallas, materiales, luces, cámara y entorno, con las mismas reglas que `Escena3D` |
| `json.rau` | Un lector de JSON en Rau, reutilizable |
| `rotulos.rau` | El texto en pantalla (los nodos `Etiqueta`), con las letras de Windows (GDI) |
| `glb.rau` | Los modelos `.glb` (glTF 2.0): nodos con matriz o traslación/giro/escala, primitivas de triángulos y materiales PBR por factores. Los `.malla` de Falcon (un `.glb` con ranuras de material, escala y choque) también |
| `imagen.rau` | Lee PNG, JPG, BMP y GIF con GDI+ (la API plana de `gdiplus.dll`) para las texturas |
| `formas.rau` | Las formas básicas (cubo, esfera, cilindro, plano, cono, cápsula) como triángulos |
| `rayos.comp` | El shader (GLSL, va compilado a SPIR-V dentro del ejecutable: `rayos_spv.rau`, generado) |
| `escena-de-prueba/` | Un proyecto pequeño para probarlo |

Qué se ve, todo con rayos (`rayQueryEXT`) y sin ruido:
- sombras del sol, de las bombillas y de los objetos que brillan (un objeto con `emision` ilumina);
- reflejos en metales y superficies pulidas (un rebote);
- la luz del cielo tapada por lo que hay cerca (doce rayos de oclusión);
- normales exactas en esferas, cilindros y cápsulas, así que se ven lisas con pocos triángulos;
- texturas de los `.mat` (la textura por el tinte), proyectadas como en el editor (`uvPorCara`: por la cara dominante, a escala real, `escala_textura` metros por repetición) con filtrado bilineal; todas van seguidas en un búfer (enlace 6) y las de más de 1024 px se reducen al leerlas;
- modelos `.glb` y `.malla`: cada parte es una forma (una BLAS) y choca con la caja que envuelve el modelo.

### FSR 1 (AMD), dentro del ejecutable

Con el reescalado del proyecto en «FSR» (Ajustes › Gráficos), con `--fsr=calidad` o desde un script con
`reescalado("fsr", "rendimiento")`, se traza a menos resolución y **FSR 1** la sube a la de la ventana: EASU escala
(`fsr_easu.comp`) y RCAS afila (`fsr_rcas.comp`), y los rótulos se ponen después, nítidos. Los dos shaders incluyen sin
cambios los encabezados del FidelityFX SDK 1.1.4 de AMD (`ffx/`, licencia MIT) y van compilados dentro del `.exe`
(`fsr_spv.rau`); todo lo demás (imágenes, tuberías, barreras) es Rau. La calidad se puede cambiar en cualquier fotograma.

| `--fsr=` | Se traza a | Fotogramas por segundo* |
|---|---|---|
| `no` (o «auto» en el proyecto) | 1280×720 | 821 |
| `nativa` (solo afila) | 1280×720 | 638 |
| `calidad` | 853×480 | 856 |
| `equilibrado` | 753×424 | 907 |
| `rendimiento` | 640×360 | 972 |
| `ultra_rendimiento` | 427×240 | 1 077 |

\* «Pruebas de iluminación» en una RTX 4070, 12-12-2026, `--sin-vsync`, a 1280×720. A 2560×1440: 261 sin FSR, 275 con
`calidad` (de 1707×960) y 328 con `rendimiento`. FSR gana menos de lo que se ahorra en rayos: la mayor parte de cada
fotograma no es el trazado (el visor espera a la GPU en cada uno). Por eso «auto» solo usa FSR («calidad») cuando la
imagen pasa de 1920×1080.

La imagen tiene la `resolucion` del proyecto; con `--pantalla-completa` (o exportado con «Abrir a pantalla completa»)
la del monitor, en píxeles reales; con `--tamano=1920x1080`, esa. Los rótulos se agrandan con ella, como en el editor.

Medido el 11-12-2026 en una RTX 4070 (controlador 621.01), a 1280×720 y con `--sin-vsync`: «Pruebas de iluminación» (65 piezas, 16 946 triángulos, 12 luces) a unos 1 000 fotogramas por segundo. Con sincronía vertical no se ha podido medir: la sesión de la prueba no tenía la pantalla a la vista y Windows frenaba la presentación a 13-16 por segundo.

## Se juega

Si la escena tiene un `Personaje3D` con controles, el ejecutable deja de ser un visor:
- **El jugador** se mueve con la física del motor, los mismos fuentes de Rau que Falcon compila a `nucleo.wasm`: `src/motor/rau/movimiento3d.rau` (aceleración, salto, «coyote») y `fisica3d.rau` (choques, escalones, suelo). WASD, Espacio, Mayús y el ratón (clic lo atrapa, Esc lo suelta) o las flechas. Con `controles: primera_persona`, la cámara va en los ojos y el cuerpo no se dibuja; si no, detrás y por encima.
- **Los objetos «empujables»** (`empujable` y `peso` del Inspector) son cuerpos rígidos de `src/motor/rau/rigidos3d.rau`: caen, chocan, ruedan, se apilan y se duermen. El jugador los empuja.
- **La escena se rehace cada fotograma** en la GPU (la TLAS) con lo que se ha movido.
- **Corre la lógica del juego, en Rau.** Compilado con `--proyecto=carpeta` (y `--escena=escenas/x.fscn` si no es la principal), los **scripts de Rau y los Blueprints** de la escena van dentro del ejecutable: `herramientas/logica-nativa-3d.mjs` genera `logica3d.rau` (los nodos, sus propiedades, los valores del Inspector y un objeto por script) y el anfitrión 3D en Rau (`src/motor/nativo/anfitrion3d.rau`) implementa la API de `motor.rau` (`yo.x`, `yo.intensidad`, `nodo("…")`, `cambiar_texto`, `se_pulsa`, `esperar`…) y avisa `empieza`, `se_actualiza`, `se_pulsa`, `se_suelta` y `se_elimina`. Lo que cambian los scripts se dibuja: posición, giro, escala, visibilidad, color y emisión de las piezas, las luces, el sol y el cielo del `Entorno`. Las acciones son las del proyecto (`acciones` y `mando` de `proyecto.falcon`, como `src/motor/entrada.js`): sus teclas y su mando (XInput, el primero conectado, con la distribución estándar de la Gamepad API; `entrada.rau`). El stick izquierdo también mueve al jugador, A salta y B corre. Con «Pruebas de iluminación», el ciclo de día y noche, las antorchas que parpadean y la luz que da vueltas corren igual que en el editor.
- **Texto en pantalla** (`rotulos.rau`): las `Etiqueta` (marcadores, avisos, ayudas) se dibujan encima, colocadas como en el editor, con su color, su tamaño, su alineación y su fondo de píldora. Las letras las rasteriza Windows (GDI, por la FFI) en una imagen aparte, solo cuando un script cambia algo, y el shader las compone (enlace 5). También los `PanelUI` y los `Boton`: el botón se aclara con el ratón encima y un clic en él (o en algo de la interfaz con script) avisa `hace_clic` y, si el botón tiene escena, va a ella, sin atrapar el ratón (`--clic=x,y:segundos` lo simula en las pruebas). Por ahora la letra es Segoe UI y los iconos son círculos.
- **El final de la partida:** `ganar_partida()` o `perder_partida()` paran la lógica y enseñan la tarjeta del juego de Electron («¡Has ganado!» o «Fin de la partida», con los puntos); Intro vuelve a empezar (el `.exe` se lanza otra vez con los mismos argumentos).
- **Con `--coche` se conduce** un coche por la escena (`src/motor/rau/vehiculo3d.rau`: suspensión, neumáticos que agarran y patinan, motor con marchas, frenos y freno de mano): W acelera, S frena y da marcha atrás, A y D giran, Espacio es el freno de mano. Con `--piloto` se conduce solo (para pruebas y demostraciones).

## Compilar y ejecutar

Hace falta Windows x64, el repositorio de Rau con su `rau.exe` (`RAU_DIR` / `RAU`) y una gráfica con trazado de rayos.

```sh
node herramientas/rtx-nativo.mjs                                              # deja examples/native-rtx/build/falcon-rayos.exe
node herramientas/rtx-nativo.mjs --proyecto="C:/ruta/a/MiProyecto"           # el mismo, con la lógica del proyecto dentro
examples/native-rtx/build/falcon-rayos.exe examples/native-rtx/escena-de-prueba
examples/native-rtx/build/falcon-rayos.exe "C:/ruta/a/MiProyecto" escenas/nivel.fscn --sin-vsync
```

Opciones: `--segundos=N` (se cierra solo), `--captura=archivo.bmp` (guarda el último fotograma), `--sin-vsync`, `--coche`, `--piloto`, `--pulsar=accion:1.5` (pulsa esa acción a esa hora, para pruebas) y `--fsr=calidad` (ver FSR 1). Cámara: WASD para moverse, flechas para mirar, Espacio y Ctrl para subir y bajar, Mayús para correr.

Para cambiar el shader hace falta `glslang` de Khronos: `GLSLANG=ruta/glslang.exe node herramientas/rtx-nativo.mjs` regenera `rayos_spv.rau`.

Comprobado con las capas de validación de Vulkan (SDK 1.4.363, con la validación de sincronización): ningún error.
Para repetirlo: `VK_INSTANCE_LAYERS=VK_LAYER_KHRONOS_validation` antes de ejecutar.

Prueba: `pruebas/nativo-rtx.test.js` (se salta sin compilador de Rau o sin trazado de rayos).

## Qué falta para jugar así

Lo que está a medias lleva `shortcut:` en el código.
- **El resto de la lógica 3D en nativo.** Toda la API de `motor.rau` compila en el `.exe`, así que cualquier juego se puede exportar; pero esto todavía no hace nada (y al compilar se avisa de cada script que lo usa): `disparar_rayo`, llamar a funciones de otro script por su nombre (`llamar`, `consultar`), `empujar`, animaciones, mosaicos, partículas y lo táctico (armas, puertas, patrullas). Ya funcionan:
  - los choques (`toca`, `deja_de_tocar` y `tocando()`, con las reglas de `contactos` de `mundo3d.js`; los modelos cuentan con la caja de la forma unidad);
  - el sonido (`sonar`, `musica`, `parar_musica` con MCI de Windows: WAV y MP3, no OGG; un archivo que no se puede reproducir lo dice por la consola);
  - **varias escenas**: la lógica de todas las escenas 3D va dentro; `cambiar_escena("nivel2")` y `reiniciar_nivel()` vuelven a lanzar el `.exe` con esa escena y los puntos (`--puntos=N`); `--no-relanzar` solo dice adónde iría (para pruebas);
  - las señales (`emitir` → `cuando recibe(senal, datos)`), guardar y cargar (`.guardado` en la carpeta del juego), `pausar_juego`, la gravedad del jugador, el ratón (`raton_x`, `raton_y`, `raton_pulsado`, en las medidas de diseño), `padre`, `hijos`, `grupos`, `posicion`, `quitar_de_grupo` y `temblar_camara`;
  - **`crear("Nombre", x, y, z)`**: copia un nodo de la escena (lo normal, uno escondido como plantilla) con sus hijos, propiedades, grupos y scripts (con sus valores exportados), y avisa `empieza`; el visor clona sus piezas en huecos de la TLAS (1024 de sobra, sin trazar hasta que se usan). No instancia otras escenas, no copia luces y las copias no son sólidas para el jugador;
  - **personajes que mueve su script** (enemigos): `perseguir`, `mover`, `saltar` y `en_el_suelo`: andan con el mismo solucionador que el jugador (`Solucionador3D` de `fisica3d.rau`: chocan, suben escalones, caen) y miran hacia donde van; `ve_a` comprueba la línea de visión contra las cajas sólidas de la escena. No esquivan las paredes (no hay búsqueda de caminos).
- **Lo que no se dibuja:** el grafo completo de los `.mat` (se leen el tinte, la textura de color, la rugosidad, el metal y la emisión; no el relieve ni otras operaciones), las coordenadas UV y las texturas propias de los `.glb`, pieles y animaciones, `.gltf` de texto, huecos (CSG), el cono de los focos y, de la interfaz, las fuentes propias.
- **Iluminación global** (rebotes de luz) y sombras suaves: necesitan muestreo y limpieza de ruido.
- **DLSS desde Rau.** FSR 1 ya está (arriba). DLSS: `nvngx_dlss.dll` exporta `NVSDK_NGX_VULKAN_Init`, `CreateFeature` y `EvaluateFeature`, así que en principio se puede llamar con la misma FFI, pero necesita vectores de movimiento y profundidad que el trazado todavía no da. Sin probar; tampoco es la vía que documenta NVIDIA. FSR 2/3 (temporales) necesitan lo mismo.
- **Redibujar al tamaño nuevo de la ventana.** La ventana se puede agrandar, maximizar o minimizar (la cadena de intercambio se rehace; `--maximizar=segundos` lo prueba), pero la imagen se sigue trazando al tamaño elegido al arrancar y se escala.
- **Exportar** ya lo hace (plataforma «Windows x86_64 · 100 % Rau (beta)», solo juegos 3D): una carpeta con `Nombre.exe` (con su icono y versión) y el proyecto en `juego/`, que es donde lo busca el `.exe` si se abre sin argumentos. Falta: que el motor empaquetado lleve el compilador de Rau (hoy se exporta así desde el código fuente), pantalla completa y la marca de agua de la versión de prueba en la imagen (hoy va en el título de la ventana).
