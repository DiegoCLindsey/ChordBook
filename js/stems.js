/**
 * Pistas separadas con IA: un modelo HTDemucs de 6 pistas (batería, bajo, otros, voz, guitarra y
 * piano) en ONNX, que el navegador se descarga una vez (de Hugging Face, con el motor de
 * onnxruntime-web de jsDelivr) y guarda hasta que se borre.
 *
 * Aquí, lo que no depende de la ventana: remuestrear, trocear con solapes y juntar (como el
 * modelo original), la cinta de lo escuchado por tiempo de canción, el formato en que se guardan
 * las pistas (Opus) y la descarga. La separación va en stems-worker.js; la reproducción, en
 * stem-player.js.
 */

export const ORT_V = '1.31.1';
export const ORT_CDN = `https://cdn.jsdelivr.net/npm/onnxruntime-web@${ORT_V}/dist/`;

/**
 * Una tarjeta gráfica (WebGPU): la potente ('high-performance', la dedicada si hay dos) o la de
 * poco consumo ('low-power', la integrada). Si no la hay de ese tipo, la que haya; null si ninguna.
 */
export async function gpuAdapter(pref = 'high-performance') {
  const g = globalThis.navigator?.gpu;
  if (!g) return null;
  try { return (await g.requestAdapter({ powerPreference: pref })) || (await g.requestAdapter()); } catch { return null; }
}
const gpuId = (a) => { const i = a?.info || {}; return [i.vendor, i.architecture, i.device, i.description].join('|'); };
/**
 * Las tarjetas gráficas distintas que deja usar el navegador, la potente primero:
 * [{ pref, name }] (pref: lo que hay que pedir para usar esa). Con dos, se puede trabajar en las dos a la vez.
 */
export async function gpuList() {
  const out = [];
  for (const pref of ['high-performance', 'low-power']) {
    const a = await gpuAdapter(pref);
    if (!a || out.some((x) => x.id === gpuId(a))) continue;
    out.push({ pref, id: gpuId(a), name: gpuName(a), f16: a.features.has('shader-f16') });
  }
  return out;
}
/** Nombre corto de la tarjeta para enseñarlo («NVIDIA», «Intel»…), o ''. */
export function gpuName(a) {
  const v = String(a?.info?.vendor || '').toLowerCase();
  const known = { nvidia: 'NVIDIA', intel: 'Intel', amd: 'AMD', ati: 'AMD', apple: 'Apple', qualcomm: 'Qualcomm', arm: 'ARM', google: 'Google' };
  return known[v] || (v ? v[0].toUpperCase() + v.slice(1) : '');
}
export const MODEL_URL = 'https://huggingface.co/StemSplitio/htdemucs-6s-onnx/resolve/main/htdemucs_6s_fp16weights.onnx';
/** Lo que se descarga (con su tamaño, para la barra de progreso si el servidor no lo dice). */
export const FILES = [
  { url: `${ORT_CDN}ort.wasm.bundle.min.mjs`, bytes: 77024 },
  { url: `${ORT_CDN}ort-wasm-simd-threaded.wasm`, bytes: 14848852 },
  { url: MODEL_URL, bytes: 136428532 },
];
export const MODEL_BYTES = FILES.reduce((a, f) => a + f.bytes, 0);
// Acordes con IA (ver chords-ai.js): el motor (el mismo) y el modelo de Music X Lab (MIT), en la
// conversión de Prisjam, fijada a una versión y comprobada (SHA-256).
const PRISJAM = 'https://huggingface.co/d0d0d9/prisjam-models/resolve/14b8f423144594e62d1a6c422321a8775f1b3db1/';
export const CHORD_FILES = [
  FILES[0], FILES[1],
  { url: `${PRISJAM}chords_lvc.onnx`, bytes: 9449912, sha: '71f178e0e51aca5dd0771a4f3be31db7ccea81b8916b572b5e906b7540184112' },
  { url: `${PRISJAM}chords_lvc.json`, bytes: 9659, sha: '61a0df0bf7c6716e70049eb6af87284c036d2e96b7d867efbe542dfcf7672052' },
];
// Letra con IA (ver lyrics-ai.js): Whisper large-v3-turbo de OpenAI (MIT), en la conversión a ONNX de
// onnx-community (cuantizada a 4 bits, con la atención cruzada para los tiempos de cada palabra), fijada.
const WHISPER = 'https://huggingface.co/onnx-community/whisper-large-v3-turbo_timestamped/resolve/b3f77bf9a8c4d5ea3415827033d1ffea7955fd9a/';
export const LYRICS_FILES = [
  FILES[0], FILES[1],
  { url: `${WHISPER}onnx/encoder_model_q4.onnx`, bytes: 425003939, sha: '41ad35ee01012d68837d142d74de34d3bb32dc040a61817de470011219b1b1eb' },
  { url: `${WHISPER}onnx/decoder_model_merged_q4.onnx`, bytes: 334207912, sha: '6bf129462f6bc8722726291e3fdbd8bc07000f66336b4ef1387d5d8d636f4186' },
  { url: `${WHISPER}config.json`, bytes: 1330, sha: '32c02d1dfb9a93ff236cdcf0f741f8f3a4cedb437c407a361a022451ac009131' },
  { url: `${WHISPER}generation_config.json`, bytes: 3797, sha: '8568ddf83476167b4607014956b87142763fa6923e71259a606734beb39bdfc8' },
  { url: `${WHISPER}tokenizer.json`, bytes: 2480645, sha: 'b3c8202bbf06d8ee4232c5984baa563784ac4737e2e7fdc42fa180200d3cfcdb' },
];
// Voz principal y coros (ver karaoke.js): el Mel-Band RoFormer «karaoke» de aufr33 y viperx, en la
// conversión para WebGPU de Project42 (MIT), fijada y comprobada. Va con la tarjeta gráfica: el motor
// de onnxruntime-web con WebGPU y el modelo a media precisión (fp16) o, si la tarjeta no la tiene, entero.
const KARA = 'https://huggingface.co/Project42/mel-band-roformer-karaoke-webgpu/resolve/e369d3adb9ee3118159ea7a2842f1d2d9cdc817d/';
export const ORT_GPU = [
  { url: `${ORT_CDN}ort.webgpu.bundle.min.mjs`, bytes: 122491 },
  { url: `${ORT_CDN}ort-wasm-simd-threaded.asyncify.wasm`, bytes: 28747738 },
];
export const KARAOKE_FILES = {
  f16: [...ORT_GPU, { url: `${KARA}model_fp16.onnx`, bytes: 460432035, sha: 'a733bd2319e736d0f11483bcb655997c889e3c41536b01c2409df31fe4b71b3e' }],
  f32: [...ORT_GPU, { url: `${KARA}model.onnx`, bytes: 918421248, sha: '2eb37df9f1c9747c13243a0aa37d3141ba620c5818e2c536d4b55836c86bd530' }],
};
export const MODELS_CACHE = 'chordbook.models'; // sin guion: el service worker borra las cachés chordbook-*
export const STEMS_CACHE = 'chordbook.stems';

