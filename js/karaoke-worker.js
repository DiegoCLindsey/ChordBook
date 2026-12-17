// Worker de voz principal y coros: carga el motor (onnxruntime-web con la tarjeta gráfica, WebGPU) y el
// modelo guardados en el navegador, pasa la capa de voz por trozos (karaoke.js) y devuelve la voz
// principal y los coros en Opus (WebCodecs), como las capas.
// Mensajes: { cmd: 'split', L, R, sr, files, pref } (pref: qué tarjeta, ver gpuAdapter) → { type: 'status' | 'progress' | 'done' | 'error' }.
import { OUT_SR, resample, modelFile, gpuAdapter } from './stems.js';
import { K_SR, stft2, features, normFrames, applyMask, istft2, KaraokeJoin } from './karaoke.js';

let ort = null, session = null, opened = '';
const say = (m, tr) => self.postMessage(m, tr || []);

async function open(files, pref) {
  const key = files.map((f) => f.url).join('|') + '|' + pref;
  if (session && opened === key) return;
  if (!ort) {
    const js = await modelFile(files[0].url);
    ort = await import(URL.createObjectURL(new Blob([js], { type: 'text/javascript' })));
    ort.env.wasm.wasmBinary = await modelFile(files[1].url);
    ort.env.wasm.numThreads = 1; // lo que cuenta va en la tarjeta
    ort.env.logLevel = 'error';
  }
  // La tarjeta que toque (con dos, cada trabajo en una); onnxruntime se queda con la primera que usa
  if (!session) { const ad = await gpuAdapter(pref); if (ad) ort.env.webgpu.adapter = ad; }
  say({ type: 'status', text: 'Preparando el modelo en la tarjeta gráfica…' });
  const model = new Uint8Array(await modelFile(files[2].url));
  session = await ort.InferenceSession.create(model, { executionProviders: ['webgpu'] });
  opened = key;
}

/** Opus de una pista estéreo (a OUT_SR): sus paquetes y la configuración. */
async function opus(L, R) {
  const pk = [];
  let desc = null, err = null;
  const enc = new AudioEncoder({
    output: (c, meta) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); pk.push(b); if (meta?.decoderConfig?.description) desc = new Uint8Array(meta.decoderConfig.description); },
    error: (e) => { err = e; },
  });
  enc.configure({ codec: 'opus', sampleRate: OUT_SR, numberOfChannels: 2, bitrate: 64000 });
  const B = OUT_SR; // de segundo en segundo
  for (let a = 0; a < L.length; a += B) {
    const n = Math.min(B, L.length - a), d = new Float32Array(2 * n);
    d.set(L.subarray(a, a + n)); d.set(R.subarray(a, a + n), n);
    enc.encode(new AudioData({ format: 'f32-planar', sampleRate: OUT_SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((a / OUT_SR) * 1e6), data: d }));
  }
  await enc.flush();
  enc.close();
  if (err) throw err;
  return { pk, desc };
}

const quiet = (l, r) => { let s = 0; for (let i = 0; i < l.length; i += 7) s += l[i] * l[i] + r[i] * r[i]; return s / (l.length / 7) < 1e-9; };

async function split({ L, R, sr, files, pref }) {
  await open(files, pref);
  const n = L.length;
  const [l, r] = sr === K_SR ? [L, R] : resample([L, R], sr, K_SR);
  const join = new KaraokeJoin(l, r), count = join.p.count;
  for (let i = 0; i < count; i++) {
    const t = performance.now(), [a, b] = join.input(i);
    if (quiet(a, b)) { join.add(i, [new Float32Array(a.length), new Float32Array(b.length)]); say({ type: 'progress', done: i + 1, total: count }); continue; }
    const S = stft2(a, b);
    const out = await session.run({ stft_features: new ort.Tensor('float32', normFrames(features(S), S.T), [1, S.T, 4100]) });
    const m = (out.mask || Object.values(out)[0]).data;
    for (let k = 0; k < m.length; k += 64) if (!Number.isFinite(m[k])) { const e = new Error('el modelo ha dado números inválidos (NaN)'); e.nan = true; throw e; }
    join.add(i, istft2(applyMask(S, m), a.length));
    say({ type: 'progress', done: i + 1, total: count, secs: (performance.now() - t) / 1000 });
  }
  say({ type: 'status', text: 'Guardando la voz principal y los coros…' });
  const { lead, back } = join.result();
  const up = (x) => (sr === K_SR ? x : resample(x, K_SR, sr)).map((c) => (c.length === n ? c : c.length > n ? c.subarray(0, n) : Float32Array.from({ length: n }, (_, i) => c[i] || 0)));
  const [lo, bo] = [up(lead), up(back)];
  const a = await opus(lo[0], lo[1]), c = await opus(bo[0], bo[1]);
  say({ type: 'done', n, stems: [a.pk, c.pk], desc: a.desc });
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.cmd !== 'split') return;
  try { await split(m); } catch (err) { say({ type: 'error', text: err?.message || String(err), nan: !!err?.nan }); }
};
