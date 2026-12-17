/**
 * Las pistas separadas, sonando a la vez que la canción. Se decodifican a ratos (bloques de 4 s,
 * lo que toca y lo siguiente) para no tener la canción entera en memoria; cada pista va por su
 * volumen y todas juntas, al motor del mezclador (las zonas, la afinación y los acordes siguen
 * valiendo). Donde no hay nada separado, suena lo capturado (live): se cruzan con un fundido.
 */
import { PARTS, REST, PACKET, OUT_SR, webCodecsOpus, stemsSpan } from './stems.js';

const BLOCK = 4; // segundos
const PREROLL = 4; // paquetes de Opus antes de lo que hace falta (para que el decodificador entre)
const KEEP = 5; // bloques decodificados que se guardan

export class StemPlayer {
  constructor(ac, dest, live) {
    this.ac = ac;
    this.live = live; // GainNode de lo capturado
    this.bus = ac.createGain();
    this.bus.connect(dest);
    // Un volumen por parte: las 6 capas y, detrás, las sub-pistas (la voz, en principal y coros)
    this.gains = PARTS.map(() => { const g = ac.createGain(); g.connect(this.bus); return g; });
    this.st = null;
    this.blocks = new Map(); // k → Promise<AudioBuffer[]>
    this.playing = new Map(); // k → [AudioBufferSourceNode]
    this.anchor = null; // { ctx, song }: la canción va por song en el instante ctx del audio
    this.gen = 0;
  }

  /** Las pistas de la canción ({ sr, desc, segs }) o null. */
  load(st) {
    this.stop();
    this.st = st && st.segs.length ? st : null;
    this.blocks.clear();
  }

  setGains(vols) { vols.forEach((v, s) => this.gains[s].gain.setTargetAtTime(v, this.ac.currentTime, 0.02)); }

  covered(t) { return !!this.st?.segs.some((s) => t >= s.t0 && t < s.t0 + s.n / OUT_SR); }

  /** Por dónde va la canción ahora (null: parada o sin pistas: suena lo capturado). */
  sync(t) {
    const ac = this.ac;
    if (t === null || !this.st) { if (this.anchor) this.stop(); return; }
    const now = ac.currentTime;
    if (this.anchor && Math.abs(this.anchor.song + (now - this.anchor.ctx) - t) > 0.12) this.stop();
    if (!this.anchor) {
      this.anchor = { ctx: now + 0.06, song: t + 0.06 };
      const g = this.live.gain;
      g.cancelScheduledValues(0);
      g.setTargetAtTime(this.covered(this.anchor.song) ? 0 : 1, now, 0.015);
    }
    const songNow = this.anchor.song + (now - this.anchor.ctx);
    const k0 = Math.floor(Math.max(0, songNow) / BLOCK);
    for (let k = k0; k <= k0 + 1; k++) this.schedule(k);
    // Fuera lo que ya pasó
    for (const k of this.blocks.keys()) if (k < k0 - 1 || k > k0 + KEEP) this.blocks.delete(k);
  }

  schedule(k) {
    if (this.playing.has(k) || !this.hasAudio(k)) return;
    this.playing.set(k, []);
    const gen = this.gen;
    this.decode(k).then((bufs) => {
      if (gen !== this.gen || !this.anchor) return;
      const ac = this.ac, a = this.anchor;
      let when = a.ctx + (k * BLOCK - a.song), off = 0;
      const min = ac.currentTime + 0.02;
      if (when < min) { off = min - when; when = min; }
      if (off >= BLOCK) return;
      this.playing.set(k, bufs.map((b, s) => {
        const src = ac.createBufferSource();
        src.buffer = b;
        src.connect(this.gains[s]);
        src.start(when, off);
        return src;
      }));
      // Lo capturado se calla donde hay pistas (bordes de los tramos dentro del bloque)
      const g = this.live.gain, at = (t) => Math.max(ac.currentTime, a.ctx + (t - a.song));
      for (const s of this.st.segs) {
        const s0 = s.t0, s1 = s.t0 + s.n / OUT_SR;
        if (s0 > k * BLOCK + off && s0 < (k + 1) * BLOCK) g.setTargetAtTime(0, at(s0), 0.015);
        if (s1 > k * BLOCK + off && s1 < (k + 1) * BLOCK) g.setTargetAtTime(1, at(s1), 0.015);
      }
    }).catch(() => this.playing.delete(k));
  }

  hasAudio(k) { return !!this.st?.segs.some((s) => s.t0 < (k + 1) * BLOCK && s.t0 + s.n / OUT_SR > k * BLOCK); }

