/**
 * Qué pistas se guardan en este dispositivo (Ajustes → Archivos): todas, la voz y el resto juntos,
 * solo algunas o ninguna. Se aplica a las que llegan de otros dispositivos (de la cuenta o del
 * grupo) y, si se pide, a las ya guardadas. Quitar pistas es solo quitar sus paquetes; «el resto»
 * (todo menos la voz) se decodifica, se suma y se vuelve a codificar en Opus (WebCodecs).
 */
import { PARTS, STEMS, REST, OUT_SR, unpackStems, packStems, stemsBytes, putStemsBytes } from './stems.js';
import { decodeBlock } from './stem-player.js';

export const KEEP_K = 'chordbook.stems.keep';
const PARTIAL_K = 'chordbook.stems.partial'; // las guardadas con menos de lo que llegó (no se ofrecen a otros)
const VOX = STEMS.findIndex((s) => s.id === 'vocals');
const MAIN = STEMS.map((_, i) => i);
const SUB = PARTS.filter((x) => x.parent != null).map((x) => x.i);

/** { mode: 'all' | 'mix' | 'some' | 'none', parts: [ids] } (parts, para 'some'). */
export function getKeep() {
  try {
    const k = JSON.parse(localStorage.getItem(KEEP_K));
    if (k && ['all', 'mix', 'some', 'none'].includes(k.mode)) return { mode: k.mode, parts: Array.isArray(k.parts) ? k.parts.filter((id) => PARTS.some((p) => p.id === id)) : [] };
  } catch { /* lo de siempre */ }
  return { mode: 'all', parts: [] };
}
export function setKeep(k) {
  try { localStorage.setItem(KEEP_K, JSON.stringify({ mode: k.mode, parts: k.parts || [] })); } catch { /* no */ }
}

export function partialKeys() {
  try { return new Set(JSON.parse(localStorage.getItem(PARTIAL_K)) || []); } catch { return new Set(); }
}
function markPartial(key, on) {
  const s = partialKeys();
  if (on === s.has(key)) return;
  if (on) s.add(key); else s.delete(key);
  try { localStorage.setItem(PARTIAL_K, JSON.stringify([...s])); } catch { /* no */ }
}
export const forgetPartial = (key) => markPartial(key, false);
export function forgetAllPartial() { try { localStorage.removeItem(PARTIAL_K); } catch { /* no */ } }

/** Las partes (índices de PARTS) que quiere esta preferencia. */
export function wanted(keep) {
  if (keep.mode === 'mix') return new Set([VOX, REST.i]);
  if (keep.mode === 'some') return new Set(PARTS.filter((p) => keep.parts.includes(p.id)).map((p) => p.i));
  return new Set(PARTS.map((p) => p.i));
}

/** ¿Puede este navegador hacer «el resto» (codificar Opus)? */
export async function canMix() {
  if (typeof AudioEncoder === 'undefined' || typeof AudioDecoder === 'undefined') return false;
  try { return !!(await AudioEncoder.isConfigSupported({ codec: 'opus', sampleRate: OUT_SR, numberOfChannels: 2, bitrate: 64000 })).supported; } catch { return false; }
}

/** Las partes que hay en unas pistas (índices de PARTS). */
export function present(st) {
  const has = st.has ? new Set(st.has) : new Set(MAIN);
  if (!st.has && st.subs?.vocals) SUB.forEach((i) => has.add(i));
  if (st.rest) has.add(REST.i);
  return has;
}

