/**
 * Letra con IA: Whisper (OpenAI, MIT) en ONNX, en el navegador. Aquí, lo que no depende del
 * motor: el espectrograma de entrada (log-mel, como el de Whisper), el tokenizador (solo para
 * leer lo que sale), las reglas de los tiempos al decodificar, el bucle que va de 30 en 30 s y
 * los tiempos de cada palabra (de la atención cruzada, con DTW, como `word_timestamps`).
 * El motor va en lyrics-worker.js; aquí se le pasa como funciones `encode` y `decode`.
 */
import { fft } from './chords-ai.js';

export const WH_SR = 16000;
const N_FFT = 400;
const HOP = 160;
export const WIN_SAMPLES = 30 * WH_SR; // ventana de 30 s
export const WIN_FRAMES = 3000;
const TIME_PREC = 0.02; // segundos por token de tiempo y por paso del codificador (1500 en 30 s)

// ---------- Espectrograma ----------

/** Banco de filtros mel (de Slaney, normalizado: como librosa.filters.mel). [nMels][1 + N_FFT/2] */
export function melFilters(nMels, sr = WH_SR, nFft = N_FFT) {
  const fSp = 200 / 3, minLogHz = 1000, minLogMel = minLogHz / fSp, logStep = Math.log(6.4) / 27;
  const toMel = (f) => (f < minLogHz ? f / fSp : minLogMel + Math.log(f / minLogHz) / logStep);
  const toHz = (m) => (m < minLogMel ? m * fSp : minLogHz * Math.exp(logStep * (m - minLogMel)));
  const nb = 1 + nFft / 2;
  const fft_f = Array.from({ length: nb }, (_, i) => (i * sr) / nFft);
  const m0 = toMel(0), m1 = toMel(sr / 2);
  const mel = Array.from({ length: nMels + 2 }, (_, i) => toHz(m0 + ((m1 - m0) * i) / (nMels + 1)));
  const out = [];
  for (let i = 0; i < nMels; i++) {
    const w = new Float32Array(nb);
    const enorm = 2 / (mel[i + 2] - mel[i]);
    for (let k = 0; k < nb; k++) {
      const lo = (fft_f[k] - mel[i]) / (mel[i + 1] - mel[i]);
      const hi = (mel[i + 2] - fft_f[k]) / (mel[i + 2] - mel[i + 1]);
      w[k] = Math.max(0, Math.min(lo, hi)) * enorm;
    }
    out.push(w);
  }
  return out;
}

// DFT de 400 puntos con la FFT de 1024 (Bluestein): lo que sale es la potencia de 0 a N/2.
const BS = (() => {
  const N = N_FFT, M = 1024;
  const wr = new Float64Array(N), wi = new Float64Array(N);
  for (let n = 0; n < N; n++) {
    const a = (-Math.PI * ((n * n) % (2 * N))) / N;
    wr[n] = Math.cos(a); wi[n] = Math.sin(a);
  }
  const br = new Float64Array(M), bi = new Float64Array(M);
  br[0] = wr[0]; bi[0] = -wi[0];
  for (let n = 1; n < N; n++) { br[n] = br[M - n] = wr[n]; bi[n] = bi[M - n] = -wi[n]; }
  fft(br, bi);
  const hann = new Float64Array(N);
  for (let n = 0; n < N; n++) hann[n] = 0.5 - 0.5 * Math.cos((2 * Math.PI * n) / N); // periódica
  return { N, M, wr, wi, br, bi, hann, re: new Float64Array(M), im: new Float64Array(M) };
})();

function power400(frame, out) {
  const { N, M, wr, wi, br, bi, hann, re, im } = BS;
  re.fill(0); im.fill(0);
  for (let n = 0; n < N; n++) { const x = frame[n] * hann[n]; re[n] = x * wr[n]; im[n] = x * wi[n]; }
  fft(re, im);
  for (let k = 0; k < M; k++) { // por la de B, y la inversa (conjugando)
    const r = re[k] * br[k] - im[k] * bi[k], i = re[k] * bi[k] + im[k] * br[k];
    re[k] = r; im[k] = -i;
  }
  fft(re, im);
  for (let k = 0; k <= N / 2; k++) {
    const r = re[k] / M, i = -im[k] / M;
    const xr = r * wr[k] - i * wi[k], xi = r * wi[k] + i * wr[k];
    out[k] = xr * xr + xi * xi;
  }
}

