// El sonido del motor del coche que se conduce. No es una grabación: lo simula el núcleo de Rau
// (src/motor/rau/motor_sonido.rau: cada cilindro con su gas, sus válvulas y su combustión, y lo que se oye es la presión
// de sus tubos de escape) con los datos del motor elegido en el Coche3D («Motor»: src/motor/motores.js). Aquí se le dan
// las revoluciones y el acelerador del coche, se le piden las muestras que hacen falta para tener siempre un poco de
// sonido preparado y se mandan al hilo de audio (sonido-motor-hilo.js). Detrás van la respuesta al impulso del escape
// (un ConvolverNode: el timbre del tubo y del silencioso) y un compresor que acerca el ralentí a lo que suena a fondo.
import { MOTORES, prepararMotor, respuestaEscape, pasosDe } from './motores.js';

// Los segundos de sonido que se tienen preparados: menos, y un tirón del juego lo corta; más, y el motor responde tarde.
const ADELANTO = 0.11;

/** El motor de un coche: el de su propiedad `motor`, o nada si no suena. */
export const motorDe = (n) => MOTORES[n?.props?.motor ?? 'v8'] || null;

export class SonidoMotor {
  constructor(d3) {
    this.d3 = d3;
    this.coche = null;      // el coche que suena
    this.motor = null;      // su motor (de MOTORES)
    this.grafo = null;      // { ctx, nodo, convolvedor, ganancia, pasos } cuando el hilo de audio está listo
    this.preparando = null;
    this.fallo = false;
    this.hay = 0; this.cuando = 0; this.desde = 0;   // lo último que dijo el hilo: cuántas muestras tenía y cuándo
  }

  /** El coche que se oye: el que se conduce con los controles del motor y tiene motor. */
  buscar(nodos) {
    return nodos.find(n => n.tipo === 'Coche3D' && !n.eliminado && n.visible !== false && n.props.controles === 'coche' && motorDe(n)) || null;
  }

  async preparar(audio) {
    const ctx = audio.contexto();
    await ctx.audioWorklet.addModule(new URL('./sonido-motor-hilo.js', import.meta.url).href);
    const nodo = new AudioWorkletNode(ctx, 'falcon-motor', { numberOfInputs: 0, numberOfOutputs: 1, outputChannelCount: [1] });
    const convolvedor = ctx.createConvolver(), directo = ctx.createGain(), mojado = ctx.createGain(), compresor = ctx.createDynamicsCompressor(), ganancia = ctx.createGain();
    convolvedor.normalize = false;
    directo.gain.value = 0.15; mojado.gain.value = 0.85;
    // Tres a uno por encima de −30 dB: a fondo suena unos diez decibelios más que al ralentí, no treinta.
    compresor.threshold.value = -30; compresor.knee.value = 8; compresor.ratio.value = 3; compresor.attack.value = 0.004; compresor.release.value = 0.12;
    ganancia.gain.value = 0;
    nodo.connect(directo).connect(compresor);
    nodo.connect(convolvedor).connect(mojado).connect(compresor);
    compresor.connect(ganancia).connect(audio.salida);
    nodo.port.onmessage = (e) => { this.hay = e.data.hay; this.cuando = ctx.currentTime; this.desde = 0; };
    this.grafo = { ctx, nodo, convolvedor, ganancia, compresor, pasos: pasosDe(ctx.sampleRate) };
  }

  /** Una vez por fotograma. `pausado`: el juego está en pausa (el motor calla). */
  actualizar(nodos, pausado) {
    const m = this.d3.m, S = m.nucleo?.sonidoMotor, audio = m.audio;
    if (!S || this.fallo || !audio?.contexto || typeof AudioWorkletNode === 'undefined') return;
    const coche = this.buscar(nodos);
    if (!coche && !this.grafo) return;
    if (!this.grafo) {
      // El hilo de audio se prepara la primera vez que hay un coche que suena.
      this.preparando ||= this.preparar(audio).catch((e) => { this.fallo = true; console.warn('El sonido del motor no se ha podido preparar:', e?.message || e); });
      return;
    }
    const g = this.grafo, motor = coche ? motorDe(coche) : null;
    if (coche !== this.coche || motor !== this.motor) {
      // Otro coche u otro motor: el simulador empieza de cero con sus datos y el escape cambia de timbre.
      this.coche = coche; this.motor = motor;
      g.nodo.port.postMessage({ vaciar: true });
      this.hay = 0; this.cuando = g.ctx.currentTime; this.desde = 0;
      if (motor) {
        prepararMotor(S, motor, g.pasos);
        const h = respuestaEscape(motor, g.ctx.sampleRate), b = g.ctx.createBuffer(1, h.length, g.ctx.sampleRate);
        b.copyToChannel(h, 0);
        g.convolvedor.buffer = b;
      }
    }
    const suena = !!motor && !pausado && m.estado === 'jugando';
    // 0,5: lo que deja el compresor a fondo queda por debajo de saturar; el volumen de efectos del juego manda.
    g.ganancia.gain.setTargetAtTime(suena ? 0.5 * (motor.volumen ?? 1) * (audio.volumen?.efectos ?? 1) : 0, g.ctx.currentTime, 0.05);
    if (!suena) return;
    const c = this.d3.vehiculos.estado(coche);
    // El coche da sus revoluciones (nunca por debajo del ralentí de este motor) y su pedal; arriba, el limitador corta.
    const rpm = Math.max(motor.ralenti, Math.abs(c.rpm) || 0);
    S.mandos(rpm, Math.min(1, Math.abs(c.acelerador) || 0), rpm >= motor.corte - 40);
    // Cuántas muestras hacen falta para tener ADELANTO segundos preparados: lo que tenía el hilo la última vez que lo
    // dijo, menos lo que ha gastado desde entonces, más lo que se le ha mandado después.
    const quedan = Math.max(0, this.hay - (g.ctx.currentTime - this.cuando) * g.pasos) + this.desde;
    const n = Math.min(Math.round(g.pasos * 0.25), Math.round(ADELANTO * g.pasos - quedan));
    if (n <= 0) return;
    S.generar(n);
    if (this.d3.errorRau()) { this.fallo = true; return; }
    const muestras = new Float32Array(n);
    for (let i = 0; i < n; i++) muestras[i] = S.muestra(i);
    g.nodo.port.postMessage({ muestras }, [muestras.buffer]);
    this.desde += n;
  }

  cerrar() {
    const g = this.grafo;
    this.grafo = null; this.coche = null; this.motor = null;
    if (!g) return;
    try { g.nodo.port.postMessage({ vaciar: true }); g.ganancia.disconnect(); g.nodo.disconnect(); } catch {}
  }
}
