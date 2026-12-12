# FidelityFX FSR 1 y FSR 3 (AMD)

Los encabezados y shaders del FidelityFX SDK 1.1.4 de AMD (revisión `c6efa6bf7f2027b3ec94f28578bb5965eabb9e55`), sin
cambios, con su licencia MIT (`LICENSE.txt`):

- `fsr1/`: FSR 1. Los incluyen `fsr_easu.comp` y `fsr_rcas.comp`, los dos pasos de FSR 1 del juego nativo: EASU escala
  la imagen trazada a la resolución de la ventana y RCAS la afila.
- `fsr3upscaler/` y `spd/`: el escalador temporal de FSR 3 (`sdk/include/FidelityFX/gpu/fsr3upscaler` y `…/gpu/spd`).
  `fsr3upscaler/pases/` son sus pases para Vulkan (`sdk/src/backends/vk/shaders/fsr3upscaler`). Los compila
  `herramientas/fsr3-shaders.mjs` (una sola permutación) y el anfitrión, lo que en el SDK hace
  `ffx_fsr3upscaler.cpp`, está escrito en Rau en `rayos.rau` («FSR 3»). La generación de fotogramas de FSR 3 no está.
- Lo común (`ffx_core*.h`, `ffx_common_types.h`).

Solo hacen falta para volver a compilar los shaders (`GLSLANG=… node herramientas/rtx-nativo.mjs`): el SPIR-V ya
compilado va en `fsr_spv.rau` y `fsr3_spv.rau`.
