# Cómo conectar Falcon Engine 1.8.0 con ChatGPT o Claude

**Windows x64 · Falcon MCP 1.1** · [Descargar Falcon Engine](https://github.com/MixdenYT/Falcon-engine/releases/download/v1.8.0/Falcon-Rau-Windows-x64.zip) · [Claude Desktop](#claude-desktop) · [ChatGPT](#chatgpt) · [Resolver problemas](#resolver-problemas)

Extrae el ZIP completo en una carpeta nueva. Abre **FalconEditor.exe** y conserva la carpeta **MCP** a su lado. Para la primera prueba puedes usar la escena incluida en `Ejemplo/proyecto.falcon`. No necesitas instalar Python ni Node.js.

| Si usas | Necesitas | Forma de conexión |
| --- | --- | --- |
| Claude Desktop | La aplicación de escritorio y permiso para extensiones locales | Extensión `MCP/Falcon-Engine.mcpb` |
| ChatGPT | Un espacio con plugins MCP privados, un túnel de OpenAI y su clave de ejecución | Cliente oficial incluido en `MCP/OpenAI` |

El editor es el dueño de la escena. El servidor recibe llamadas de ChatGPT o Claude por stdio y las envía al editor abierto en la misma sesión de Windows. Falcon aplica los cambios en su hilo de interfaz, repinta el visor y mantiene un historial común. La conexión se inicia desactivada.

## Conectar desde Falcon

1. Abre **FalconEditor.exe** y un proyecto que tenga `proyecto.falcon`. Abre la escena 2D o 3D. Si es nueva, guárdala en ese proyecto una vez para darle una ruta.
2. En **Proyecto → Conexión MCP**, elige **Solo lectura**, **Permitir edición de escenas** o **Permitir escenas y scripts Rau**. Confirma la carpeta y el alcance del permiso. El indicador verde de la barra inferior muestra el nivel autorizado.
3. En el mismo menú, abre **Instalar extensión de Claude Desktop** o **Iniciar conexión con ChatGPT**. Los dos clientes pueden trabajar con el mismo proyecto. Cada uno tiene sus propios permisos.
4. Pide «Usa falcon_editor. Dime la escena activa, qué nodo tengo seleccionado, la revisión y si hay cambios sin guardar». Comprueba que coincidan con el editor antes de autorizar una edición.
5. Usa **Proyecto → Conexión MCP → Desconectar** para revocar acceso al editor. Volver al gestor, cambiar de proyecto o cerrar Falcon también cierra el enlace. Cierra el túnel de ChatGPT con Ctrl+C cuando termines.

El indicador muestra permisos locales, no confirma que hayas iniciado sesión en un servicio. Las respuestas solicitadas se comparten con el cliente de IA. Habilita solo proyectos de confianza, sin secretos, en una sesión local de confianza. Los procesos locales con acceso al canal de la sesión también pueden solicitar operaciones. El modo en vivo no abre puertos entrantes ni ejecuta comandos enviados por el modelo.

## Claude Desktop

Abre **Falcon-Engine.mcpb**. Si ya tenías la versión 1.0, sustitúyela por la 1.1. Elige la carpeta que contiene `proyecto.falcon`, activa **Conectar con el editor abierto** y, si vas a hacer cambios, **Permitir edición de escenas**. Deja la escritura de scripts apagada si solo vas a trabajar en el visor. Reinicia la conexión si cambias la configuración.

Si Windows no asocia el archivo, abre **Configuración → Aplicación de escritorio → Extensiones → Administrar** en Claude. En la configuración avanzada busca la sección de desarrollo de extensiones, pulsa **Instalar extensión** y selecciona `MCP/Falcon-Engine.mcpb`. [Ayuda oficial de Claude](https://support.claude.com/en/articles/10949351-getting-started-with-local-mcp-servers-on-claude-desktop).

La extensión local está sin firma digital. Si tu instalación permite configuración manual, usa **Configurar-Claude.cmd** para mostrar la entrada de solo lectura. Para edición, genera el bloque con la orden siguiente dentro de la carpeta MCP.

```text
.\FalconMCP.exe --claude "--proyecto=C:\Mi juego" --editar
```

Integra la entrada `falcon-engine` dentro de `mcpServers` en `%APPDATA%\Claude\claude_desktop_config.json`. Conserva los demás servidores y reinicia Claude. Evita configurar dos veces el mismo servidor. [Guía de servidores locales](https://modelcontextprotocol.io/docs/develop/connect-local-servers).

## ChatGPT

Se requiere un espacio de ChatGPT que admita servidores MCP personalizados y [Secure MCP Tunnel](https://developers.openai.com/api/docs/guides/secure-mcp-tunnels). El cliente oficial de OpenAI se incluye bajo `MCP/OpenAI`, con su licencia y sus avisos. Procura que solo quienes deban tener acceso al proyecto puedan usar el túnel.

1. En [OpenAI Platform → Tunnels](https://platform.openai.com/settings/organization/tunnels), elige o crea un túnel privado para este proyecto. Asocia el espacio de ChatGPT. La creación requiere administración. Para ejecutarlo usa una clave con lectura y uso de túneles.
2. **Iniciar conexión con ChatGPT** arranca el cliente con la ruta y los permisos elegidos en Falcon. Introduce el ID `tunnel_…` y la clave en la consola. La entrada de la clave está oculta. También se admite la variable de proceso `CONTROL_PLANE_API_KEY`. No escribas la clave en el chat, el proyecto, la configuración de Claude ni los argumentos.
3. En la web de ChatGPT abre **Plugins → + → Añadir servidor MCP personalizado → Conexión → Túnel** y elige el mismo ID. Escribe **Falcon Engine** como nombre. El servidor local no implementa OAuth propio. Usa la opción de conexión sin autenticación adicional solo en un túnel privado con acceso restringido y si tu espacio lo permite. Revisa el aviso, crea el plugin y actívalo en la conversación. [Configuración oficial de ChatGPT](https://developers.openai.com/api/docs/guides/custom-mcp-server).
4. Mantén abierta la consola. Si cambias permisos, reinicia el túnel y actualiza la lista de herramientas. El acceso directo **Conectar-ChatGPT.cmd** es de solo lectura. Para abrir una sesión de edición desde la terminal puedes usar la siguiente orden.

```text
.\FalconMCP.exe "--proyecto=C:\Mi juego" --chatgpt=tunnel_REEMPLAZAR --editar
```

## Editar sin perder trabajo

- Se aplica el menor permiso entre el editor y cada cliente. `falcon_editor` informa del acceso efectivo, incluso si el cliente anuncia más herramientas.
- Una petición sin `aplicar` previsualiza. Pide al asistente que espere tu aprobación y repita los mismos argumentos con `aplicar: true`. La interfaz de aprobación depende del cliente. Mantén activas las confirmaciones de escritura.
- Usa la última `revision` devuelta por `falcon_editor` o `falcon_nodos`. Si otra persona o cliente cambia la escena, vuelve a leerla. Cada cambio de escena aplicado crea un paso del historial. Los controles de cámara y selección no modifican el archivo.
- **Ctrl+Z** y **Ctrl+Y** comparten el historial entre personas y asistentes. Un paso puede ser una edición del usuario. **Ctrl+S** o `falcon_guardar_escena` guardan la escena completa, incluidos cambios locales. Falcon rechaza el guardado si detecta cambios externos. La copia anterior queda junto al archivo con sufijo `.falcon-….bak`.
- El editor rechaza escrituras con un valor pendiente en el inspector, durante arrastres o si estás en Recursos u Optimización. Regresa a la escena para retomar la edición. Abrir otra escena requiere guardar primero la actual. El visor Vulkan reinicia su vista previa tras una edición de contenido.
- Crear otra escena y guardar scripts son operaciones de archivo. Crean o modifican archivos en disco al aplicar. No pertenecen al historial de la escena abierta. La carpeta de destino ya debe existir. Solo se puede escribir código `.rau` en `scripts/`. Para crear un script usa revisión `nuevo`. Revísalo antes de ejecutarlo en Falcon.
- Si se cae el enlace, no se realizan cambios automáticos en disco. Ante un tiempo de espera, consulta el estado antes de reintentar. Usa el modo de archivos únicamente con el editor cerrado.

## 19 herramientas

| Acceso del cliente | Operaciones |
| --- | --- |
| Lectura en vivo, 8 | `falcon_editor`, `falcon_proyecto`, `falcon_archivos`, `falcon_nodos`, `falcon_nodo`, `falcon_leer`, `falcon_validar`, `falcon_optimizar` |
| Edición en vivo, 17 en total | `falcon_seleccionar`, `falcon_camara`, `falcon_historial`, `falcon_guardar_escena`, `falcon_abrir_escena`, `falcon_crear_escena`, `falcon_crear_nodo`, `falcon_editar_nodo`, `falcon_perfil` |
| Edición y Rau, 19 en total | `falcon_guardar_rau` y `falcon_vincular_rau` |

Las rutas se expresan relativas al proyecto con `/`. Omite `escena` para operar sobre la activa en vivo. Pagina con `desde` (base 0) y `limite` (1 a 100). Límite de 8 MiB por documento, 512 KiB por petición, 192 KiB por resultado estructurado ordinario. La validación revisa estructura y referencias. El informe de optimización es estático. Para medir rendimiento usa el visor.

## Prueba rápida

1. «Consulta falcon_editor y falcon_nodos. Identifica la raíz y selecciona un nodo visible. Encuádralo en el visor».
2. «Previsualiza una Malla3D de tipo esfera en [0, 1, 0]. Si es una escena 2D, usa un Sprite en [320, 180]. Espera mi confirmación».
3. «Aplica el cambio sin guardar y lee el estado del editor». Observa el árbol y pulsa Ctrl+Z. Pregunta de nuevo por el número de nodos.
4. «Rehaz el último cambio, revisa las referencias y dime qué se va a guardar». Confirma el guardado solo si te interesa conservarlo.

## Resolver problemas

| Síntoma | Qué comprobar |
| --- | --- |
| El asistente no encuentra `falcon_editor` | Actualiza la extensión a 1.1, activa el modo en vivo y vuelve a detectar las herramientas. |
| Aparece «Sin conexión» | Comprueba que Falcon y el cliente usan la misma carpeta que contiene `proyecto.falcon`, en la misma sesión de Windows. Abre la escena y activa el permiso en Proyecto. |
| El asistente solo puede leer | Autoriza la edición tanto en Falcon como en el cliente. Reinicia el túnel si cambiaste sus permisos. |
| El túnel no aparece en ChatGPT | Verifica que el espacio esté asociado en la plataforma de OpenAI y tenga permiso para crear el plugin. |
| La revisión cambió | Pide que consulte `falcon_editor` y prepare una propuesta nueva. No reutilices la revisión anterior. |
| No aparece la modificación | Comprueba que se haya aplicado el cambio y no sea una vista previa. Vuelve al visor de la escena activa. |
| No se puede guardar | Comprueba si otro programa cambió el archivo. Conserva una copia de ambas versiones antes de elegir una. |

**Prueba de referencia.** En Santuario, sin cambios previos, `falcon_editor` debería devolver `escenas/santuario.fscn`, dimensión 3D y 502 nodos. Al añadir una malla debería haber 503 nodos y `sin_guardar` debería ser verdadero. Deshaz ese paso para volver a 502 sin modificar el archivo.

## Uso directo y desarrollo

```text
FalconEditor.exe "C:\Mi juego\proyecto.falcon" --mcp=edicion
MCP\FalconMCP.exe "--proyecto=C:\Mi juego" --vivo --editar
```

El editor acepta `--mcp=lectura`, `--mcp=edicion` y `--mcp=rau` al abrir un archivo de proyecto o escena. El servidor acepta `--vivo`, `--editar` y `--scripts` (este último requiere edición). El ejecutable stdio directo sin `--vivo` mantiene el modo de archivos 1.0. **Comprobar.cmd** valida en disco la escena principal. Para ver lo que aún no se ha guardado, consulta `falcon_editor`.

El servidor, el canal local y el control del editor están escritos en Rau. Los .cmd abren la consola. El cliente externo [OpenAI tunnel-client v0.0.23](https://github.com/openai/tunnel-client/releases/tag/v0.0.23) se distribuye con licencia Apache 2.0. Los scripts de empaquetado y pruebas son herramientas de desarrollo externas. No se requiere Python, Node ni PowerShell para usar el MCP instalado.

En el repositorio, compila el editor y el servidor con `editor-nativo/construir.ps1`. Desde `mcp`, ejecuta `python -X utf8 prueba_paquete.py`, `python -X utf8 prueba_vivo.py --vulkan` y `python -X utf8 prueba_tunel.py`. Las pruebas usan el SDK MCP de Python 1.28.1 y jsonschema. Crean copias temporales. El ensayo del túnel usa el cliente real, un servicio simulado en 127.0.0.1 y una clave ficticia, sin cuentas externas.
