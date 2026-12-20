# Línea base gráfica (GFX-00)

Estado del 28-11-2026, rama `ccr-3188c819-wbjlj9`, que parte de `main` en `bac4915`. El bloque es GFX-00 del plan maestro *Graphics Evolution* (línea base y observabilidad). **Estado: En revisión.** Tiene seis escenas (S01–S06); S07 está bloqueada en este entorno. Ver «Qué falta».

## Cómo se ejecuta

```sh
npm install --no-save playwright-core      # o Playwright instalado a nivel global
node herramientas/linea-base-grafica.mjs                # mide, compara con las referencias y comprueba el cambio deliberado
node herramientas/linea-base-grafica.mjs --actualizar   # guarda las capturas actuales como referencias
node herramientas/linea-base-grafica.mjs S03            # solo una escena
```

| Variable | Qué hace |
|---|---|
| `CHROME_PATH` | Mide con ese Chrome en lugar del Chromium de Electron, que es el de por defecto. Sus capturas pueden no coincidir con las referencias. |
| `LINEA_BASE_GPU=1` | Usa la GPU del equipo en vez de SwiftShader. Solo mide: las referencias son de SwiftShader, así que las capturas no se comparan. Una escena falla si da errores, no por sus píxeles. |
| `LINEA_BASE_RESOLUCION=1920x1080` | Mide a esa resolución. Por defecto es 384×216, la de las referencias; con otra, también solo mide. |
| `LINEA_BASE_SALIDA` | Carpeta de resultados. Por defecto `pruebas/linea-base/salida/` (ignorada por git): una captura por escena y `resultados.json`. |

### Medir en una GPU real

1. **Clona o actualiza el repositorio e instala las dependencias.** Hace falta Node 22 o superior.
   ```sh
   git pull
   npm ci
   ```
2. **Reconstruye los modelos del CQB e instala playwright-core.**
   ```sh
   node herramientas/reconstruir-cqb.cjs
   npm install --no-save playwright-core@1.56.1
   ```
3. **Mide a 1920×1080 con la GPU.** En PowerShell (Windows):
   ```powershell
   $env:LINEA_BASE_GPU="1"; $env:LINEA_BASE_RESOLUCION="1920x1080"; node herramientas/linea-base-grafica.mjs
   ```
   En bash (Linux/macOS):
   ```sh
   LINEA_BASE_GPU=1 LINEA_BASE_RESOLUCION=1920x1080 node herramientas/linea-base-grafica.mjs
   ```
4. **Envía `pruebas/linea-base/salida/resultados.json`.** Guarda la GPU, sus capacidades, el tiempo de CPU y de GPU de cada escena y pase, y el arranque. Añade la versión del driver: en NVIDIA, la primera línea de `nvidia-smi`.

Mientras mide se abren y cierran ventanas pequeñas; no hay que tocarlas. Tarda unos minutos.

**Sin Node.** El script también puede ejecutarse dentro de Electron: `ELECTRON_RUN_AS_NODE=1 electron herramientas/linea-base-grafica.mjs`. En ese caso usa el mismo ejecutable para abrir las ventanas. Así se arma un paquete de medición para Windows que solo lleva:
- el Electron del proyecto;
- `src/`, `herramientas/`, `pruebas/linea-base/` y `recursos/` (con los GLB ya reconstruidos);
- `three`, `three-mesh-bvh`, `@fontsource/manrope` y `playwright-core`;
- un `MEDIR.bat`.

Fuera de un repositorio, el commit medido se lee de `COMMIT.txt`.

| Pieza | Qué hace |
|---|---|
| `pruebas/linea-base/escenas.js` | Datos de las escenas patrón: nodos del motor, cámara y calidad. |
| `pruebas/linea-base/pagina.html` | Monta cada escena con el código real (`render2d.js`, `escena3d.js`, `lumbre.js`), mide, captura y compara. |
| `herramientas/linea-base-grafica.mjs` | Sirve el repositorio, abre Electron (o Chrome con `CHROME_PATH`), recorre las escenas y escribe `resultados.json`. Sale con 1 si una escena falla. |
| `pruebas/linea-base/referencias/*.png` | Capturas de referencia (SwiftShader, 384×216, DPR 1). |

## Qué se mide y cómo

| Métrica | Fuente | Nota |
|---|---|---|
| CPU por fotograma: media, p95, p99, máx. | `performance.now()` alrededor de `lumbre.actualizar` + `lumbre.renderizar` (3D) o de `dibujarMundo` + `dibujarInterfaz` (2D). 5 fotogramas de calentamiento y 60 medidos, con `dt` fijo de 1/60. | En 3D mide **el envío de comandos**, no la ejecución en la GPU. Con 60 muestras, p99 es el máximo. El navegador redondea `performance.now()` a 0,1 ms. |
| GPU por fotograma | Suma de la GPU de los pases del fotograma (`EXT_disjoint_timer_query_webgl2`) | Si la extensión no existe o hay `GPU_DISJOINT`: **NO SOPORTADO**. Ya no hay una consulta por fotograma completo, que se anidaría con las de los pases. Cada resultado va etiquetado con el fotograma que midió, así que la suma es exacta por fotograma. Se espera hasta 2 s a los resultados que faltan; un fotograma con algún pase sin resultado se cuenta en `perdidos`. No incluye trabajo de GPU fuera de los pases de Lumbre. |
| Llamadas de dibujo, triángulos, líneas, puntos | `renderer.info.render` con `autoReset = false` y `reset()` por fotograma: suma sombras, sondas, posproceso y escena. | Se da el último fotograma y el máximo de los medidos (`llamadasDibujoMax`, `triangulosMax`). Lumbre redibuja sombras, sondas, reflejos y espejos a intervalos, así que el último fotograma solo no basta. En 2D (Canvas2D): **NO SOPORTADO**. |
| Instancias | Suma de `count` de cada `InstancedMesh`. | El motor no usa instancing: 0 es el valor real. |
| Geometrías, texturas, programas | `renderer.info.memory`, `renderer.info.programs` | Recuentos, no bytes. |
| Memoria GPU en MB | — | **NO SOPORTADO**: WebGL no la expone. |
| Coste por pase | `PerfilPases` de `graficos.js`, que se enciende con `lumbre.pases.activo` | Pases de Lumbre: `gi`, `reflejo`, `espejos`, `exposicion`, `ao` y `escena`. Para cada uno, CPU por fotograma (media, p95, p99) y dibujos (media y máximo), medidos por diferencia de `renderer.info`. Los mapas de sombra pendientes van al primer `render()` del fotograma: a `ao` si hay oclusión y si no a `escena`. GPU por pase con `lumbre.pases.gpu = true`: una consulta por pase, sin anidar; el resultado llega unos fotogramas después, así que cada pase lleva su último valor resuelto. Mientras hay una consulta de pase abierta, `RelojGPU` de Lumbre no mide. **Sin verificar en GPU real**: SwiftShader no ofrece la extensión. |
| Compilación de shaders | `renderer.compile()` antes del primer fotograma | Tiempo de CPU hasta que three.js entrega los programas. El driver puede seguir compilando después. No incluye los pases del composer (GTAO, bloom, exposición), que se compilan durante el calentamiento: en S03 la cifra se queda corta. |
| Carga de escena | `Escena3D.construir()` | Solo primitivas: sin GLB ni texturas. |
| Comparación visual | Píxel a píxel, máximo de los canales RGB | Distinto si la diferencia es mayor que `umbral` (16/255). La escena falla si los píxeles distintos superan su `tolerancia` (en `escenas.js`: 0,05 % en todas). Los dos se cambian con `?umbral=` y `?tolerancia=`. |

