# Integración de Rau en Falcon

Estado del 21-11-2026:
- Falcon: `motor-ara` en `6117105`. Su copia del compilador y del runtime de Rau es de `2ff41f0`.
- Rau: `ara-etapa5/ara`, `motor-ara` en `7e4e99b`.
El lenguaje y su API para juegos están en `ara-etapa5/ara/docs/JUEGOS.md`. Aquí solo se cuenta cómo lo usa Falcon.

## 1. Scripts de juego

| Archivo (`src/rau/`) | Papel |
|---|---|
| `rau_web.wasm` | El compilador de Rau (Rust, crate `rau_web`) compilado a wasm. Va en el editor, **no** en los juegos exportados (`exportar.js:21-22`) |
| `rau_runtime.wasm` | El runtime. Desde `abc24d9` es el escrito en Rau (`crates/rau_wasm/runtime/`) |
| `rau.mjs`, `compilador.mjs` | El cargador y la envoltura del compilador |
| `motor.rau` | La API de Falcon en Rau: 24 `externa tipo` y 10 `externa evento` |
| `api-motor.js` | La misma API en JS, para el compilador de Blueprints. La regenera `node herramientas/api-rau.mjs`; la prueba `api-motor.js está al día con motor.rau` lo comprueba |
| `puente.js` | `ProgramaRau` (todos los `.rau` del proyecto compilados juntos con `motor.rau`) e `InstanciaRau` (el script de un nodo) |
| `convertir.js` | El conversor de Águila a Rau (ver [`MIGRATION.md`](MIGRATION.md)) |

Flujo: `Mundo.compilarRau` (`mundo.js:439`) junta:
- los `.rau`, salvo `generado/`;
- el Rau de cada `.bp`.

Después:
- **En el editor**, compila todo con `ProgramaRau.crear`.
- **En un juego exportado**, monta `.falcon/rau.wasm` con `ProgramaRau.desdeCompilado` (`puente.js:142`).

Pruebas: `pruebas/rau.test.js` (12) y `pruebas/convertir.test.js`.

## 2. Blueprints → Rau

Cada `.bp` se compila a una clase de Rau con `compilarBlueprint`. Esa clase entra en el mismo módulo que los scripts. Detalle en [`BLUEPRINTS.md`](BLUEPRINTS.md).

## 3. Núcleo del motor en Rau

| Pieza | Qué es |
|---|---|
| `src/motor/rau/*.rau` | El código: `fisica2d.rau` (módulo con la `estructura Fisica`, que también compila a nativo), `espacio3d.rau` (clase `Espacio3D`) y `nucleo.rau` (`externa tipo Nucleo` y la clase `Fisica2D`, envoltura fina de `Fisica` para JS) |
| `src/motor/rau/nucleo.wasm` | El código compilado, **versionado** en git. Los juegos exportados lo llevan porque copian `src/motor`, y lo cargan sin el compilador |
| `herramientas/compilar-nucleo-rau.mjs` | Regenera `nucleo.wasm`; con `--comprobar` solo verifica |
| `src/motor/nucleo-rau.js` | Lo carga una vez (`nucleoRau()`) y expone `fisica2d.*` con llamadas síncronas |

- El JS de `mundo.js` sigue siendo el respaldo. Se usa si el núcleo no carga o si da un error en ejecución (`mundo.js:825-828`).
- La prueba `nucleo.wasm está al día con src/motor/rau/*.rau` (`pruebas/fisica2d-rau.test.js:208`) falla si alguien cambia un `.rau` y no regenera.

## 4. Actualizar el Rau de Falcon

```sh
# 1. En Rau (rama motor-ara): compila rau_web a wasm y copia compilador, runtime y cargadores.
ara-etapa5/ara/herramientas/copiar-a-falcon.sh ruta/a/falcon-engine
# 2. En Falcon: regenera el núcleo con el compilador y el runtime nuevos.
node herramientas/compilar-nucleo-rau.mjs
# 3. Pruebas.
npm test
```

- **El paso 2 es obligatorio.** El `nucleo.wasm` viejo con el runtime nuevo da posiciones erróneas (`REWRITE_ROADMAP.md`, actualización a `2ff41f0`).
- Confirma en un mismo commit `src/rau/*` y `src/motor/rau/nucleo.wasm`, como en `abc24d9`.
- `copiar-a-falcon.sh` no copia `motor.rau`, `puente.js` ni `api-motor.js`: son de Falcon.

## 5. Determinismo

