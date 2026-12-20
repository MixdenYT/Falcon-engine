// Puente reducido para la ventana de prueba del juego y para los juegos exportados (ver docs/SECURITY.md, A1).
// Solo lo que usan src/juego y el motor: leer el proyecto, la ventana y hablar con el editor. Nada de
// escritura, borrado, diálogos ni shell.
const { contextBridge, ipcRenderer, sharedTexture } = require('electron');

const escuchar = (canal) => (fn) => {
  const h = (e, datos) => fn(datos);
  ipcRenderer.on(canal, h);
  return () => ipcRenderer.removeListener(canal, h);
};

// Las texturas compartidas del trazado de rayos (src/principal/rtx.js): llegan una vez por arranque del trazador y de
// cada fotograma solo se dice en cuál está; aquí se saca su imagen (un VideoFrame: los píxeles no salen de la gráfica) para la página.
const compartidas = { serie: 0, texturas: [], alTenerlas: null };
const soltarCompartidas = () => { for (const t of compartidas.texturas.splice(0)) try { t?.release(); } catch {} };
try {
  sharedTexture.setSharedTextureReceiver(async (datos, info) => {
    if (!info || !Number.isInteger(info.indice) || !datos?.importedSharedTexture) return;
    if (info.serie !== compartidas.serie) { soltarCompartidas(); compartidas.serie = info.serie; }
    compartidas.texturas[info.indice] = datos.importedSharedTexture;
    if (compartidas.texturas.filter(Boolean).length === info.total) compartidas.alTenerlas?.({ ancho: info.ancho, alto: info.alto });
  });
} catch {}

contextBridge.exposeInMainWorld('falcon', {
  plataforma: process.platform,
  ventana: {
    minimizar: () => ipcRenderer.send('ventana:minimizar'),
    maximizar: () => ipcRenderer.send('ventana:maximizar'),
    cerrar: () => ipcRenderer.send('ventana:cerrar'),
    maximizada: () => ipcRenderer.invoke('ventana:maximizada'),
    titulo: (t) => ipcRenderer.send('ventana:titulo', t),
    alCambiar: escuchar('ventana:estado'),
    enfocarEditor: () => ipcRenderer.send('ventana:enfocar-editor'),
    pantallaCompleta: () => ipcRenderer.send('ventana:pantalla-completa'),
    tamanoContenido: (ancho, alto) => ipcRenderer.send('ventana:tamano-contenido', { ancho, alto }),
  },
  app: {
    datos: () => ipcRenderer.invoke('app:datos'),
    archivoProyecto: (ruta) => ipcRenderer.invoke('app:archivo-proyecto', ruta),
  },
  fs: {
    leer: async (ruta, codificacion) => {
      const r = await ipcRenderer.invoke('fs:leer', ruta, codificacion);
      if (!r.ok) throw Object.assign(new Error(r.error), { code: r.codigo });
      return r.datos;
    },
    existe: (ruta) => ipcRenderer.invoke('fs:existe', ruta),
    listar: (ruta, recursivo) => ipcRenderer.invoke('fs:listar', ruta, recursivo),
  },
  // Falcon RTX: el trazado de rayos en Rau, que dibuja dentro del lienzo del juego (src/principal/rtx.js).
  rtx: {
    disponible: () => ipcRenderer.invoke('rtx:disponible'),
    iniciar: (op) => ipcRenderer.invoke('rtx:iniciar', op),
    enviar: (linea) => ipcRenderer.send('rtx:a', linea),
    malla: (clave, datos) => ipcRenderer.invoke('rtx:malla', clave, datos),   // una malla dinámica (orden «M»)
    huesos: (desde, datos) => ipcRenderer.send('rtx:huesos', desde, datos),   // sus huesos de este fotograma (orden «h»)
    parar: () => { soltarCompartidas(); ipcRenderer.send('rtx:parar'); },
    alRecibir: escuchar('rtx:de'),
    alFotograma: escuchar('rtx:fotograma'),             // la imagen trazada, para pintarla en el lienzo
    // Con texturas compartidas: `alCompartir` avisa cuando ya están todas (la página pide entonces comprobarlas, «C 2») y
    // `alTextura` da cada fotograma como { n, ancho, alto, cuadro } (un VideoFrame que la página cierra al pintarlo), o
    // sin `cuadro` si no se ha podido sacar.
    alCompartir: (fn) => { compartidas.alTenerlas = fn; return () => { if (compartidas.alTenerlas === fn) compartidas.alTenerlas = null; }; },
    alTextura: (fn) => {
      const h = (e, m) => {
        let cuadro = null;
        try { if (m.serie === compartidas.serie) cuadro = compartidas.texturas[m.indice]?.getVideoFrame() || null; } catch {}
        try { fn({ n: m.n, ancho: m.ancho, alto: m.alto, cuadro }); } catch { try { cuadro?.close(); } catch {} }
      };
      ipcRenderer.on('rtx:textura', h);
      return () => ipcRenderer.removeListener('rtx:textura', h);
    },
  },
  juego: {
    alRecibir: escuchar('juego:a'),                       // editor → juego
    informar: (msg) => ipcRenderer.send('juego:de', msg), // juego → editor
    captura: () => ipcRenderer.invoke('juego:captura'),
  },
});
