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
- **Formas y texturas como en el motor:** las formas básicas (`formas.rau`) giran en sentido antihorario vistas desde fuera, como las de three.js, y la textura se proyecta igual que en el editor: por la cara dominante en cubos y planos (`uvPorCara`) y dando la vuelta a la forma en esferas, cilindros, conos y cápsulas (`uv_redonda` en `rayos.comp`).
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

## Enlace con el juego (trazado de rayos dentro de la partida)

Con `--enlace` el mismo ejecutable traza la escena de un juego que corre en Falcon (Electron), **dentro de la ventana del juego**: no abre ventana (la suya, la que necesita Vulkan, está oculta). El juego lleva la lógica, la física, el sonido, la interfaz y la entrada; aquí solo se traza. Lo usan «Probar con trazado de rayos» del editor, F10 en el juego y `trazado_rayos(verdadero)` en un script.

- **Quién lo arranca:** `src/principal/rtx.js`, con `recursos/rau-rtx/falcon-rayos.exe` (este programa compilado; va en el instalador y en los juegos exportados para Windows x64).
- **Quién le habla:** `src/motor/rtx.js` (`EnlaceRTX`), una vez por fotograma desde `Mundo3D.dibujar`, que pinta la imagen en su lienzo debajo de la interfaz; el arma de primera persona la pone three.js encima (`pintarVistaRTX`).
- **El árbol de nodos** sale del `.fscn` al arrancar (`nodos_desde_escena`), así que sirve para cualquier proyecto sin compilar nada.

Del juego al trazador, por la entrada estándar, una orden por línea (los nodos van por el `id` del `.fscn`; solo se manda lo que cambia):

| Orden | Qué hace |
|---|---|
| `t id px py pz rx ry rz sx sy sz` | Transformación local del nodo (grados) |
| `v id 1\|0` | Si se ve |
| `x id hueco…` | Los huecos (por su id) que recortan a esa malla; `x id` a secas: ninguno |
| `s id clave texto` · `n id clave número` · `b id clave 1\|0` | Propiedades: `color`, `emision`, `cielo`, `horizonte` · `intensidad`, `intensidad_emision`, `ambiente` · `sombras` |
| `k id_nuevo id_original` | Lo que ha creado `crear()`: copia el nodo y lo que cuelga de él (los nombres de la copia acaban en `~número`) |
| `c ox oy oz dx dy dz rx ry rz ux uy uz fov` | La cámara: ojo, delante, derecha, arriba y campo de visión vertical |
| `a modo calidad` | Reescalado (`auto`, `fsr`, `dlss`, `apagado`; `calidad`, `equilibrado`, `rendimiento`, `ultra_rendimiento`) |
| `M clave ruta` | Una malla del juego (un modelo `.glb`, un personaje): se lee una vez de ese archivo |
| `i id clave nodo` | Una instancia de esa malla en lugar de las piezas del nodo (la cápsula de un `Personaje3D` con modelo) |
| `H ruta` · `h id n desde` | El archivo de los huesos, y que la instancia `id` tiene `n` matrices nuevas a partir de ese byte |
| `C 1` · `C 0` · `C 2` | Con `--compartir`: la imagen va a las texturas compartidas (1) o al archivo (0); con 2, el siguiente fotograma va por los dos caminos (el juego los compara) y, desde ahí, por las texturas |
| `f` | Traza un fotograma |
| `q` (o fin de la entrada) | Se acaba |

Del trazador al juego, por la salida estándar: `LISTO ancho alto` al arrancar y, por cada `f`, `ARCHIVO n ancho alto bytes desde`: los píxeles (RGBA de 8 bits, fila a fila desde arriba) están en el archivo de `--fotogramas=ruta` a partir del byte `desde`. Hay dos huecos que se alternan (`desde` = (n mod 2) × bytes), así el juego puede tener pedido el fotograma siguiente mientras lee este (dos en vuelo). El alfa no se pinta: lleva el log2 de la luz de la escena (para la exposición y el resplandor). Sin `--fotogramas`, la línea es `FOTOGRAMA …` y los píxeles van detrás por la misma salida. Medido en una RTX 4070 a 1280×720 con todo (luz rebotada, sombras suaves, cristal, TAA): ida y vuelta de 11 a 14 ms con dos en vuelo; las seis plantillas 3D, a 60 fotogramas por segundo.