- **Rau es la referencia.** La trigonometría (`sen`, `cos`…) es de fdlibm y da el mismo resultado bit a bit en JIT, wasm y código máquina (Rau `2857d96`). Falcon calcula con ella el seno y el coseno de la rotación (`abc24d9`).
- **V8 y Chromium no son estables:**
  - `Math.sin` y `Math.cos` de V8 difieren de fdlibm en 1 ulp en algunos ángulos;
  - Electron 44 y Node 26 difieren entre sí;
  - la `DOMMatrix` nativa de Chromium suma en otro orden y reduce los ángulos.

  Las cifras están en `REWRITE_ROADMAP.md`, «Verificación en Electron».
- **Consecuencias:**
  - las pruebas comparan Rau con la `DOMMatrix` de `pruebas/dom.js`, no con la de Chromium;
  - en Electron, el respaldo JS puede separarse de Rau al cabo de cientos de pasos;
  - la ruta válida es la de Rau.

## 6. FFI nativa de Rau: base de la fase nativa

Referencia: `ara-etapa5/ara/docs/NATIVO.md`. Las líneas citadas son de Rau `7e4e99b`, el `HEAD` de `motor-ara` a las 13:52 del 21-11-2026. El compilador que lleva Falcon es todavía el de `2ff41f0`.

- **Qué hay en Rau:**
  - **FFI.** `compilador/nativo.rau` traduce `externa "x.dll" func f(...)` a llamadas Win64 a DLL del sistema (`b016792`; `funciones_de_bibliotecas`, `nativo.rau:8065`).
  - **Búfer de bytes** `rau:memoria` (`ejemplos/nativo/bufer.rau`) y ventana Win32 con un triángulo OpenGL 1.1 (`fc4e549`).
  - **Tipos de frontera** `f32`, `i32` y `u32`, solo en las `externa` (`0106860`).
  - **Llamadas indirectas** con `rau:indirecta` (`b8e8884`).
  - **Funciones de Rau para una DLL** con `retrollamada(f)`, por ejemplo un `WNDPROC` propio (`98634f6`).
  - **Ejemplo** de cubo con OpenGL moderno (`ejemplos/ventana_cubo.rau`, `eb22a34`).
- **Límites:**
  - solo Windows x64: ELF y ARM64 lo rechazan (`nativo.rau:409`);
  - no se puede dar a una DLL una función de Rau con `f32`, `i32`, `u32`, textos, listas u objetos;
  - una DLL no puede leer la memoria de Rau, así que todo pasa por el búfer;
  - no hay funciones variádicas;
  - el JIT no ejecuta `externa`.
- **En Falcon la usa solo el ejemplo nativo** `examples/native-2d` (fase 4 de [`REWRITE_ROADMAP.md`](REWRITE_ROADMAP.md)). Es un `.exe` con ventana Win32, OpenGL 1.1 y teclado, que importa `src/motor/rau/fisica2d.rau`: la misma física que el núcleo wasm. El motor (Electron) no la usa.
- **Scripts y Blueprints en nativo** (Rau `motor-ara`, `fced30d`; `docs/NATIVO.md`, «Un anfitrión escrito en Rau»):
  - `src/motor/nativo/anfitrion2d.rau` implementa en Rau, con `externa func ...:` y su cuerpo, la parte de `motor.rau` que usa el nivel;
  - la escena generada crea los objetos de los scripts con `Clase(yo)` y les manda los eventos con `avisar`;
  - `esperar` va con fibras de Windows;
  - `pruebas/nativo-2d.test.js` comprueba que el `.exe` y Falcon (wasm, con el anfitrión de JS) dan lo mismo bit a bit en cada paso: personajes, contactos, puntos, estado y nodos.
  - El wasm de los scripts en Falcon no cambia: sin cuerpos, el compilador saca el mismo módulo.
- En wasm, una `externa "x.dll"` se importa del módulo `"x.dll"`. El cargador solo da los módulos `rau` y `anfitrion` (`rau.mjs:311`), así que un script de juego que la declare no se puede instanciar. Es una deducción del código; no se ha probado.

## Rendimiento y animación 3D

