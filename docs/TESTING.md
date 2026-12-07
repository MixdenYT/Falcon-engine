# Pruebas de Falcon engine y de Rau

Estado comprobado el 21-11-2026 en la rama `motor-ara` (`db8923f`), con Windows 11 ARM64 y Node v26.13.1 arm64.

## Falcon engine

### Cómo se ejecutan

| Orden | Qué hace |
|---|---|
| `npm test` | Primero `pretest`: `node herramientas/reconstruir-cqb.cjs` rehace los GLB del CQB a partir de sus fragmentos. Después `node pruebas/ejecutar.js` importa, uno tras otro y por orden alfabético, todos los `pruebas/*.test.js`. |
| `npm run test:actualizaciones` | `node --test pruebas/actualizaciones.test.cjs`: el actualizador. Es CommonJS, así que `npm test` no lo incluye. |
| `node pruebas/<archivo>.test.js` | Ejecuta un solo archivo. |
| `node herramientas/linea-base-grafica.mjs` | Línea base gráfica con el Chromium de Electron: escenas patrón, métricas y comparación con capturas de referencia. Necesita Playwright y no forma parte de `npm test`; en CI la ejecuta el trabajo `linea-base-grafica`. Ver [`GRAPHICS_BASELINE.md`](GRAPHICS_BASELINE.md). |

- **Todo es headless, en Node**: no se abre Electron, no hay WebGL ni Canvas, no suena nada y no hay DOM real.
  - `pruebas/dom.js` añade lo mínimo del DOM que necesita el motor: `DOMMatrix` y `DOMPoint` para transformaciones afines 2D. Lo importan las pruebas que crean un `Mundo` 2D.
  - El audio y la parte 3D se sustituyen en cada prueba por objetos de mentira, como `m.audio = { sonar() {}, pararNodo() {} }` o un `m.d3` con `lineaVision`.
- **Dos formatos de prueba conviven:**
  - `node:test`: `test(...)`, que entra en el resumen `ℹ tests N`.
  - Un `prueba(...)` casero (`aguila`, `huecos`, `sombras`, `texturas`). Imprime `X: n pruebas correctas, m fallidas` y pone `process.exitCode = 1` si falla alguna. Estas pruebas **no** cuentan en el resumen de `node:test`.
- **CI** (`.github/workflows/`):
  - `verificar-actualizaciones.yml`, en cada pull request y en `ubuntu-latest` con Node 22: `npm ci --ignore-scripts`, `npm test`, `npm run test:actualizaciones` y la validación de `electron-builder.config.cjs`.
  - `releases.yml`, a mano: `npm ci`, las dos baterías, el instalador y `herramientas/probar-instalado.cjs`, que abre el NSIS o la AppImage instalados y juega las plantillas con Electron de verdad. Corre en Windows x64, Linux x64 y Linux ARM64.
  - Desde este equipo no se ha visto ninguna ejecución de CI.

### Resultado real hoy

- `npm test` termina con **código de salida 0**: `node:test` 79 de 79; Águila 31, Huecos 3, Sombras 3 y Texturas 2 correctas.
- `npm run test:actualizaciones`: 10/10.

**Historia del fallo de `js-yaml` (resuelto):**
- `pruebas/ejecutar.js` cortaba el bucle en el primer archivo que no cargaba, así que el fallo de `release.test.js` (falta `js-yaml`) escondía `release`, `sombras` y `texturas` (7 pruebas). Ahora cada archivo que no carga se informa, se pone `process.exitCode = 1` y se sigue (`86b418e`).
- `node_modules/` estaba versionado en git y desfasado; se sacó de git y `js-yaml` se declaró en `devDependencies` (`6ca1704`).

### Qué cubre cada archivo