export const MODEL_SR = 44100;
export const SEG = 343980; // muestras por trozo (7,8 s): lo que espera el modelo
/** Las pistas, en el orden en que salen del modelo. */
export const STEMS = [
  { id: 'drums', name: 'Batería', emoji: '🥁' },
  { id: 'bass', name: 'Bajo', emoji: '🎵' },
  { id: 'other', name: 'Otros', emoji: '🎼' },
  { id: 'vocals', name: 'Voz', emoji: '🎤' },
  { id: 'guitar', name: 'Guitarra', emoji: '🎸' },
  { id: 'piano', name: 'Piano', emoji: '🎹' },
];
export const OUT_SR = 48000; // las pistas se guardan y suenan a 48 kHz (lo de Opus)
export const PACKET = 960; // 20 ms de Opus a 48 kHz

// ---------- Remuestrear ----------
const sinc = (x) => (x === 0 ? 1 : Math.sin(Math.PI * x) / (Math.PI * x));

/**
 * Remuestreo por trozos (Lanczos): lo que entra a `from` Hz sale a `to` Hz, sin cortes entre
 * trozos. push() devuelve lo que ya se puede dar; flush(), el resto (tantas muestras como
 * corresponden a todo lo que entró).
 */
export class Resampler {
  constructor(from, to, channels = 2, A = 8) {
    this.r = from / to; // muestras de entrada por cada una de salida
    this.C = channels;
    const fc = Math.min(1, to / from) * 0.92; // se corta algo antes del Nyquist (de la salida al bajar): lo de más arriba no vuelve como otra nota
    this.half = Math.ceil(A / fc);
    this.T = 2 * this.half;
    this.P = 512;
    this.k = new Float32Array((this.P + 1) * this.T);
    for (let p = 0; p <= this.P; p++) {
      const f = p / this.P;
      let s = 0;
      for (let t = 0; t < this.T; t++) {
        const d = (t - this.half + 1 - f) * fc;
        const w = Math.abs(d) < A ? sinc(d) * sinc(d / A) : 0;
        this.k[p * this.T + t] = w;
        s += w;
      }
      for (let t = 0; t < this.T; t++) this.k[p * this.T + t] /= s;
    }
    // Lo que queda de entrada, desde la muestra b0 (con ceros delante para la primera salida)
    this.b0 = -this.half;
    this.buf = Array.from({ length: channels }, () => new Float32Array(this.half));
    this.q = 0; // salidas dadas
    this.inTotal = 0;
  }