- Con al menos 64 sólidos base y radios de hasta 0,5 m, `fisica3d.rau` selecciona franjas de 4 m sobre el eje perpendicular al desplazamiento. Los móviles y los cuerpos temporales siempre participan. El orden de resolución se conserva. `fisica3d.candidatas()` cuenta las cajas consideradas en los tres recorridos principales del último movimiento, sin contar la construcción de las franjas ni los empujes secundarios.
- `espacio3d.rau` reutiliza los bloqueos y marca las celdas que visita cada consulta de A*. Una nueva búsqueda vuelve a comprobar los obstáculos aunque coincidan el origen y la meta con la búsqueda anterior.
- `visual3d.rau` calcula la envolvente de la pose tras el agarre de las armas. Three.js recorta por cámara, incluidas las cámaras de sombra. No se descarta la animación ni se ocultan nodos globalmente. Los brazos en primera persona, los modelos con deformación por objetivos y los pesos de piel incompatibles conservan el dibujo sin ese filtro. El trazador RTX tiene su propio recorrido.
- La mezcla de clips conserva los pesos al interrumpir una transición y sincroniza la fase entre caminar y correr. El editor permite comparar el ritmo del visor con 30, 60 o 120 FPS en **Rendimiento**. Congelar la lectura deja el visor en marcha. El objetivo no cambia la frecuencia de dibujo.

### Exportar un ejecutable 3D desde Linux x86-64

Con los repositorios `rau` y `Falcon-engine` en la misma carpeta, primero ejecuta `sh herramientas/construir.sh` en Rau. En Falcon, con las dependencias instaladas, ejecuta:

```sh
export RAU_DIR="$(cd ../rau && pwd)"
export RAU="$RAU_DIR/target/rau-propio/rau"
node herramientas/rtx-nativo.mjs --proyecto=examples/native-rtx/escena-de-prueba
node herramientas/compilar-nucleo-rau.mjs --comprobar
npm test
```

El compilador de Rau con runtime integrado genera `examples/native-rtx/build/falcon-rayos.exe` para Windows x64. El jugador y los personajes de los scripts reciben los contactos de `en_pared()` y `en_techo()`. Las tres variantes de `empujar` aplican un impulso al siguiente paso físico. Los ejes que se omiten valen cero.

La prueba de compilación comprueba el formato y la arquitectura del ejecutable. Ejecutar el visor requiere Windows y una GPU compatible con el trazado de rayos por Vulkan.

## Editor de escritorio

El editor carga `src/editor/rau/editor.wasm` en su propia instancia de Rau. Los juegos exportados usan el núcleo de `src/motor/rau` y no necesitan el módulo del editor. El adaptador `src/editor/editor-rau.js` usa las firmas del compilador para traducir números, textos y booleanos. Cuando una función produce texto, la instancia lo conserva en `salida` hasta que el adaptador lo lee.

| Fuente en `src/editor/rau` | Responsabilidad |
| --- | --- |
| `documentos.rau` | Historial por pestaña, agrupación de cambios, versión guardada, elección de vista, nombres e inserción de nodos |
| `atajos.rau` | Acción del teclado según el foco, el modo y la selección |
| `busqueda.rau` | Filtros de la paleta, búsqueda en scripts y distancia de edición con transposiciones |
| `recetas.rau` | Catálogo de scripts, selección por dimensión e inserción en la clase |
| `visores.rau` | Conversión de coordenadas, zoom, límites, transformaciones y órbita de la malla |
| `grafos.rau` | Encuadre, selección, comentarios y reglas de conexión de materiales y Blueprints |

El recorte de las cajas de colisión está en `src/motor/rau/recorte.rau`. El editor y el juego comparten ese cálculo.

Para reconstruir y comprobar los dos módulos desde la raíz del repositorio se ejecuta lo siguiente.

```sh
node herramientas/compilar-nucleo-rau.mjs
node herramientas/compilar-nucleo-rau.mjs --comprobar
npm test
npm run test:actualizaciones
npm run test:editor
```

La última prueba usa Electron en una sesión gráfica. Crea un proyecto temporal con escenas 2D y 3D, un Blueprint, un material y un script. Comprueba los archivos después de cerrar el editor. La variable `FALCON_ELECTRON` permite indicar la ruta del ejecutable instalado.

### Alcance pendiente

La aplicación sigue usando JavaScript para la interacción con Electron, los permisos, el acceso a archivos, la presentación mediante DOM y Three.js, parte de la lógica del editor y del juego, el gestor de proyectos y la compatibilidad con Águila. El cargador WebAssembly de Rau también usa JavaScript. La prueba gráfica cubre los flujos anteriores y no acredita una sustitución completa del editor. El compilador fijado en CI (Rau 0.2.0) solo admite llamadas a bibliotecas nativas externas en Windows x64, según `docs/NATIVO.md` del repositorio de Rau.
