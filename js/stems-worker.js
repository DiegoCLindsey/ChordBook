// Worker de la separación con IA: carga el motor (onnxruntime-web) y el modelo guardados en el
// navegador, separa cada tramo escuchado en 6 pistas y las devuelve en Opus (WebCodecs).
// Mensajes: { cmd: 'sep', segs: [{ t0, sr, L, R }], gpu, pref } → { type: 'status' | 'progress' | 'seg' | 'done' | 'error' }.
import { FILES, ORT_GPU, MODEL_SR, SEG, STEMS, OUT_SR, Resampler, resample, chunkStarts, OverlapAdd, modelFile, onnxF64toF32, gpuAdapter } from './stems.js';

let ort = null, session = null, gpu = false;
const say = (m, tr) => self.postMessage(m, tr || []);

/** Con la tarjeta gráfica (WebGPU): mucho más rápido. Si no se puede, false (y va con el procesador). */
async function openGpu(pref) {
  try {
    const g = await import(URL.createObjectURL(new Blob([await modelFile(ORT_GPU[0].url)], { type: 'text/javascript' })));
    g.env.wasm.wasmBinary = await modelFile(ORT_GPU[1].url);
    g.env.wasm.numThreads = 1;
    g.env.logLevel = 'error';
    const ad = await gpuAdapter(pref); // la que toque (con dos, la potente para una y la otra para otra)
    if (ad) g.env.webgpu.adapter = ad;
    say({ type: 'status', text: 'Preparando el modelo en la tarjeta gráfica…' });
    const model = new Uint8Array(await modelFile(FILES[2].url));
    onnxF64toF32(model); // su iSTFT va en float64, que la tarjeta no tiene
    session = await g.InferenceSession.create(model, { executionProviders: ['webgpu'] });
    ort = g;
    gpu = true;
    return true;
  } catch (e) {
    say({ type: 'gpuFail', text: String(e?.message || e) });
    session = null;
    return false;
  }
}

async function open() {
  if (!ort || gpu) {
    gpu = false;
    // El motor, de lo guardado (como módulo desde un blob: sin depender de la red ni de jsDelivr)
    const js = await modelFile(FILES[0].url);
    ort = await import(URL.createObjectURL(new Blob([js], { type: 'text/javascript' })));
    ort.env.wasm.wasmBinary = await modelFile(FILES[1].url);
    // Con hilos solo si la ventana está aislada (Document-Isolation-Policy desde sw.js)
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(6, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.logLevel = 'error';
  }
  say({ type: 'status', text: 'Preparando el modelo…' });
  // Con el procesador (wasm, con varios hilos si se puede). Con las optimizaciones del grafo, el
  // wasm se queda sin memoria al cargarlo.
  const model = new Uint8Array(await modelFile(FILES[2].url));
  session = await ort.InferenceSession.create(model, { executionProviders: ['wasm'], graphOptimizationLevel: 'disabled', enableCpuMemArena: false, enableMemPattern: false });
}

async function run(x) {
  const go = async () => { const out = await session.run({ mix: new ort.Tensor('float32', x, [1, 2, SEG]) }); return (out.stems || Object.values(out)[0]).data; };
  if (!gpu) return go();
  // Con la tarjeta: si falla o da números inválidos, se sigue con el procesador
  try {
    const y = await go();
    for (let k = 0; k < y.length; k += 97) if (!Number.isFinite(y[k])) throw new Error('números inválidos (NaN)');
    return y;
  } catch (e) {
    say({ type: 'gpuFail', text: String(e?.message || e) });
    session?.release?.().catch(() => {});
    await open();
    return go();
  }
}

/** Un encoder de Opus por pista; los paquetes, en orden. */
function encoders() {
  let desc = null;
  return STEMS.map(() => {
    const pk = [];
    const enc = new AudioEncoder({
      output: (c, meta) => { const b = new Uint8Array(c.byteLength); c.copyTo(b); pk.push(b); if (meta?.decoderConfig?.description) desc = new Uint8Array(meta.decoderConfig.description); },
      error: (e) => say({ type: 'error', text: `Opus: ${e.message}` }),
    });
    enc.configure({ codec: 'opus', sampleRate: OUT_SR, numberOfChannels: 2, bitrate: 64000 });
    return { enc, pk, at: 0, desc: () => desc };
  });
}

async function separate({ t0, sr, L, R }, job) {
  const [l, r] = resample([L, R], sr, MODEL_SR);
  const total = l.length, starts = chunkStarts(total, SEG);
  const ola = new OverlapAdd(total, SEG, STEMS.length * 2), up = new Resampler(MODEL_SR, OUT_SR, STEMS.length * 2), encs = encoders();
  const feed = (planes) => encs.forEach((e, s) => {
    const n = planes[0].length;
    if (!n) return;
    const d = new Float32Array(n * 2);
    d.set(planes[2 * s]); d.set(planes[2 * s + 1], n);
    e.enc.encode(new AudioData({ format: 'f32-planar', sampleRate: OUT_SR, numberOfFrames: n, numberOfChannels: 2, timestamp: Math.round((e.at / OUT_SR) * 1e6), data: d }));
    e.at += n;
  });
  for (let i = 0; i < starts.length; i++) {
    const x = new Float32Array(2 * SEG), s = starts[i];
    x.set(l.subarray(s, s + SEG)); x.set(r.subarray(s, s + SEG), SEG);
    const t = performance.now();
    const y = await run(x);
    const planes = Array.from({ length: STEMS.length * 2 }, (_, p) => y.subarray(p * SEG, (p + 1) * SEG));
    feed(up.push(ola.add(i, planes).planes));
    job.done++;
    say({ type: 'progress', done: job.done, total: job.total, secs: (performance.now() - t) / 1000, threads: ort.env.wasm.numThreads, gpu });
  }
  feed(up.flush());
  await Promise.all(encs.map((e) => e.enc.flush()));
  encs.forEach((e) => e.enc.close());
  const stems = encs.map((e) => e.pk), n = encs[0].at;
  say({ type: 'seg', seg: { t0, n, stems }, desc: encs[0].desc() }, stems.flat().map((p) => p.buffer));
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.cmd !== 'sep') return;
  try {
    if (!session && !(m.gpu && await openGpu(m.pref))) await open();
    const job = { done: 0, total: m.segs.reduce((a, s) => a + chunkStarts(Math.ceil((s.L.length * MODEL_SR) / s.sr), SEG).length, 0) };
    say({ type: 'progress', done: 0, total: job.total });
    for (const s of m.segs) await separate(s, job);
    say({ type: 'done', gpu });
  } catch (err) {
    say({ type: 'error', text: String(err?.message || err) });
  }
};