| Archivo | Pruebas | Cubre |
|---|---|---|
| `aguila.test.js` | 31 (caseras) | Intérprete de Águila: aritmética, control, funciones, listas, diccionarios, clases, mensajes de error (sugerencias, palabra inglesa, bucle infinito), scripts de nodo con eventos y `esperar`, analizador del editor, formateador. |
| `animacion3d.test.js` | 6 | `animacion3d.js`, `agarre3d.js`, `armas3d.js`, `tactico3d.js`: rigs clonados independientes, rig real de Meshy (escala, agarre de las dos palmas durante la recarga), IK sin estirar huesos, quitar desplazamiento de cadera, reinicio del clip de disparo. Lee GLB reales. |
| `rau.test.js` | 12 | `src/rau/puente.js` con `mundo.js`: scripts de Rau que mueven nodos, eventos con filtro, campos exportados, errores con archivo y línea, `esperar` con JSPI, `nodo.llamar` y señales entre Rau y Águila, ayudas del editor (`comprobarRau`, `formatearRau`, símbolos), `motor.rau` y `api-motor.js` al día, exportación con Rau y Blueprints precompilados (`compilarRau` de `exportar.js`), CSP que permite wasm. |
| `blueprints.test.js` | 7 | Compilador Blueprint→Rau: tipos, eventos, funciones, otros nodos, errores por bloque, nombres, todo el catálogo de bloques. |
| `convertir.test.js` | 6 | Conversor Águila→Rau: los scripts de `pruebas/aguila/` compilan, reglas, avisos de lo que no se puede convertir, el shooter convertido juega igual, `convertirProyecto`. |
| `cqb-recursos.test.js` | 2 | Hash de cada recurso de `recursos/cqb` y reconstrucción exacta de los GLB. |
| `cqb.test.js` | 8 | CQB en `Mundo3D`: grafos que compilan, munición, rayos, recarga, IA y cobertura, puertas, A* con radio, muros entre cámara y boca, a quemarropa. |
| `ejemplos.test.js` | 8 | Plantillas y Academia: cada bloque real en un grafo ejecutable, todas las plantillas compilan su Rau, puzle de cajas en Rau que se gana, combate e IA con scripts, rayos y cobertura, crear proyectos (WAV y metadatos). |
| `huecos.test.js` | 3 (caseras) | `huecos.js` y `escena3d.js`: CSG del muro con puerta, colisión partida en cajas. |
| `fisica2d-rau.test.js` | 10 | Núcleo de física 2D en Rau (`src/motor/rau/fisica2d.rau`) frente a la ruta JS, paso a paso; `cargarEscena` conserva el núcleo; `nucleo.wasm` al día. |
| `nativo-2d.test.js` | 1 | El `.exe` de `examples/native-2d` frente a la ruta wasm de Falcon, bit a bit en 900 pasos. Se salta, con aviso, sin Windows o sin el compilador de Rau (`RAU_DIR` / `RAU`). |
| `seguridad.test.js` | — | `normalizarNodo`/`normalizarEscena` con valores maliciosos, contención de rutas de `falcon://`, CSP sin `unsafe-inline`, autorización del IPC (`src/principal/rutas.js`) y preload reducido del juego. |
| `carpetas-omitidas.test.js` | — | `Mundo.iniciar` no recoge scripts de `exportado/` y demás carpetas ajenas; la lista coincide con la de `exportar.js`. |
| `release.test.js` | 2 | `verificar-release.cjs`: tres plataformas completas, `SHA256SUMS.txt`, rechazo de binarios alterados, de plataformas incompletas y de versiones distintas. |
| `sombras.test.js` | 3 (caseras) | `lumbre-parche.js`: sesgo de las sombras del sol, de las bombillas y de los focos. |
| `texturas.test.js` | 2 (caseras) | `escena3d.js`: UV por cara y recálculo al escalar. |
| `actualizaciones.test.cjs` | 10 | `actualizaciones.js` y `notas-release.js`: SemVer, notas de versión hostiles, repositorio válido, paginación, 404, IPC solo desde el gestor, canales, metadatos y suma de verificación antes de instalar. |

### Huecos de cobertura por subsistema

Archivos de `src/` que ninguna prueba importa, directa o indirectamente:

| Subsistema | Archivos | Cobertura real |
|---|---|---|
| Render 2D | `render2d.js` (425 líneas) | **Ninguna.** No hay Canvas en Node. |
| Render 3D y Lumbre | `lumbre.js` (1.632), `lumbre-proxy.js`, `materiales.js`, `graficos.js` | Solo el cálculo del sesgo de las sombras (`lumbre-parche.js`) y las UV y CSG de `escena3d.js`. Ni WebGL2, ni sondas, GTAO o bloom, ni comparación de imágenes. |
| Audio | `audio.js`, `sonidos-cqb.js` | **Ninguna.** Las pruebas lo sustituyen por un objeto vacío. |
| Entrada | `entrada.js` | **Ninguna.** Las pruebas emiten los eventos directamente (`emitirNodo(j, 'se_pulsa', …)`). |
| Física 2D | `mundo.js` (`fisica2d`, `contactos2d`) | `pruebas/fisica2d-rau.test.js` (10): estado JS y Rau idéntico paso a paso en escenas 2D variadas, pares de `contactos2d`, y `nucleo.wasm` al día. Más el puzle de cajas. |
| Controles 3D | `control3d.js` | Indirecta, vía CQB y `Mundo3D`. |
| Editor, UI y gestor | `src/editor/`, `src/ui/`, `src/gestor/` (unas 8.500 líneas) | Solo las ayudas de Rau para el editor. No se prueba nada del DOM: paneles, visores, grafo, gestor, comunidad. |
| Exportación | `exportar.js` (363) | Solo `compilarRau`. No se prueba la exportación de un juego: descarga de Electron, copia, icono con `resedit`, `.tar.gz` con permisos, `LÉEME.txt`. |
| Empaquetado | `herramientas/construir.js`, `electron-builder.config.cjs`, `verificar-paquete.cjs` | Solo en CI de release (`probar-instalado.cjs`). En CI de PR se valida el esquema de la configuración. |
| Proceso principal | `main.js`, `preload.js`, `jugador.js` | Solo el IPC del actualizador. Ni protocolo `falcon://`, ni ventanas, ni el resto del IPC, salvo en `probar-instalado.cjs` de CI. |
| Generadores | `generadores.js` | **Ninguna.** |
| Red | — | No existe. |
| Seguridad | Parser de Rau y Águila, importadores GLB y `.fscn` | Sin fuzzing (fase 7). |
| Rendimiento | — | Sin umbrales en las pruebas. `herramientas/medir-rau.mjs` se ejecuta a mano (ver `BENCHMARKS.md`). |

