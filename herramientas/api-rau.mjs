// Escribe src/rau/api-motor.js a partir de src/rau/motor.rau (hay que ejecutarlo al cambiar motor.rau).
import { readFile, writeFile } from 'node:fs/promises';
import { analizarMotor } from '../src/rau/api.js';

const motor = await readFile(new URL('../src/rau/motor.rau', import.meta.url), 'utf8');
const api = analizarMotor(motor);
await writeFile(new URL('../src/rau/api-motor.js', import.meta.url),
  `// Generado desde motor.rau con \`node herramientas/api-rau.mjs\` · no editar a mano.\nexport const API_MOTOR = ${JSON.stringify(api)};\n`);
console.log(`api-motor.js: ${Object.keys(api.propiedades).length} propiedades, ${Object.keys(api.metodos).length} métodos, ${Object.keys(api.funciones).length} funciones`);
