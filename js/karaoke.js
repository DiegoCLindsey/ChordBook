/**
 * Voz principal y coros: de la capa de voz (ya separada), un Mel-Band RoFormer «karaoke» (de
 * aufr33 y viperx) saca la voz principal; los coros son lo demás (la capa de voz menos la principal).
 *
 * El modelo trabaja sobre el espectro: aquí, lo que va fuera de él, sin depender de la ventana: la
 * transformada (STFT de 2048 con salto de 441 a 44,1 kHz, Hann periódica, centrada con reflejo),
 * cómo se le pasa (cada trama, sus 1025 frecuencias × 2 canales × real/imaginaria), la máscara
 * compleja que devuelve, la vuelta al sonido, y los trozos de 8 s con solape (fundidos) para juntar
 * la canción entera.
 */
import { fft } from './chords-ai.js';

export const K_SR = 44100;
export const K_NFFT = 2048;
export const K_HOP = 441;
export const K_BINS = K_NFFT / 2 + 1; // 1025
export const K_FEAT = K_BINS * 4; // 4100 por trama
export const K_CHUNK = 352800; // 8 s: lo que se le da de una vez

const WIN = (() => {
  const w = new Float32Array(K_NFFT);
  for (let i = 0; i < K_NFFT; i++) w[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / K_NFFT);
  return w;
})();

/** Las tramas de n muestras (centrada: una cada salto, desde la muestra 0). */
export const framesOf = (n) => 1 + Math.floor(n / K_HOP);

/** Reflejo (como numpy/torch «reflect») de la muestra i de x (n muestras). */
function refl(i, n) {
  if (n === 1) return 0;
  const p = 2 * (n - 1);
  i = ((i % p) + p) % p;
  return i < n ? i : p - i;
}

/**
 * STFT de los dos canales a la vez (L + iR en una sola FFT). Devuelve { T, re, im } con
 * re/im[c][t*K_BINS + f] (c: 0 izquierda, 1 derecha).
 */
export function stft2(L, R) {
  const n = L.length, T = framesOf(n), N = K_NFFT, h = N / 2;
  const re = [new Float32Array(T * K_BINS), new Float32Array(T * K_BINS)], im = [new Float32Array(T * K_BINS), new Float32Array(T * K_BINS)];
  const xr = new Float64Array(N), xi = new Float64Array(N);
  for (let t = 0; t < T; t++) {
    const a = t * K_HOP - h;
    for (let i = 0; i < N; i++) {
      let j = a + i;
      if (j < 0 || j >= n) j = refl(j, n);
      xr[i] = L[j] * WIN[i]; xi[i] = R[j] * WIN[i];
    }
    fft(xr, xi);
    const o = t * K_BINS;
    for (let f = 0; f < K_BINS; f++) {
      const g = (N - f) % N;
      // X = FFT(l + i r): L_f = (X_f + conj X_{N-f}) / 2, R_f = (X_f − conj X_{N-f}) / 2i
      re[0][o + f] = 0.5 * (xr[f] + xr[g]); im[0][o + f] = 0.5 * (xi[f] - xi[g]);
      re[1][o + f] = 0.5 * (xi[f] + xi[g]); im[1][o + f] = -0.5 * (xr[f] - xr[g]);
    }
  }
  return { T, re, im };
}

/** Lo que entra al modelo: [1, T, 4100], cada trama f × canal × (real, imaginaria). */
export function features(S) {
  const { T, re, im } = S, out = new Float32Array(T * K_FEAT);
  for (let t = 0; t < T; t++) {
    const o = t * K_FEAT, s = t * K_BINS;
    for (let f = 0; f < K_BINS; f++) {
      const k = o + f * 4;
      out[k] = re[0][s + f]; out[k + 1] = im[0][s + f];
      out[k + 2] = re[1][s + f]; out[k + 3] = im[1][s + f];
    }
  }
  return out;
}

/**
 * Cada trama de las entradas, a una escala fija (norma `target`), y lo que queda por debajo de
 * `floor`, a cero. El modelo normaliza cada banda en cada trama (L2), así que el resultado no
 * cambia; pero en media precisión (f16, en la tarjeta gráfica) la suma de cuadrados se desborda
 * con una pista fuerte (> 65504) o se queda en 0 con una banda casi en silencio, y salen NaN.
 */
export function normFrames(feat, T, target = 64, floor = 3e-4) {
  for (let t = 0; t < T; t++) {
    const o = t * K_FEAT;
    let s = 0;
    for (let i = 0; i < K_FEAT; i++) s += feat[o + i] * feat[o + i];
    const g = s > 0 ? target / Math.sqrt(s) : 0;
    for (let i = 0; i < K_FEAT; i++) {
      const v = feat[o + i] * g;
      feat[o + i] = Math.abs(v) < floor ? 0 : v;
    }
  }
  return feat;
}

