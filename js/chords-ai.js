/**
 * Acordes con IA: el modelo de Music X Lab («Large-Vocabulary Chord Transcription via Chord
 * Structure Decomposition», ISMIR 2019, licencia MIT), en ONNX (la conversión de Prisjam: los cinco
 * modelos publicados, promediados en uno). Aquí, lo que necesita alrededor, sin DOM (lo usan el
 * worker y las pruebas):
 *
 * - La entrada: el espectro de Q constante que daba librosa (hybrid_cqt a 22 050 Hz, salto de 512,
 *   36 casillas por octava desde Fa#0, 288 casillas; el modelo coge 252, de Do1 a Do8), en módulo.
 *   Se calcula octava a octava (cada una a la mitad de muestras que la de arriba), con los mismos
 *   filtros que librosa (Hann, normalizados por L1 y multiplicados por la raíz de su largo), y
 *   corregido de afinación como hace librosa (lo que se desvía la música de la rejilla de casillas).
 * - La salida: seis cabezas por casilla de tiempo (tríada, bajo, séptima, novena, oncena y
 *   trecena) que se juntan en los 301 acordes de su diccionario, y un Viterbi que solo cambia de
 *   acorde si compensa (la penalización del original).
 */
export const CHORD_SR = 22050;
export const CHORD_HOP = 512;
const BPO = 36;
const FMIN = 23.12465141947715; // Fa#0
const BIN0 = 18; // la primera casilla que usa el modelo (Do1)
export const CHORD_BINS = 252; // las que usa (7 octavas)
const OCT = 7;
const ALPHA = (2 ** (2 / BPO) - 1) / (2 ** (2 / BPO) + 1); // ancho relativo de cada filtro (librosa)
export const FRAME_SECS = CHORD_HOP / CHORD_SR;

// ---------- FFT (radix 2, compleja, en su sitio) ----------
const fftCache = new Map();
function fftTables(n) {
  if (fftCache.has(n)) return fftCache.get(n);
  const rev = new Uint32Array(n), bits = Math.log2(n);
  for (let i = 0; i < n; i++) { let r = 0; for (let b = 0; b < bits; b++) r |= ((i >> b) & 1) << (bits - 1 - b); rev[i] = r; }
  const cos = new Float64Array(n / 2), sin = new Float64Array(n / 2);
  for (let i = 0; i < n / 2; i++) { cos[i] = Math.cos((2 * Math.PI * i) / n); sin[i] = -Math.sin((2 * Math.PI * i) / n); }
  const t = { rev, cos, sin };
  fftCache.set(n, t);
  return t;
}
export function fft(re, im) {
  const n = re.length, { rev, cos, sin } = fftTables(n);
  for (let i = 0; i < n; i++) {
    const j = rev[i];
    if (j > i) { let x = re[i]; re[i] = re[j]; re[j] = x; x = im[i]; im[i] = im[j]; im[j] = x; }
  }
  for (let size = 2; size <= n; size <<= 1) {
    const half = size >> 1, step = n / size;
    for (let s = 0; s < n; s += size) {
      for (let k = 0; k < half; k++) {
        const c = cos[k * step], si = sin[k * step], a = s + k, b = a + half;
        const xr = re[b] * c - im[b] * si, xi = re[b] * si + im[b] * c;
        re[b] = re[a] - xr; im[b] = im[a] - xi;
        re[a] += xr; im[a] += xi;
      }
    }
  }
}

// ---------- Bajar a la mitad de muestras ----------
// Paso bajo de fase cero (sinc con ventana de Kaiser) y una de cada dos. Lo que se queda en cada
// octava llega como mucho a 0,38 de su mitad: corta en 0,45 y sobra.
const HB = (() => {
  const taps = 95, mid = (taps - 1) / 2, fc = 0.225, beta = 8.6, h = new Float64Array(taps);
  const i0 = (x) => { let s = 1, t = 1; for (let k = 1; k < 30; k++) { t *= (x / (2 * k)) ** 2; s += t; } return s; };
  let sum = 0;
  for (let i = 0; i < taps; i++) {
    const m = i - mid, sinc = m === 0 ? 2 * fc : Math.sin(2 * Math.PI * fc * m) / (Math.PI * m);
    h[i] = sinc * (i0(beta * Math.sqrt(1 - (m / mid) ** 2)) / i0(beta));
    sum += h[i];
  }
  for (let i = 0; i < taps; i++) h[i] /= sum;
  return h;
})();
export function halve(x) {
  const n = Math.ceil(x.length / 2), out = new Float32Array(n), mid = (HB.length - 1) / 2;
  for (let o = 0; o < n; o++) {
    const c = 2 * o;
    let s = 0;
    for (let k = 0; k < HB.length; k++) { const j = c + k - mid; if (j >= 0 && j < x.length) s += HB[k] * x[j]; }
    out[o] = s;
  }
  return out;
}

