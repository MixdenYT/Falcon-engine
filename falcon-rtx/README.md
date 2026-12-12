# Falcon RTX

Visor nativo que dibuja una escena 3D de Falcon Engine (`.fscn`) con **trazado de rayos por hardware**, **DLSS** y **FSR 3 / FSR 4**, sin Lumbre ni three.js. Usa [Bevy 0.20](https://bevy.org) con Solari (iluminación global, sombras y reflejos trazados con rayos), `dlss_wgpu` y una copia de [bevy_framegen](https://crates.io/crates/bevy_framegen) con FSR 4 añadido (`vendor/bevy_framegen`).

- **Con trazado de rayos** (RTX, Radeon RX 6000 o posterior, Arc): Solari ilumina la escena.
- **Sin trazado de rayos**: la misma escena con PBR normal y mapas de sombra.
- **Reescalado y antialiasing**, lo mejor que haya:
  | Gráfica | Qué se usa | Hace falta |
  |---|---|---|
  | NVIDIA RTX | DLSS Ray Reconstruction (con trazado de rayos) | `--features dlss` y sus DLL |
  | Radeon RX 6000 / 7000 / 9000 | FSR 4 | `--features fsr4` y las DLL del FSR SDK |
  | Cualquier otra | FSR 3.1 | nada |

Todo va por Vulkan; si pones `WGPU_BACKEND` (por ejemplo `dx12`), manda esa.

## Qué dibuja

| Nodo de Falcon | En Falcon RTX |
|---|---|
| `Malla3D` cubo, esfera, cilindro, plano, cápsula, cono, escalera | Igual, con `color`, `rugosidad` y `metalico` |
| `Malla3D` con `.glb`/`.gltf` | El modelo con sus materiales |
| `Luz3D` sol, puntual, foco | Sol trazado; puntual y foco como bombilla emisiva (Solari solo traza el sol y lo que brilla) |
| `Entorno` | Cielo con el degradado cielo → horizonte, que también ilumina; niebla |
| `Camara3D` con `actual` | Punto de partida de la cámara libre |
| `Personaje3D` | Cápsula de su color y altura |

Cámara: clic izquierdo para mirar, WASD para moverse, Mayús para correr.

Aún **no**: la generación de fotogramas de FSR 3 (bevy_framegen la trae: un componente `FrameGeneration` en la cámara), huecos (CSG), archivos `.malla` y `.mat` (salen con el color del nodo), el ondulado del terreno y los modelos riggeados de personaje. Están marcados con `shortcut:` en `src/main.rs`.

## En Falcon Engine

Desde la 1.6.1, los instaladores de Windows x86_64 y Linux x86_64 lo traen ya compilado (con DLSS, y FSR 4 en Windows) en `resources/falcon-rtx`. En el editor, en una escena 3D, el botón del rayo junto a «Probar» (o Depurar → Ver con RTX) abre la escena aquí. Lo compila `compilar-ci.sh` desde `.github/workflows/releases.yml`; en arm64 no se compila y el botón no aparece.

Para probarlo con `npm start`, compila con `bash compilar-ci.sh` (o copia el ejecutable a `falcon-rtx/dist/`).

## Compilar en Windows

Hace falta [Rust](https://rustup.rs) 1.97.1 o posterior.

```sh
cd falcon-rtx
cargo run --release -- "C:/ruta/a/MiProyecto"                 # escena principal del proyecto
cargo run --release -- "C:/ruta/a/MiProyecto" escenas/nivel.fscn
```

### Con DLSS (NVIDIA RTX)

1. Instala el [Vulkan SDK](https://vulkan.lunarg.com/sdk/home) (deja puesta la variable `VULKAN_SDK`) y [LLVM/clang](https://github.com/llvm/llvm-project/releases).
2. Clona el SDK de DLSS en la versión que pide `dlss_wgpu` 6.0.1 y acepta su [licencia](https://github.com/NVIDIA/DLSS/blob/v310.9.1/LICENSE.txt):
   ```sh
   git clone --depth 1 --branch v310.9.1 https://github.com/NVIDIA/DLSS.git C:/sdk/DLSS
   ```
3. Compila con la variable `DLSS_SDK` (ruta absoluta):
   ```powershell
   $env:DLSS_SDK = "C:/sdk/DLSS"
   cargo build --release --features dlss
   ```
4. Copia `nvngx_dlss.dll` y `nvngx_dlssd.dll` de `C:/sdk/DLSS/lib/Windows_x86_64/rel/` junto a `target/release/falcon-rtx.exe`.

Sin permisos de administrador también se puede: la compilación solo usa las cabeceras de Vulkan y `libclang.dll`.
```powershell
git clone --depth 1 https://github.com/KhronosGroup/Vulkan-Headers.git E:/sdk/Vulkan-Headers
7z e LLVM-23.1.7-win64.msi CM_FP_bin.libclang.dll -oE:/sdk/libclang   # y renombrarlo a libclang.dll
$env:VULKAN_SDK = "E:/sdk/Vulkan-Headers"; $env:LIBCLANG_PATH = "E:/sdk/libclang"; $env:DLSS_SDK = "E:/sdk/DLSS"
cargo build --release --features dlss
```
Probado así el 11-12-2026 en una RTX 4070 (controlador 621.01): DLSS Ray Reconstruction activo.

Para repartir el `.exe` con DLSS hay que incluir esas DLL y los avisos de licencia de la sección 9.5 de `doc/DLSS_Programming_Guide_Release.pdf` del SDK.

### Con FSR 4 (Radeon)

FSR 3.1 viene siempre, sin instalar nada. Para FSR 4:

1. Descarga el [FSR SDK 2.4](https://github.com/GPUOpen-LibrariesAndSDKs/FidelityFX-SDK/tree/v2.4.0) de AMD (v2.4.0 o posterior).
2. Compila con `cargo build --release --features fsr4` (se puede juntar con `dlss`: `--features dlss,fsr4`).
3. Copia `amd_fidelityfx_loader_vk.dll` y `amd_fidelityfx_upscaler_vk.dll` de `Kits/FidelityFX/signedbin/` junto a `falcon-rtx.exe`.

Con las DLL, el SDK elige solo: FSR 4 en las Radeon que lo tienen y FSR 3.1.6 en las demás. En el registro sale cuál (`AMD FSR SDK: upscaling with FSR …`). Sin las DLL, o con DirectX 12, se queda en FSR 3.1. Al repartir el `.exe`, incluye las DLL y la licencia del SDK.

## Prueba

```sh
cargo test
```

Comprueba la lectura del `.fscn` (nodos borrados, el `Entorno` bueno, escenas 2D rechazadas), que la rotación en grados YXZ da lo mismo que en three.js y el cielo en degradado.

`vendor/bevy_framegen/src/fsr/amd.rs` tiene una prueba que compara las estructuras con las de los encabezados en C del FSR SDK 2.4.

## Brillo

Las intensidades de Falcon se pasan a unidades físicas con la misma escala para todas las luces: 1 de intensidad de sol = 15 000 lux, con exposición EV100 13. Así el sol se ve igual de claro que en el editor. Si una escena queda oscura o quemada, se ajusta `LUX_POR_UNIDAD` o `EV100` en `src/main.rs`.

## Enlace con el juego (fase 2)

Con `--enlace` el visor deja de ser un visor quieto: el juego (Electron, con sus scripts de Rau) manda y él dibuja. Así se **juega** con trazado de rayos por hardware, DLSS y FSR.

- **Quién lo arranca:** `src/principal/rtx.js` (proceso principal), cuando el juego lo pide. Busca el ejecutable en `falcon-rtx/bin/` (o en `FALCON_RTX_EXE`). Los juegos exportados para Windows x64 se llevan esa carpeta.
- **Quién le habla:** `src/motor/rtx.js` (`EnlaceRTX`), una vez por fotograma desde `Mundo3D.dibujar`. Mientras el enlace está activo, Lumbre no dibuja.
- **Desde Rau** (`src/rau/motor.rau`):
  ```python
  trazado_rayos(verdadero)              # abre Falcon RTX; falso vuelve a Lumbre
  reescalado("dlss", "equilibrado")     # modo: auto, dlss, fsr, apagado · calidad: nativa, calidad, equilibrado, rendimiento, ultra_rendimiento
  jugador.sombras = falso               # el personaje deja de proyectar sombra
  farol.emision = "#FF8800"             # el objeto emite luz (con sombras de verdad)
  farol.intensidad_emision = 4.0
  ```
- **El jugador** lo cambia con F10 (se recuerda por juego). El proyecto puede pedirlo de inicio con `"trazado_rayos": true` en `proyecto.falcon`.

### Protocolo

Una línea de JSON por mensaje. Los nodos van por el `id` que tienen en el `.fscn`. Solo se manda lo que cambia.

Del juego al visor (entrada estándar):

| Campo | Contenido |
|---|---|
| `cam` | `[x, y, z, qx, qy, qz, qw, fov°]` de la cámara, en el mundo |
| `t` | `{ id: [x, y, z, qx, qy, qz, qw, sx, sy, sz] }`, transformación local de cada nodo |
| `vis` | `{ id: bool }` |
| `sombras` | `{ id: bool }`: si sus mallas entran en el trazado de rayos (proyectan sombra y salen en reflejos) |
| `mat` | `{ id: [r, g, b, rugosidad, metal, er, eg, eb] }`, en lineal; la emisión ya multiplicada por su fuerza |
| `luz` | `{ id: [r, g, b, intensidad] }` |
| `aj` | `{ rt, escalado, calidad }` |
| `salir` | `true` cierra el visor |

Del visor al juego (salida estándar; el registro va por la de errores):

| Campo | Contenido |
|---|---|
| `estado` | `{ rt, escalado, calidad, rayos, dlss }`: lo que se está usando de verdad y lo que admite la gráfica |
| `k`, `d` | Tecla (nombre de `KeyboardEvent.code`) y si se pulsa o se suelta |
| `b`, `d` | Botón del ratón (0, 1, 2) |
| `m` | `[dx, dy]` del ratón mientras está atrapado (clic lo atrapa, Esc lo suelta) |

### Lo que aún no pasa por el enlace

Están marcados con `shortcut:` en el código:
- los nodos que el juego crea en marcha con `crear(...)` no aparecen en el visor;
- las texturas de los `.mat` (llegan el color, la rugosidad, el metal y la emisión);
- la interfaz 2D (`Etiqueta`, `Boton`…) se queda en la ventana del juego, no sale sobre la del visor;
- el brillo de la bombilla emisiva de una `Luz3D` no sigue a `intensidad` si un script la anima.

Pruebas: `pruebas/rtx.test.js` (mensajes, API de Rau con un script de verdad). Variables para probar a mano: `FALCON_RTX_CAPTURA=archivo.png` y `FALCON_RTX_LOG=archivo.txt`.

## Siguiente fase

Lo de «Lo que aún no pasa por el enlace», y el mismo enlace desde el anfitrión nativo escrito en Rau (sin Electron).