  stop() {
    this.gen++;
    for (const srcs of this.playing.values()) for (const s of srcs) { try { s.stop(); } catch { /* ya parada */ } s.disconnect(); }
    this.playing.clear();
    this.anchor = null;
    const g = this.live.gain;
    g.cancelScheduledValues(0);
    g.setTargetAtTime(1, this.ac.currentTime, 0.015);
  }

  decode(k) {
    if (!this.blocks.has(k)) this.blocks.set(k, decodeBlock(this.st, k).catch((e) => { this.blocks.delete(k); throw e; }));
    return this.blocks.get(k);
  }
}

/**
 * Las partes del bloque k (4 s desde k·4 s): las 6 capas y, si las hay, las sub-pistas; con ceros donde
 * no hay nada. only: las partes que hacen falta (las demás, en silencio, sin decodificar).
 */
export async function decodeBlock(st, k, only = null) {
  const sr = OUT_SR, n = BLOCK * sr, A = k * n;
  const subs = st.subs?.vocals?.segs || [], rest = st.rest?.segs || [];
  // Una por parte (las que no hay, en silencio)
  const bufs = PARTS.map(() => new AudioBuffer({ numberOfChannels: 2, length: n, sampleRate: sr }));
  const jobs = [];
  const sub0 = PARTS.findIndex((x) => x.parent != null);
  const all = [...st.segs.map((x) => [x, 0, st.desc]), ...subs.map((x) => [x, sub0, st.desc]), ...rest.map((x) => [x, REST.i, st.rest.desc || st.desc])];
  for (const [seg, base, desc] of all) {
    const s0 = Math.round(seg.t0 * sr), la = Math.max(0, A - s0), lb = Math.min(seg.n, A + n - s0);
    if (lb <= la) continue;
    const np = Math.max(...seg.stems.map((pk) => pk.length)); // las que no se guardan, sin paquetes
    const p0 = Math.max(0, Math.floor(la / PACKET) - PREROLL), p1 = Math.min(np, Math.ceil(lb / PACKET) + 1);
    seg.stems.forEach((pk, s) => (only && !only.has(base + s)) || !pk.length ? null : jobs.push(decodeRange(desc, pk, p0, p1, (pos, L, R) => {
      // pos: muestra del tramo; lo que cae en [la, lb), a su sitio del bloque
      const from = Math.max(pos, la), to = Math.min(pos + L.length, lb);
      if (to <= from) return;
      const at = s0 + from - A;
      bufs[base + s].copyToChannel(L.subarray(from - pos, to - pos), 0, at);
      bufs[base + s].copyToChannel(R.subarray(from - pos, to - pos), 1, at);
    })));
  }
  await Promise.all(jobs);
  return bufs;
}

/**
 * Dónde suena cada parte: decodifica las pistas una vez (bloque a bloque, sin tenerlas enteras en
 * memoria) y da el volumen, en dB, de bins trozos iguales de la canción. parts: los índices de PARTS
 * que interesan. onBlock(lv, hecho de 0 a 1) a cada bloque (lv: Map índice → Float32Array, con NaN
 * en lo que aún no se ha medido). Lo de Opus no sirve para esto: va a tasa fija, el silencio ocupa igual.
 */
export async function stemLevels(st, parts, bins = 400, onBlock = null, stop = () => false) {
  const end = stemsSpan(st).end, lv = new Map(parts.map((i) => [i, new Float32Array(bins).fill(NaN)]));
  if (!(end > 0)) return lv;
  const sr = OUT_SR, nb = Math.ceil(end / BLOCK), only = new Set(parts);
  const sum = new Map(parts.map((i) => [i, new Float64Array(bins)])), cnt = new Float64Array(bins);
  for (let k = 0; k < nb; k++) {
    if (stop()) return lv;
    const bufs = await decodeBlock(st, k, only), A = k * BLOCK * sr, n = BLOCK * sr;
    const b0 = Math.floor((A / sr / end) * bins);
    for (let o = 0; o < n; o += 480) { // de 10 en 10 ms
      const t = (A + o) / sr;
      if (t >= end) break;
      const b = Math.min(bins - 1, Math.floor((t / end) * bins));
      cnt[b]++;
      for (const i of parts) {
        const L = bufs[i].getChannelData(0), R = bufs[i].getChannelData(1);
        let e = 0;
        for (let j = o; j < o + 480; j += 4) e += L[j] * L[j] + R[j] * R[j];
        sum.get(i)[b] += e / 240;
      }
    }
    // Los trozos ya enteros (el último de este bloque puede seguir en el siguiente)
    const b1 = k === nb - 1 ? bins : Math.min(bins, Math.floor((((A + n) / sr) / end) * bins));
    for (const i of parts) for (let b = b0; b < b1; b++) lv.get(i)[b] = cnt[b] ? 10 * Math.log10(sum.get(i)[b] / cnt[b] + 1e-12) : -120;
    onBlock?.(lv, (k + 1) / nb);
    await new Promise((r) => setTimeout(r, 0)); // que el resto siga respondiendo
  }
  return lv;
}
/**
 * De dB a 0..1 para pintar: cada parte comparada consigo misma (lo que más suena, 1; 30 dB por
 * debajo, 0) y lo que apenas suena (por debajo de -55 dB: lo que se cuela de otras), nada.
 */
