// El núcleo se comparte con la física. No hay un segundo algoritmo en JS.
import { nucleoRau } from './nucleo-rau.js';
export const { graficos3d: grafica, calidad3d } = await nucleoRau();