**Por qué estas tolerancias.** Desde el 28-11-2026 la página fija una semilla de `Math.random`. GTAO genera su ruido con él, y antes cada captura salía distinta: S03 variaba entre 57 y 106 px, y S06 unos 150 px cuando se añadió el entorno de reserva. Con la semilla, las seis escenas dan 0 px en tres ejecuciones seguidas, así que todas usan 0,05 % (41 px), que solo cubre redondeos. El cambio deliberado de S02 daba 958 px (1,2 %), 23 veces el límite; con los objetos de material propio da 906 px.

**Entorno de reserva.** Desde la misma fecha, la página llama a `aplicarReflejos(renderer, escena, 0.35)` antes de crear Lumbre, como hace `Mundo3D.construir`. Antes no lo hacía, y las escenas se veían sin el mapa de entorno que tiene el juego. Las referencias se regeneraron. Las cifras de las tablas anteriores a esta fecha se midieron sin él.

## Escenas patrón

| ID | Escena | Estado | Qué cubre |
|---|---|---|---|
| S01 | Render 2D | Hecha | Fondo, mosaicos, plataforma, sprites con forma, escala no uniforme, rotación, alpha, orden por `z`, fotograma de un atlas 2×2, partículas congeladas, panel de UI. Texto: una etiqueta con fondo («Puntos: 120 · ñandú») y un botón, en Manrope, la fuente del motor. La página la carga desde `node_modules/@fontsource/manrope` antes de dibujar, así que no depende de las fuentes del sistema; si no carga, la página falla. Sin Manrope la captura cambia en 1.017 px. En Linux, Chromium rasteriza el texto con los ajustes de fontconfig del sistema: en el ejecutor de CI (Ubuntu, `hintslight`) daba 355 px distintos, y con `hintslight` aquí sale exactamente lo mismo. Por eso Electron arranca con `FONTCONFIG_FILE=herramientas/linea-base-fuentes.conf`, que fija antialias en gris sin hinting. |
| S02 | PBR Lab | Hecha | 8 esferas: metálico 0/1 × rugosidad 0,05/0,35/0,65/0,95, sol con sombra, calidad `baja`. Delante, tres objetos con material propio (`.mat` creado en memoria con `materialBasico`, como las plantillas): una esfera emisiva, una de vidrio transparente y un bloque con relieve (mapa de normales de `texturaRelieve`). Comprobado que la comparación nota si falta cada uno: sin emisión, 722 px; sin transparencia, 577 px; sin relieve, 180 px (límite: 41 px). El relieve va en un bloque porque en una esfera pequeña no cambiaba ningún píxel. |
| S03 | Lumbre Interior | Hecha | Habitación cerrada con ventana, bombilla con sombra, GI por sondas, calidad `media` (GI, GTAO, bloom). **En movimiento** (desde el 30-11-2026): la cámara se desplaza y la bombilla cruza la habitación, interpolando por número de fotograma (`movimiento` en `escenas.js`), así que la captura se repite (0 px, también con 1 núcleo). Prueba lo que Lumbre rehace al moverse algo: sombras, sondas de GI y reflejos. Con la bombilla quieta la captura cambia en 60.599 px. Los dibujos por fotograma pasan de 55 a 103, porque la sombra de la bombilla se redibuja. |
| S04 | Lumbre Exterior | Hecha | Sol bajo con sombra, cielo, niebla, GI, casa y 18 «árboles» a entre 5 y 60 m. **Sin vegetación** (son conos: el motor no tiene vegetación) y **sin cascadas** (Lumbre usa un solo mapa de sombra del sol, que sigue a la cámara). |
| S05 | Reflections | Hecha | Sonda de reflejo, espejo plano («agua»), espejo curvo y metal rugoso. Hay también un objeto metálico fuera de pantalla que **no aparece reflejado**: el espejo plano no lo alcanza y el curvo sale quemado (hallazgo 5). **Sin SSR** (no existe en el motor) y sin agua animada. |
| S06 | Stress Scene | Hecha | 1.600 mallas sueltas (cubos, esferas y cilindros) con 3 colores, que dan 1.600 materiales porque el motor crea uno por malla, 16 bombillas (2 con sombra); 30 fotogramas medidos. **Sin instancing, partículas 3D ni streaming**: no existen en el motor. |
| S07 | Native Runtime | Bloqueada aquí | No es una escena de navegador. Ya existe: `pruebas/nativo-2d.test.js` compara, bit a bit y en cada paso, el estado del `.exe` nativo 2D con el de Falcon. Necesita Windows x64 y el compilador de Rau (`RAU_DIR` / `RAU`). En este contenedor Linux se salta. Faltan la comparación de comandos de dibujo y de capturas, que piden un runtime nativo que dibuje lo mismo que el editor. |

## Plantillas reales (P01–P04)

`P01`–`P04` crean en memoria el proyecto de una plantilla, como el gestor (`crearProyecto` con un sistema de archivos simulado), y miden su escena principal con su propia cámara. No ejecutan scripts: miden el coste de dibujar lo que se ve al abrirla. Si la cámara está a menos de 0,7 m de un personaje, su cuerpo pasa a la capa que la cámara no ve, como hace `Control3D` (si no, en primera persona se vería el interior de la cabeza). Capturas deterministas: 0 px en dos ejecuciones seguidas.

| Plantilla | CPU media / p95 / p99 | Dibujos (último / máx.) | Triángulos | Pase más caro (CPU media / p99) | Sondas GI | Carga |
|---|---|---|---|---|---|---|
| P01 Shooter · Base abierta | 2,1 / 3,7 / 4,4 ms | 138 / 138 | 29.628 | `escena` 1,1 / 3,1 ms | — | 31 ms |
| P02 Shooter · CQB | 2,9 / 5,2 / 7,1 ms | 218 / 218 | 114.338 | `ao` 1,3 / 4,4 ms; `escena` 1,2 / 4,8 ms | — | 1.147 ms (descarga los GLB) |
| P03 Mazmorra 3D | 6,3 / 11,3 / 144,8 ms | 122 / 1.304 | 17.324 | `gi` 5,2 / 142,7 ms | 300 (`lista`) | 25 ms |
| P04 Pruebas de iluminación | 14,5 / 28,2 / 172,7 ms | 1.531 / 1.865 | 4.566.547 | `gi` 12,8 / 168,6 ms | 1.324 (`calculando`) | 17 ms |

- **Los shooters van holgados** (2–3 ms de CPU, ~200 dibujos). El instancing no haría nada aquí: confirma la decisión de aparcarlo.
- **La GI es el coste dominante cuando está activa.** En P04 sigue calculando sondas tras 65 fotogramas y cuesta 12,8 ms de media y 26 ms en el p95, sobre SwiftShader. En GPU real el reparto será otro; hay que medirlo antes de tocar el presupuesto de GI.
- **El tirón único al arrancar (hallazgo 6) crece con el contenido real:** 143 ms en P03 y 169 ms en P04, frente a ~20 ms en S03–S05, porque hay más materiales que recompilar cuando llega el primer reflejo. Con plantillas reales ya es un parón visible al empezar. Justifica retomar la precompilación de variantes que se descartó con escenas sintéticas.
- No se miden S07 ni las plantillas 2D.

