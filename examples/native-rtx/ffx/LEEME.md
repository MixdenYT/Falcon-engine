# FidelityFX FSR 1 (AMD)

Los encabezados de FSR 1 del FidelityFX SDK 1.1.4 de AMD (revisión `c6efa6bf7f2027b3ec94f28578bb5965eabb9e55`), sin
cambios, con su licencia MIT (`LICENSE.txt`). Los incluyen `fsr_easu.comp` y `fsr_rcas.comp`, los dos pasos de FSR 1
del juego nativo: EASU escala la imagen trazada a la resolución de la ventana y RCAS la afila.

Solo hacen falta para volver a compilar los shaders (`GLSLANG=… node herramientas/rtx-nativo.mjs`): el SPIR-V ya
compilado va en `fsr_spv.rau`.