  push(ins) {
    const n = ins[0].length;
    this.inTotal += n;
    this.buf = this.buf.map((b, c) => { const x = new Float32Array(b.length + n); x.set(b); x.set(ins[c], b.length); return x; });
    return this.run(false);
  }

  flush() {
    const z = new Float32Array(this.T + 2);
    this.buf = this.buf.map((b) => { const x = new Float32Array(b.length + z.length); x.set(b); return x; });
    return this.run(true);
  }

  run(final) {
    const end = this.b0 + this.buf[0].length;
    let m = 0;
    if (final) m = Math.max(0, Math.round(this.inTotal / this.r) - this.q);
    else while (Math.floor((this.q + m) * this.r) + this.half < end) m++;
    const out = Array.from({ length: this.C }, () => new Float32Array(m));
    const { T, P, k, half } = this;
    for (let j = 0; j < m; j++) {
      const x = (this.q + j) * this.r, n = Math.floor(x);
      const p = Math.round((x - n) * P) * T, i0 = n - half + 1 - this.b0;
      for (let c = 0; c < this.C; c++) {
        const b = this.buf[c];
        let s = 0;
        for (let t = 0; t < T; t++) s += b[i0 + t] * k[p + t];
        out[c][j] = s;
      }
    }
    this.q += m;
    // Fuera lo que ya no hace falta
    const keepFrom = Math.floor(this.q * this.r) - half + 1;
    const drop = Math.max(0, Math.min(this.buf[0].length, keepFrom - this.b0));
    if (drop) { this.buf = this.buf.map((b) => b.slice(drop)); this.b0 += drop; }
    return out;
  }
}

/** Todo de una vez. */
export function resample(chans, from, to) {
  if (from === to) return chans.map((c) => Float32Array.from(c));
  const r = new Resampler(from, to, chans.length);
  const a = r.push(chans), b = r.flush();
  return a.map((x, c) => { const y = new Float32Array(x.length + b[c].length); y.set(x); y.set(b[c], x.length); return y; });
}

// ---------- Trozos con solape ----------
/** Dónde empieza cada trozo de N muestras (un cuarto de solape), para n muestras. */
/**
 * La reconstrucción del audio (iSTFT) del modelo hace las cuentas en float64, que el motor con la
 * tarjeta gráfica no tiene: sus constantes (342) se pasan a float32 (da lo mismo: 147 dB). Se
 * reescriben en el sitio sin cambiar el tamaño de nada: lo que sobra va en un campo que el lector
 * de ONNX no conoce y salta. Devuelve cuántas ha cambiado.
 */
export function onnxF64toF32(buf) {
  const b = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  const dv = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const varint = (p) => { let v = 0, m = 1, c; do { c = b[p++]; v += (c & 127) * m; m *= 128; } while (c & 128); return [v, p]; };
  const putVarint = (p, v) => { do { let c = v % 128; v = Math.floor(v / 128); if (v) c |= 128; b[p++] = c; } while (v); return p; };
  const vlen = (v) => { let n = 1; while (v >= 128) { v = Math.floor(v / 128); n++; } return n; };
  // Los campos de un mensaje [a, z): { f, w, s (dato), e (fin), h (inicio de la etiqueta) }
  function* fields(a, z) {
    for (let p = a; p < z;) {
      const h = p; let t; [t, p] = varint(p);
      const f = Math.floor(t / 8), w = t & 7;
      if (w === 0) { const s = p; [, p] = varint(p); yield { f, w, s, e: p, h }; }
      else if (w === 1) { yield { f, w, s: p, e: p + 8, h }; p += 8; }
      else if (w === 5) { yield { f, w, s: p, e: p + 4, h }; p += 4; }
      else if (w === 2) { let n; [n, p] = varint(p); yield { f, w, s: p, e: p + n, h }; p += n; }
      else throw new Error('ONNX: formato inesperado');
    }
  }
  let count = 0;
  function tensor(a, z) {
    let type = 0, raw = null;
    const keep = [];
    for (const x of fields(a, z)) {
      if (x.f === 2 && x.w === 0) type = varint(x.s)[0];
      else if (x.f === 9 && x.w === 2) raw = x;
      else keep.push(x);
    }
    if (type !== 11 || !raw || (raw.e - raw.s) % 8) return;
    const n = (raw.e - raw.s) / 8, vals = new Float32Array(n);
    for (let i = 0; i < n; i++) vals[i] = dv.getFloat64(raw.s + i * 8, true);
    const rest = keep.map((x) => b.slice(x.h, x.e)); // dims, nombre…: tal cual
    let p = a;
    for (const r of rest) { b.set(r, p); p += r.length; }
    b[p++] = 2 << 3; b[p++] = 1; // data_type = FLOAT
    b[p++] = (9 << 3) | 2; p = putVarint(p, n * 4);
    new Uint8Array(vals.buffer).forEach((v) => { b[p++] = v; });
    // Relleno: un campo desconocido (15) que ocupa justo lo que queda
    const P = z - p;
    if (P === 1) throw new Error('ONNX: no cabe el relleno');
    if (P > 0) {
      let L = P - 2; while (1 + vlen(L) + L > P) L--;
      if (1 + vlen(L) + L !== P) throw new Error('ONNX: no cabe el relleno');
      b[p++] = (15 << 3) | 2; p = putVarint(p, L); b.fill(0, p, p + L);
    }
    count++;
  }
  for (const g of fields(0, b.length)) {
    if (g.f !== 7 || g.w !== 2) continue; // el grafo
    for (const node of fields(g.s, g.e)) {
      if (node.f !== 1 || node.w !== 2) continue;
      for (const at of fields(node.s, node.e)) {
        if (at.f !== 5 || at.w !== 2) continue;
        for (const t of fields(at.s, at.e)) if (t.f === 5 && t.w === 2) tensor(t.s, t.e);
      }
    }
  }
  return count;
}