**Texturas compartidas (`--compartir=pid`, `compartida.rau`).** El camino del archivo copia la imagen entera varias veces entre el trazador, el proceso principal de Electron y la página: a 2560×1440 son 14,7 MB por fotograma y el juego se quedaba en unos 25 fotogramas por segundo aunque el trazador diera 140. Con `--compartir` y el número de proceso del juego, la imagen no sale de la gráfica: el trazador crea cuatro texturas de Direct3D 11 compartidas (BGRA de 8 bits; Direct3D por la FFI de Rau, sus objetos COM por la tabla virtual), las abre en Vulkan (`VK_KHR_external_memory_win32`), deja sus manejadores en el proceso del juego (`DuplicateHandle`) y lo dice con `COMPARTIDA ancho alto m0 m1 m2 m3` antes de `LISTO`. El proceso principal las abre con `sharedTexture` de Electron y se las pasa a la página una vez; la página pide la comprobación (`C 2`), compara el fotograma que llega por los dos caminos y, si coinciden, se queda con las texturas. Desde ahí, por cada `f` la línea es `TEXTURA n ancho alto índice`: la imagen (sin alfa: `opaca.comp`) está en la textura `índice` (se alternan las cuatro), y al programa solo vuelven los 576 píxeles que lee la exposición automática. Si algo no se puede (otra gráfica dibuja la ventana, un controlador que no abre texturas de Direct3D desde Vulkan), el trazador dice `compartida: no (motivo)` o el juego manda `C 0`, y todo sigue por el archivo. Medido en una RTX 4070 a 2560×1440: el circuito pasa de 23 a 150–190 fotogramas trazados por segundo, y CQB de 31 a 95 (150 con FSR 3 en calidad).

Las piezas con `sombras: falso` (la llama de una antorcha) se ven pero no tapan la luz: máscara de instancia 0x01, y los rayos de sombra solo miran 0xFE.

### Modelos y personajes animados

Los `Personaje3D` con modelo y las `Malla3D` de un `.glb`, `.gltf` o `.malla` se trazan con su malla de verdad, su textura y su animación. El juego (`archivoMalla` y `huesosMalla` de `src/motor/rtx.js`) escribe cada malla una vez en un archivo binario («FMD1»: 64 bytes de cabecera con el color, la rugosidad, la emisión y el metal y, detrás, si su textura la recorta y si no da sombra; por cada vértice de triángulo, posición, normal, cuatro huesos y sus pesos; las UV; la textura en RGBA) y, en cada fotograma, las matrices de sus huesos (3×4, `hueso × inversa × enlace`; una sola para una malla rígida) en otro. El trazador deforma los vértices en la gráfica (`piel.comp`), rehace la estructura de aceleración de esa malla y la del nivel superior, y sombrea esas piezas (clase 4) con la normal suave, la textura por UV y la posición del fotograma anterior para los vectores de movimiento. Las instancias van con la cara delantera antihoraria (bandera 0), como three.js. Una malla cuyo material recorta por la transparencia de su textura (`alphaTest` en three.js, `alphaMode: MASK` en glTF: el público de una grada, unas hojas) se traza con esos agujeros (la uv de cada candidato sale de sus tres vértices), y una parte del modelo que lleva la propiedad personalizada `sombras` a falso (los «extras» del `.glb`; en Blender, una propiedad del objeto) no da sombra ni con Lumbre ni aquí. Sin el juego delante (el trazador solo, con la escena del proyecto), las texturas de un `.glb` no se leen: sus partes se ven con el color de su material y las recortadas no se dibujan.

- Reservas (solo con `--enlace`): 450 048 vértices deformados, 300 032 de origen, 64 instancias de 256 huesos y 4 194 304 texeles.
- shortcut: el primer material de cada malla, sin mapas de rugosidad, metal ni normales, sin `morph targets` ni recortes por alfa. En el juego 100 % Rau los personajes siguen siendo su cápsula.

### Memoria

Los búferes que el programa escribe se piden en la memoria de la gráfica que se ve desde el procesador (y, si no cabe, en la del sistema); las estructuras de aceleración y su memoria de trabajo, solo en la de la gráfica (`solo_grafica`). Con todo en la memoria del sistema, la mazmorra iba a 230 fotogramas por segundo; así, a 364.