const melCache = new Map();
/**
 * Lo que entra a Whisper: 30 s de audio (a 16 kHz; lo que falte, silencio) → [nMels × 3000],
 * log10 de la potencia mel, con suelo a 8 (80 dB) bajo el máximo y llevado a (x + 4) / 4.
 */
export function logMel(x, nMels = 80) {
  if (!melCache.has(nMels)) melCache.set(nMels, melFilters(nMels));
  const fb = melCache.get(nMels);
  const L = WIN_SAMPLES, pad = N_FFT / 2;
  const y = new Float32Array(L + 2 * pad);
  y.set(x.subarray(0, Math.min(x.length, L)), pad);
  for (let i = 1; i <= pad; i++) { y[pad - i] = y[pad + i]; y[pad + L - 1 + i] = y[pad + L - 1 - i]; } // reflejo
  const out = new Float32Array(nMels * WIN_FRAMES);
  const pw = new Float64Array(N_FFT / 2 + 1);
  let max = -Infinity;
  for (let t = 0; t < WIN_FRAMES; t++) {
    power400(y.subarray(t * HOP, t * HOP + N_FFT), pw);
    for (let m = 0; m < nMels; m++) {
      const w = fb[m];
      let s = 0;
      for (let k = 0; k < pw.length; k++) s += w[k] * pw[k];
      const v = Math.log10(Math.max(s, 1e-10));
      out[m * WIN_FRAMES + t] = v;
      if (v > max) max = v;
    }
  }
  for (let i = 0; i < out.length; i++) out[i] = (Math.max(out[i], max - 8) + 4) / 4;
  return out;
}

// ---------- Tokenizador (solo para leer) ----------

// Los bytes, como los guarda el BPE de GPT-2 (cada byte, un carácter visible)
const BYTE_OF = (() => {
  const bs = [];
  for (let i = 33; i <= 126; i++) bs.push(i);
  for (let i = 161; i <= 172; i++) bs.push(i);
  for (let i = 174; i <= 255; i++) bs.push(i);
  const cs = bs.slice();
  let n = 0;
  for (let b = 0; b < 256; b++) if (!bs.includes(b)) { bs.push(b); cs.push(256 + n++); }
  const m = new Map();
  bs.forEach((b, i) => m.set(String.fromCharCode(cs[i]), b));
  return m;
})();

/** De tokenizer.json (de Hugging Face): ids → bytes, y los ids especiales. */
export class WhisperTokens {
  constructor(tok) {
    this.text = [];
    for (const [s, id] of Object.entries(tok.model.vocab)) this.text[id] = s;
    this.special = new Map();
    for (const a of tok.added_tokens || []) { this.text[a.id] = a.content; this.special.set(a.content, a.id); }
    const id = (s) => this.special.get(s);
    this.eot = id('<|endoftext|>');
    this.sot = id('<|startoftranscript|>');
    this.transcribe = id('<|transcribe|>');
    this.noTs = id('<|notimestamps|>');
    this.noSpeech = id('<|nospeech|>') ?? id('<|nocaptions|>');
    this.ts0 = this.noTs + 1; // <|0.00|>; los de tiempo van de 0,02 en 0,02 s hasta 30 s
    this.langs = [...this.special].filter(([s, i]) => /^<\|[a-z]{2,3}\|>$/.test(s) && i > this.sot && i < this.transcribe - 1);
  }
  lang(code) { return this.special.get(`<|${code}|>`); }
  isTs(id) { return id >= this.ts0; }
  /** Los bytes de un token de texto (los especiales, nada). */
  bytes(id) {
    if (id >= this.eot) return [];
    const s = this.text[id] || '';
    return [...s].map((c) => BYTE_OF.get(c) ?? 32);
  }
  decode(ids) { return new TextDecoder().decode(new Uint8Array(ids.flatMap((i) => this.bytes(i)))); }
}

// ---------- Decodificar ----------

