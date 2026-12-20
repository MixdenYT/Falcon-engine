# Falcon Engine 1.8.0 · Editor nativo de Windows x64

Extrae la carpeta completa en una ruta con permisos de escritura y abre FalconEditor.exe. El gestor recupera proyectos recientes del editor anterior. Busca «Santuario» para abrir Ejemplo/proyecto.falcon. También puedes iniciar FalconEditor.exe --santuario. Conserva Interfaz, Plantillas, VisorRau.exe y los dos scripts para Blender junto al editor. Las tipografías de Interfaz se cargan de forma privada y sus licencias van en la misma carpeta.

## Conexión con ChatGPT y Claude

Con una escena guardada abierta, ve a Proyecto → Conexión MCP. Elige un permiso para esta sesión. Desde el mismo menú puedes iniciar la conexión con ChatGPT o instalar la extensión local de Claude Desktop. Selecciona la misma carpeta que contiene proyecto.falcon. Los cambios de escena se integran en el historial y en el visor. Pulsa Ctrl+Z para deshacer y Ctrl+S para guardar. Desconecta desde el menú antes de cambiar de proyecto. Los permisos, los requisitos de cuenta y las instrucciones de prueba están en [guía de conexión](https://github.com/MixdenYT/Falcon-engine/blob/v1.8.0/mcp/README.md) y en el archivo local `MCP/README.md`.

## Gestor y actualizaciones

Elige una de las 14 plantillas y un nombre de carpeta nuevo. El selector Sencillo o Avanzado guarda la preferencia del proyecto. Esta compilación usa la misma distribución para ambos modos. Proyecto → Gestor de proyectos vuelve al inicio.

Ajustes → Actualizaciones consulta las últimas 30 publicaciones de MixdenYT/Falcon-engine. El canal Estable excluye versiones de prueba. Cuando la publicación compatible incluye Falcon-Rau-Windows-x64.zip, el botón de descarga abre el navegador. La instalación es manual. Guarda tus cambios y extrae el ZIP en una carpeta nueva. Conserva tus proyectos y la carpeta Ejemplo si la has editado.

## Editor

Los paneles usan Manrope y el código usa JetBrains Mono. Ambos parten de 14 px. Al maximizar se amplía el espacio de trabajo. Con 1280 × 720 de área cliente y la salida plegada, el visor ocupa 784 × 552. Ctrl+1 a Ctrl+5 seleccionan 2D, 3D, Blueprints, Rau y Recursos.

- Ctrl+F busca por nombre o tipo. Pulsa Intro para ir a la siguiente coincidencia.
- El botón derecho orbita, el central desplaza y la rueda acerca. F centra la selección.
- Al abrir una escena, el Inspector indica su archivo, si es la principal y cuántos nodos contiene. Selecciona un nodo para editarlo o pulsa su ojo en el árbol para cambiar la visibilidad. Ctrl+Z deshace el cambio.
- En el visor 3D de OpenGL, el desplegable Perspectiva permite cambiar a proyección ortográfica. El trazador Vulkan mantiene su propia cámara en perspectiva.
- En 2D se muestran el fondo, los sprites, los mosaicos y las plataformas. Se lee el cuadro elegido con la distribución del atlas de .falcon/importacion.json. La vista estática no reproduce animaciones ni simula el juego.
- La pestaña inferior Rendimiento muestra las últimas 48 muestras de OpenGL durante la edición. Con F5 muestra los datos disponibles del visor Vulkan. Proyecto → Optimización abre el análisis detallado.
- Selecciona una fila de Transformación, edita el vector inferior y pulsa Intro. Usa el formato [0,1.5,0]. Ctrl+Z deshace, Ctrl+Y rehace, Ctrl+S guarda.
- Editor → Miniaturas de modelos muestra las mallas GLB de la escena. Haz clic en una miniatura para localizar la siguiente instancia o añadir una copia al nodo seleccionado o a la raíz.
- Escena → Abrir permite elegir archivos .fscn, .falcon, .rau, .mat y .bp. Selecciona un bloque para ver el primer parámetro disponible. Arrastra los nodos que tienen coordenadas en el archivo. Ver código abre el JSON. Guarda con Ctrl+S. El grafo de eventos todavía no recompila los scripts generados.
- F8 comprueba referencias de escena y conexiones del grafo. El depurador todavía no ejecuta el juego paso a paso.

## Optimizar una escena o un proyecto

Abre una escena 2D o 3D y entra en **Proyecto → Optimización** con **Ctrl+6**. Tab cambia de sección y Esc vuelve al editor. Si hay cambios pendientes, el editor pregunta antes de descartarlos. Los archivos de origen de las mallas y texturas se conservan.

1. En **Objetos**, busca el nombre del nodo o del recurso. Pulsa **Copias** o **Triángulos** para ordenar. **Visibles** considera también a los padres. **En visor** cuenta los triángulos GLB enviados en el último encuadre de edición OpenGL, incluidos los modelos lejanos. Esta columna se oculta en Vulkan o cuando falta espacio. Los totales GLB excluyen primitivas y se calculan con las mallas de partida.
2. Elige **Todo el grupo** o una copia con ‹ y ›. **Proteger del grupo** excluye esa copia de los siguientes cambios colectivos. **Localizar en el visor** centra la selección. Los cambios se preparan en memoria. **Aplicar** crea un paso en el historial de la escena. Ctrl+Z lo deshace, Ctrl+Y lo rehace y Ctrl+S lo guarda. El número de Aplicar cuenta propiedades.
3. En **Calidad**, fija una meta de 30, 60, 90 o 120 FPS. El objetivo indica el tiempo disponible por cuadro y gobierna el escalado dinámico de Vulkan. La tasa de presentación sigue dependiendo del equipo. En 3D, **Ahorro**, **Equilibrado** y **Detalle** preparan combinaciones editables. Puedes ajustar los rayos, el escalado y el lado máximo de las texturas al cargar. F5 necesita Vulkan con trazado de rayos por hardware. Si DLSS no se puede inicializar, comprueba el método efectivo en **Rendimiento**.
4. **Guardar perfil del proyecto** escribe solo los cuatro ajustes de calidad en proyecto.falcon tras confirmación y deja una copia .bak. Afecta a las escenas que heredan los valores. Para quitar una excepción, usa **Heredar del proyecto**, aplica y guarda la escena. Descartar y Ctrl+Z afectan a la escena. Para restaurar el perfil global, guarda los valores anteriores o recupera el manifiesto desde su copia.
5. En **Informe**, pulsa una sugerencia para ir al grupo o ajuste correspondiente. **Revisar y exportar → Guardar JSON** crea un JSON local nuevo con recuentos, perfil aplicado y mediciones disponibles. Excluye rutas, nombres de recursos y código. Los avisos de la pantalla pueden considerar cambios de visibilidad y sombras pendientes. Aplica esos cambios y vuelve a medir antes de exportar.

### Geometría, luces y sprites

- Para un GLB repetido, protege las copias cercanas y elige **Asignar GLB lejano**. Usa un GLB del mismo proyecto con menos triángulos, la misma escala y el mismo origen. El editor valida la cantidad de triángulos. La correspondencia visual la decide el artista. Con un cambio a 25 m se recupera el original al acercarse a 22,5 m. Si también usas distancia de dibujo, elige un límite mayor que la distancia del cambio.
- La distancia de dibujo recorta la malla en la vista 3D de edición y en el trazador nativo. Puede quitar sombras y reflejos lejanos. La colisión conserva el modelo original. Ambas mallas ocupan memoria. El descarte automático por encuadre en OpenGL permite omitir objetos que quedan fuera de cámara. En Vulkan esos objetos pueden participar en rayos secundarios.
- Revisa las sombras por copia, el alcance de las luces locales, la niebla y el resplandor con F5. Los ajustes de Vulkan se ven al volver al visor. Mientras Optimización lo cubre, el trazador pausa el dibujo.
- En 2D, **Calidad → Ver mapa de solapamiento** ilumina los rectángulos superpuestos, incluidas las áreas transparentes. Esc recupera el color. Desactivar los contornos de colisión permite reunir más sprites contiguos que usan una misma textura. Esta opción solo afecta al visor y dura hasta cambiar de escena.

### Comparar sin mezclar mediciones

- **Medir A** realiza cuatro cuadros de calentamiento y mide 48 vistas sincronizadas de OpenGL. Cambia una variable, aplica y vuelve a **Medir B** en la misma escena. Se recupera la cámara de A y se comprueba que coincidan el tamaño y el modo de vista. La prueba incluye presentación y espera. Los scripts y la física del juego quedan fuera de esta medición.
- Para revisar la GPU, abre F5, deja que se estabilice y pulsa Ctrl+6 → Rendimiento. La gráfica de Vulkan conserva hasta 48 cuadros de la última sesión y muestra mediana, percentil 95 y pico. Un p95 de 20 ms significa que el 95 % de las muestras duró como máximo 20 ms. El ámbar señala muestras que rebasan el presupuesto. La espera de CPU puede solaparse con el trabajo de GPU. Evita sumar ambas duraciones.
- El búfer mostrado incluye los mapas, UV y normales de la escena. El ahorro indica bytes evitados al reducir mapas RGBA idénticos en todos sus píxeles. La cifra no representa toda la memoria de vídeo. TLAS cuenta actualizaciones de la estructura de instancias del trazador.

En una copia de pruebas con el ejemplo original, ejecuta FalconEditor.exe --prueba-opt para verificar el censo, el historial y los controles 2D y 3D. FalconEditor.exe --prueba-vulkan-opt verifica el paso del perfil a F5 en un equipo compatible. Ambos generan capturas en el directorio de trabajo.

## Importar archivos y personajes

Pulsa **Ctrl+I** o elige **Proyecto → Importar archivos**. Puedes elegir varios archivos. El editor los copia al proyecto abierto, conserva el original, reconoce duplicados por contenido y añade un sufijo si encuentra otro archivo con el mismo nombre. Revisa los descartes al terminar.

- El código de juego admitido es **Rau (.rau)**. Los Blueprints .bp son documentos visuales de Falcon. El importador, el catálogo, los enlaces de scripts y la publicación excluyen JavaScript, TypeScript, Rust, C, C++, Python, bibliotecas y ejecutables. Los archivos que alguien copie con el Explorador de Windows permanecen en disco. La comprobación de extensión y cabecera no es un entorno aislado para código de terceros.
- **Personajes**. Abre esa carpeta en Recursos y después importa el GLB. Al añadirlo se crea un Personaje3D con una Malla3D hija. Desde Modelos se inserta solo la malla.
- **Animaciones**. Selecciona la malla o el personaje, abre Recursos, elige el .anim3d y pulsa **Vincular animación**. Guarda la escena y pulsa F5. Los fotogramas se distribuyen a intervalos iguales, con posición local y rotación en grados. El último fotograma debe coincidir con el primero para cerrar el ciclo sin salto. La propiedad `animar_desde` del nodo reduce la frecuencia visual a 15 Hz desde esa distancia en metros. Su valor inicial es 30. Usa cero para mantener todas las poses. La animación es rígida y la colisión conserva el movimiento de la lógica.
- **Imágenes y sonidos**. Puedes insertar imágenes compatibles como sprites en 2D y WAV como sonido. FBX, OBJ, BVH, VRM, glTF externo y Blender se almacenan como fuentes. Para ver la malla usa GLB. La importación no convierte un esqueleto ni reescribe las dependencias externas de estos formatos.

Ejemplo de archivo `animaciones/flotar.anim3d`

```json
{
  "segundos": 2,
  "fotogramas": [
    {"posicion": [0,0,0]},
    {"posicion": [0,0.3,0], "rotacion": [0,20,0]},
    {"posicion": [0,0,0]}
  ]
}
```

**Proyecto → Actualizar GLB seleccionado** compara triángulos y cuenta los usuarios en la escena. El cambio afecta a otras escenas que referencian el archivo. **Restaurar GLB seleccionado** permite elegir una revisión local. El respaldo previo a F7 cubre los GLB cargados por la escena abierta. Publicar directamente desde Blender fuera del editor no activa esa protección.

**Proyecto → Crear paquete de datos** copia la escena principal, sus dependencias y las rutas declaradas en `exportacion.incluir` de proyecto.falcon. Para una escena que el código abre por nombre, añade por ejemplo `"exportacion": {"incluir": ["escenas/secreto.fscn", "sonidos/viento.wav"]}`. Guarda primero. Reabre el resultado en otra carpeta y prueba las transiciones. Es una carpeta de datos para Falcon. La generación de un ejecutable es un proceso independiente.

## Ajustes nuevos de rendimiento

- En **Calidad**, usa **Fijar** para conservar un ajuste al cambiar de perfil y configurar el aviso de memoria. El aviso compara el pico de reservas propias de Vulkan. No mide la memoria empleada por otras aplicaciones ni impone una expulsión. El límite de FPS se activa por separado.
- En **Objetos**, el menú del GLB lejano acepta metros o un diámetro proyectado de 64, 128 o 256 píxeles. Los cubos sin distancia individual pueden agruparse por sectores de 16 metros en OpenGL. **Vectores de movimiento** muestra los desplazamientos de pivotes GLB en píxeles. Desactívalo antes de medir tiempos.
- En **Entorno**, elige el límite de luces y, si usas el perfil dinámico, añade una zona centrada en el punto de órbita. Cada nueva zona tiene mayor prioridad. En el archivo .fscn puedes editar `zonas_opt`, una lista de objetos con `centro`, `semiejes`, `prioridad`, `fps` y `exposicion`. Por ejemplo, `{"centro":[0,2,0],"semiejes":[8,3,6],"prioridad":1,"fps":60,"exposicion":1.15}`. Marca las luces locales imprescindibles como esenciales. El límite físico de esta ruta es de 32 luces.
- En 2D puedes alinear la cámara al píxel. Las celdas se guardan en bloques de 16 × 16 y se reutilizan cuando la geometría y las coordenadas del atlas siguen iguales.
- En **Rendimiento**, mide A y B y pulsa **Ver captura** para revisar el primer encuadre de cada recorrido. Las imágenes se mantienen en memoria y quedan fuera del JSON. El panel de F5 distingue TLAS, rayos, reconstrucción, brillo y copia. El pico de cuadro cuenta también la espera, por lo que no debes sumarlo al tiempo GPU.
- En **Informe**, usa **Comparar con…** para elegir un informe previo. La comparación usa la primera serie compatible de 48 muestras, con prioridad para OpenGL A, y marca diferencias de p95 mayores del 5 %. Comprueba que se midió la misma escena, cámara y perfil. Las diferencias de contenido no se pueden descartar comprobando solo los recuentos.
- En **PBR**, una imagen ORM usa rojo para oclusión, verde para rugosidad y azul para metal. Un mapa individual del mismo bloque tiene prioridad. Puedes escoger una normal OpenGL o DirectX. Los datos de normal y ORM se leen en espacio lineal.

## Programar en Rau

Para probar el editor, crea un proyecto desde Plantillas → Aventura top-down. Pulsa Ctrl+4 y elige babosa.rau en Scripts. El botón + crea un archivo .rau nuevo. Elige la carpeta scripts del proyecto para que aparezca en la lista.

- Sitúa el cursor en «distancia_a» y pulsa F1 para consultar su ayuda. Sobre una variable como «velocidad», F1 salta a la declaración. También puedes pulsar un símbolo del panel derecho para ir a su línea.
- El diccionario ofrece 16 entradas con ejemplos. Insertar ejemplo escribe en una línea vacía, añade una línea debajo del código o sustituye el texto seleccionado. Ctrl+Z deshace la inserción.
- Ctrl+Espacio sugiere nombres del documento y del diccionario según el prefijo escrito. Usa las flechas y pulsa Intro o Tab para aceptar. Esc cierra la lista.
- Intro conserva la sangría y añade un nivel después de dos puntos. Tab y Mayús+Tab ajustan bloques en pasos de cuatro espacios.
- Ctrl+F abre la búsqueda. Intro o F3 avanzan, Mayús+F3 retrocede y Esc devuelve el foco al código.
- F11 oculta los paneles laterales para concentrarte. Ctrl con + o − ajusta la letra entre 13 y 24 px. Ctrl+0 vuelve a 14 px.
- F8 lleva al primer aviso de estructura. Revisa comillas, paréntesis, corchetes y cabeceras seguidas de una línea con más sangría. Si falta el signo de dos puntos, pulsa Arreglar o Ctrl+punto para insertarlo. Ctrl+Z revierte la corrección. La compilación y ejecución del juego siguen fuera de esta vista. En documentos de más de 160 000 unidades UTF-16 se pausan la revisión y el índice de símbolos.

Guarda con Ctrl+S. El editor conserva el original si detecta cambios externos. Vincula los scripts nuevos a su nodo por separado.

## Materiales y render

Abre Ejemplo/materiales/basalto.mat para ver las siete texturas y la esfera. Pulsa una miniatura para editar su ruta y la esfera para girarla. La luz de estudio y los mapas reducidos a 192 × 192 dan una aproximación. La vista final depende del trazador y de la iluminación de la escena.

Selecciona una Malla3D y pulsa PBR. Puedes asignar un material .mat o cambiar albedo, normal, rugosidad, metálico, oclusión, emisión y altura para esa instancia. Las imágenes deben estar dentro del proyecto. Restablecer mapas locales vuelve al material compartido. El relieve de altura modifica la normal, sin teselar la superficie.

F5 activa el trazador Vulkan dentro del panel central. Requiere controladores Vulkan con trazado de rayos por hardware. Una segunda pulsación vuelve a OpenGL. El visor Vulkan usa un proceso independiente, recibe la escena en memoria y comparte la cámara. Al editar se reconstruye la vista tras una pausa breve. Para una escena nueva, primero elige una ruta de guardado. La previsualización no ejecuta scripts de juego.

## Blender 4.5

F7 guarda la escena y abre el .blend indicado por editor.blender usando la instalación local de Blender 4.5 en C:\Program Files\Blender Foundation. Abrir el .blend por separado no registra los botones. El puente utiliza Python dentro de Blender.

- Falcon → Blender. Guarda con Ctrl+S. El panel Falcon de Blender comprueba cambios cada segundo en modo Objeto. Las instancias con cambios locales quedan protegidas. Leer posiciones de Falcon permite volver a cargar las transformaciones guardadas.
- Blender → Falcon. Usa Publicar mallas en Falcon y vuelve al editor. F6 fuerza la recarga. Ctrl+Z deshace la importación de transformaciones. Recuerda guardar en ambas aplicaciones.
- La geometría de objetos con falcon_glb se publica como GLB. Editarla cambia todas las instancias. Los archivos GLB quedan reemplazados y no forman parte del historial de deshacer de la escena. Duplica toda la carpeta Ejemplo si quieres una copia independiente.
- La posición, rotación y escala se identifican por falcon_id. El puente admite instancias directas de la raíz, sin padre en Blender. Usa rotación YXZ. Las operaciones de borrado, jerarquías, animación y grafos de materiales de Blender no se sincronizan automáticamente. Antes de volver a publicar, comprueba los avisos de conflicto.

## Escena incluida

El proyecto tiene 502 nodos. Las 11 mallas GLB reúnen 276 268 triángulos únicos y representan 3 197 424 triángulos al contar sus instancias, sin sumar las primitivas. El archivo Santuario.blend contiene además la iluminación y los materiales de autoría de Cycles. El acabado de Cycles y el de Vulkan difieren.

## Jerarquía y pruebas

Ejecuta FalconEditor.exe --verificar-diseno desde la carpeta de la distribución para comprobar las fuentes, las zonas de color de la barra y los paneles, la pestaña activa y los controles. Genera capturas BMP a 1280 × 720 y con la ventana maximizada. El contraste con las referencias de docs/images usa muestras con tolerancia y no compara cada píxel.

La vista agrupada reúne cuatro o más hermanos consecutivos de igual nombre. El contador indica las instancias. Buscar o seleccionar desde el visor abre el grupo. El agrupamiento no altera la jerarquía guardada.

## Compilación desde el repositorio

La lógica de la interfaz está en Rau. La construcción reutiliza las dependencias de desarrollo del proyecto original para convertir archivos WOFF e iconos SVG en recursos de Windows. Electron solo interviene en esa preparación de recursos y plantillas. El ejecutable de escritorio se abre sin Node ni Electron.

Desde Falcon-engine, ejecuta .\editor-nativo\construir.ps1 con PowerShell. El script usa el compilador local de ..\rau\target\rau-propio y genera ..\Falcon-1.8-Alpha\Falcon-QHD\FalconEditor.exe. El visor se genera por separado con la herramienta de compilación del repositorio.

```powershell
$env:GLSLANG=(Get-Command glslangValidator.exe).Source
node herramientas/rtx-nativo.mjs --solo-rayos --build=../rau/target/visor-falcon --salida=../Falcon-1.8-Alpha/Falcon-QHD/VisorRau.exe
& 'C:/Program Files/Blender Foundation/Blender 4.5/blender.exe' -b --factory-startup --python-exit-code 1 -P ./editor-nativo/santuario.py -- ../Patio-Lumbre ../Santuario-nuevo
& ../rau/target/editor-falcon/FalconEditor.exe --prueba (Resolve-Path ../Falcon-1.8-Alpha/Falcon-QHD/Ejemplo/proyecto.falcon).Path
```

La prueba crea archivos de ensayo independientes junto al ejecutable. Usa la copia de compilación para mantener limpia la carpeta portátil.