## Resultados medidos

Equipo: contenedor Linux x64 (kernel 6.18), Intel Xeon a 2,10 GHz con 4 núcleos, Node v22.23.5, Chromium 158.0.8127.36 headless. GPU: `ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (Subzero)), SwiftShader driver)`, es decir, rasterizado por CPU. Resolución 384×216, DPR 1.

Última ejecución completa. Los dibujos y triángulos van como «último fotograma / máximo de los medidos».

| Escena | CPU media | p95 | p99 / máx. | GPU | Dibujos | Triángulos | Geometrías / texturas / programas | Compilación | Carga |
|---|---|---|---|---|---|---|---|---|---|
| S01 | 0,21 ms | 0,3 ms | 0,4 ms | NO SOPORTADO | NO SOPORTADO | NO SOPORTADO | — | — | — |
| S02 (`baja`) | 0,69 ms | 1,2 ms | 2,7 ms | NO SOPORTADO | 10 / 10 | 9.732 / 9.732 | 3 / 4 / 3 | 9,9 ms | 7,5 ms |
| S03 (`media`) | 2,22 ms | 4,9 ms | 17,3 ms | NO SOPORTADO | 34 / 198 | 412 / 13.890 | 22 / 34 / 32 | 4,6 ms | 4,6 ms |
| S04 (`media`) | 3,81 ms | 9,4 ms | 25,3 ms | NO SOPORTADO | 95 / 707 | 21.607 / 416.361 | 17 / 33 / 31 | 4,5 ms | 6,4 ms |
| S05 (`media`) | 2,42 ms | 4,6 ms | 19,8 ms | NO SOPORTADO | 91 / 351 | 44.549 / 444.850 | 29 / 37 / 34 | 6,4 ms | 5,8 ms |
| S06 (`media`, 30 fot.) | 25,41 ms | 41,0 ms | 45,3 ms | NO SOPORTADO | 3.216 / 3.216 | 1.428.440 / 1.428.440 | 539 / 25 / 17 | 78,1 ms | 66,7 ms |

Las cifras de CPU varían de una ejecución a otra; en S04, por ejemplo, la media fue de 3,8 a 4,1 ms. Las cifras de S03 en estas tablas son de cuando la escena era estática; desde el 30-11-2026 se mueve y dibuja más (103 dibujos por fotograma).

- **S03–S05.** Lumbre queda en `lista` con GI: 48 sondas en S03, 578 en S04 y 108 en S05. El p99 de entre 17 y 25 ms es un fotograma alto que se repite en cada ejecución. En esos fotogramas el número de dibujos llega a 198, 707 y 351, frente a 34, 95 y 91 de un fotograma normal. Con la medida por pase se sabe que caen en el pase `gi`, y midiendo fotograma a fotograma, que es un **tirón único al arrancar**: la recompilación de shaders cuando llega el primer reflejo (hallazgo 6).
- **S06.** Sin GI (`usaGI` falso, porque el Entorno no la pide), así que el coste es de la geometría: 1.600 mallas dan 3.216 dibujos. Cada malla se dibuja dos veces: en la escena y en el pase de normales de GTAO, que vuelve a dibujarla entera (1.601 + 1.601 + posproceso). Como la escena es estática, la sombra no se redibuja en los fotogramas medidos. Con 25 ms de CPU por fotograma, esta escena ya baja de 60 FPS solo con el envío de comandos.
- **GPU.** SwiftShader no ofrece `EXT_disjoint_timer_query_webgl2`, así que el tiempo de GPU queda NO SOPORTADO. Con `LINEA_BASE_GPU=1` y una GPU que la ofrezca se mide. La página activa `__falconPerfilGPU` para que el `RelojGPU` de Lumbre no abra una consulta dentro de la suya. Las consultas sin resultado se cuentan en `gpuMs.perdidas`. **Esa ruta no se ha ejecutado: aquí no hay GPU real.**
- **Interpretación.** Estas cifras son la referencia de este entorno de CI. **No** son presupuestos ni indican rendimiento en GPU de usuario. En 3D, el trabajo de dibujo real se cuenta en la GPU (aquí, en la CPU vía SwiftShader), no en «CPU por fotograma».

### Coste por pase (F1-01)

CPU por fotograma y dibujos de cada pase de Lumbre en los fotogramas medidos (misma máquina, SwiftShader). Los pases con 0 dibujos y menos de 0,05 ms de media no se muestran.

| Escena | Pase | CPU media | CPU p99 | Dibujos media / máx. |
|---|---|---|---|---|
| S02 (`baja`) | escena | 0,43 ms | 4,3 ms | 10 / 10 |
| S03 (`media`) | gi | 1,29 ms | 19,1 ms | 45,8 / 139 |
| | ao | 0,24 ms | 0,7 ms | 11 / 11 |
| | escena | 0,44 ms | 1,6 ms | 23 / 23 |
| S04 (`media`) | gi | 3,05 ms | 23,2 ms | 181,9 / 647 |
| | ao | 0,23 ms | 0,5 ms | 24 / 24 |
| | escena | 0,54 ms | 1,7 ms | 36 / 36 |
| S05 (`media`) | gi | 1,56 ms | 15,6 ms | 71,8 / 332 |
| | ao | 0,19 ms | 0,9 ms | 9 / 9 |
| | escena | 0,39 ms | 1,8 ms | 21 / 21 |
| S06 (`media`) | ao | 6,64 ms | 10,9 ms | 1.602 / 1.602 |
| | escena | 14,97 ms | 21,0 ms | 1.614 / 1.614 |

- **Los picos de p99 de S03–S05 caen en el pase `gi`.** Su p99 está entre 15,6 y 23,2 ms y llega a 647 dibujos; su media es de 1,3 a 3 ms. Ningún otro pase pasa de 1,8 ms de p99. El pico es un único fotograma al arrancar (hallazgo 6), no un coste que se repita.
- **En S06, la oclusión cuesta casi lo mismo que la escena:** 1.602 dibujos y 6,6 ms de CPU. Es el pase de normales de GTAO, que vuelve a dibujar cada malla. Como la escena es estática, no hay sombras pendientes que se sumen a ese pase.
- **El pase `reflejo` no dibujó nada** en los 60 fotogramas medidos de S03–S05, y `espejos` solo 6 dibujos como máximo en S05. No se ha investigado por qué: puede depender del intervalo de actualización o de que el reflejo se dibuje en otro sitio.

### F2-01: materiales compartidos

**Cambio.** Las mallas básicas sin archivo de material comparten un `MeshStandardMaterial` por cada combinación de color, rugosidad y metálico (`Escena3D.materialNodo`). Antes cada malla creaba el suyo. Quien cambie el color de una malla, sea el inspector o un script, recibe antes una copia propia (`materialPropio`). Así el cambio no se extiende a las demás, y la copia conserva el parche de Lumbre.

**Antes y después** (S06, misma máquina; «antes» son cinco ejecuciones previas):