const logSoftmax = (x) => {
  let m = -Infinity;
  for (let i = 0; i < x.length; i++) if (x[i] > m) m = x[i];
  let s = 0;
  for (let i = 0; i < x.length; i++) s += Math.exp(x[i] - m);
  const l = m + Math.log(s);
  const out = new Float32Array(x.length);
  for (let i = 0; i < x.length; i++) out[i] = x[i] - l;
  return out;
};

/**
 * Las reglas de Whisper para los tokens de tiempo (ApplyTimestampRules), sobre los logits del
 * paso: van por parejas (fin de un trozo, principio del siguiente), nunca hacia atrás, el primero
 * en el primer segundo y, si es más probable un tiempo que cualquier texto, toca tiempo.
 * `gen` son los tokens ya sacados (sin el principio fijo).
 */
export function timestampRules(logits, gen, T, { suppress = [], maxInitial = 50, nFrames = 1500 } = {}) {
  const NEG = -Infinity;
  const L = logits;
  for (const s of suppress) if (s < L.length) L[s] = NEG;
  L[T.noTs] = NEG;
  const last = gen.length ? gen[gen.length - 1] : -1, prev = gen.length > 1 ? gen[gen.length - 2] : -1;
  const lastTs = gen.length > 0 && T.isTs(last);
  const prevTs = gen.length < 2 || T.isTs(prev);
  if (lastTs) {
    if (prevTs) for (let i = T.ts0; i < L.length; i++) L[i] = NEG; // tras dos tiempos, texto
    else for (let i = 0; i < T.eot; i++) L[i] = NEG; // tras texto y un tiempo, otro tiempo o el final
  }
  const tss = gen.filter((g) => T.isTs(g));
  if (tss.length) {
    const lastT = tss[tss.length - 1];
    const min = lastTs && !prevTs ? lastT : lastT + 1;
    for (let i = T.ts0; i < Math.min(min, L.length); i++) L[i] = NEG;
  }
  if (!gen.length) {
    for (let i = 0; i < T.ts0; i++) L[i] = NEG; // empieza con un tiempo
    for (let i = T.ts0 + maxInitial + 1; i < L.length; i++) L[i] = NEG;
  }
  // No más allá de lo que dura el audio de esta ventana
  for (let i = T.ts0 + nFrames + 1; i < L.length; i++) L[i] = NEG;
  const lp = logSoftmax(L);
  let maxText = -Infinity, m = -Infinity, s = 0;
  for (let i = 0; i < T.ts0; i++) if (lp[i] > maxText) maxText = lp[i];
  for (let i = T.ts0; i < lp.length; i++) if (lp[i] > m) m = lp[i];
  if (m > -Infinity) {
    for (let i = T.ts0; i < lp.length; i++) s += Math.exp(lp[i] - m);
    if (m + Math.log(s) > maxText) for (let i = 0; i < T.ts0; i++) L[i] = NEG;
  }
  return L;
}

const argmax = (x) => {
  let b = 0;
  for (let i = 1; i < x.length; i++) if (x[i] > x[b]) b = i;
  return b;
};

// ---------- Tiempos por palabra ----------

/** Filtro de mediana (ancho impar) a lo largo de una fila, con reflejo en los bordes. */
export function median(row, w = 7) {
  const h = w >> 1, n = row.length, out = new Float32Array(n), buf = new Float32Array(w);
  for (let i = 0; i < n; i++) {
    for (let j = -h; j <= h; j++) {
      let k = i + j;
      if (k < 0) k = -k;
      if (k >= n) k = 2 * n - 2 - k;
      buf[j + h] = row[Math.max(0, Math.min(n - 1, k))];
    }
    buf.sort();
    out[i] = buf[h];
  }
  return out;
}

