/**
 * Motor del mezclador: separa el sonido por posición estéreo y frecuencia, sin IA.
 *
 * Trocea el audio en 1025 frecuencias, 86 veces por segundo (STFT de 2048 muestras, salto de 512,
 * ventanas raíz de Hann). En cada frecuencia mira de dónde viene: lo que suena igual (en fase) en
 * los dos canales está en su sitio según el volumen de cada lado; lo abierto (ecos, reverberación,
 * sonidos anchos) se reparte entre los extremos. Lo que suena sale de una máscara de frecuencia por
 * posición (PB posiciones de -1 a 1) hecha con los rectángulos de las zonas elegidas, con bordes
 * suaves y el volumen de cada zona. Sin zonas elegidas sale el audio tal cual (con unos 46 ms de retardo).
 *
 * De paso, va sumando el mapa de calor (heat): cuánta energía pasa por cada sitio y franja, en una
 * rejilla fina de HEAT_F frecuencias (de FMIN a FMAX, en escala logarítmica) por HEAT_P posiciones,
 * repartida igual que la reparte la separación. Solo cuenta lo que suena (no los silencios).
 *
 * Lo usan el AudioWorklet (sep-worklet.js) y las pruebas.
 */
import { HEAT_F, HEAT_P, FMIN, FMAX } from './mixer.js';

export const PB = 64; // posiciones de la máscara, de -1 a 1 (los extremos incluidos)
const LIM = 0.95; // techo del limitador (con zonas subidas)
const EF = 1 / 6, EP = 0.06; // bordes suaves: 1/6 de octava y esto de posición, a cada lado
const ss = (x) => { const t = Math.min(1, Math.max(0, (x + 1) / 2)); return t * t * (3 - 2 * t); };