export function chunkStarts(n, N = SEG) {
  const stride = N - Math.floor(N / 4), out = [];
  for (let s = 0; s < Math.max(1, n); s += stride) out.push(s);
  return out;
}

/**
 * Junta lo que sale de cada trozo con fundidos en los solapes (como el modelo original). Cada
 * add(i, planos) devuelve el tramo que ya no va a cambiar: [i·paso, (i+1)·paso), o hasta el final.
 */
export class OverlapAdd {
  constructor(total, N, planes) {
    this.total = total;
    this.N = N;
    this.ov = Math.floor(N / 4);
    this.S = N - this.ov;
    this.w = new Float32Array(N).fill(1);
    for (let i = 0; i < this.ov; i++) this.w[i] = this.w[N - 1 - i] = (i + 1) / (this.ov + 1);
    this.acc = Array.from({ length: planes }, () => new Float32Array(N));
    this.wsum = new Float32Array(N);
  }

  add(i, planes) {
    const { N, S, w, total } = this, start = i * S;
    const len = Math.min(N, total - start);
    for (let j = 0; j < len; j++) this.wsum[j] += w[j];
    planes.forEach((p, c) => { const a = this.acc[c]; for (let j = 0; j < len; j++) a[j] += p[j] * w[j]; });
    const n = Math.min(S, total - start);
    const out = this.acc.map((a) => { const o = new Float32Array(n); for (let j = 0; j < n; j++) o[j] = a[j] / Math.max(this.wsum[j], 1e-8); return o; });
    // Lo que queda del solape, al principio
    for (const a of [...this.acc, this.wsum]) { a.copyWithin(0, S); a.fill(0, N - S); }
    return { start, planes: out };
  }
}

// ---------- La cinta: lo escuchado, por tiempo de canción ----------
const GRAIN = 0.02; // se apunta qué hay de 20 en 20 ms

/**
 * Lo que se ha oído de una canción, en su sitio (muestra = segundo de la canción × sr), a 16 bits
 * (la mitad de memoria). Va por segundos, que se crean al escribir.
 */
export class Tape {
  constructor(sr) {
    this.sr = sr;
    this.G = Math.round(sr * GRAIN);
    this.per = Math.round(1 / GRAIN); // granos por segundo
    this.slots = new Map(); // segundo → { L, R, got }
  }

  slot(s, make) {
    let x = this.slots.get(s);
    if (!x && make) this.slots.set(s, (x = { L: new Int16Array(this.sr), R: new Int16Array(this.sr), got: new Uint16Array(this.per) }));
    return x;
  }

  write(pos, L, R) {
    const { sr, G } = this;
    for (let i = 0; i < L.length;) {
      const p = pos + i;
      if (p < 0) { i += Math.min(L.length - i, -p); continue; }
      const s = Math.floor(p / sr), o = p - s * sr, n = Math.min(L.length - i, sr - o), x = this.slot(s, true);
      for (let j = 0; j < n; j++) {
        x.L[o + j] = Math.max(-32767, Math.min(32767, Math.round(L[i + j] * 32767)));
        x.R[o + j] = Math.max(-32767, Math.min(32767, Math.round(R[i + j] * 32767)));
      }
      for (let g = Math.floor(o / G); g * G < o + n; g++) x.got[g] = Math.min(G, x.got[g] + Math.min(o + n, (g + 1) * G) - Math.max(o, g * G));
      i += n;
    }
  }