| | Antes | Después (2 ejecuciones) |
|---|---|---|
| CPU por fotograma, media | 24,0–30,5 ms | 14,6–16,7 ms |
| Pase `escena`, CPU media | 15,0 ms | 6,3 ms |
| Pase `ao`, CPU media | 6,6 ms | 6,1 ms |
| Carga de la escena | 63–67 ms | 41 ms |
| Captura | — | igual (0 px) |

S01–S05 no cambian (todas dan IGUAL). `ao` no mejora porque GTAO ya dibuja con un único material de normales; para bajarlo hace falta instancing.

### F2-02: matrices una vez por fotograma

**Medido antes de cambiar** (S06, perfil temporal de los pasos de `actualizar`):
- `scene.updateMatrixWorld()`: 1,1 ms, y three.js lo repetía en cada `render()` de la escena (GTAO y escena);
- `seguirSombras`: 0,64 ms, por recorrer toda la escena para encontrar las luces direccionales;
- detección de movimiento: 0,59 ms;
- el resto, menos de 0,05 ms.

**Cambio.** `renderizar` reutiliza las matrices que `actualizar` calculó en el mismo fotograma y apaga `scene.matrixWorldAutoUpdate` mientras dibuja sus pases. `seguirSombras` usa la lista de luces de Lumbre, que se refresca cada 30 fotogramas, en lugar de recorrer la escena; el editor, que lo llama por separado, sigue recorriéndola.

**A/B intercalado** (S06, 4 pares, mismo equipo): CPU media de 16,19 ms antes a 14,84 ms después (−1,35 ms, −8 %). El código nuevo ganó en los 4 pares. Capturas de S01–S06 iguales. Sin A/B, el ruido entre ejecuciones (±2 ms) tapa esta mejora.

**Revisión cruzada (F2-02).** No encontró nada crítico. Comprobó que en el juego y en el editor nada mueve objetos entre `actualizar` y `renderizar`: animación, huesos, IK y temblor de cámara van antes, y las cámaras de espejos, reflejo y sombras rehacen su matriz a mano. Límites aceptados:
- una luz direccional que añada un script tarda hasta 30 fotogramas en seguir a la cámara;
- si en el futuro algo mueve objetos entre `actualizar` y `renderizar`, deberá llamar a `updateMatrixWorld` él mismo.

### F2-03: el primer reflejo, durante la carga

**Métrica nueva.** `render.arranque` guarda el tiempo de CPU de los 10 primeros fotogramas, el peor de toda la ejecución y cuántos superan 50 ms. Los fotogramas de calentamiento no entran en `cpuMs`, y es justo ahí donde se notan los tirones de arranque.

**Lo que mostró.** Tras la carga había un segundo parón en los fotogramas 4 y 5:
- P04: 433 + 138 ms; P03: 327 + 136 ms; S05: 106 ms.
- Es el momento en que llega el primer reflejo: `scene.environment` cambia, y todos los materiales se recompilan con la escena ya a la vista.

**Cambio.** El primer reflejo se hace entero (6 caras y filtrado PMREM) en el fotograma 1, antes que la GI. Los siguientes siguen repartidos: dos caras por fotograma y el filtrado al siguiente.

| Escena | Fotogramas 0–5 antes (ms) | Después (ms) | Tirones > 50 ms |
|---|---|---|---|
| P04 | 1.046 · 587 · 10 · 7 · **433** · **138** | 920 · 1.218 · 9 · 5 · 4 · 4 | 4 → 2 |
| P03 | 709 · 407 · 5 · 5 · **327** · **136** | 762 · 770 · 4 · 4 · 3 · 6 | 4 → 2 |
| S05 | 403 · 203 · 3 · 4 · **106** · 15 | 437 · 412 · 3 · 6 · 4 · 6 | 3 → 2 |

- **No acorta la carga:** el trabajo es el mismo y se concentra en los fotogramas 0 y 1. Lo que desaparece es el parón con la escena ya a la vista.
- **Capturas:** cambian S05 (207 px, solo dentro de la esfera de espejo curvo, porque el reflejo general llega antes) y P04 (30 px). Referencias regeneradas; todas dan 0 px entre ejecuciones.
- Cifras de SwiftShader; sin verificar en GPU real.

**Revisión cruzada (F2-03).** No encontró nada crítico: la recursión entra una sola vez en la rama del filtrado PMREM y la cámara siempre está definida. Límites aceptados:
- al cambiar la calidad o activar los reflejos, el reflejo completo se hace en un solo fotograma, en lugar de repartirse; el total es parecido y coincide con la recompilación de `configurar`;
- las primeras sondas de GI capturan con un reflejo sin luz rebotada, que se renueva en 3 s como mucho.

## Revisión cruzada

La hizo un agente distinto del autor, que leyó el código y ejecutó la batería. No encontró nada crítico en SwiftShader. Hallazgos y qué se hizo:

| Gravedad | Hallazgo | Estado |
|---|---|---|
| Crítico (solo GPU real) | La consulta de tiempo de la página y la de `RelojGPU` de Lumbre se anidaban: `INVALID_OPERATION` y S03 fallaba. | Corregido con `__falconPerfilGPU`. Sin verificar en GPU real. |
| Importante | `--actualizar` guardaba como referencia una escena con errores. | Corregido: solo se guarda si la escena está bien. |
| Importante | Poco margen en la tolerancia común de S03. | Corregido: tolerancia por escena, medida en 10 ejecuciones. |
| Importante | Un solo `GPU_DISJOINT` descartaba todo y las consultas pendientes se perdían sin avisar. | Corregido: espera de hasta 2 s y recuento de consultas perdidas. |
| Menor | Commit leído de `.git/HEAD` (era una referencia, no un hash); `%` mal formado tumbaba el servidor; `umbral=0` imposible; recursos sin liberar tras una excepción; compilación sin los pases del composer. | Corregidos; lo último, documentado. |

**Segunda revisión (S04–S06).** No encontró nada crítico y confirmó que el motor lee todas las propiedades que usan las escenas. Corregidos en el texto:
- el segundo dibujo de cada malla de S06 era el pase de normales de GTAO, no la sombra;
- los picos de p99 se atribuían a las sondas sin pruebas;
- el objeto fuera de pantalla de S05 se daba por visible en un reflejo, y no lo es;
- los «3 materiales» de S06 son en realidad 1.600.

**Tercera revisión (F1-01, perfil por pase).** No encontró nada crítico. Corregido:
- el comentario y el documento apuntaban las sombras a `escena`; con oclusión van a `ao`;
- un fotograma que lanzaba una excepción dejaba sus pases en el siguiente; ahora `renderizar` cierra el fotograma en un `finally`;
- con `autoReset = true` la diferencia salía mal; ahora no se mide;
- `diagnostico()` devolvía el array interno; ahora devuelve una copia.

**Cuarta revisión (F2-01, materiales compartidos).** No encontró nada crítico. Corregido:
- una malla con espejo plano perdía el reflejo si se le cambiaba el color, porque el clon del espejo heredaba la marca de material común y se volvía a copiar sin el parche del espejo;
- el clon de atenuado del editor también heredaba esa marca;
- `destruir()` no liberaba los materiales comunes que ya no usaba ninguna malla.

Sigue igual que antes del cambio: `lumbre-proxy` no incluye la rugosidad en la firma del material.

**Quinta revisión (panel de pases).** No encontró nada crítico. Corregido: al salir del sombreado «Final», la fila seguía mostrando los pases del último fotograma final; ahora muestra «—».

