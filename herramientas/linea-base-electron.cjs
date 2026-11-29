// Proceso principal mínimo para medir la línea base gráfica con el Chromium de Electron (versión fijada por package-lock).
// linea-base-grafica.mjs abre las ventanas; aquí solo se elige el rasterizador y se evita que la app se cierre sola.
const { app } = require('electron');
// --no-sandbox va en la línea de órdenes (linea-base-grafica.mjs): aquí llega tarde para el sandbox de Chromium.
for (const s of ['ignore-gpu-blocklist', 'enable-unsafe-swiftshader']) app.commandLine.appendSwitch(s);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
if (process.env.LINEA_BASE_GPU !== '1') { app.commandLine.appendSwitch('use-gl', 'angle'); app.commandLine.appendSwitch('use-angle', 'swiftshader'); }
app.on('window-all-closed', () => {});
