// Sacar acordes y línea de bajo de unas pistas ya separadas, sin el mezclador: lo usa la ventana
// del mezclador y también el reproductor de ChordBook (en el móvil, por ejemplo, con las pistas que
// han llegado de otro dispositivo). Va con el procesador: el modelo de acordes (9 MB, más el motor)
// en un worker y la línea de bajo (bass.js) sin modelo. Lo sacado se guarda en la caché del
// navegador con las mismas direcciones que usa el mezclador (ai/chords/<enlace>[#pista], ai/bass/<enlace>).
import { STEMS, REST, OUT_SR, CHORD_FILES, stemsSpan, modelReady, downloadModel } from './stems.js';
import { decodeBlock } from './stem-player.js';
import { chordOf } from './chords-ai.js';
import { bassLine } from './bass.js';

export const AI_CACHE = 'chordbook.ai';
/** La armonía: las capas sin batería ni voz. */
export const HARM = STEMS.map((x, i) => i).filter((i) => !['drums', 'vocals'].includes(STEMS[i].id));
/** Las pistas de las que se sacan acordes aparte. */
export const CHORD_STEMS = ['guitar', 'piano', 'other'];
export const stemIndex = (id) => STEMS.findIndex((x) => x.id === id);
/** Si unas pistas tienen algo en la parte i (al guardar solo voz y resto, las demás no están). */
export function stemHas(st, i) {
  if (i === REST.i) return !!st?.rest?.segs?.some((seg) => seg.stems[0]?.length);
  return !!st?.segs?.some((seg) => seg.stems[i]?.length);
}
/** De dónde sale la armonía: las capas sin batería ni voz o, si solo está el resto, el resto. */
export function harmOf(st) {
  const h = HARM.filter((i) => stemHas(st, i));
  return h.length ? h : stemHas(st, REST.i) ? [REST.i] : HARM;
}
export const aiReq = (kind, key) => new Request(new URL(`ai/${kind}/${encodeURIComponent(key)}`, location.href).href);
export async function aiPut(kind, key, v) {
  await (await caches.open(AI_CACHE)).put(aiReq(kind, key), new Response(JSON.stringify(v), { headers: { 'Content-Type': 'application/json' } }));
}
export async function aiGet(kind, key) {
  try { const r = await (await caches.open(AI_CACHE)).match(aiReq(kind, key)); return r ? await r.json() : null; } catch { return null; }
}

/** El audio (mono, a 48 kHz) de unas partes de las pistas, bloque a bloque; note(0..1) va avisando. */
export async function stemsMono(st, which, note = () => {}) {
  const end = stemsSpan(st).end, blocks = Math.ceil(end / 4), x = new Float32Array(Math.ceil(end * OUT_SR));
  const only = new Set(which);
  for (let k = 0; k < blocks; k++) {
    const bufs = await decodeBlock(st, k, only), at = k * 4 * OUT_SR;
    for (const i of which) {
      const L = bufs[i].getChannelData(0), R = bufs[i].getChannelData(1);
      for (let j = 0; j < L.length && at + j < x.length; j++) x[at + j] += 0.5 * (L[j] + R[j]);
    }
    note((k + 1) / blocks);
  }
  return x;
}

/** Que esté el modelo de acordes (si no, se descarga: onProgress(bajado, total)). */
export async function chordModel(onProgress = () => {}, signal) {
  if (await modelReady(CHORD_FILES)) return;
  await downloadModel(onProgress, signal, CHORD_FILES);
}
export const CHORD_MODEL_BYTES = CHORD_FILES.reduce((a, f) => a + f.bytes, 0);

/**
 * Los acordes de un audio mono (con el modelo, en un worker): { ev, tuning }, ev como
 * [t, d, raíz, sufijo, bajo?]. onStatus(texto); onWorker(w) por si hay que pararlo. Con worker,
 * ese (el modelo ya cargado de la vez anterior) y no se cierra al acabar.
 * El audio se pasa al worker (x deja de valer aquí).
 */
