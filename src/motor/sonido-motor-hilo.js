// El hilo de audio del sonido del motor (un AudioWorklet): reproduce las muestras que le va mandando el juego
// (src/motor/sonido-motor.js, que las saca del simulador de Rau a la cuarta parte de la frecuencia del audio). Aquí
// solo se guardan en una cola, se suben a la frecuencia del audio (interpolando, con un filtro que quita los
// escalones) y se dice cada poco cuántas quedan, para que el juego mande las justas: ni se quede sin sonido ni
// acumule retraso.
const COLA = 16384;

class FalconMotor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.cola = new Float32Array(COLA);
    this.lee = 0; this.escribe = 0; this.hay = 0;
    this.antes = 0; this.ahora = 0; this.fase = 0; this.y = 0;
    this.desdeAviso = 0;
    this.port.onmessage = (e) => {
      const d = e.data;
      if (d.vaciar) { this.lee = this.escribe = this.hay = 0; return; }
      const m = d.muestras;
      if (!m) return;
      // Si no caben (el juego se ha quedado parado y luego manda de golpe), sobran las más viejas.
      for (let i = 0; i < m.length; i++) {
        this.cola[this.escribe] = m[i];
        this.escribe = (this.escribe + 1) & (COLA - 1);
        if (this.hay < COLA) this.hay++; else this.lee = (this.lee + 1) & (COLA - 1);
      }
    };
  }

  process(entradas, salidas) {
    const o = salidas[0][0];
    if (!o) return true;
    // Paso bajo a 5,2 kHz: la simulación va a un cuarto de la frecuencia del audio y no tiene nada por encima.
    const k = 1 - Math.exp(-2 * Math.PI * 5200 / sampleRate);
    for (let i = 0; i < o.length; i++) {
      if (this.fase === 0) {
        this.antes = this.ahora;
        if (this.hay > 0) { this.ahora = this.cola[this.lee]; this.lee = (this.lee + 1) & (COLA - 1); this.hay--; }
        // Sin muestras (el juego va con retraso): se apaga suave en vez de cortar en seco.
        else this.ahora *= 0.985;
      }
      const x = this.antes + (this.ahora - this.antes) * (this.fase + 1) / 4;
      this.fase = (this.fase + 1) & 3;
      this.y += (x - this.y) * k;
      o[i] = this.y;
    }
    this.desdeAviso += o.length;
    if (this.desdeAviso >= 1024) { this.desdeAviso = 0; this.port.postMessage({ hay: this.hay }); }
    return true;
  }
}

registerProcessor('falcon-motor', FalconMotor);
