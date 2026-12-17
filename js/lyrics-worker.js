// Worker de la letra con IA (ver lyrics-ai.js): del audio (mono, a cualquier frecuencia) a la letra,
// con el tiempo de cada palabra. Mensajes: { cmd: 'lyrics', x, sr, lang } →
// { type: 'status' | 'progress' (hecho, total en segundos) | 'done' | 'error' }.
import { LYRICS_FILES, modelFile, resample } from './stems.js';
import { WH_SR, transcribe, whisperModel } from './lyrics-ai.js';

let model = null;
const say = (m) => self.postMessage(m);
const json = async (url) => JSON.parse(new TextDecoder().decode(await modelFile(url)));

async function open() {
  // El motor, de lo guardado (como en stems-worker.js)
  const js = await modelFile(LYRICS_FILES[0].url);
  const ort = await import(URL.createObjectURL(new Blob([js], { type: 'text/javascript' })));
  ort.env.wasm.wasmBinary = await modelFile(LYRICS_FILES[1].url);
  ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
  ort.env.logLevel = 'error';
  const [config, gen, tok] = await Promise.all([4, 5, 6].map((i) => json(LYRICS_FILES[i].url)));
  const opts = { executionProviders: ['wasm'] };
  const enc = await ort.InferenceSession.create(new Uint8Array(await modelFile(LYRICS_FILES[2].url)), opts);
  const dec = await ort.InferenceSession.create(new Uint8Array(await modelFile(LYRICS_FILES[3].url)), opts);
  model = whisperModel(ort, enc, dec, config, gen, tok);
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.cmd !== 'lyrics') return;
  try {
    say({ type: 'status', text: 'Preparando el modelo de voz a texto…' });
    if (!model) await open();
    const [y] = m.sr === WH_SR ? [m.x] : resample([m.x], m.sr, WH_SR);
    say({ type: 'status', text: 'Escuchando la voz…' });
    const r = await transcribe(y, model, {
      lang: m.lang || null,
      onProgress: (done, total, info = {}) => say({ type: 'progress', done: done / WH_SR, total: total / WH_SR, phase: info.phase || null, text: info.text || '' }),
    });
    say({ type: 'done', ...r });
  } catch (err) {
    say({ type: 'error', text: String(err?.message || err) });
  }
};
