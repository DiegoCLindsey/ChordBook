// AudioWorklet del mezclador: pasa el audio capturado por el motor de sep.js.
import { Sep } from './sep.js';

class SepProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.s = new Sep(sampleRate);
    this.z = new Float32Array(128);
    this.port.onmessage = (e) => this.s.set(e.data);
  }

  process(ins, outs) {
    const i = ins[0], o = outs[0];
    if (this.z.length !== o[0].length) this.z = new Float32Array(o[0].length);
    if (!i || !i.length) this.s.run(this.z, this.z, o[0], o[1]);
    else this.s.run(i[0], i[1] || i[0], o[0], o[1]);
    return true;
  }
}

registerProcessor('sep', SepProcessor);