**Sexta revisión (F1-02, GPU por pase).** No encontró nada crítico. Corregido:
- si `createQuery()` fallaba (contexto perdido), la bandera de consulta abierta se quedaba puesta y bloqueaba toda medida de GPU;
- tras una interrupción de la GPU (*disjoint*), las consultas aún sin resultado se aceptaban después como válidas; ahora se descarta todo lo que estaba en vuelo;
- la suma por fotograma de la línea base mezclaba resultados de fotogramas distintos; ahora cada resultado lleva su fotograma;
- `Lumbre.destruir` no liberaba las consultas pendientes.

Límite aceptado: con `pases.gpu` encendido, `RelojGPU` de Lumbre no mide las sondas (su consulta caería dentro de la del pase `gi`), así que el reparto de GI se guía solo por la CPU. El editor no enciende `pases.gpu`.

### En CI con el Chromium de Electron

La línea base se ejecuta en CI, en el trabajo `linea-base-grafica` de `verificar-actualizaciones.yml`. Mide con el Chromium que trae Electron (44.11.5, Chromium 152), con SwiftShader. Ese Chromium lo fija `package-lock.json`, así que un Chrome nuevo no mueve las capturas. Además, es el mismo que ejecuta el juego. El trabajo guarda siempre las capturas y `resultados.json` como artefacto.

Con `CHROME_PATH` se puede seguir midiendo con otro Chrome.

**Capturas que no dependen de la velocidad del equipo.** En el primer intento en CI, P03 y P04 salían distintas, y distintas también entre dos ejecuciones (de 147 a 1.707 px y de 5.568 a 2.590 px). El ejecutor es mucho más lento que este contenedor, y Lumbre se adapta a la velocidad del equipo en dos sitios. Aquí se reprodujo limitando la medición a un núcleo (`taskset -c 0`): P04 daba 3.554 px. Para que la imagen dependa solo del número de fotograma, la página:
- reparte la GI con un coste por sonda fijo de 2 ms (`msSonda`), no con el medido;
- mide la exposición automática cada 6 fotogramas y espera a su lectura asíncrona;
- espera a que carguen todas las texturas de la escena antes del primer fotograma (como mucho 10 s).

Con eso, P04 da la misma captura, byte a byte, con 1 y con 4 núcleos, y las 11 comprobaciones pasan con 1 núcleo. Las referencias de S03, S04, S05, P03 y P04 se han regenerado, porque el reparto de la GI ya no es el del equipo. El tiempo de CPU sigue midiéndose con el reloj real. Pero en las escenas con GI no es el que daría el reparto adaptativo del juego: aquí cada fotograma captura tantas sondas como si cada una costara 2 ms. Además, el lienzo 2D se dibuja por software (`--disable-accelerated-2d-canvas`), porque S01 salía distinta en el ejecutor (587 px).

### GPU real: RTX 4070 (30-11-2026)

Primera medición en hardware real. La hizo el usuario con el paquete de medición para Windows (`MEDIR.bat`, sin Node).

**Equipo:**
- GPU: NVIDIA GeForce RTX 4070, con ANGLE sobre Direct3D 11 y driver 621.01.
- CPU: AMD Ryzen 7 5800X3D.
- Sistema y navegador: Windows 10.0.26300, Electron 44.11.5 (Chromium 152).
- Medición: 1920×1080, DPR 1, calidad de cada escena (`media` en S03–S06 y en las plantillas).
- Commit `1d4e48c`.

**Capacidades:**
- WebGL 2.
- Textura 16384, MSAA 8.
- Tiempo de GPU: sí.
- **Compilación en paralelo: sí.**
- GI: sí.

| Escena | CPU media / p99 | GPU media / p99 | Pase de GPU más caro (media) | Fotogramas 0 · 1 |
|---|---|---|---|---|
| S02 (`baja`) | 0,33 / 0,9 ms | 1,6 / 3,9 ms | — | 142 · 1 ms |
| S03 | 1,4 / 4,3 ms | 4,7 / 20,3 ms | `escena` 3,4 ms | 504 · 1.009 ms |
| S04 | 1,7 / 3,0 ms | 5,7 / 31,8 ms | `escena` 4,1 ms | 176 · 308 ms |
| S05 | 1,1 / 3,0 ms | 5,7 / 8,1 ms | `escena` 3,9 ms | 327 · 462 ms |
| S06 | 9,4 / 11,4 ms | 10,0 / 19,1 ms | `escena` 6,8 ms, `ao` 3,2 ms | 599 · 13 ms |
| P01 Base abierta | 1,1 / 1,8 ms | 8,7 / 17,1 ms | `escena` 8,4 ms | 178 · 4 ms |
| P02 CQB | 1,4 / 1,9 ms | 8,0 / 10,5 ms | `escena` 5,9 ms, `ao` 2,1 ms | 1.264 · 4 ms |
| P03 Mazmorra | 2,7 / 11,4 ms | 6,7 / 34,8 ms | `escena` 4,1 ms, `gi` 1,9 ms | 944 · 1.388 ms |
| P04 Iluminación | 4,0 / 8,1 ms | 5,6 / 18,9 ms | `gi` 2,9 ms, `escena` 2,1 ms | 1.190 · 1.657 ms |

- **Una vez arrancado, va sobrado.** Ninguna escena pasa de 10 ms de GPU de media, es decir, más de 100 FPS a 1080p en `media`. La GI cuesta 2–3 ms de GPU en las plantillas que la usan. En esta tarjeta no hay que optimizar el fotograma normal.
- **El problema es el arranque: entre 1 y 2,8 s con la imagen congelada** en P02, P03 y P04, en una 4070.
  - Fotograma 0: el pase `escena` se lleva 900–1.155 ms.
  - Fotograma 1: `gi` (570 ms) y `espejos` (1.072 ms en P04).
  - Es compilación de shaders. Con ANGLE sobre D3D11, cada variante se traduce a HLSL y se compila con el compilador de Direct3D, en el primer dibujo.
- **Siguiente bloque:** precompilar las variantes durante la carga con `compileAsync`, que con `KHR_parallel_shader_compile` (esta GPU lo tiene) no bloquea y compila en paralelo. Hay que precompilar contra los destinos reales: el composer, las capturas de GI y los espejos. Si no, three.js prepara otra variante y no sirve; ya se vio con SwiftShader.
- **Los picos de p99 de GPU** (20–35 ms en S03, S04 y P03) caen en `escena` y `gi`. Coinciden con fotogramas de captura de sondas o sombras; están por investigar.

### F2-04: precompilar los shaders durante la carga

**Qué pasaba.** La 4070 lo midió: el arranque se congelaba entre 1 y 2,8 s compilando shaders. Contando los programas que se crean en cada fotograma (`render.arranque.programasNuevos`, una medida exacta incluso con SwiftShader), en P04 eran:
- **fotograma 0, 22 programas:** materiales, sombras, GTAO, bloom y salida;
- **fotograma 1, otros 16:** PMREM, shaders internos de la GI y **otra vez todos los materiales**.

Se repetían por una razón: three.js elige la variante de cada material según el tamaño del entorno (cubeUV). El de reserva (RoomEnvironment de 256, cubeUV 1024) y el del primer reflejo (128 en `media`, cubeUV 512) no coincidían.