export class Sep {
  constructor(sr, N = 2048) {
    const H = N / 4, K = N / 2 + 1;
    Object.assign(this, { N, H, K, sr, w: 0, hop: 0, q: 0, settling: false, boost: false, lg: 1 });
    this.rel = 1 - Math.exp(-1 / (0.15 * sr)); // el limitador se suelta en unos 150 ms
    this.win = new Float64Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.bL = new Float32Array(N); this.bR = new Float32Array(N);
    this.oL = new Float32Array(N); this.oR = new Float32Array(N);
    this.qL = new Float32Array(H); this.qR = new Float32Array(H);
    this.re = new Float64Array(N); this.im = new Float64Array(N);
    this.mask = new Float32Array(K * PB).fill(1); this.target = new Float32Array(K * PB).fill(1);
    this.gs = new Float32Array(K).fill(1); // ganancia de cada frecuencia, suavizada en el tiempo
    this.rev = new Uint32Array(N);
    for (let i = 0, j = 0; i < N; i++) { this.rev[i] = j; let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; }
    this.cos = new Float64Array(N / 2); this.sin = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / N); this.sin[i] = Math.sin(2 * Math.PI * i / N); }
    this.heat = new Float64Array(HEAT_F * HEAT_P);
    this.heatFrames = 0;
    // Filas del mapa de cada frecuencia (de hrow a hrow + hn - 1; hn 0: fuera). En los graves una
    // frecuencia de la FFT abarca varias filas: se reparte entre ellas (si no, quedarían filas vacías).
    this.hrow = new Int16Array(K);
    this.hn = new Uint8Array(K);
    const rowOf = (f) => Math.log(f / FMIN) / Math.log(FMAX / FMIN) * HEAT_F;
    for (let k = 1; k < K; k++) {
      const df = sr / N, lo = Math.max(FMIN, (k - 0.5) * df), hi = Math.min(FMAX, (k + 0.5) * df);
      if (hi <= lo) continue;
      const r0 = Math.max(0, Math.floor(rowOf(lo))), r1 = Math.min(HEAT_F - 1, Math.max(r0, Math.ceil(rowOf(hi)) - 1));
      this.hrow[k] = r0;
      this.hn[k] = r1 - r0 + 1;
    }
  }

  heatReset() { this.heat.fill(0); this.heatFrames = 0; }

  /**
   * { zones: [{ rects: [[p0, p1, f0, f1], …], g: volumen (veces) }] de lo que se oye, inv: oír todo
   * menos eso, floor: cuánto suena lo demás (0…1) }. Sin zonas suena todo.
   * Dentro de una zona, los bordes suaves de dos recuadros que se tocan suman 1: sin agujero entre
   * ellos. Donde se pisan dos zonas, cuenta la media de sus volúmenes.
   */
  set(d) {
    const { K, N, sr, target } = this, zones = (d.zones || []).filter((z) => z.rects?.length), floor = Math.min(1, Math.max(0, d.floor || 0));
    // Con alguna zona subida, limitador a la salida (sin subidas no toca nada: sale tal cual).
    this.boost = !d.inv && zones.some((z) => Number(z.g) > 1.001);
    if (!zones.length) { target.fill(1); this.settling = true; return; }
    const cov = this.cov ||= new Float32Array(K * PB), sum = this.sum ||= new Float32Array(K * PB), gsum = this.gsum ||= new Float32Array(K * PB);
    sum.fill(0); gsum.fill(0);
    const sp = new Float32Array(PB);
    for (const z of zones) {
      const g = d.inv ? 1 : Math.max(0, Number(z.g) || 0);
      cov.fill(0);
      for (const [p0, p1, f0, f1] of z.rects) {
        for (let b = 0; b < PB; b++) {
          const p = -1 + (2 * b) / (PB - 1);
          sp[b] = (p0 <= -1 ? 1 : ss((p - p0) / EP)) * (p1 >= 1 ? 1 : 1 - ss((p - p1) / EP));
        }
        for (let k = 0; k < K; k++) {
          const f = Math.max(1, k * sr / N);
          const a = (f0 <= FMIN ? 1 : ss(Math.log2(f / f0) / EF)) * (f1 >= FMAX ? 1 : 1 - ss(Math.log2(f / f1) / EF));
          if (a <= 0) continue;
          for (let b = 0, i = k * PB; b < PB; b++, i++) cov[i] = Math.min(1, cov[i] + a * sp[b]);
        }
      }
      for (let i = 0; i < cov.length; i++) { sum[i] += cov[i]; gsum[i] += cov[i] * g; }
    }
    for (let i = 0; i < target.length; i++) {
      const s = Math.min(1, sum[i]), g = sum[i] > 0 ? gsum[i] / sum[i] : 1;
      target[i] = d.inv ? floor + (1 - floor) * (1 - s) : s * g + (1 - s) * floor;
    }
    this.settling = true;
  }

  fft(re, im, inv) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) {
      const half = len >> 1, step = N / len;
      for (let i = 0; i < N; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step], wi = inv ? this.sin[k * step] : -this.sin[k * step];
          const a = i + k, b = a + half;
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  /** Procesa un bloque: entra estéreo, sale estéreo (con N muestras de retardo). */
  run(inL, inR, outL, outR) {
    const M = this.N - 1;
    for (let i = 0; i < inL.length; i++) {
      this.bL[this.w] = inL[i]; this.bR[this.w] = inR[i]; this.w = (this.w + 1) & M;
      let l = this.qL[this.q], r = this.qR[this.q]; this.q++;
      if (this.boost || this.lg < 1) {
        // Limitador de picos: baja al momento lo que pasaría de LIM y vuelve poco a poco.
        const peak = Math.max(Math.abs(l), Math.abs(r)), want = peak * this.lg > LIM ? LIM / peak : 1;
        this.lg = want < this.lg ? want : Math.min(1, this.lg + (1 - this.lg) * this.rel);
        if (!this.boost && this.lg > 0.9999) this.lg = 1;
        l *= this.lg; r *= this.lg;
      }
      outL[i] = l; outR[i] = r;
      if (++this.hop === this.H) { this.hop = 0; this.frame(); this.q = 0; }
    }
  }

  frame() {
    const { N, H, re, im, win, mask, target, gs } = this, M = N - 1;
    // Los dos canales en una sola FFT compleja: L en la parte real, R en la imaginaria.
    for (let i = 0; i < N; i++) { const j = (this.w + i) & M; re[i] = this.bL[j] * win[i]; im[i] = this.bR[j] * win[i]; }
    this.fft(re, im, false);
    if (this.settling) { // hacia la máscara nueva, sin chasquidos
      let d = 0;
      for (let i = 0; i < mask.length; i++) { const x = target[i] - mask[i]; mask[i] += x * 0.5; if (Math.abs(x) > d) d = Math.abs(x); }
      if (d < 1e-4) { mask.set(target); this.settling = false; }
    }
    const heat = this.heat;
    let energy = 0;
    for (let k = 0; k <= N / 2; k++) {
      const k2 = (N - k) & M;
      const lr = (re[k] + re[k2]) / 2, li = (im[k] - im[k2]) / 2;
      const rr = (im[k] + im[k2]) / 2, ri = (re[k2] - re[k]) / 2;
      const pl = lr * lr + li * li, pr = rr * rr + ri * ri, tot = pl + pr;
      let coh = 1, p = 0;
      if (tot > 1e-18) {
        p = (pr - pl) / tot;
        const m = Math.sqrt(pl * pr);
        if (m > 1e-4 * tot) { coh = Math.max(0, (lr * rr + li * ri) / m); coh *= coh; }
      }
      // Lo coherente va a su sitio; lo abierto, a los extremos.
      const mL = (1 - coh) * (1 - p) / 2, mR = (1 - coh) * (1 + p) / 2;
      const hn = this.hn[k];
      if (hn && tot > 1e-18) {
        const col = Math.min(HEAT_P - 1, Math.floor((p + 1) / 2 * HEAT_P)), e = tot / hn;
        for (let r = this.hrow[k], end = r + hn; r < end; r++) {
          const row = r * HEAT_P;
          heat[row + col] += coh * e;
          heat[row] += mL * e;
          heat[row + HEAT_P - 1] += mR * e;
        }
        energy += tot;
      }
      const o = k * PB, x = (p + 1) / 2 * (PB - 1), b = Math.min(PB - 2, Math.floor(x)), t = x - b;
      const g = coh * (mask[o + b] * (1 - t) + mask[o + b + 1] * t) + mL * mask[o] + mR * mask[o + PB - 1];
      const gk = gs[k] = gs[k] * 0.4 + g * 0.6;
      // La misma ganancia real en k y en N-k: L y R siguen siendo reales al volver.
      re[k] *= gk; im[k] *= gk;
      if (k > 0 && k < N / 2) { re[k2] *= gk; im[k2] *= gk; }
    }
    if (energy > 1e-6) this.heatFrames++; // con sonido (lo de antes de esto también suma, pero casi nada)
    this.fft(re, im, true);
    const s = 0.5 / N; // Hann con salto N/4 suma 2
    for (let i = 0; i < N; i++) { this.oL[i] += re[i] * win[i] * s; this.oR[i] += im[i] * win[i] * s; }
    this.qL.set(this.oL.subarray(0, H)); this.qR.set(this.oR.subarray(0, H));
    this.oL.copyWithin(0, H); this.oR.copyWithin(0, H); this.oL.fill(0, N - H); this.oR.fill(0, N - H);
  }
}