// ---------- Espectro de Q constante ----------
/** Los filtros de una octava (36 casillas), a la frecuencia de muestreo sr, en el espectro de un trozo de N. */
function octaveKernels(freqs, lengths, sr, N) {
  return freqs.map((f, i) => {
    const l = lengths[i], il = Math.floor(l), re = new Float64Array(N), im = new Float64Array(N);
    // Como librosa: muestras de -il/2 a il/2 (sin la última), Hann periódica, normalizado por L1
    const a = -Math.floor(il / 2), b = Math.floor(il / 2), len = b - a;
    let l1 = 0;
    for (let m = a; m < b; m++) l1 += 0.5 - 0.5 * Math.cos((2 * Math.PI * (m - a)) / len);
    for (let m = a; m < b; m++) {
      const w = (0.5 - 0.5 * Math.cos((2 * Math.PI * (m - a)) / len)) / l1, ph = (2 * Math.PI * f * m) / sr;
      const k = ((m % N) + N) % N;
      re[k] = w * Math.cos(ph); im[k] = w * Math.sin(ph);
    }
    fft(re, im);
    // Disperso: lo que pesa algo (como sparsity=0.01 de librosa)
    let max = 0;
    for (let k = 0; k < N; k++) max = Math.max(max, Math.hypot(re[k], im[k]));
    const idx = [], kr = [], ki = [];
    for (let k = 0; k < N; k++) if (Math.hypot(re[k], im[k]) > 0.005 * max) { idx.push(k); kr.push(re[k] / N); ki.push(im[k] / N); }
    return { idx: Int32Array.from(idx), re: Float64Array.from(kr), im: Float64Array.from(ki) };
  });
}
/**
 * El espectro que espera el modelo: Float32Array de frames × 252 (por filas), para y (mono, a
 * 22 050 Hz). tuning: desviación en casillas (de -0,5 a 0,5), como librosa.
 */
export function cqtFeatures(y, tuning = 0) {
  const frames = 1 + Math.floor(y.length / CHORD_HOP), out = new Float32Array(frames * CHORD_BINS);
  const fmin = FMIN * 2 ** (tuning / BPO);
  let x = y;
  for (let o = 0; o < OCT; o++) {
    if (o > 0) x = halve(x);
    const sr = CHORD_SR / 2 ** o, hop = CHORD_HOP / 2 ** o;
    const first = BIN0 + (OCT - 1 - o) * BPO; // de arriba abajo: la octava o
    const freqs = Array.from({ length: BPO }, (_, i) => fmin * 2 ** ((first + i) / BPO));
    const lengths = freqs.map((f) => sr / (ALPHA * f)); // a este ritmo
    let N = 1;
    while (N < Math.max(...lengths) + 2) N <<= 1;
    const ker = octaveKernels(freqs, lengths, sr, N);
    const scale = freqs.map((f) => Math.sqrt(CHORD_SR / (ALPHA * f))); // la raíz del largo a 22 050 Hz
    const re = new Float64Array(N), im = new Float64Array(N);
    for (let t = 0; t < frames; t++) {
      // El trozo centrado en t·hop (con ceros fuera): la muestra 0 del trozo es el centro
      re.fill(0); im.fill(0);
      const c = t * hop;
      for (let m = -N / 2; m < N / 2; m++) { const j = c + m; if (j >= 0 && j < x.length) re[((m % N) + N) % N] = x[j]; }
      fft(re, im);
      for (let i = 0; i < BPO; i++) {
        const k = ker[i];
        let sr2 = 0, si2 = 0;
        for (let q = 0; q < k.idx.length; q++) {
          const p = k.idx[q];
          // Σ X·conj(K): la correlación con el filtro (Parseval)
          sr2 += re[p] * k.re[q] + im[p] * k.im[q];
          si2 += im[p] * k.re[q] - re[p] * k.im[q];
        }
        out[t * CHORD_BINS + first - BIN0 + i] = Math.hypot(sr2, si2) * scale[i];
      }
    }
  }
  return out;
}

/**
 * Cuánto se desvía la música de la rejilla de casillas (en casillas, de -0,5 a 0,5), con lo que da
 * el espectro sin corregir: los picos, afinados con una parábola, pesados por lo que suenan.
 */