/** DTW (como el de Whisper) sobre un coste [N × M]: el camino, como [filas, columnas]. */
export function dtw(cost, N, M) {
  const C = new Float64Array((N + 1) * (M + 1)).fill(Infinity);
  const tr = new Int8Array((N + 1) * (M + 1)).fill(-1);
  C[0] = 0;
  for (let j = 1; j <= M; j++) {
    for (let i = 1; i <= N; i++) {
      const c0 = C[(i - 1) * (M + 1) + j - 1], c1 = C[(i - 1) * (M + 1) + j], c2 = C[i * (M + 1) + j - 1];
      let c, t;
      if (c0 < c1 && c0 < c2) { c = c0; t = 0; } else if (c1 < c0 && c1 < c2) { c = c1; t = 1; } else { c = c2; t = 2; }
      C[i * (M + 1) + j] = cost[(i - 1) * M + j - 1] + c;
      tr[i * (M + 1) + j] = t;
    }
  }
  for (let j = 0; j <= M; j++) tr[j] = 2;
  for (let i = 0; i <= N; i++) tr[i * (M + 1)] = 1;
  let i = N, j = M;
  const ri = [], rj = [];
  while (i > 0 || j > 0) {
    ri.push(i - 1); rj.push(j - 1);
    const t = tr[i * (M + 1) + j];
    if (t === 0) { i--; j--; } else if (t === 1) i--; else if (t === 2) j--; else break;
  }
  return [ri.reverse(), rj.reverse()];
}

/**
 * Cuándo empieza cada token, de la atención cruzada de las cabezas de alineado: `att[h]` es
 * [filas × 1500] (una fila por token metido), normalizada por columna, con mediana de 7, y el
 * camino de DTW; cada fila empieza donde el camino entra en ella. Devuelve un tiempo por fila
 * (más uno: el final), en segundos dentro de la ventana; `nFrames`, los pasos con audio.
 */
export function tokenStarts(att, rows, nFrames) {
  const H = att.length, M = Math.max(1, Math.min(1500, nFrames));
  const w = new Float32Array(rows * M);
  for (const a of att) {
    const z = new Float32Array(rows * M);
    for (let j = 0; j < M; j++) {
      let s = 0, s2 = 0;
      for (let i = 0; i < rows; i++) { const v = a[i * 1500 + j]; s += v; s2 += v * v; }
      const mu = s / rows, sd = Math.sqrt(Math.max(1e-12, s2 / rows - mu * mu));
      for (let i = 0; i < rows; i++) z[i * M + j] = (a[i * 1500 + j] - mu) / sd;
    }
    for (let i = 0; i < rows; i++) {
      const f = median(z.subarray(i * M, (i + 1) * M));
      for (let j = 0; j < M; j++) w[i * M + j] += f[j] / H;
    }
  }
  for (let k = 0; k < w.length; k++) w[k] = -w[k];
  const [ti, tj] = dtw(w, rows, M);
  const starts = new Float32Array(rows + 1).fill(-1);
  for (let k = 0; k < ti.length; k++) {
    if (k === 0 || ti[k] !== ti[k - 1]) starts[ti[k]] = tj[k] * TIME_PREC;
  }
  starts[rows] = (tj[tj.length - 1] + 1) * TIME_PREC;
  for (let r = 1; r < rows; r++) if (starts[r] < 0) starts[r] = starts[r - 1];
  return starts;
}

/**
 * Los tokens de texto, en palabras (una palabra empieza en el token que empieza por espacio):
 * [{ w, t, e }], con t y e de `starts` (de la fila de cada token y la siguiente).
 */