export function levelsNorm(db) {
  const v = [...db].filter((x) => Number.isFinite(x) && x > -55).sort((a, b) => a - b);
  const hi = v.length ? v[Math.floor((v.length - 1) * 0.95)] : 0;
  return db.map((x) => (Number.isFinite(x) && x > -55 ? Math.max(0, Math.min(1, (x - (hi - 30)) / 26)) : 0));
}

/** Decodifica los paquetes [p0, p1) y da cada trozo con la muestra del tramo en que empieza. */
async function decodeRange(desc, pk, p0, p1, put) {
  if (forceWasm || !(await webCodecsOpus())) return decodeRangeWasm(desc, pk, p0, p1, put);
  let err = null;
  const dec = new AudioDecoder({
    output: (a) => {
      const n = a.numberOfFrames, L = new Float32Array(n), R = new Float32Array(n);
      a.copyTo(L, { planeIndex: 0, format: 'f32-planar' });
      a.copyTo(R, { planeIndex: a.numberOfChannels > 1 ? 1 : 0, format: 'f32-planar' });
      // El primero sale recortado por delante (lo que Opus retrasa): lo que queda empieza en su sitio
      // y los demás ya vienen con la hora corrida
      const pos = Math.round((a.timestamp / 1e6) * OUT_SR);
      a.close();
      put(pos, L, R);
    },
    error: (e) => { err = e; },
  });
  dec.configure({ codec: 'opus', sampleRate: OUT_SR, numberOfChannels: 2, description: desc });
  for (let p = p0; p < p1; p++) dec.decode(new EncodedAudioChunk({ type: 'key', timestamp: Math.round(((p * PACKET) / OUT_SR) * 1e6), data: pk[p] }));
  await dec.flush();
  dec.close();
  if (err) throw err;
}

// Sin WebCodecs (Safari, Firefox antiguos…): libopus en WebAssembly (js/vendor/opus-decoder.min.js),
// cargado solo entonces. Sale igual que con WebCodecs: cada paquete en su sitio, adelantado lo que
// Opus retrasa (el pre-skip de la cabecera OpusHead de desc).
let forceWasm = false;
/** Para las pruebas: decodificar con WebAssembly aunque haya WebCodecs. */
export function useWasmOpus(on = true) { forceWasm = on; }
let wasmLib = null;
function opusWasm() {
  if (globalThis['opus-decoder']) return Promise.resolve(globalThis['opus-decoder']);
  return (wasmLib ||= new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = new URL('./vendor/opus-decoder.min.js', import.meta.url).href;
    s.charset = 'utf-8';
    s.onload = () => (globalThis['opus-decoder'] ? resolve(globalThis['opus-decoder']) : reject(new Error('Sin decodificador de Opus.')));
    s.onerror = () => { wasmLib = null; reject(new Error('No se ha podido cargar el decodificador de Opus.')); };
    document.head.append(s);
  }));
}
const preSkip = (desc) => {
  const d = desc instanceof Uint8Array ? desc : desc ? new Uint8Array(desc) : null;
  return d && d.length >= 12 ? d[10] | (d[11] << 8) : 312;
};
async function decodeRangeWasm(desc, pk, p0, p1, put) {
  const { OpusDecoder } = await opusWasm();
  const dec = new OpusDecoder({ channels: 2, sampleRate: OUT_SR, preSkip: 0 });
  await dec.ready;
  try {
    const pre = preSkip(desc);
    for (let p = p0; p < p1; p++) {
      const { channelData, samplesDecoded } = dec.decodeFrame(pk[p]);
      if (!samplesDecoded) continue;
      // Lo decodificado va retrasado lo que dice el pre-skip: cada paquete, ese tanto antes
      put(p * PACKET - pre, channelData[0].subarray(0, samplesDecoded), (channelData[1] || channelData[0]).subarray(0, samplesDecoded));
    }
  } finally { dec.free(); }
}