export function estimateTuning(feats) {
  const frames = feats.length / CHORD_BINS, hist = new Float64Array(100);
  for (let t = 0; t < frames; t += 2) {
    const row = feats.subarray(t * CHORD_BINS, (t + 1) * CHORD_BINS);
    let max = 0;
    for (const v of row) max = Math.max(max, v);
    if (max <= 0) continue;
    for (let k = 1; k < CHORD_BINS - 1; k++) {
      const a = row[k - 1], b = row[k], c = row[k + 1];
      if (b < 0.1 * max || b <= a || b < c) continue;
      const la = Math.log(a + 1e-9), lb = Math.log(b), lc = Math.log(c + 1e-9), den = la - 2 * lb + lc;
      const d = den < 0 ? (0.5 * (la - lc)) / den : 0; // de -0,5 a 0,5
      hist[Math.min(99, Math.max(0, Math.round((d + 0.5) * 99)))] += b;
    }
  }
  let best = 50;
  for (let i = 0; i < 100; i++) if (hist[i] > hist[best]) best = i;
  return Math.round((best / 99 - 0.5) * 100) / 100;
}

/** Espectro para el modelo, con la afinación corregida: { feats, frames, tuning }. */
export function chordInput(y) {
  const raw = cqtFeatures(y, 0), tuning = estimateTuning(raw);
  const feats = Math.abs(tuning) >= 0.02 ? cqtFeatures(y, tuning) : raw;
  return { feats, frames: feats.length / CHORD_BINS, tuning };
}

// ---------- Del modelo a acordes ----------
/**
 * Las salidas del modelo (seis Float32Array por filas: tríada 73, bajo 13, 7.ª 4, 9.ª 4, 11.ª 3,
 * 13.ª 3) a acordes del diccionario (cfg: el chords_lvc.json, con chords, heads y change_penalty):
 * [{ t, d, label }] (segundos y la etiqueta del original, «C:maj/3», «N» sin acorde).
 */
export function decodeChords(outs, frames, cfg) {
  const heads = cfg.heads, K = heads.length, dims = [73, 13, 4, 4, 3, 3];
  const pen = cfg.change_penalty ?? 30;
  const lp = new Float64Array(K);
  let dp = new Float64Array(K), next = new Float64Array(K);
  const pre = new Int16Array(frames * K);
  const obs = (t) => {
    for (let c = 0; c < K; c++) {
      const h = heads[c];
      let v = 0;
      for (let i = 0; i < 6; i++) if (h[i] >= 0) v += Math.log(outs[i][t * dims[i] + h[i]] + 1e-12);
      lp[c] = v;
    }
  };
  obs(0);
  for (let c = 0; c < K; c++) dp[c] = c === 0 ? lp[0] : -1e18;
  for (let t = 1; t < frames; t++) {
    obs(t);
    let best = 0;
    for (let c = 1; c < K; c++) if (dp[c] > dp[best]) best = c;
    const diff = dp[best] - pen;
    for (let c = 0; c < K; c++) {
      const stay = dp[c] > diff;
      next[c] = (stay ? dp[c] : diff) + lp[c];
      pre[t * K + c] = stay ? c : best;
    }
    [dp, next] = [next, dp];
  }
  let c = 0;
  for (let k = 1; k < K; k++) if (dp[k] > dp[c]) c = k;
  const ids = new Int16Array(frames);
  for (let t = frames - 1; t >= 0; t--) { ids[t] = c; c = pre[t * K + c]; }
  const out = [];
  for (let t = 0; t < frames; t++) {
    const label = cfg.chords[ids[t]];
    if (out.length && out.at(-1).label === label) continue;
    out.push({ t: t * FRAME_SECS, label });
  }
  return out.map((x, i) => ({ ...x, d: (i + 1 < out.length ? out[i + 1].t : frames * FRAME_SECS) - x.t }));
}

const ROOTS = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };
// La calidad del original → el sufijo de las hojas
const QUAL = { maj: '', min: 'm', 7: '7', min7: 'm7', maj7: 'maj7', dim: 'dim', dim7: 'dim7', hdim7: 'm7b5', aug: 'aug', sus2: 'sus2', sus4: 'sus4', 'sus4(b7)': '7sus4', 9: '9', maj9: 'maj9', min9: 'm9', 11: '11', 13: '13', maj6: '6', min6: 'm6' };
// El bajo de las inversiones (grado desde la raíz)
const DEG = { 2: 2, b3: 3, 3: 4, 4: 5, 5: 7, b7: 10, 7: 11 };
/**
 * «C:maj/3» → { root: 0, suffix: '', bass: 4 }; «N» (o lo que no se entienda) → null.
 */
export function chordOf(label) {
  const m = /^([A-G][#b]?):([^/]+)(?:\/(.+))?$/.exec(label || '');
  if (!m || !(m[1] in ROOTS)) return null;
  const root = ROOTS[m[1]], suffix = QUAL[m[2]] ?? m[2];
  const bass = m[3] && m[3] in DEG ? (root + DEG[m[3]]) % 12 : null;
  return { root, suffix, bass };
}