export const chordsWorker = () => new Worker(new URL('./chords-worker.js', import.meta.url), { type: 'module' });
export function chordsOfAudio(x, sr, { onStatus = () => {}, onWorker = () => {}, worker = null } = {}) {
  return new Promise((res, rej) => {
    const w = worker || chordsWorker();
    onWorker(w);
    const end = (f) => (v) => { w.onmessage = w.onerror = null; if (!worker) w.terminate(); f(v); };
    w.onmessage = (e) => {
      const m = e.data || {};
      if (m.type === 'status') onStatus(m.text);
      else if (m.type === 'done') {
        const r2 = (v) => Math.round(v * 100) / 100;
        const ev = m.chords.map((c) => [c, chordOf(c.label)]).filter(([, ch]) => ch)
          .map(([c, ch]) => (ch.bass === null ? [r2(c.t), r2(c.d), ch.root, ch.suffix] : [r2(c.t), r2(c.d), ch.root, ch.suffix, ch.bass]));
        end(res)({ ev, tuning: m.tuning });
      } else if (m.type === 'error') end(rej)(new Error(m.text));
    };
    w.onerror = (e) => end(rej)(new Error(e.message || 'error en el worker'));
    w.postMessage({ cmd: 'chords', x, sr }, [x.buffer]);
  });
}

/** La línea de bajo de un audio mono: { ev, tuning }, ev como [t, d, nota, '', null, midi]. */
export async function bassOfAudio(x, sr, { onProgress } = {}) {
  const r = await bassLine(x, sr, { onProgress });
  return { ev: r.notes.map((nt) => [nt.t, nt.d, ((nt.midi % 12) + 12) % 12, '', null, nt.midi]), tuning: r.tuning };
}

/**
 * Lo que se puede sacar de unas pistas y aún no está (o todo, con redo): [{ id, kind, which, key }]
 * id: all | guitar | piano | other | bass.
 */
export async function extractPlan(key, st, { redo = false } = {}) {
  const out = [];
  const want = async (id, kind, which, k) => { if (redo || !(await aiGet(kind, k))?.ev) out.push({ id, kind, which, key: k }); };
  const harm = harmOf(st);
  if (harm.some((i) => stemHas(st, i))) await want('all', 'chords', harm, key);
  for (const id of CHORD_STEMS) { const i = stemIndex(id); if (stemHas(st, i)) await want(id, 'chords', [i], `${key}#${id}`); }
  const b = stemIndex('bass');
  if (stemHas(st, b)) await want('bass', 'bass', [b], key);
  return out;
}

/**
 * Saca lo que falta de unas pistas, uno tras otro, y lo guarda. note(texto, hecho de 0 a 1) va
 * avisando; stop() dice si hay que parar. Devuelve cuántos ha sacado.
 */
export async function extractAll(key, st, { note = () => {}, stop = () => false, onWorker, redo = false } = {}) {
  const plan = await extractPlan(key, st, { redo });
  if (!plan.length) return 0;
  const NAMES = { all: 'los acordes', guitar: 'la guitarra', piano: 'el piano', other: 'otros', bass: 'el bajo' };
  if (plan.some((x) => x.kind === 'chords')) {
    await chordModel((got, total) => note(`Descargando el modelo de acordes… ${Math.round((got / (total || CHORD_MODEL_BYTES)) * 100)} %`, 0));
  }
  let n = 0, worker = null;
  try {
    for (const [j, it] of plan.entries()) {
      if (stop()) break;
      const pre = `${j + 1}/${plan.length} · ${NAMES[it.id]}`;
      const part = (f) => (j + f) / plan.length;
      const x = await stemsMono(st, it.which, (f) => note(`${pre}: juntando… ${Math.round(f * 100)} %`, part(f * 0.3)));
      if (stop()) break;
      if (it.kind === 'chords') {
        worker ||= chordsWorker();
        const r = await chordsOfAudio(x, OUT_SR, { onStatus: (t) => note(`${pre}: ${t.toLowerCase()}`, part(0.5)), onWorker, worker });
        await aiPut('chords', it.key, { ev: r.ev, from: it.id === 'all' ? 'de las pistas, sin batería ni voz' : `de la pista de ${STEMS[it.which[0]].name.toLowerCase()}`, tuning: r.tuning, at: Date.now() });
      } else {
        const r = await bassOfAudio(x, OUT_SR, { onProgress: (i, m) => note(`${pre}: escuchando… ${Math.round((i / Math.max(1, m)) * 100)} %`, part(0.3 + 0.7 * (i / Math.max(1, m)))) });
        await aiPut('bass', it.key, { ev: r.ev, tuning: r.tuning, at: Date.now() });
      }
      n++;
      note(`${pre}: hecho`, part(1));
    }
  } finally {
    worker?.terminate();
  }
  return n;
}
