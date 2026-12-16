// AudioWorklet del mezclador: pasa el audio capturado por el motor de sep.js y manda el mapa de calor.
import { Sep } from './sep.js';
import { TICK_HOPS } from './mixer.js';

class SepProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.s = new Sep(sampleRate);
    this.z = new Float32Array(128);
    this.tick = 0;
    this.port.onmessage = (e) => {
      if (e.data?.cmd === 'heatReset') this.s.heatReset();
      else this.s.set(e.data);
    };
  }

  process(ins, outs) {
    const i = ins[0], o = outs[0];
    if (this.z.length !== o[0].length) this.z = new Float32Array(o[0].length);
    if (!i || !i.length) this.s.run(this.z, this.z, o[0], o[1]);
    else this.s.run(i[0], i[1] || i[0], o[0], o[1]);
    // Cada tramo, las celdas y el croma (para los grupos y los acordes).
    if (this.s.tickHops >= TICK_HOPS) this.port.postMessage({ tick: this.s.takeTick() });
    // El mapa de calor, dos veces por segundo, a la ventana.
    if ((this.tick += o[0].length) >= sampleRate / 2) {
      this.tick = 0;
      this.port.postMessage({ heat: Float32Array.from(this.s.heat), secs: this.s.heatFrames * this.s.H / sampleRate });
    }
    return true;
  }
}

registerProcessor('sep', SepProcessor);
