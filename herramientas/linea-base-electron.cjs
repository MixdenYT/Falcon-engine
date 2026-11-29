// Proceso principal mínimo para medir la línea base gráfica con el Chromium de Electron (versión fijada por package-lock).
// linea-base-grafica.mjs abre las ventanas y pasa los interruptores (sandbox, SwiftShader) en la línea de órdenes:
// puestos aquí con appendSwitch llegan tarde. Solo se evita que la app se cierre al no quedar ventanas.
const { app } = require('electron');
app.on('window-all-closed', () => {});