  /** Si el grano (de 20 ms) que empieza en esa muestra está entero. */
  has(g) {
    const s = Math.floor((g * this.G) / this.sr), x = this.slots.get(s);
    return !!x && x.got[g - s * this.per] >= this.G * 0.9;
  }

  read(a, b) {
    const L = new Float32Array(b - a), R = new Float32Array(b - a), { sr } = this;
    for (let p = a; p < b;) {
      const s = Math.floor(p / sr), o = p - s * sr, n = Math.min(b - p, sr - o), x = this.slots.get(s);
      if (x) for (let j = 0; j < n; j++) { L[p - a + j] = x.L[o + j] / 32767; R[p - a + j] = x.R[o + j] / 32767; }
      p += n;
    }
    return [L, R];
  }

  /** Tramos seguidos de lo escuchado ([desde, hasta) en segundos), de al menos min segundos. */
  runs(min = 0) {
    const ks = [...this.slots.keys()].sort((a, b) => a - b), out = [];
    let a = null, last = null;
    for (const s of ks) for (let g = s * this.per; g < (s + 1) * this.per; g++) {
      if (this.has(g)) { if (a === null || g !== last + 1) { if (a !== null) out.push([a, last + 1]); a = g; } last = g; }
    }
    if (a !== null) out.push([a, last + 1]);
    return out.map(([x, y]) => [x * GRAIN, y * GRAIN]).filter(([x, y]) => y - x >= min);
  }

  secs() { return this.runs().reduce((t, [a, b]) => t + b - a, 0); }

  /**
   * Cuánto mover (en muestras, hasta ±max) lo que llega para que encaje con lo ya grabado
   * alrededor de pos, o 0 si no hay con qué comparar o no se parece. Al volver a escuchar un trozo,
   * la posición de la canción puede venir unas décimas movida: así no se duplica ni se salta nada.
   */
  align(pos, L, R, max) {
    const D = 8, n = Math.floor(L.length / D), m = Math.ceil(max / D);
    if (n < 400) return 0;
    const a = pos - m * D, [eL, eR] = this.read(Math.max(0, a), pos + L.length + m * D);
    const pad = Math.max(0, -a);
    const got = (i) => { const p = a + i * D; return p >= 0 && this.has(Math.floor(p / this.G)); };
    const ex = new Float32Array(n + 2 * m), ok = new Uint8Array(n + 2 * m);
    for (let i = 0; i < ex.length; i++) {
      const j = i * D - pad;
      if (j >= 0 && j + D <= eL.length) { let s = 0; for (let k = 0; k < D; k++) s += eL[j + k] + eR[j + k]; ex[i] = s; ok[i] = got(i) ? 1 : 0; }
    }
    const nw = new Float32Array(n);
    for (let i = 0; i < n; i++) { let s = 0; for (let k = 0; k < D; k++) s += L[i * D + k] + R[i * D + k]; nw[i] = s; }
    let best = 0, bestLag = 0;
    for (let l = 0; l <= 2 * m; l++) {
      let sxy = 0, sxx = 0, syy = 0, c = 0;
      for (let i = 0; i < n; i++) { if (!ok[l + i]) continue; const x = nw[i], y = ex[l + i]; sxy += x * y; sxx += x * x; syy += y * y; c++; }
      if (c < n * 0.8 || !sxx || !syy) continue;
      const r = sxy / Math.sqrt(sxx * syy);
      if (r > best) { best = r; bestLag = l - m; }
    }
    if (best < 0.6) return 0;
    // Afinar a la muestra, alrededor
    let fine = bestLag * D, fb = -Infinity;
    const [fL] = this.read(Math.max(0, pos + bestLag * D - D), pos + bestLag * D + D + L.length);
    const off0 = pos + bestLag * D - D < 0 ? -(pos + bestLag * D - D) : 0;
    for (let d = -D; d <= D; d++) {
      let s = 0;
      for (let i = 0; i < L.length; i += 2) { const j = i + d + D - off0; if (j >= 0 && j < fL.length) s += L[i] * fL[j]; }
      if (s > fb) { fb = s; fine = bestLag * D + d; }
    }
    return fine;
  }
}

