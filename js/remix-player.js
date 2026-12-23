// Remix Studio con las pistas separadas: una versión (ver remix.js) suena de verdad fundida, con dos
// reproductores de pistas que se van turnando (un tramo cada uno): mientras uno acaba su tramo, el
// otro empieza el siguiente, y los volúmenes se cruzan con el reloj del audio (igual potencia).
import { StemPlayer } from './stem-player.js';
import { windowOf, gainAt } from './remix.js';

const AHEAD = 0.6; // se empieza a preparar un tramo (en silencio) este rato antes de que suene
const STEPS = 16; // puntos de cada fundido

export class RemixPlayer {
  constructor(ac, dest) {
    this.ac = ac;
    this.plan = null;
    this.playing = false;
    this.base = 0; // el segundo de la versión en c0 (reloj del audio)
    this.c0 = 0;
    this.lanes = [0, 1].map(() => {
      const fade = ac.createGain();
      fade.gain.value = 0;
      fade.connect(dest);
      return { fade, sp: new StemPlayer(ac, fade, ac.createGain()), k: -1 };
    });
  }
  load(st) { for (const l of this.lanes) { l.sp.load(st); l.k = -1; } }
  setGains(vols) { for (const l of this.lanes) l.sp.setGains(vols); }
  setPlan(plan) {
    const v = this.now();
    this.plan = plan;
    this.base = Math.min(v, plan?.total || 0);
    this.c0 = this.ac.currentTime;
    this.reset();
  }
  /** Por dónde va la versión (segundos). */
  now() { return this.playing ? this.base + (this.ac.currentTime - this.c0) : this.base; }
  get total() { return this.plan?.total || 0; }
  play(v = this.now()) {
    if (!this.plan) return;
    this.base = v >= this.total - 0.05 ? 0 : Math.max(0, v);
    this.c0 = this.ac.currentTime;
    this.playing = true;
    this.reset();
    this.tick();
  }
  pause() { this.base = this.now(); this.playing = false; this.reset(); }
  seek(v) {
    this.base = Math.max(0, Math.min(v, this.total));
    this.c0 = this.ac.currentTime;
    this.reset();
    this.tick();
  }
  reset() {
    const now = this.ac.currentTime;
    for (const l of this.lanes) {
      l.sp.sync(null);
      l.k = -1;
      l.fade.gain.cancelScheduledValues(0);
      l.fade.gain.setValueAtTime(0, now);
    }
  }
  /** Cada poco (unas 10 veces por segundo): qué tramo va en cada reproductor. Devuelve 'end' al acabar. */
  tick() {
    if (!this.playing || !this.plan) return null;
    const v = this.now(), ps = this.plan.parts;
    if (v >= this.total) { this.pause(); this.base = this.total; return 'end'; }
    this.lanes.forEach((l, li) => {
      let k = -1;
      for (let j = li; j < ps.length; j += 2) {
        const [w0, w1] = windowOf(ps[j]);
        if (w1 > v && w0 < v + AHEAD) { k = j; break; }
      }
      if (k < 0) { if (l.k >= 0) { l.sp.sync(null); l.k = -1; l.fade.gain.cancelScheduledValues(0); l.fade.gain.setValueAtTime(0, this.ac.currentTime); } return; }
      const p = ps[k];
      if (l.k !== k) { l.sp.sync(null); l.k = k; this.envelope(l, p, v); }
      l.sp.sync(p.a + (v - p.v0)); // antes de su ventana suena en silencio: ya está en su sitio al entrar
    });
    return null;
  }
  /** El volumen de un reproductor para su tramo: sube al entrar y baja al salir, con el reloj del audio. */
  envelope(l, p, v) {
    const g = l.fade.gain, now = this.ac.currentTime, at = (x) => this.c0 + (x - this.base);
    const [w0, w1] = windowOf(p);
    g.cancelScheduledValues(0);
    g.setValueAtTime(gainAt(p, v), now);
    const ramp = (x0, x1) => {
      for (let i = 1; i <= STEPS; i++) {
        const x = x0 + ((x1 - x0) * i) / STEPS;
        if (x <= v) continue;
        g.linearRampToValueAtTime(gainAt(p, Math.min(x, w1 - 1e-6)), at(x));
      }
    };
    if (p.fin > 0) { if (v < w0) g.setValueAtTime(0, at(w0)); ramp(w0, w0 + p.fin); }
    else if (v < w0) g.setValueAtTime(1, at(w0));
    if (p.fout > 0) { if (v < w1 - p.fout) g.setValueAtTime(1, at(w1 - p.fout)); ramp(w1 - p.fout, w1); }
    else g.setValueAtTime(0, at(w1)); // seguido del siguiente (o el último): justo al acabar, fuera (sin sonar doble)
  }
}