Para que se vea como con Lumbre:
- **Caras de atrás:** los rayos de cámara las descartan (la cara delantera es la de giro antihorario, como en three.js y glTF): desde dentro de una malla cerrada (la cámara metida en el jugador) se ve a través. Las sombras las siguen viendo.
- **Cielo:** el degradado de pantalla del fondo del editor (`Escena3D.aplicarEntorno`), sin pasar por el tono.
- **Exposición automática** (con `--enlace`; la del entorno: `exposicion`, `exposicion_automatica`): la misma fórmula que Lumbre, con la media geométrica de la luz de la escena antes del tono, que el shader deja en el alfa de la imagen.
- **Resplandor** (`resplandor`, `intensidad_resplandor` del entorno): lo que pasa de 1 se difumina con dos pasos de cómputo (`resplandor_h.comp`, `resplandor_v.comp`) con el esquema de FSR.
- **El arma de primera persona** la dibuja three.js encima de la imagen trazada (no es un nodo de la escena).

Calidad (todo en `rayos.comp` salvo el TAA):
- **Luz rebotada (GI):** un rebote por píxel y fotograma en una dirección de coseno, con el sol y una luz al azar donde cae; se acumula hasta 64 fotogramas, reproyectado, con los 3×3 vecinos de la misma superficie (posición y normal; `historia_gi` y `historia_pos`). Ya no hay luz ambiental de relleno: el cielo llega solo por donde se ve. Donde cae el rebote se elige UNA luz según lo que alumbra allí (muestreo con reserva), no una al azar. Con poca historia los vecinos se cogen más separados (cada 4, 3 o 2 píxeles) y se trazan más rayos: seis sin ninguna, tres en los primeros fotogramas.
- **Sombras suaves del sol:** el sol es un disco de 0,02 rad; un rayo de sombra al azar por píxel, acumulado hasta 8 fotogramas (`historia_sombra`). Si el rayo contradice de lleno a lo acumulado, tres rayos más lo confirman y, si coinciden, la historia se tira entera; si no, lo decide una media rápida de unos tres fotogramas (en los decimales de `g` y `a`), no un rayo suelto: en una penumbra casi tapada un rayo que ve la luz no es un cambio.
- **Huecos:** una `Malla3D` en modo «hueco» resta su forma a los cubos, esferas, cilindros, conos y cápsulas de su misma «Capa de huecos» (`capa_hueco`, 1 si no se dice) que toca (puertas, ventanas, pasos), como en el editor y en Lumbre. Lo que deba verse entero dentro de un hueco va en otra capa: el muro y su hueco en la 1, y la silla que está en el vano, en la 2. Además, en el juego un hueco solo recorta lo que ya tocaba al empezar la escena (o al crearse): un coche que pasa por una puerta o una caja que se empuja dentro de ella no se rompen. Qué huecos recortan cada malla lo decide el juego y se lo dice al trazador con la orden `x`; en el juego 100 % Rau lo decide el propio trazador al cargar la escena, con la misma regla. No se rehace ninguna malla: se resta rayo a rayo. Un rayo que toca un sólido dentro de un hueco sigue de largo, y de la forma del hueco solo cuenta la parte que queda dentro de un sólido (la pared de lo excavado, con el material y la textura de ese sólido). Vale para la cámara, las sombras y la luz rebotada, y un hueco que se mueve, se oculta o se crea con `crear()` recorta al momento. Los huecos y los sólidos que tocan van detrás de las piezas, en su mismo búfer (`rehacer_huecos` en `rayos.rau`; `hueco_en` en `rayos.comp`); solo esos sólidos y las formas de los huecos dejan de ser «opacos» para el trazado, así que el resto de la escena no lo paga. En el juego 100 % Rau, las cajas con las que choca el jugador también se parten por los huecos que hay al cargar. Límites: 64 huecos y 256 sólidos recortados a la vez; solo recortan las formas básicas con interior (un hueco hecho con un modelo `.glb` o con un plano no hace nada); y en el juego nativo un hueco que se mueve durante la partida recorta lo que se ve pero no lo que choca. Medido en una RTX 4070 a 2560×1440 con una escena que es casi toda huecos (un muro con puerta y ventana redonda, una esfera y un pilar recortados): de 144 a 186 fotogramas por segundo.
- **Cristal y recortes:** superficie «transparente» con su opacidad (nodo `opa` del `.mat`, 0,5 si no tiene): se ve su luz por lo que tiene de opaco más el reflejo de Fresnel, y el rayo sigue recto (hasta tres capas, sin refracción, como three.js); no tapa la luz. «Recortada»: los huecos son donde el alfa de su textura baja de 0,5 (como el `alphaTest` de three.js), en los rayos de cámara y en los de sombra (instancia sin opaco y `rayQueryConfirmIntersectionEXT`).
- **Metales:** el color del reflejo es el de su textura, no el del tinte.
- **Luces con sombra suave:** cada bombilla es una esfera (al menos 8 cm); un rayo de sombra a un punto al azar por fotograma, y lo que se ve se acumula como el sol (sin estela: se reinicia si cambia de verdad). Lo que llegaría sin nada en medio es exacto, así que el parpadeo de una antorcha se ve al momento.
- **Cristal que tiñe la sombra:** el cristal tiene su máscara (0x02); los rayos de sombra solo miran 0xFC y `transmite()` cuenta lo que deja pasar el cristal (hasta tres capas), teñido de su color.
- **Contra el retraso de la luz rebotada:** una media rápida de su luminancia y de su cuadrado (`historia_momentos`); si lo acumulado se sale de ella, se acerca y se acumula de nuevo, y se avisa al TAA (`mov.z`) para que se fíe más de lo nuevo.
- **Anticiparse (lo que acaba de aparecer):** lo que entra por el borde al girar o lo que destapa algo que se aparta no tiene historia y saldría con el grano de un rayo. Parte de lo acumulado en puntos cercanos de su mismo plano en el fotograma anterior (`rescate`: anillos de 3 a 80 px girados al azar, pesados por su historia y su cercanía) y recibe más rayos sus primeros fotogramas.
- **Lo que corre (un coche):** cada píxel guarda cuánto se mueve lo que se ve en él y si sus rebotes han tocado algo rápido (`b` y `a` de `historia_momentos`; cuenta desde 2 cm por fotograma, del todo desde 10). Lo que estaba pegado en pantalla a algo rápido no usa lo acumulado ni lo rescata (sería la sombra de debajo del coche), y junto a algo rápido la luz rebotada y la sombra guardan uno o dos fotogramas. Sin esto, el coche del circuito dejaba una estela de sombra de varios metros.
- **Vectores de movimiento y TAA:** cada pieza guarda la matriz del fotograma anterior (búfer `previas`), así que lo tocado se reproyecta con la cámara de antes y con su propio movimiento; lo que acaba de destaparse (ningún vecino de la misma superficie en el fotograma anterior) no tiene historia. Con el enlace, cada píxel se traza desde otro punto (Halton 2,3, 16 posiciones) y `taa.comp` lo junta con lo acumulado (Catmull-Rom, recorte por varianza en YCoCg, 10 % de lo nuevo; los primeros fotogramas de cada punto pesan todos igual, con la cuenta en el alfa de su historia); `taa_copia.comp` lo devuelve a la imagen. Va antes de FSR. La luz rebotada y las sombras usan los mismos vectores.