/** «El resto»: la suma de las capas que no son la voz, en Opus, tramo a tramo. */
export async function mixRest(st, onProgress = () => {}) {
  const have = present(st), idx = MAIN.filter((i) => i !== VOX && have.has(i)), B = 4 * OUT_SR;
  let desc = null;
  const segs = [], total = st.segs.reduce((a, s) => a + s.n, 0);
  let done = 0;
  for (const seg of st.segs) {
    const pk = [];
    let err = null;
    const enc = new AudioEncoder({
      output: (c, m) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); pk.push(b); if (m?.decoderConfig?.description) desc = new Uint8Array(m.decoderConfig.description); },
      error: (e) => { err = e; },
    });
    enc.configure({ codec: 'opus', sampleRate: OUT_SR, numberOfChannels: 2, bitrate: 64000 });
    const one = { sr: st.sr, desc: st.desc, segs: [seg] }, s0 = Math.round(seg.t0 * OUT_SR);
    for (let a = s0; a < s0 + seg.n;) {
      const k = Math.floor(a / B), from = a - k * B, to = Math.min(B, s0 + seg.n - k * B), n = to - from;
      const bufs = await decodeBlock(one, k, new Set(idx));
      const d = new Float32Array(2 * n);
      for (const i of idx) {
        const L = bufs[i].getChannelData(0), R = bufs[i].getChannelData(1);
        for (let j = 0; j < n; j++) { d[j] += L[from + j]; d[n + j] += R[from + j]; }
      }
      enc.encode(new AudioData({ format: 'f32-planar', sampleRate: OUT_SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round(((a - s0) / OUT_SR) * 1e6), data: d }));
      a = k * B + to;
      done += n;
      onProgress(done / total);
    }
    await enc.flush();
    enc.close();
    if (err) throw err;
    segs.push({ t0: seg.t0, n: seg.n, stems: [pk] });
  }
  return { segs, desc };
}

/**
 * Las pistas con solo lo que se quiere (o null si con eso no queda nada). Si hace falta «el resto»
 * y no se puede (o no hay de qué), se queda con las capas que no son la voz, tal cual.
 */
export async function applyKeep(st, keep = getKeep(), onProgress) {
  if (keep.mode === 'all' || !st) return st;
  if (keep.mode === 'none') return null;
  const want = wanted(keep), have = present(st);
  let rest = st.rest || null;
  if (want.has(REST.i) && !rest) {
    if (MAIN.some((i) => i !== VOX && have.has(i)) && (await canMix())) rest = await mixRest(st, onProgress);
    else MAIN.forEach((i) => i !== VOX && want.add(i)); // sin mezclar: las capas, por separado
  }
  const keepMain = MAIN.filter((i) => want.has(i) && have.has(i));
  const keepSub = SUB.filter((i) => want.has(i) && have.has(i));
  const keepRest = want.has(REST.i) && !!rest;
  if (!keepMain.length && !keepSub.length && !keepRest) return null;
  const out = {
    sr: st.sr, desc: st.desc,
    segs: st.segs.map((s) => ({ t0: s.t0, n: s.n, stems: s.stems.map((p, i) => (keepMain.includes(i) ? p : [])) })),
    has: [...keepMain, ...keepSub],
  };
  if (keepSub.length && st.subs?.vocals) out.subs = { vocals: { segs: st.subs.vocals.segs.map((s) => ({ t0: s.t0, n: s.n, stems: s.stems.map((p, j) => (keepSub.includes(SUB[j]) ? p : [])) })) } };
  if (keepRest) out.rest = rest;
  return out;
}

/** ¿Le sobra algo a estas pistas con esta preferencia? */
export function trims(st, keep = getKeep()) {
  if (keep.mode === 'all') return false;
  if (keep.mode === 'none') return true;
  const want = wanted(keep), have = present(st);
  return [...have].some((i) => !want.has(i)) || (want.has(REST.i) && !st.rest && MAIN.some((i) => i !== VOX && have.has(i)));
}

/** Guarda unas pistas que llegan de otro dispositivo, con lo que se quiere aquí (false: aquí no se guardan). */
export async function storeIncoming(key, bytes, keep = getKeep()) {
  if (keep.mode === 'none') return false;
  if (keep.mode === 'all') { await putStemsBytes(key, bytes); markPartial(key, !!unpackStems(bytes)?.has); return true; }
  const st = unpackStems(bytes);
  if (!st) throw new Error('Las pistas han llegado mal.');
  const out = await applyKeep(st, keep);
  if (!out) return false;
  await putStemsBytes(key, packStems(out));
  markPartial(key, true);
  return true;
}

/** Aplica la preferencia a unas pistas ya guardadas. Devuelve los bytes que se ahorran (o -1: borradas). */
export async function trimStored(key, keep = getKeep(), onProgress) {
  const bytes = await stemsBytes(key);
  const st = bytes && unpackStems(bytes);
  if (!st || !trims(st, keep)) return 0;
  const out = await applyKeep(st, keep, onProgress);
  if (!out) return -1;
  const nb = packStems(out);
  await putStemsBytes(key, nb);
  markPartial(key, true);
  return bytes.length - nb.length;
}
