/**
 * Motor del mezclador: separa el sonido por posición estéreo y frecuencia, sin IA.
 *
 * Trocea el audio en 1025 frecuencias, 86 veces por segundo (STFT de 2048 muestras, salto de 512,
 * ventanas raíz de Hann). En cada frecuencia mira de dónde viene: lo que suena igual (en fase) en
 * los dos canales está en su sitio según el volumen de cada lado; lo abierto (ecos, reverberación,
 * sonidos anchos) se reparte entre los extremos. Y la franja: graves, medios, agudos o los cortes
 * que haya. Cada trocito va a su casilla de la rejilla con un peso; las casillas encendidas suman.
 * Con todas encendidas sale el audio tal cual (con unos 46 ms de retardo).
 *
 * De paso, va sumando el mapa de calor (heat): cuánta energía pasa por cada sitio y franja, en una
 * rejilla fina de HEAT_F frecuencias (de FMIN a FMAX, en escala logarítmica) por HEAT_P posiciones,
 * repartida igual que la reparte la separación. Solo cuenta lo que suena (no los silencios).
 *
 * Lo usan el AudioWorklet (sep-worklet.js) y las pruebas.
 */
import { HEAT_F, HEAT_P, FMIN, FMAX } from './mixer.js';

const ss = (x) => { const t = Math.min(1, Math.max(0, (x + 1) / 2)); return t * t * (3 - 2 * t); };

export class Sep {
  constructor(sr, N = 2048) {
    const H = N / 4, K = N / 2 + 1;
    Object.assign(this, { N, H, K, sr, w: 0, hop: 0, q: 0, fc: [180, 5000], pc: [-0.3, 0.3], rows: 3, cols: 3 });
    this.win = new Float64Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.bL = new Float32Array(N); this.bR = new Float32Array(N);
    this.oL = new Float32Array(N); this.oR = new Float32Array(N);
    this.qL = new Float32Array(H); this.qR = new Float32Array(H);
    this.re = new Float64Array(N); this.im = new Float64Array(N);
    this.cell = new Float32Array(9).fill(1); this.target = new Float32Array(9).fill(1);
    this.tmp = new Float64Array(16);
    this.rev = new Uint32Array(N);
    for (let i = 0, j = 0; i < N; i++) { this.rev[i] = j; let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; }
    this.cos = new Float64Array(N / 2); this.sin = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / N); this.sin[i] = Math.sin(2 * Math.PI * i / N); }
    this.heat = new Float64Array(HEAT_F * HEAT_P);
    this.heatFrames = 0;
    this.hrow = new Int16Array(K); // fila del mapa de cada frecuencia (-1: fuera)
    for (let k = 0; k < K; k++) {
      const f = k * sr / N;
      this.hrow[k] = f < FMIN || f >= FMAX ? -1 : Math.min(HEAT_F - 1, Math.floor(Math.log(f / FMIN) / Math.log(FMAX / FMIN) * HEAT_F));
    }
    this.layout(true);
  }

  heatReset() { this.heat.fill(0); this.heatFrames = 0; }

  /** { fc: cortes en Hz, pc: cortes de posición (-1…1), cells: ganancia de cada casilla (fila desde los graves) }. */
  set(d) {
    const R = d.fc.length + 1, C = d.pc.length + 1, resized = R !== this.rows || C !== this.cols;
    this.fc = d.fc; this.pc = d.pc; this.rows = R; this.cols = C;
    this.target = Float32Array.from(d.cells);
    if (resized) this.cell = Float32Array.from(d.cells);
    this.layout(resized);
  }

  layout(resized) {
    const { K, rows, fc } = this;
    this.fw = new Float32Array(K * rows);
    for (let k = 0; k < K; k++) {
      const f = Math.max(1, k * this.sr / this.N);
      let prev = 1;
      for (let r = 0; r < rows; r++) {
        const next = r < rows - 1 ? ss(Math.log2(f / fc[r]) / 0.25) : 0; // cruce suave de ±1/4 de octava
        this.fw[k * rows + r] = prev - next;
        prev = next;
      }
    }
    if (resized || !this.pw) this.pw = new Float32Array(K * this.cols).fill(1 / this.cols);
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
      outL[i] = this.qL[this.q]; outR[i] = this.qR[this.q]; this.q++;
      if (++this.hop === this.H) { this.hop = 0; this.frame(); this.q = 0; }
    }
  }

  frame() {
    const { N, H, re, im, win, fw, pw, cell, rows, cols, pc, tmp } = this, M = N - 1;
    // Los dos canales en una sola FFT compleja: L en la parte real, R en la imaginaria.
    for (let i = 0; i < N; i++) { const j = (this.w + i) & M; re[i] = this.bL[j] * win[i]; im[i] = this.bR[j] * win[i]; }
    this.fft(re, im, false);
    for (let c = 0; c < cell.length; c++) cell[c] += (this.target[c] - cell[c]) * 0.5; // sin chasquidos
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
      const hr = this.hrow[k];
      if (hr >= 0 && tot > 1e-18) {
        const row = hr * HEAT_P;
        heat[row + Math.min(HEAT_P - 1, Math.floor((p + 1) / 2 * HEAT_P))] += coh * tot;
        heat[row] += mL * tot;
        heat[row + HEAT_P - 1] += mR * tot;
        energy += tot;
      }
      let prev = 1;
      for (let c = 0; c < cols; c++) {
        const next = c < cols - 1 ? ss((p - pc[c]) / 0.08) : 0;
        let w = coh * (prev - next);
        if (c === 0) w += mL;
        if (c === cols - 1) w += mR;
        prev = next;
        const ix = k * cols + c;
        tmp[c] = pw[ix] = pw[ix] * 0.4 + w * 0.6;
      }
      let g = 0;
      for (let r = 0; r < rows; r++) {
        const f = fw[k * rows + r];
        if (!f) continue;
        let s = 0;
        for (let c = 0; c < cols; c++) s += tmp[c] * cell[r * cols + c];
        g += f * s;
      }
      // La misma ganancia real en k y en N-k: L y R siguen siendo reales al volver.
      re[k] *= g; im[k] *= g;
      if (k > 0 && k < N / 2) { re[k2] *= g; im[k2] *= g; }
    }
    if (energy > 1e-6) this.heatFrames++; // con sonido (lo de antes de esto también suma, pero casi nada)
    this.fft(re, im, true);
    const s = 0.5 / N; // Hann con salto N/4 suma 2
    for (let i = 0; i < N; i++) { this.oL[i] += re[i] * win[i] * s; this.oR[i] += im[i] * win[i] * s; }
    this.qL.set(this.oL.subarray(0, H)); this.qR.set(this.oR.subarray(0, H));
    this.oL.copyWithin(0, H); this.oR.copyWithin(0, H); this.oL.fill(0, N - H); this.oR.fill(0, N - H);
  }
}