// ---------- Lo guardado ----------
// 'CBST', largo de la cabecera (u32), la cabecera en JSON y los paquetes de Opus seguidos.
// Cabecera: { v, sr, desc (bytes de la configuración de Opus), segs: [{ t0, n, pk: [[tamaños] × 6] }],
//   subs?: { vocals: { segs: [{ t0, n, pk: [[tamaños] × 2] }] } },
//   has?: [índices de PARTS guardados], rest?: { desc?, segs: [{ t0, n, pk: [[tamaños]] }] } }
// Las sub-pistas (la voz, en principal y coros: ver SUBS) van detrás de todo lo demás: lo de antes, que
// no las conoce, lee las 6 pistas igual. has: en este dispositivo solo se guardan esas partes (Ajustes →
// Archivos; las demás, sin paquetes); rest: «el resto», todo menos la voz en una pista (detrás de todo).

/** Las sub-pistas de una capa: la voz, en voz principal y coros (karaoke.js). */
export const SUBS = { vocals: [{ id: 'lead', name: 'Voz principal', emoji: '🎤' }, { id: 'back', name: 'Coros', emoji: '🎶' }] };
/** Todas las partes que suenan (las 6 capas y, detrás, las sub-pistas), en el orden de los volúmenes. */
export const PARTS = [...STEMS.map((s, i) => ({ ...s, i })), ...SUBS.vocals.map((s, j) => ({ ...s, id: `vocals.${s.id}`, parent: 3, i: STEMS.length + j }))];
/** «El resto»: todo menos la voz, en una pista (para guardar solo dos: ver stems-keep.js). */
export const REST = { id: 'rest', name: 'Resto', emoji: '🎚️', i: PARTS.length, mix: true };
PARTS.push(REST);

/**
 * Las partes que se ven y suenan de unas pistas: las capas que hay (con la voz separada en principal
 * y coros, esas en vez de la voz) y, si lo hay, el resto.
 */
export function visibleParts(st) {
  const has = st?.has ? new Set(st.has) : null, ok = (i) => !has || has.has(i);
  const out = [];
  for (const x of PARTS) {
    if (x.parent != null || x.mix) continue;
    if (x.id === 'vocals' && st?.subs?.vocals) out.push(...PARTS.filter((p) => p.parent === x.i && ok(p.i)));
    else if (ok(x.i)) out.push(x);
  }
  if (st?.rest) out.push(REST);
  return out;
}

const pkSizes = (segs) => segs.map((s) => ({ t0: s.t0, n: s.n, pk: s.stems.map((ps) => ps.map((p) => p.length)) }));
const allPk = (segs) => segs.flatMap((s) => s.stems.flat());

/** De { sr, desc, segs: [{ t0, n, stems: [[Uint8Array] × 6] }], subs? } a bytes. */
export function packStems(st) {
  const head = { v: 1, sr: st.sr, desc: [...(st.desc || [])], segs: pkSizes(st.segs) };
  const sub = st.subs?.vocals?.segs?.length ? st.subs.vocals.segs : null;
  if (sub) head.subs = { vocals: { segs: pkSizes(sub) } };
  if (st.has) head.has = [...st.has];
  const rest = st.rest?.segs?.length ? st.rest : null;
  if (rest) head.rest = { segs: pkSizes(rest.segs), ...(rest.desc ? { desc: [...rest.desc] } : {}) };
  const hb = new TextEncoder().encode(JSON.stringify(head));
  const pks = [...allPk(st.segs), ...(sub ? allPk(sub) : []), ...(rest ? allPk(rest.segs) : [])];
  const out = new Uint8Array(8 + hb.length + pks.reduce((a, p) => a + p.length, 0)), dv = new DataView(out.buffer);
  out.set([67, 66, 83, 84]);
  dv.setUint32(4, hb.length, true);
  out.set(hb, 8);
  let o = 8 + hb.length;
  for (const p of pks) { out.set(p, o); o += p.length; }
  return out;
}

export function unpackStems(bytes) {
  const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (b.length < 8 || String.fromCharCode(b[0], b[1], b[2], b[3]) !== 'CBST') return null;
  const hl = new DataView(b.buffer, b.byteOffset).getUint32(4, true);
  let head;
  try { head = JSON.parse(new TextDecoder().decode(b.subarray(8, 8 + hl))); } catch { return null; }
  if (head?.v !== 1 || !Array.isArray(head.segs)) return null;
  let o = 8 + hl;
  const read = (list) => list.map((s) => ({ t0: s.t0, n: s.n, stems: s.pk.map((sizes) => sizes.map((len) => { const p = b.subarray(o, o + len); o += len; return p; })) }));
  const segs = read(head.segs);
  const st = { sr: head.sr, desc: new Uint8Array(head.desc), segs, bytes: b.length };
  if (Array.isArray(head.subs?.vocals?.segs)) st.subs = { vocals: { segs: read(head.subs.vocals.segs) } };
  if (Array.isArray(head.has)) st.has = head.has.filter(Number.isInteger);
  if (Array.isArray(head.rest?.segs)) st.rest = { segs: read(head.rest.segs), ...(Array.isArray(head.rest.desc) ? { desc: new Uint8Array(head.rest.desc) } : {}) };
  return st;
}