**Cambio.** `Lumbre.precompilar(camara, ancho, alto)`, que `Mundo3D.construir()` espera antes del primer fotograma:
1. **Entorno de reserva del tamaño del reflejo** (`igualarEntornoReserva`), así los materiales se compilan una sola vez. Al quitar el reflejo, por ejemplo al bajar a `baja`, vuelve el entorno original.
2. **Materiales de la escena con `compileAsync`** contra la textura del composer. Con `KHR_parallel_shader_compile` se compilan en paralelo y sin bloquear. Solo si no hay rejillas de sondas: three.js marca las variantes con rejilla solo al dibujar de verdad, no en `compile`, así que en escenas con GI compilarlas no serviría.
3. **Materiales del posproceso** (GTAO, bloom, copias) con `compileAsync`, con la geometría de `FullScreenQuad`. Con otra geometría la variante no coincide.

**Medido aquí (programas que aún se crean en los fotogramas 0 y 1; SwiftShader):**

| Escena | Antes | Después |
|---|---|---|
| P04 | 22 + 16 | 10 + 13 |
| P03 | 21 + 15 | 9 + 13 |
| P02 | 19 + 0 | 6 + 0 |

En P04, los fotogramas 0 y 1 bajan de unos 1.350 + 680 ms a unos 570 + 360 ms en SwiftShader.

**En la 4070, primera medida y por qué no vale todavía.** Con la precompilación, los fotogramas 0 y 1 dieron:
- P04: de 1.190 + 1.657 a 85 + 89 ms;
- P03: de 944 + 1.388 a 72 + 68 ms;
- P02: de 1.264 a 107 ms.

Pero la ejecución anterior se hizo con la caché de shaders en disco vacía, y esta probablemente no. Además, el tiempo de GPU por fotograma subió en unas escenas y bajó en otras. Desde entonces el medidor:
- arranca sin caché de shaders (`--disable-gpu-shader-disk-cache`, `--disable-gpu-program-cache`);
- admite `LINEA_BASE_SIN_PRECOMPILAR=1` para medir sin precompilar.

El A/B intercalado (sin, con, sin, con) en la misma sesión es el que vale.

**A/B en la 4070** (1920×1080, sin caché de shaders, 4 rondas). Las dos rondas de cada modo coinciden en menos de un 2 %.

| Escena | Fotogramas 0 + 1 sin precompilar | Con precompilar | Peor fotograma | Precompilar (durante la carga) |
|---|---|---|---|---|
| P01 | 424 ms | 51 ms | 420 → 47 ms | 190 ms |
| P02 | 988 ms | 283 ms | 985 → 279 ms | 272 ms |
| P03 | 2.473 ms | 1.300 ms | 1.736 → 703 ms | 553 ms |
| P04 | 2.297 ms | 1.405 ms | 1.361 → 918 ms | 28 ms |
| S03 | 519 ms | 356 ms | 325 → 179 ms | 29 ms |

- **El arranque mejora en todas las escenas.** En P03 el tiempo total hasta el fotograma 2 (precompilar + fotogramas 0 y 1) baja de 2,5 a 1,9 s, y el peor parón de 1,7 a 0,7 s.
- **GPU por fotograma: diferencias que no vienen de los shaders.**
  - Con precompilar, P02 pasó de 5,4 a 8,9 ms, P04 de 5,5 a 6,6 y S03 de 4,6 a 6,6; P03, en cambio, bajó de 4,3 a 3,2.
  - Comprobado aquí con `?usados=1`: al final los materiales usan exactamente los mismos programas de shader con y sin precompilar (P02 3/3, P04 7/7, S03 2/2).
  - En la 4070, las capturas de P02 con y sin precompilar son idénticas (0 px).
  - Hipótesis: con 5 ms de 16 la GPU está casi parada y sus relojes cambian según lo que se hizo justo antes; 60 fotogramas (1 s) es poco. Para comprobarlo, `LINEA_BASE_CUADROS=600` mide 10 s por escena.

**Lo que sigue compilándose al dibujar:**
- los materiales con rejilla de sondas (escenas con GI), una vez;
- sombras (`depth` y `distance`) y fondo;
- el pase de normales de GTAO;
- la salida (decide sus defines al dibujar);
- PMREM y los shaders internos de la GI, que son privados del módulo de three.js.

**Capturas.** Cambian S03 (63 px), S04 (4 px) y P04 (7 px): el primer reflejo se captura con el entorno de reserva más pequeño. Referencias regeneradas; dan 0 px también con 1 núcleo. Las plantillas instaladas se crean, abren y juegan, y el CQB se completa (`probar-instalado`).

### F2-05: precompilar también las escenas con GI (parche de three.js)

**Qué quedaba.** En el A/B de la 4070, con F2-04, P03 y P04 seguían congelando la imagen entre 1,3 y 1,4 s:
- **fotograma 0, pase `escena` (670–900 ms):** las variantes de los materiales con rejilla de sondas;
- **fotograma 1, pase `gi` (480–590 ms):** la primera captura de GI, con dos variantes de la escena simplificada de capturas (vértices con color) y los shaders internos de las sondas.

**Causa de lo primero.** `WebGLRenderer.compile()` de three.js recoge las luces de la escena, pero no las rejillas de sondas, que `render()` sí recoge. Las variantes que prepara `compileAsync` no llevan la marca de rejilla y en escenas con GI no se usan.

**Cambio.**
- **`herramientas/parchear-three.cjs`**, que se ejecuta en `postinstall`:
  - en `compile()` recoge las rejillas igual que `render()`, en sus dos pasadas;
  - deja `renderer.compilaRejillas = true`.

  Es idempotente. Si three.js cambia y el texto no encaja, avisa y no toca nada. `pruebas/parche-three.test.js` comprueba que sigue encajando con la versión instalada.
- **`Lumbre.precompilar`** compila la escena también con rejillas cuando ve `compilaRejillas`. Además construye ahí la escena simplificada de las capturas (`ProxyCapturas`), que antes se hacía en la primera captura, para que sus materiales se precompilen también.

**Medido aquí (programas creados en los fotogramas 0 y 1; SwiftShader):**

| Escena | Sin precompilar | F2-04 | F2-05 |
|---|---|---|---|
| P04 | 22 + 16 | 10 + 13 | 5 + 11 |
| P03 | 21 + 15 | 9 + 13 | 5 + 11 |
| S03 | 16 + 13 | 6 + 12 | 5 + 11 |

**Lo que queda son shaders pequeños internos de three.js:**
- fotograma 0: sombras (`depth`, `distance`), fondo, normales de GTAO y salida;
- fotograma 1: PMREM, una copia y los 8 de las sondas.

Ningún material de la escena se compila ya al dibujar.

**Comprobado:**
- Las capturas no cambian: las 10 escenas dan 0 px con las referencias de F2-04, también con 1 núcleo.
- La app empaquetada lleva el three.js parcheado, y `probar-instalado` pasa.

**En la 4070 está por medir.**

### F2-06. Preparar la proyección y el atlas de sondas

En Windows con RTX 4070, Electron, WebGL 2 y 1920×1080, se comparó F2-05 con la preparación adicional de ocho programas de Lumbre. Cuatro rondas por variante, con un proceso nuevo por escena y las cachés de programas y shaders de Chromium desactivadas. Las doce parejas de PNG fueron idénticas byte a byte. Se descartaron las rondas solapadas y un prototipo que usaba geometría sin normales.