## Rau (`ara-etapa5/ara`)

Solo se describe. Este documento no ejecuta la batería de Rau.

### Cómo se ejecuta en este equipo

```sh
cd ara-etapa5/ara
cargo test --release --target x86_64-pc-windows-msvc
```

- Se compila para x64 y corre emulado (Prism). El host de Rust es `aarch64-pc-windows-msvc`, pero `ring` necesita clang para ARM64 y aquí no está.
- `RAU_SIN_WASM=1` desactiva las comparaciones con WebAssembly (necesitan Node). `RAU_NODE` elige el ejecutable de Node.

### Qué hay

| Batería | Dónde | `#[test]` | Qué compara |
|---|---|---|---|
| Programas de extremo a extremo | `crates/rau_interprete/tests/programas.rs` | 122 | **Diferencial:** cada programa con el JIT (Cranelift) y compilado a wasm en Node debe dar la misma salida, el mismo error en la misma posición y ninguna fuga. |
| Optimizador | `crates/rau_interprete/tests/optimizador.rs` | 13 | **Diferencial:** el programa con y sin optimizar la HIR hace lo mismo. |
| Autoalojado | `crates/rau_interprete/tests/autoalojado.rs` | 11 | **Diferencial:** el compilador escrito en Rau (`compilador/*.rau`) da los mismos tokens, AST y HIR que el de Rust y llega a punto fijo. Además, `el_codigo_maquina_propio_hace_lo_mismo_que_webassembly` (x86-64: Linux o Windows) y `el_codigo_arm64_hace_lo_mismo_que_webassembly` (solo Windows, y solo si el ejecutable ARM64 puede correr) comparan cada ejecutable nativo con su wasm en Node. |
| Red | `crates/rau_interprete/tests/red.rs` | 15 | Servidor escrito en Rau contra un cliente de Rust. |
| Juegos | `crates/rau_wasm/tests/juegos.rs` | 8 | Clases de script, `externa` y `esperar` (JSPI, Node 25 o posterior) con `motor_pruebas.mjs`. |
| Runtime wasm | `crates/rau_wasm/tests/runtime.rs` | 2 | El `rau_runtime.wasm` de referencia no está desfasado (FNV-1a de las fuentes). |
| CLI | `crates/rau_cli/tests/{paquetes,sitio,tiempo}.rs` | 8 | Paquetes, sitio, tiempo. |
| LSP | `crates/rau_lsp/tests/protocolo.rs` | 1 | Protocolo LSP. |
| Documentación | `crates/rau_semantica/tests/documentacion.rs` | 2 | Los ejemplos de la documentación compilan. |
| Unitarias | `#[test]` dentro de `crates/*/src` | 45 | Lexer, formato, LSP, paquetes, reserva de memoria, web. |

En total hay unas 227 funciones `#[test]`. Sin Node, las pruebas diferenciales con wasm y las nativas avisan y no comprueban nada.

### Rendimiento

- `bench/contra-rust.sh` traduce `bench/*.rau` a código máquina con `compilador/nativo.rau`, o con `arm64.rau` si se pone `ORDEN=arm64`.
- Los compara con sus gemelos de `bench/rust/` (`rustc -C opt-level=3`, con y sin `overflow-checks`) y comprueba que las tres salidas coinciden.
- Da el mejor de N tiempos; con `--instrucciones` cuenta instrucciones con callgrind, solo en Linux.

En Windows (Git Bash):

```sh
RAU=target/x86_64-pc-windows-msvc/release/rau.exe RUST_TARGET=x86_64-pc-windows-msvc sh bench/contra-rust.sh
RAU=target/x86_64-pc-windows-msvc/release/rau.exe ORDEN=arm64 sh bench/contra-rust.sh
```

Las cifras publicadas están en `ara-etapa5/ara/bench/README.md` (ver `BENCHMARKS.md`).