export function toWords(T, toks, starts) {
  const words = [];
  let cur = null;
  const close = () => {
    if (!cur) return;
    const w = new TextDecoder().decode(new Uint8Array(cur.b)).trim();
    if (w) words.push({ w, t: cur.t, e: cur.e });
    cur = null;
  };
  toks.forEach((id, k) => {
    const b = T.bytes(id);
    if (!b.length) return;
    const t = starts[k], e = starts[k + 1];
    const punct = b.length && /^[.,;:!?¡¿'"»)\]…-]+$/.test(new TextDecoder().decode(new Uint8Array(b)).trim()) && b[0] !== 32;
    if (!cur || (b[0] === 32 && !punct)) { close(); cur = { b: [], t, e }; }
    cur.b.push(...b);
    cur.e = e;
  });
  close();
  // Que no se pisen ni vayan hacia atrás
  for (let i = 1; i < words.length; i++) if (words[i].t < words[i - 1].e) words[i].t = Math.max(words[i - 1].t, Math.min(words[i].t, words[i - 1].e));
  return words;
}

// ---------- Todo: de 30 en 30 s ----------

/** Lo que dura hasta que algo suene (energía) en cada tramo de 0,5 s: para saltarse silencios. */
export function loudness(x, sr = WH_SR, step = 0.5) {
  const n = Math.round(sr * step), out = new Float32Array(Math.ceil(x.length / n));
  for (let i = 0; i < out.length; i++) {
    let s = 0;
    const a = i * n, b = Math.min(x.length, a + n);
    for (let k = a; k < b; k++) s += x[k] * x[k];
    out[i] = 10 * Math.log10(s / Math.max(1, b - a) + 1e-12);
  }
  return out;
}

/** Cuánto se repite un texto (como la compresión de Whisper): bucles de alucinación. */
export function repetitive(text) {
  const w = text.toLowerCase().split(/\s+/).filter(Boolean);
  if (w.length < 8) return false;
  const grams = new Map();
  for (let i = 0; i + 3 <= w.length; i++) { const g = w.slice(i, i + 3).join(' '); grams.set(g, (grams.get(g) || 0) + 1); }
  return grams.size / (w.length - 2) < 0.35;
}

/**
 * Transcribe `x` (mono, a 16 kHz) de 30 en 30 s. `m` es el modelo:
 *   m.T (WhisperTokens), m.nMels, m.heads ([capa, cabeza] de alineado), m.suppress,
 *   m.encode(feats) → estado del codificador,
 *   m.start(enc) → sesión de decodificación, con step(ids) → { logits (último), att } donde att
 *   es, por cabeza de alineado, [ids.length × 1500].
 * Opciones: lang ('es', 'en'…, o null: que lo detecte), onProgress(hecho, total), signal.
 * Devuelve { lang, segs: [{ t, e, text, words: [{ w, t, e }] }] } en segundos de `x`.
 */
export async function transcribe(x, m, { lang = null, onProgress, signal, quiet = -50 } = {}) {
  const T = m.T;
  const loud = loudness(x);
  const segs = [];
  let seek = 0, langId = lang ? T.lang(lang) : null;
  const total = x.length;
  while (seek < total - WH_SR / 2) {
    if (signal?.aborted) throw new DOMException('Cancelado', 'AbortError');
    // Saltarse el silencio (en la pista de voz hay mucho, y ahí Whisper se inventa cosas)
    let li = Math.floor(seek / (WH_SR / 2));
    while (li < loud.length && loud[li] < quiet) li++;
    if (li >= loud.length) break;
    seek = Math.max(seek, li * (WH_SR / 2) - WH_SR / 4);
    // Por dónde va (y, al ir saliendo, lo que va entendiendo: una ventana tarda en hacerse)
    onProgress?.(seek, total, { phase: 'enc' });
    const win = x.subarray(seek, Math.min(total, seek + WIN_SAMPLES));
    const nFrames = Math.floor(win.length / HOP / 2);
    const enc = await m.encode(logMel(win, m.nMels));
    const dec = await m.start(enc);
    // Primer paso: el idioma (si no se dijo) y si hay voz
    let r = await dec.step([T.sot]);
    if (langId == null) {
      let best = null;
      for (const [, id] of T.langs) if (best == null || r.logits[id] > r.logits[best]) best = id;
      langId = best;
    }
    const noSpeech = T.noSpeech != null ? Math.exp(logSoftmax(r.logits)[T.noSpeech]) : 0; // en el principio, como Whisper
    const prompt = [T.sot, langId, T.transcribe];
    const att = r.att.map((a) => [a.slice(0, 1500)]);
    r = await dec.step([langId, T.transcribe]);
    r.att.forEach((a, h) => att[h].push(a.slice(0, 1500), a.slice(1500, 3000)));
    const gen = [];
    let sumLp = 0;
    for (let n = 0; n < 224; n++) {
      const L = timestampRules(Float32Array.from(r.logits), gen, T, { suppress: m.suppress, nFrames });
      const id = argmax(L);
      sumLp += logSoftmax(r.logits)[id];
      if (id === T.eot) break;
      gen.push(id);
      if (onProgress && gen.length % 6 === 0) onProgress(seek, total, { phase: 'dec', text: T.decode(gen.filter((g) => !T.isTs(g))).trim() });
      r = await dec.step([id]);
      r.att.forEach((a, h) => att[h].push(a.slice(0, 1500)));
    }
    await dec.end?.();
    // Los trozos, entre parejas de tiempos
    const text = T.decode(gen);
    const avgLp = sumLp / Math.max(1, gen.length + 1);
    const silent = (noSpeech > 0.6 && avgLp < -1) || repetitive(text);
    const t0 = seek / WH_SR;
    let lastTs = null;
    if (!silent) {
      const rows = prompt.length + gen.length;
      const A = att.map((list) => { const a = new Float32Array(rows * 1500); list.slice(0, rows).forEach((r1, i) => a.set(r1, i * 1500)); return a; });
      const starts = tokenStarts(A, rows, nFrames);
      let seg = null;
      gen.forEach((id, k) => {
        if (T.isTs(id)) {
          const ts = (id - T.ts0) * TIME_PREC;
          if (seg && seg.toks.length) {
            seg.e = ts;
            segs.push(finish(seg));
            seg = null;
          } else seg = { t: ts, toks: [], rows: [] };
          lastTs = ts;
        } else {
          if (!seg) seg = { t: lastTs ?? 0, toks: [], rows: [] };
          seg.toks.push(id);
          seg.rows.push(prompt.length + k);
        }
      });
      if (seg?.toks.length) { seg.e = nFrames * 2 * TIME_PREC; segs.push(finish(seg)); lastTs = null; }
      function finish(s) {
        const st = s.rows.map((rw) => starts[rw]);
        st.push(starts[s.rows[s.rows.length - 1] + 1]);
        const words = toWords(T, s.toks, st).map((w) => ({ w: w.w, t: +(t0 + w.t).toFixed(2), e: +(t0 + w.e).toFixed(2) }));
        return { t: +(t0 + s.t).toFixed(2), e: +(t0 + s.e).toFixed(2), text: T.decode(s.toks).trim(), words };
      }
    }
    // La siguiente ventana: donde acabó el último trozo entero (o 30 s más allá)
    const last = gen.length > 1 && T.isTs(gen[gen.length - 1]) && T.isTs(gen[gen.length - 2]) ? gen[gen.length - 1] : null;
    const adv = !silent && last != null && last > T.ts0 ? Math.round((last - T.ts0) * TIME_PREC * WH_SR) : win.length;
    seek += Math.max(WH_SR, adv);
  }
  onProgress?.(total, total);
  const code = [...T.special].find(([, i]) => i === langId)?.[0].slice(2, -2) ?? null;
  return { lang: code, segs };
}

// ---------- El modelo, sobre onnxruntime ----------

/**
 * Whisper con dos sesiones de onnxruntime (las de onnx-community, «_timestamped»: el decodificador
 * da también la atención cruzada): `ort` (para los tensores), `enc` y `dec` (sesiones), `config`
 * y `gen` (config.json y generation_config.json) y `tok` (tokenizer.json, ya leído).
 */
export function whisperModel(ort, enc, dec, config, gen, tok) {
  const T = new WhisperTokens(tok);
  const layers = config.decoder_layers, heads = config.decoder_attention_heads, dh = config.d_model / heads;
  const align = gen.alignment_heads || [];
  const empty = () => new ort.Tensor('float32', new Float32Array(0), [1, heads, 0, dh]);
  return {
    T,
    nMels: config.num_mel_bins || 80,
    heads: align,
    suppress: gen.suppress_tokens || [],
    async encode(feats) {
      const o = await enc.run({ input_features: new ort.Tensor('float32', feats, [1, this.nMels, WIN_FRAMES]) });
      return o.last_hidden_state;
    },
    async start(hidden) {
      let past = null;
      return {
        async step(ids) {
          const feed = {
            input_ids: new ort.Tensor('int64', BigInt64Array.from(ids.map(BigInt)), [1, ids.length]),
            encoder_hidden_states: hidden,
            use_cache_branch: new ort.Tensor('bool', [past != null], [1]),
          };
          for (let l = 0; l < layers; l++) {
            for (const k of ['decoder.key', 'decoder.value', 'encoder.key', 'encoder.value']) {
              feed[`past_key_values.${l}.${k}`] = past ? past[`${l}.${k}`] : empty();
            }
          }
          const o = await dec.run(feed);
          const next = {};
          for (let l = 0; l < layers; l++) {
            next[`${l}.decoder.key`] = o[`present.${l}.decoder.key`];
            next[`${l}.decoder.value`] = o[`present.${l}.decoder.value`];
            next[`${l}.encoder.key`] = past ? past[`${l}.encoder.key`] : o[`present.${l}.encoder.key`];
            next[`${l}.encoder.value`] = past ? past[`${l}.encoder.value`] : o[`present.${l}.encoder.value`];
          }
          past = next;
          const V = o.logits.dims[2], n = ids.length;
          const logits = o.logits.data.subarray((n - 1) * V, n * V);
          const S = o['cross_attentions.0'].dims[3];
          const att = align.map(([l, h]) => {
            const a = o[`cross_attentions.${l}`].data, out = new Float32Array(n * 1500);
            for (let i = 0; i < n; i++) out.set(a.subarray((h * n + i) * S, (h * n + i) * S + Math.min(S, 1500)), i * 1500);
            return out;
          });
          return { logits, att };
        },
      };
    },
  };
}

// ---------- La letra en texto (para corregir) y la canción montada ----------

const clockText = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;

/** Trozos largos o con un hueco en medio, en líneas más cortas (como se escribe una letra). */
export function splitLines(segs, { maxWords = 10, gap = 1.2 } = {}) {
  const out = [];
  const push = (words) => {
    if (!words.length) return;
    out.push({ t: words[0].t, e: words.at(-1).e, text: words.map((w) => w.w).join(' '), words });
  };
  const cut = (words) => {
    // Por los huecos largos, siempre; por largo, por el hueco mayor de la mitad
    let i0 = 0;
    const parts = [];
    for (let i = 1; i < words.length; i++) if (words[i].t - words[i - 1].e >= gap) { parts.push(words.slice(i0, i)); i0 = i; }
    parts.push(words.slice(i0));
    for (const p of parts) {
      if (p.length <= maxWords) { push(p); continue; }
      let best = Math.floor(p.length / 2), bs = -Infinity;
      for (let i = Math.ceil(p.length / 3); i <= Math.floor((2 * p.length) / 3); i++) {
        const s = p[i].t - p[i - 1].e + (/[,.;:!?]$/.test(p[i - 1].w) ? 0.5 : 0) - 0.01 * Math.abs(i - p.length / 2);
        if (s > bs) { bs = s; best = i; }
      }
      cut(p.slice(0, best)); cut(p.slice(best));
    }
  };
  for (const s of segs) {
    if (s.words?.length) cut(s.words);
    else if (s.text) out.push({ t: s.t, e: s.e, text: s.text, words: [] });
  }
  return out;
}

/** Las líneas, como texto: «0:12.3  la frase». */
export function lyricsText(lines) {
  return lines.map((l) => `${clockText(l.t).padEnd(7)} ${l.text}`).join('\n');
}

/**
 * Lee ese texto: { lines, errors }. Lo que no cambió conserva el tiempo de cada palabra; lo
 * corregido los reparte por igual hasta la línea siguiente (o lo que durase la de antes).
 */
export function parseLyrics(text, orig = []) {
  const lines = [], errors = [];
  const rows = String(text || '').split('\n');
  const parsed = [];
  rows.forEach((row, i) => {
    const r = row.trim();
    if (!r || r.startsWith('#')) return;
    const m = /^(?:(\d+):)?(\d+(?:[.,]\d+)?)\s+(.+)$/.exec(r);
    if (!m) { errors.push(i + 1); return; }
    parsed.push({ t: Number(m[1] || 0) * 60 + Number(m[2].replace(',', '.')), text: m[3].trim() });
  });
  parsed.sort((a, b) => a.t - b.t);
  parsed.forEach((p, i) => {
    const same = orig.find((o) => Math.abs(o.t - p.t) < 0.06 && o.text === p.text);
    if (same) { lines.push(same); return; }
    const was = orig.find((o) => Math.abs(o.t - p.t) < 0.06);
    const next = parsed[i + 1]?.t ?? Infinity;
    const ws = p.text.split(/\s+/).filter(Boolean);
    const e = Math.min(next, was ? Math.max(was.e, p.t + 0.3) : p.t + 0.4 * ws.length);
    const d = (e - p.t) / Math.max(1, ws.length);
    lines.push({ t: p.t, e, text: p.text, words: ws.map((w, k) => ({ w, t: +(p.t + k * d).toFixed(2), e: +(p.t + (k + 1) * d).toFixed(2) })) });
  });
  return { lines, errors };
}

/**
 * La canción en ChordPro: cada línea de letra con sus acordes encima, en la palabra en que suenan
 * (dentro de la palabra si caen bien entrada en ella), y los acordes sin letra (intro, solos,
 * entre estrofas) en su propia línea. `ev`: [t, d, raíz, sufijo, bajo?]; `name(e)`: el nombre.
 * Entre líneas con un hueco grande, una en blanco. Si se pasa `times` (un array), se llena con el
 * minuto de cada línea del texto (null en las vacías).
 */
export function buildSong(lines, ev, name, { gap = 3.5, times = null, per = 4 } = {}) {
  const chords = [];
  for (const e of [...ev].sort((a, b) => a[0] - b[0])) {
    const n = name(e);
    if (chords.length && chords.at(-1).n === n) continue; // el mismo, sigue
    chords.push({ t: e[0], n });
  }
  const at = (t) => { let c = null; for (const x of chords) { if (x.t <= t + 0.05) c = x; else break; } return c; };
  const out = [], outT = [];
  const emit = (line, t) => { out.push(line); outT.push(t); };
  const blank = () => { if (out.length && out.at(-1) !== '') emit('', null); };
  // Acordes sin letra (intro, solo, final o una canción instrumental): de per en per por línea y,
  // cada cuatro líneas, una en blanco
  const rows = (list) => {
    for (let i = 0; i < list.length; i += per) {
      if (i && (i / per) % 4 === 0) blank();
      emit(list.slice(i, i + per).map((c) => `[${c.n}]`).join(' '), list[i].t);
    }
  };
  let ci = 0;
  const loose = (until) => {
    const list = [];
    while (ci < chords.length && chords[ci].t < until) list.push(chords[ci++]);
    return list;
  };
  lines.forEach((l, li) => {
    const words = l.words?.length ? l.words : [{ w: l.text, t: l.t, e: l.e }];
    const start = Math.min(l.t, words[0].t) - 0.25;
    // Lo que suena antes de que empiece la línea (sin letra)
    const before = loose(start);
    const prevEnd = li ? lines[li - 1].e : -Infinity;
    if (before.length) {
      blank();
      rows(before);
      blank();
    } else if (li && l.t - prevEnd >= gap) blank();
    // Los de la línea, en su palabra
    const end = li + 1 < lines.length ? Math.min(lines[li + 1].t, words.at(-1).e + 1.5) - 0.25 : words.at(-1).e + 1.5;
    const mine = loose(end);
    const marks = words.map(() => []); // por palabra: [{ pos, n, k }]
    if (!mine.length || mine[0].t > words[0].t + 0.15) {
      const held = at(start); // el que viene sonando de antes, al principio
      if (held) marks[0].push({ pos: 0, n: held.n, k: -1 });
    }
    mine.forEach((c, k) => {
      let wi = 0;
      for (let i = 0; i < words.length; i++) if (words[i].t <= c.t + 0.15) wi = i;
      const w = words[wi];
      let pos = 0;
      const frac = (c.t - w.t) / Math.max(0.05, w.e - w.t);
      if (frac > 0.35 && frac < 1 && w.w.length >= 4) pos = Math.max(1, Math.min(w.w.length - 1, Math.round(frac * w.w.length)));
      else if (frac >= 1 && wi + 1 < words.length) { marks[wi + 1].push({ pos: 0, n: c.n, k }); return; }
      marks[wi].push({ pos, n: c.n, k });
    });
    emit(words.map((w, i) => {
      let s = w.w;
      for (const m of [...marks[i]].sort((a, b) => b.pos - a.pos || b.k - a.k)) s = `${s.slice(0, m.pos)}[${m.n}]${s.slice(m.pos)}`;
      return s;
    }).join(' '), l.t);
  });
  const rest = loose(Infinity);
  if (rest.length) { blank(); rows(rest); }
  while (out.length && out.at(-1) === '') { out.pop(); outT.pop(); }
  if (times) times.push(...outT);
  return `${out.join('\n')}\n`;
}