### Ajustes gráficos: Desactivado, Bajo, Medio y Alto

Tres ajustes, cada uno con cuatro niveles: `rtx` (el trazado), `dlss` y `fsr` (FSR 3). Los de serie se eligen en
Ajustes del proyecto › Gráficos (`graficos` en el proyecto), el jugador los cambia con F10 y cada juego puede hacer su
propio menú de ajustes con `ajuste_grafico(nombre, nivel)`, `ajuste_grafico_disponible(nombre)` y `niveles_graficos()`
(en el juego con Electron, `src/motor/mundo.js`; en el 100 % Rau, `anfitrion3d.rau`; hay una receta en el editor de
scripts). DLSS y FSR no van a la vez, y en ellos el nivel es la calidad del reescalado: bajo = rendimiento, medio =
equilibrado, alto = calidad. El del trazado llega al shader en `p_delante.w` (`nivel_rtx`; la orden `g` del enlace o
`--rtx=`): bajo sin rayos de luz rebotada (la del cielo, sin tapar) y una capa de cristal; medio, un rebote y dos capas;
alto, dos rebotes por píxel cada uno con su segundo rebote, reflejos con la luz del cielo tapada y tres capas. En el
juego con Electron, «Desactivado» deja el trazado y se ve con Lumbre; en el 100 % Rau (4 en `p_delante.w`, nivel 0), sin
efectos de trazado de rayos: ni sombras trazadas, ni luz rebotada, ni reflejos (luz directa sin tapar y la del cielo).

