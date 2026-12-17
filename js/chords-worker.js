// Worker de los acordes con IA (ver chords-ai.js): del audio (mono, a cualquier frecuencia) a acordes.
// Mensajes: { cmd: 'chords', x, sr } → { type: 'status' | 'done' | 'error' }.
import { CHORD_FILES, modelFile, resample } from './stems.js';
import { CHORD_SR, CHORD_BINS, chordInput, decodeChords } from './chords-ai.js';

let ort = null, session = null, cfg = null;
const say = (m) => self.postMessage(m);

async function open() {
  if (!ort) {
    // El motor, de lo guardado (como en stems-worker.js)
    const js = await modelFile(CHORD_FILES[0].url);
    ort = await import(URL.createObjectURL(new Blob([js], { type: 'text/javascript' })));
    ort.env.wasm.wasmBinary = await modelFile(CHORD_FILES[1].url);
    ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1)) : 1;
    ort.env.logLevel = 'error';
  }
  cfg = JSON.parse(new TextDecoder().decode(await modelFile(CHORD_FILES[3].url)));
  session = await ort.InferenceSession.create(new Uint8Array(await modelFile(CHORD_FILES[2].url)), { executionProviders: ['wasm'] });
}

self.onmessage = async (e) => {
  const m = e.data || {};
  if (m.cmd !== 'chords') return;
  try {
    say({ type: 'status', text: 'Preparando el modelo de acordes…' });
    if (!session) await open();
    say({ type: 'status', text: 'Escuchando la canción…' });
    const [y] = resample([m.x], m.sr, CHORD_SR);
    const { feats, frames, tuning } = chordInput(y);
    say({ type: 'status', text: 'Sacando los acordes…' });
    const out = await session.run({ cqt: new ort.Tensor('float32', feats, [1, frames, CHORD_BINS]) });
    const outs = ['triad', 'bass', 'seventh', 'ninth', 'eleventh', 'thirteenth'].map((k) => out[k].data);
    say({ type: 'done', chords: decodeChords(outs, frames, cfg), tuning });
  } catch (err) {
    say({ type: 'error', text: String(err?.message || err) });
  }
};