/** Las pistas con un tramo más (en orden; los tramos no se pisan: se separa lo que falta). */
export function addSeg(st, seg, sr = OUT_SR, desc) {
  const segs = [...(st?.segs || []), seg].sort((a, b) => a.t0 - b.t0);
  return { sr, desc: st?.desc?.length ? st.desc : desc, segs };
}

/** Los segundos ya separados, como tramos [desde, hasta). */
export const sepRuns = (st) => (st?.segs || []).map((s) => [s.t0, s.t0 + s.n / (st.sr || OUT_SR)]);

/** Lo que falta por separar de lo escuchado (tramos de al menos min segundos). */
export function missing(heard, done, min = 2) {
  const out = [];
  for (const [a, b] of heard) {
    let cur = [[a, b]];
    for (const [x, y] of done) cur = cur.flatMap(([p, q]) => (y <= p || x >= q ? [[p, q]] : [[p, Math.max(p, x)], [Math.min(q, y), q]].filter(([u, v]) => v - u > 1e-6)));
    out.push(...cur);
  }
  return out.filter(([p, q]) => q - p >= min);
}

// ---------- El modelo en el navegador ----------
const cachesOk = () => typeof caches !== 'undefined';

/** Si ya está todo lo del modelo guardado. */
export async function modelReady(files = FILES) {
  if (!cachesOk() || !(await caches.has(MODELS_CACHE))) return false;
  const c = await caches.open(MODELS_CACHE);
  for (const f of files) if (!(await c.match(f.url))) return false;
  return true;
}

const hex = (b) => [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, '0')).join('');
/** Descarga lo que falte (con progreso: bytes, de total) y lo guarda. */
export async function downloadModel(onProgress, signal, files = FILES) {
  const c = await caches.open(MODELS_CACHE);
  const total = files.reduce((a, f) => a + f.bytes, 0);
  let done = 0;
  for (const f of files) {
    const have = await c.match(f.url);
    if (have) { done += f.bytes; onProgress?.(done, total); continue; }
    const r = await fetch(f.url, { signal, mode: 'cors', credentials: 'omit' });
    if (!r.ok || !r.body) throw new Error(`HTTP ${r.status}`);
    const parts = [], rd = r.body.getReader();
    let got = 0;
    for (;;) {
      const { done: end, value } = await rd.read();
      if (end) break;
      parts.push(value);
      got += value.length;
      onProgress?.(done + Math.min(got, f.bytes), total);
    }
    const blob = new Blob(parts);
    if (f.sha && hex(await crypto.subtle.digest('SHA-256', await blob.arrayBuffer())) !== f.sha) throw new Error('el archivo ha llegado distinto del esperado');
    try {
      await c.put(f.url, new Response(blob, { headers: { 'Content-Type': f.url.endsWith('.mjs') ? 'text/javascript' : 'application/octet-stream', 'Content-Length': String(blob.size) } }));
    } catch {
      // Sin sitio (o una ventana privada, que guarda poco)
      throw new Error(`no hay sitio en este navegador para guardarlo (hacen falta unos ${mb(total - done)} libres; en una ventana privada no cabe)`);
    }
    done += f.bytes;
  }
  try { await navigator.storage?.persist?.(); } catch { /* que lo decida el navegador */ }
}

/** Borra el modelo (unos archivos, o todos). */
export async function deleteModel(files = null) {
  if (!cachesOk()) return;
  if (!files) { await caches.delete(MODELS_CACHE); return; }
  const c = await caches.open(MODELS_CACHE);
  for (const f of files) await c.delete(f.url);
}

/** Lo guardado de un archivo del modelo, en bytes. */
export async function modelFile(url) {
  const r = await (await caches.open(MODELS_CACHE)).match(url);
  if (!r) throw new Error('Falta el modelo: descárgalo otra vez.');
  return r.arrayBuffer();
}