### FSR 3 de AMD (el escalador temporal)

El escalador de FSR 3 del FidelityFX SDK 1.1.4 (MIT, en `ffx/fsr3upscaler` y `ffx/spd`): sus ocho pases de Vulkan sin
cambios, compilados en una permutación por `herramientas/fsr3-shaders.mjs`, que también saca del SPIR-V los enlaces de
cada pase (`fsr3_spv.rau`). Lo que en el SDK hace `ffx_fsr3upscaler.cpp` está en Rau en `rayos.rau` («FSR 3»): los
recursos (con los que el SDK deja a la aplicación: la profundidad y los vectores dilatados y la profundidad
reconstruida), los muestreadores, las constantes (std140), el orden y los borrados de cada fotograma. Entradas: las de
DLSS (la imagen trazada con el temblor, la profundidad al revés y los vectores de movimiento); `dlss_final.comp` le
devuelve el alfa y pone los rótulos. Necesita `shaderStorageImageExtendedFormats` y `shaderStorageImage…WithoutFormat`
(se encienden al crear el dispositivo). Si no se puede preparar, FSR 1. Notas del port: el SDK crea la historia de la
luminancia en RGBA16F pero el shader la declara RGBA8 (aquí, RGBA8); el temblor va con el signo contrario al de DLSS
(medido: con el otro los bordes salen dentados). Medido a 1280×720, «calidad» (853×480): 332 fotogramas por segundo en
el juego nativo, a la par de DLSS en nitidez. La generación de fotogramas de FSR 3 no está.

### DLSS de NVIDIA (`dlss.rau`)

Sin la biblioteca de C++ del SDK: el controlador trae el núcleo de NGX (`_nvngx.dll`; su carpeta está en el registro, `HKLM\SOFTWARE\NVIDIA Corporation\Global\NGXCore\FullPath`) y exporta la API de C de Vulkan. `dlss.rau` lo carga con `LoadLibraryW`, pide las funciones con `GetProcAddress` y las llama por su dirección (`rau:indirecta`); los parámetros (`NVSDK_NGX_Parameter`, una clase de C++) se rellenan por su tabla virtual (MSVC pone las sobrecargas juntas y al revés: `Set(void*)` es la 0, `Set(int)` la 3, `Set(float)` la 6, `Get(int*)` la 11). Ojo: la exportación `NVSDK_NGX_VULKAN_Init` del controlador es la corta (id, carpeta, instancia, física, dispositivo, versión).

- **Extensiones:** las que pide NGX se encienden al crear la instancia y el dispositivo (hoy: `VK_NVX_binary_import`, `VK_NVX_image_view_handle`, `VK_KHR_push_descriptor`…).
- **Entradas:** la imagen trazada (`interna`, con el temblor de Halton), la profundidad al revés (R32, 1 cerca) y los vectores de movimiento (RG32, en píxeles del trazado, de donde está a donde estaba) que escribe `rayos.comp`. DLSS escribe en `imagen` y `dlss_final.comp` le devuelve el alfa (la luz de la escena) y pone los rótulos.
- **La DLL:** `nvngx_dlss.dll` (59 MB, del SDK de NVIDIA) no va en el motor: la instala cada proyecto en `complementos/dlss` (Ajustes del proyecto › Complementos, desde un SDK descargado o de github.com/NVIDIA/DLSS). NGX solo la busca en la carpeta del programa: el editor lanza el trazador desde una carpeta de sus datos con los dos (`src/principal/rtx.js`, `conDlss`) y al exportar va junto al `.exe` (con su licencia y el aviso de atribución).
- **Con `--dlss=calidad`** (o `reescalado("dlss")`, o la orden `a dlss calidad`); si no puede (sin DLL, sin NGX, otra gráfica), usa FSR 1 y dice por qué (el menú F10 lo enseña).