| Escena | CPU de fotogramas 0 + 1, antes → después | Preparación, antes → después | Preparación + ambos fotogramas, antes → después |
|---|---:|---:|---:|
| P02 CQB | 319,5 → 325,1 ms | 361,9 → 375,8 ms | 681,4 → 706,4 ms |
| P03 Mazmorra | 236,5 → 109,8 ms | 974,6 → 1.005,3 ms | 1.234,7 → 1.109,6 ms |
| P04 Iluminación | 259,4 → 120,5 ms | 975,1 → 975,0 ms | 1.236,3 → 1.095,3 ms |

Cada columna presenta la mediana de la magnitud indicada. En P03 y P04, los programas de proyección y empaquetado creados durante los tres primeros fotogramas pasaron de ocho a cero. P02 no generó estos programas en ninguna variante y su tiempo aumentó ligeramente. Estas pruebas no miden el tiempo hasta aceptar controles ni los FPS durante una partida.

Para repetir, ejecutar el medidor de GPU real descrito arriba, una escena por proceso. Mantener la precompilación general activa. Usar `LINEA_BASE_SIN_SONDAS=1` para la base y `0` para la mejora. Asignar `LINEA_BASE_SALIDA` a una subcarpeta por escena, por ejemplo `sin1/P03`. Tras guardar P02, P03 y P04 en cada variante, ejecutar `node herramientas/comparar-sondas.mjs sin1 con1 sin2 con2 sin3 con3 sin4 con4`. La herramienta verifica las capturas y las variantes tardías antes de mostrar las medianas.

### Instancias y atmósfera de Lumbre

En S06 a 1920×1080 con una RTX 4070, la primera comparación de 30 fotogramas pasó de 3.216 a 44 llamadas de dibujo, de 12,89 a 3,20 ms de CPU media y de 11,53 a 2,94 ms de GPU media. La referencia de SwiftShader coincidió. En hardware hubo 7.939 píxeles distintos, cuatro con alguna diferencia superior a 16 niveles por canal. Son resultados de una escena sintética y dependen del equipo.

El interruptor **Entorno → Instancias automáticas** agrupa ocho o más primitivas opacas compatibles por material, forma, sombras y sector de 24 unidades. Solo sustituye las mallas durante el dibujo de cámara y las restaura al terminar. Excluye personajes dinámicos, recortes, espejos, materiales propios y escalas con determinante negativo. Las capturas auxiliares de iluminación conservan la escena original.

La plantilla **Patio después de la lluvia** (P05) activa los efectos de **Entorno → Atmósfera**. Usar la vista final, cámara en perspectiva, oclusión ambiental y calidad Media o superior. Las sombras de contacto y la luz volumétrica necesitan un sol con sombras. Los reflejos SSR usan las superficies horizontales y solo pueden recuperar objetos visibles en pantalla. El control **Material → Humedad** ajusta el color y la rugosidad de primitivas sin archivo de material. Los efectos están a cero de forma predeterminada.

Para repetir, medir S06 con y sin `LINEA_BASE_EFECTOS=sin_instancias`. En S04 probar `LINEA_BASE_EFECTOS=ssr_suelo,sombras_contacto,luz_volumetrica,humedad` o cada valor por separado. Estas variantes requieren el modo de medición. P05 ya activa los efectos desde su propia escena.

### Capacidades del backend

`capacidadesGraficas(renderer)` (`src/motor/graficos.js`) describe en un único objeto lo que ofrece el backend:
- versión de WebGL y GPU;
- tamaño máximo de textura, cubo, textura 3D y capas;
- muestras MSAA, anisotropía y unidades de textura;
- destino y filtrado en coma flotante;
- consultas de tiempo de GPU y compilación de shaders en paralelo;
- si la GI es posible.

Lo que no existe es `null` o `false`, nunca 0. La línea base lo guarda en `plataforma.capacidades` de `resultados.json` y lo imprime una vez. Así cada medición, también la de GPU real, dice qué ofrecía la tarjeta.

| Capacidad | Este contenedor (SwiftShader, Electron 44) |
|---|---|
| Backend | WebGL 2 |
| Textura máx. / cubo / 3D / capas | 8192 / 16384 / 2048 / 2048 |
| MSAA / anisotropía / unidades de textura | 4 / 16 / 32 |
| Destino y filtrado en coma flotante | sí / sí |
| Tiempo de GPU (`EXT_disjoint_timer_query_webgl2`) | no (en algunas ejecuciones de CI, sí) |
| Compilación en paralelo (`KHR_parallel_shader_compile`) | no |
| GI | sí |

Que no haya compilación en paralelo encaja con el arranque medido abajo: aquí cada compilación de shader bloquea el fotograma. En GPU real con esa extensión, three.js puede compilar sin bloquear (`compileAsync`). Por eso hay que medirlo allí antes de cambiar el arranque.

### Arranque: dónde se van los primeros fotogramas

`render.arranque.primerosPases` guarda el coste de CPU de cada pase en los 3 primeros fotogramas. Medido aquí (SwiftShader, 30-11-2026):

| Escena | Fotograma 0 | Fotograma 1 |
|---|---|---|
| P04 | `escena` 852 ms, `ao` 378 ms | `gi` 457 ms, `espejos` 413 ms |
| P03 | `escena` 752 ms, `ao` 166 ms | `gi` 346 ms, `escena` 319 ms |
| S03 | `escena` 166 ms, `ao` 88 ms | `gi` 242 ms |

- **Es la compilación de shaders en el primer dibujo de cada variante:** la escena por el composer, el pase de normales de GTAO, las capturas de GI y los espejos.
- **El juego no precompila nada.** `Mundo3D.construir` empieza a dibujar directamente.
- **Se probó compilar antes con `renderer.compile`, también contra el destino del composer, y no cambia nada.** El fotograma 0 de P04 sigue en unos 830 ms. Con ANGLE y SwiftShader cada programa se compila de verdad en su primer dibujo, así que adelantar el coste obliga a dibujar durante la carga.
- **No se ha tocado el motor.** Cuánto cuesta y si conviene adelantarlo depende del driver: en GPU real con `KHR_parallel_shader_compile` el reparto es otro. Hay que medirlo antes con `LINEA_BASE_GPU=1`.

**Fallo aislado de S06 en CI (30-11-2026).** En una ejecución, S06 salió distinta en 78.862 de 82.944 px. No tocaba ningún cambio de S06, y en las ejecuciones anteriores y siguientes dio 0 px. Que cambie casi toda la imagen apunta a un fotograma roto, no a una diferencia de render. No se pudo ver la captura: el artefacto está en un servidor al que este entorno no llega. Desde entonces, la página anota como error la pérdida del contexto WebGL, y el registro muestra la diferencia media y máxima de cada captura distinta. Si se repite, esos datos dirán si es eso.