const stemsReq = (key) => new Request(new URL(`stems/${encodeURIComponent(key)}`, self.location.href).href);
export async function loadStems(key) {
  if (!cachesOk() || !key) return null;
  const r = await (await caches.open(STEMS_CACHE)).match(stemsReq(key));
  return r ? unpackStems(await r.arrayBuffer()) : null;
}
export async function saveStems(key, st) {
  const b = packStems(st);
  // Enteras (las del mezclador): ya no son de las recortadas en este dispositivo (ver stems-keep.js)
  if (!st.has) try { const k = 'chordbook.stems.partial', s = JSON.parse(localStorage.getItem(k) || '[]'); if (s.includes(key)) localStorage.setItem(k, JSON.stringify(s.filter((x) => x !== key))); } catch { /* no */ }
  await (await caches.open(STEMS_CACHE)).put(stemsReq(key), new Response(b, { headers: { 'Content-Type': 'application/octet-stream' } }));
  return b.length;
}
/** Lo guardado tal cual (para mandarlo a otro dispositivo) o null. */
export async function stemsBytes(key) {
  if (!cachesOk() || !key) return null;
  const r = await (await caches.open(STEMS_CACHE)).match(stemsReq(key));
  return r ? new Uint8Array(await r.arrayBuffer()) : null;
}
/** Guarda lo que llega de otro dispositivo (si se entiende). */
export async function putStemsBytes(key, bytes) {
  if (!unpackStems(bytes)) throw new Error('Las pistas han llegado mal.');
  await (await caches.open(STEMS_CACHE)).put(stemsReq(key), new Response(bytes, { headers: { 'Content-Type': 'application/octet-stream' } }));
}
/** Los enlaces de audio que tienen pistas en este navegador. */
export async function stemKeys() {
  if (!cachesOk() || !(await caches.has(STEMS_CACHE))) return [];
  const ks = await (await caches.open(STEMS_CACHE)).keys();
  return ks.map((r) => decodeURIComponent(new URL(r.url).pathname.split('/stems/').pop() || '')).filter(Boolean);
}
/** Hasta dónde llegan las pistas (segundos) y cuánto hay separado. */
export function stemsSpan(st) {
  const runs = sepRuns(st);
  return { end: runs.reduce((a, [, b]) => Math.max(a, b), 0), secs: runs.reduce((a, [x, y]) => a + y - x, 0) };
}
/** Si este navegador puede decodificar las pistas (WebCodecs con Opus). */
/** ¿Decodifica Opus el propio navegador (WebCodecs)? Si no, se usa el de WebAssembly (stem-player.js). */
let nativeOpus = null;
export function webCodecsOpus() {
  if (typeof AudioDecoder === 'undefined') return Promise.resolve(false);
  return (nativeOpus ||= AudioDecoder.isConfigSupported({ codec: 'opus', sampleRate: OUT_SR, numberOfChannels: 2 }).then((r) => !!r.supported, () => false));
}
/** Para oír las pistas basta Web Audio y WebAssembly (sin WebCodecs, con el decodificador de Opus en WebAssembly). */
export async function canPlayStems() {
  if (typeof AudioBuffer === 'undefined') return false;
  return (await webCodecsOpus()) || typeof WebAssembly === 'object';
}

export async function deleteStems(key) { if (cachesOk()) await (await caches.open(STEMS_CACHE)).delete(stemsReq(key)); }
export async function deleteAllStems() { if (cachesOk()) await caches.delete(STEMS_CACHE); }
/** Cuánto ocupan todas las pistas guardadas (bytes) y de cuántas canciones. */
export async function stemsUsage() {
  if (!cachesOk()) return { bytes: 0, songs: 0 };
  const c = await caches.open(STEMS_CACHE), ks = await c.keys();
  let bytes = 0;
  for (const k of ks) bytes += (await (await c.match(k))?.blob())?.size || 0;
  return { bytes, songs: ks.length };
}
/** Lo guardado de cada canción: [{ key, bytes, head }] (head: la cabecera, sin leer los paquetes). */
export async function stemsList() {
  if (!cachesOk() || !(await caches.has(STEMS_CACHE))) return [];
  const c = await caches.open(STEMS_CACHE), out = [];
  for (const r of await c.keys()) {
    const res = await c.match(r), blob = res && (await res.blob());
    if (!blob) continue;
    let head = null;
    try {
      const b = new Uint8Array(await blob.slice(0, 8).arrayBuffer()), hl = new DataView(b.buffer).getUint32(4, true);
      head = JSON.parse(new TextDecoder().decode(await blob.slice(8, 8 + hl).arrayBuffer()));
    } catch { /* ilegible */ }
    out.push({ key: decodeURIComponent(new URL(r.url).pathname.split('/stems/').pop() || ''), bytes: blob.size, head });
  }
  return out;
}
/** Los archivos de los modelos guardados: [{ url, bytes }]. */
export async function modelsList() {
  if (!cachesOk() || !(await caches.has(MODELS_CACHE))) return [];
  const c = await caches.open(MODELS_CACHE), out = [];
  for (const r of await c.keys()) {
    const res = await c.match(r), n = Number(res?.headers.get('content-length')) || (await res?.blob())?.size || 0;
    out.push({ url: r.url, bytes: n });
  }
  return out;
}

export const mb = (b) => `${(b / 1e6).toFixed(b < 1e7 ? 1 : 0).replace('.', ',')} MB`;