Medido en una RTX 4070 a 1280×720, DLSS «calidad» (853×480): 292 fotogramas por segundo en el juego nativo, imagen más limpia que FSR 1 con TAA.

Prueba: `pruebas/rtx.test.js` (las órdenes, y el trazador de verdad con la escena de prueba).

## Qué falta para jugar así

Lo que está a medias lleva `shortcut:` en el código.
- **El resto de la lógica 3D en nativo.** Toda la API de `motor.rau` compila en el `.exe`, así que cualquier juego se puede exportar; pero esto todavía no hace nada (y al compilar se avisa de cada script que lo usa): `disparar_rayo`, llamar a funciones de otro script por su nombre (`llamar`, `consultar`), `empujar`, animaciones, mosaicos, partículas y lo táctico (armas, puertas, patrullas). Ya funcionan:
  - los choques (`toca`, `deja_de_tocar` y `tocando()`, con las reglas de `contactos` de `mundo3d.js`; los modelos cuentan con la caja de la forma unidad);
  - el sonido (`sonar`, `musica`, `parar_musica` con MCI de Windows: WAV y MP3, no OGG; un archivo que no se puede reproducir lo dice por la consola);
  - **varias escenas**: la lógica de todas las escenas 3D va dentro; `cambiar_escena("nivel2")` y `reiniciar_nivel()` vuelven a lanzar el `.exe` con esa escena y los puntos (`--puntos=N`); `--no-relanzar` solo dice adónde iría (para pruebas);
  - las señales (`emitir` → `cuando recibe(senal, datos)`), guardar y cargar (`.guardado` en la carpeta del juego), `pausar_juego`, la gravedad del jugador, el ratón (`raton_x`, `raton_y`, `raton_pulsado`, en las medidas de diseño), `padre`, `hijos`, `grupos`, `posicion`, `quitar_de_grupo` y `temblar_camara`;
  - **`crear("Nombre", x, y, z)`**: copia un nodo de la escena (lo normal, uno escondido como plantilla) con sus hijos, propiedades, grupos y scripts (con sus valores exportados), y avisa `empieza`; el visor clona sus piezas en huecos de la TLAS (1024 de sobra, sin trazar hasta que se usan). No instancia otras escenas, no copia luces y las copias no son sólidas para el jugador;
  - **personajes que mueve su script** (enemigos): `perseguir`, `mover`, `saltar` y `en_el_suelo`: andan con el mismo solucionador que el jugador (`Solucionador3D` de `fisica3d.rau`: chocan, suben escalones, caen) y miran hacia donde van; `ve_a` comprueba la línea de visión contra las cajas sólidas de la escena. No esquivan las paredes (no hay búsqueda de caminos).
- **Lo que no se dibuja:** el grafo completo de los `.mat` (se leen el tinte, la textura de color, la rugosidad, el metal y la emisión; no el relieve ni otras operaciones), las coordenadas UV y las texturas propias de los `.glb`, pieles y animaciones, `.gltf` de texto, el cono de los focos y, de la interfaz, las fuentes propias.
- **Lo que falta de la luz:** las luces puntuales dan sombra dura; la luz rebotada de lo que se mueve deja un rastro tenue (acumula 64 fotogramas); el cristal no tiñe la sombra (no tapa nada) ni refracta.
- **DLSS:** hecho (ver «DLSS de NVIDIA»). Falta usar la profundidad y los vectores también para FSR 2/3 y la generación de fotogramas.
- **Redibujar al tamaño nuevo de la ventana.** La ventana se puede agrandar, maximizar o minimizar (la cadena de intercambio se rehace; `--maximizar=segundos` lo prueba), pero la imagen se sigue trazando al tamaño elegido al arrancar y se escala.
- **Exportar** ya lo hace (plataforma «Windows x86_64 · 100 % Rau (beta)», solo juegos 3D): una carpeta con `Nombre.exe` (con su icono y versión) y el proyecto en `juego/`, que es donde lo busca el `.exe` si se abre sin argumentos. Falta: que el motor empaquetado lleve el compilador de Rau (hoy se exporta así desde el código fuente), pantalla completa y la marca de agua de la versión de prueba en la imagen (hoy va en el título de la ventana).