/** La máscara compleja que devuelve ([1, 1, 2050, T, 2], 2050 = f × canal), por el espectro. */
export function applyMask(S, mask) {
  const { T, re, im } = S;
  const out = { T, re: [new Float32Array(T * K_BINS), new Float32Array(T * K_BINS)], im: [new Float32Array(T * K_BINS), new Float32Array(T * K_BINS)] };
  for (let f = 0; f < K_BINS; f++) {
    for (let c = 0; c < 2; c++) {
      const mb = (2 * f + c) * T * 2;
      for (let t = 0; t < T; t++) {
        const mr = mask[mb + 2 * t], mi = mask[mb + 2 * t + 1], k = t * K_BINS + f, xr = re[c][k], xi = im[c][k];
        out.re[c][k] = xr * mr - xi * mi; out.im[c][k] = xr * mi + xi * mr;
      }
    }
  }
  return out;
}

/** La vuelta: n muestras de cada canal (suma de tramas con ventana, normalizada). */
export function istft2(S, n) {
  const { T, re, im } = S, N = K_NFFT, h = N / 2, len = N + K_HOP * (T - 1);
  const L = new Float32Array(len), R = new Float32Array(len), ws = new Float32Array(len);
  const zr = new Float64Array(N), zi = new Float64Array(N);
  for (let t = 0; t < T; t++) {
    const o = t * K_BINS;
    // Z = L + iR con su espectro entero (simétrico conjugado); la inversa, con la directa conjugando
    for (let f = 0; f < N; f++) {
      let lr, li, rr, ri;
      if (f < K_BINS) { lr = re[0][o + f]; li = im[0][o + f]; rr = re[1][o + f]; ri = im[1][o + f]; } else {
        const g = N - f;
        lr = re[0][o + g]; li = -im[0][o + g]; rr = re[1][o + g]; ri = -im[1][o + g];
      }
      zr[f] = lr - ri; zi[f] = -(li + rr); // conj(L + iR)
    }
    fft(zr, zi);
    const a = t * K_HOP;
    for (let i = 0; i < N; i++) {
      const w = WIN[i];
      L[a + i] += (zr[i] / N) * w; R[a + i] += (-zi[i] / N) * w;
      ws[a + i] += w * w;
    }
  }
  const oL = new Float32Array(n), oR = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const j = i + h, w = ws[j] > 1e-8 ? ws[j] : 1e-8;
    oL[i] = L[j] / w; oR[i] = R[j] / w;
  }
  return [oL, oR];
}

/**
 * Los trozos para una canción de n muestras: de K_CHUNK, cada medio trozo, con un margen de ceros
 * al principio; se funden con una rampa (un décimo del trozo) por cada lado.
 */
export function chunkPlan(n, chunk = K_CHUNK) {
  const step = chunk / 2, fade = Math.floor(chunk / 10), pad = fade;
  const count = Math.ceil(Math.max(0, n + 2 * pad - chunk) / step) + 1;
  const win = new Float32Array(chunk).fill(1);
  for (let i = 0; i < fade; i++) { win[i] = i / (fade - 1); win[chunk - 1 - i] = i / (fade - 1); }
  return { chunk, step, pad, count, total: (count - 1) * step + chunk, win };
}

/** Junta los trozos (voz principal) y da la canción: la principal y los coros (lo que sobra). */
export class KaraokeJoin {
  constructor(L, R, chunk = K_CHUNK) {
    this.L = L; this.R = R; this.n = L.length;
    this.p = chunkPlan(this.n, chunk);
    this.oL = new Float32Array(this.p.total); this.oR = new Float32Array(this.p.total); this.w = new Float32Array(this.p.total);
  }
  /** El trozo i de la entrada (los dos canales), con los ceros de los bordes. */
  input(i) {
    const { chunk, step, pad } = this.p, a = i * step - pad;
    const l = new Float32Array(chunk), r = new Float32Array(chunk);
    const s = Math.max(0, a), e = Math.min(this.n, a + chunk);
    if (e > s) { l.set(this.L.subarray(s, e), s - a); r.set(this.R.subarray(s, e), s - a); }
    return [l, r];
  }
  add(i, [l, r]) {
    const { step, win } = this.p, a = i * step;
    for (let k = 0; k < l.length; k++) { const w = win[k]; this.oL[a + k] += l[k] * w; this.oR[a + k] += r[k] * w; this.w[a + k] += w; }
  }
  /** { lead: [L, R], back: [L, R] } */
  result() {
    const { pad } = this.p, n = this.n;
    const lead = [new Float32Array(n), new Float32Array(n)], back = [new Float32Array(n), new Float32Array(n)];
    for (let i = 0; i < n; i++) {
      const w = this.w[i + pad] > 1e-6 ? this.w[i + pad] : 1e-6;
      lead[0][i] = this.oL[i + pad] / w; lead[1][i] = this.oR[i + pad] / w;
      back[0][i] = this.L[i] - lead[0][i]; back[1][i] = this.R[i] - lead[1][i];
    }
    return { lead, back };
  }
}