**Se repitió (PR #26), y es eso:** S06 dio otra vez 78.862 px, con «Contexto WebGL perdido» en el registro. Es la escena más pesada (3.216 dibujos por fotograma) y solo pasa en ejecutores lentos; aquí no se reproduce ni con 1 núcleo. La causa más probable es el watchdog de GPU de Chromium, que mata el proceso de GPU si un fotograma tarda demasiado. Desde entonces:
- el medidor arranca con `--disable-gpu-watchdog`;
- se guardan los mensajes del proceso de GPU en `resultados.json` (`avisosGPU`) y se imprimen si algo falla.

Si vuelve a perderse el contexto, esos mensajes dirán por qué.

## Hallazgos

1. ~~**Metales negros en calidad `baja` (S02).**~~ **Era un error de la medición, no del motor.** La página no aplicaba el entorno de reserva que el juego sí aplica (`aplicarReflejos`). Con él, los metales reflejan en `baja`. Corregido en la página.
2. **`lumbre.stats.sombras` no cuenta las sombras activas, sino los mapas de sombra redibujados en el fotograma** (`actualizarSombras`). En una escena quieta vale 0 aunque haya sombras. No es un error, pero el nombre engaña. Ningún panel lo muestra hoy; si se muestra, debe llamarse «sombras redibujadas».
3. **El tiempo de GPU por pase está implementado, pero sin verificar en GPU real** (F1-02). Solo tiene una prueba con un contexto WebGL simulado. Hay que ejecutar `LINEA_BASE_GPU=1` en hardware real.
4. **Sin instancing ni batching (S06).** Cada malla cuesta al menos dos dibujos: la escena y el pase de normales de GTAO, más la sombra cuando se redibuja. 1.600 objetos iguales dan 3.216 dibujos. El material propio por malla ya se ha corregido (F2-01, abajo); el instancing sigue pendiente.
5. **El espejo curvo salía quemado (S05): corregido.** El espejo curvo funcionaba: sin bloom refleja bien el suelo, el pilar y el cielo. El sol deja en una esfera casi espejo (rugosidad 0,05) un destello especular de varios cientos, y el bloom lo convertía en un halo blanco que tapaba la esfera. El parche de Lumbre (`lumbre-parche.js`) limita ahora el brillo de cada píxel a 16, en lineal y antes del tonemapping, donde ACES ya lo ve todo blanco. Solo cambia la captura de S05; S01–S04 y S06 siguen idénticas. También se midió que la captura del cubo tenía texels de hasta 237, que el límite deja en 16. La revisión cruzada no encontró nada crítico: los emisivos (máximo 10 en el editor, 5 en el neón) quedan por debajo y la exposición automática apenas cambia. A propuesta suya, el límite escala por el canal mayor en vez de recortar cada canal, para conservar el tono. El cielo y los `MeshBasicMaterial` no se limitan.
6. **El p99 de S03–S05 es un tirón único al arrancar, no un pico que se repita.** Midiendo fotograma a fotograma:
   - El tirón cae siempre en el primer fotograma medido (el 5), con 4–7 sondas y 18–25 ms dentro del pase `gi`.
   - En el fotograma 4 llega el primer reflejo: `scene.environment` cambia a un mapa de otro tamaño, y three.js compila una variante nueva de los materiales (con `envMap`).
   - En el fotograma 5 la captura de GI usa esa variante y espera al driver.
   - Pasada la carga, los fotogramas con GI cuestan 1–8 ms.

   Se probó a crear y compilar la sonda de reflejo al configurar Lumbre. No bastó: la clave del programa también depende del destino (espacio de color) y de las luces y sombras de cada pasada. No se ha integrado.
7. **GTAO dobla los dibujos en escenas densas** (S06): su pase de normales cuesta lo mismo que la escena. Con instancing (F2), el coste bajaría en los dos pases.
8. **Las PR #8–#14 ya están en `main`** (fusionadas el 28-11-2026). Las cifras de «Coste por pase» se midieron con ellas; las de la tabla general de resultados, antes de fusionarlas, aunque un ensayo con las PR dio las mismas capturas.

## Relación con las PR abiertas y nombres de bloque

Comprobado el 28-11-2026 en GitHub y con `git log main..origin/<rama>`. Todas son borradores con base `main` (`bac4915`), salvo #14 (base `codex/fisica3d-ara`).

| PR | Rama | Qué aporta a GFX-00 | Qué no cubre |
|---|---|---|---|
| #8 | `codex/gfx-00-calidad-adaptativa` | Nada de línea base: histéresis de la calidad automática (bajar a menos de 42 FPS, subir a más de 58). | — |
| #9 | `codex/gfx-01-diagnostico-render` | `leerEstadisticasRenderer` y `Lumbre.diagnostico()`: dibujos, triángulos, geometrías, texturas, programas y sondas en vivo. Con `autoReset = false` acumula todo el fotograma, igual que aquí. | Ni GPU ni p95/p99, y no distingue «no soportado» de 0: `numero()` convierte lo que falta en 0. |
| #10 | `codex/gfx-02-panel-rendimiento` | Panel en el editor con lo de #9. | Sin escenas ni capturas. |
| #11 | `codex/gfx-03-liberacion-recursos` | `Escena3D.destruir()`. | — |
| #12 | `codex/gfx-04-pruebas-webgl` | Primera prueba WebGL real en CI (Chromium + SwiftShader): una escena, 6 fotogramas, píxeles distintos del fondo. | Sin referencia de imagen ni tolerancias, una sola escena y sin métricas de tiempo. |

Cuando #9 y #12 entren en `main`, esta línea base debería:
- leer las estadísticas con `leerEstadisticasRenderer`, después de que distinga «no soportado» de 0;
- compartir el servidor estático con `pruebas/webgl.test.mjs`;
- tener su propio paso en CI.

Hoy no puede, porque ese código no está en `main`.

**Nomenclatura propuesta.** No se ha renombrado ninguna PR ni rama. Los IDs `GFX-0x` de las ramas `codex/` chocan con los del plan maestro.

- Para los bloques del plan maestro, usar la fase y un número: `F0-01` línea base y observabilidad (este documento), `F1-01` API gráfica mínima, etc.
- Para el trabajo de las PR, usar un prefijo por tema: `CAL-01` calidad adaptativa (#8), `DIAG-01` diagnóstico (#9), `DIAG-02` panel (#10), `REC-01` liberación de recursos (#11), `WEBGL-01` prueba WebGL real (#12). Los mismos que ya usan #13 (`FIS-3D-ARA`) y #14 (`CTRL-3D-ARA`).

## Qué falta para cerrar GFX-00

- S07 con comparación de capturas o comandos de dibujo. Necesita Windows, el compilador de Rau y un runtime nativo que dibuje 3D.
- Tiempo de GPU medido en hardware real (bajo, medio y alto) con `LINEA_BASE_GPU=1`, y registro del driver.
- Medir en GPU real la GPU por pase (F1-02), que hoy solo está probada con un contexto simulado.
- Inventario detallado de materiales, shaders y recursos GPU. Hoy está en `GRAPHICS.md` (leyendo el código) y aquí solo como recuentos.

## Estado del roadmap gráfico

| Fase | Estado |
|---|---|
| F0: validación y línea base | En desarrollo: escenas S01–S06 completas y en CI, inventario de capacidades hecho, primera medición en GPU real (RTX 4070); falta S07 (Windows) |
| F1: fundación del renderer | En desarrollo: F1-01 coste por pase (CPU y dibujos), visible en el panel del editor; F1-02 GPU por pase (sin verificar en GPU real); falta el Render Graph |
| F2: eficiencia del render | En desarrollo: F2-01, materiales compartidos, en revisión |
| F3–F8 | Pendiente |
