import test from 'node:test';
import assert from 'node:assert/strict';
import { Resampler, resample, chunkStarts, OverlapAdd, Tape, packStems, unpackStems, addSeg, sepRuns, missing, STEMS, SEG } from '../js/stems.js';

const sine = (n, f, sr, a = 0.5, ph = 0) => Float32Array.from({ length: n }, (_, i) => a * Math.sin(2 * Math.PI * f * i / sr + ph));
// Amplitud y frecuencia de un seno (por correlación con seno y coseno a f)
const amp = (x, f, sr, from = 200, to = x.length - 200) => {
  let s = 0, c = 0;
  for (let i = from; i < to; i++) { s += x[i] * Math.sin(2 * Math.PI * f * i / sr); c += x[i] * Math.cos(2 * Math.PI * f * i / sr); }
  return 2 * Math.hypot(s, c) / (to - from);
};

test('remuestrear: 48 kHz ↔ 44,1 kHz, con el tono y el volumen de antes y el largo que toca', () => {
  const x = sine(48000, 1000, 48000);
  const [y] = resample([x], 48000, 44100);
  assert.equal(y.length, 44100);
  assert.ok(Math.abs(amp(y, 1000, 44100) - 0.5) < 0.01);
  const [z] = resample([y], 44100, 48000);
  assert.equal(z.length, 48000);
  assert.ok(Math.abs(amp(z, 1000, 48000) - 0.5) < 0.01);
  // Ni se corre: lo de vuelta, igual que lo de ida
  let e = 0;
  for (let i = 500; i < 47500; i++) e = Math.max(e, Math.abs(z[i] - x[i]));
  assert.ok(e < 0.01, `error ${e}`);
  // Al bajar, lo que no cabe (21 kHz > 22,05 kHz… no; 23 kHz) desaparece en vez de volver como otra nota
  const [hi] = resample([sine(48000, 23500, 48000)], 48000, 44100);
  assert.ok(amp(hi, 44100 - 23500, 44100) < 0.02);
});

test('remuestrear por trozos da lo mismo que de una vez', () => {
  const x = sine(30000, 440, 48000, 0.5), y = sine(30000, 660, 48000, 0.3);
  const whole = resample([x, y], 48000, 44100);
  const r = new Resampler(48000, 44100, 2), parts = [];
  for (let i = 0; i < x.length; i += 4097) parts.push(r.push([x.subarray(i, i + 4097), y.subarray(i, i + 4097)]));
  parts.push(r.flush());
  for (let c = 0; c < 2; c++) {
    const got = Float32Array.from(parts.flatMap((p) => [...p[c]]));
    assert.equal(got.length, whole[c].length);
    let e = 0;
    for (let i = 0; i < got.length; i++) e = Math.max(e, Math.abs(got[i] - whole[c][i]));
    assert.ok(e < 1e-5);
  }
});

test('trozos con solape: lo que sale, juntado, es lo que entró (con un modelo que no toca nada)', () => {
  const N = 1000, total = 3456, x = Float32Array.from({ length: total }, (_, i) => Math.sin(i / 7) + 0.1 * (i % 13));
  const starts = chunkStarts(total, N);
  assert.deepEqual(starts, [0, 750, 1500, 2250, 3000]);
  const ola = new OverlapAdd(total, N, 2), out = [new Float32Array(total), new Float32Array(total)];
  starts.forEach((s, i) => {
    const ch = new Float32Array(N); ch.set(x.subarray(s, s + N));
    const fin = ola.add(i, [ch, ch.map((v) => -v)]);
    assert.equal(fin.start, s);
    out[0].set(fin.planes[0], fin.start); out[1].set(fin.planes[1], fin.start);
  });
  for (let i = 0; i < total; i++) { assert.ok(Math.abs(out[0][i] - x[i]) < 1e-5); assert.ok(Math.abs(out[1][i] + x[i]) < 1e-5); }
  assert.deepEqual(chunkStarts(10, SEG), [0]);
});

test('la cinta: cada cosa en su segundo, lo escuchado en tramos y sin huecos de mentira', () => {
  const sr = 1000, t = new Tape(sr);
  const a = sine(2500, 3, sr);
  t.write(500, a, a); // de 0,5 s a 3 s
  t.write(5000, a.subarray(0, 1000), a.subarray(0, 1000)); // de 5 s a 6 s
  assert.deepEqual(t.runs(), [[0.5, 3], [5, 6]]);
  assert.deepEqual(t.runs(1.5), [[0.5, 3]]);
  assert.ok(Math.abs(t.secs() - 3.5) < 1e-9);
  const [L] = t.read(400, 3100);
  assert.equal(L[50], 0);
  assert.ok(Math.abs(L[100 + 1234] - a[1234]) < 1e-4);
  assert.equal(L[2650], 0);
});

test('la cinta encaja lo que vuelve a sonar aunque la posición venga movida', () => {
  const sr = 8000, t = new Tape(sr);
  const song = Float32Array.from({ length: sr * 6 }, (_, i) => Math.sin(i * 0.05) * Math.sin(i * 0.0011) + 0.3 * Math.sin(i * 0.31 + Math.sin(i * 0.0007) * 9));
  t.write(0, song.subarray(0, sr * 4), song.subarray(0, sr * 4));
  // Vuelve a sonar desde el segundo 2, pero la posición de la canción dice 2,23 s
  const piece = song.subarray(sr * 2, sr * 3);
  const off = t.align(Math.round(sr * 2.23), piece, piece, Math.round(sr * 0.4));
  assert.equal(Math.round(sr * 2.23) + off, sr * 2);
  // Sin nada con qué comparar: tal cual
  assert.equal(t.align(sr * 10, piece, piece, 3000), 0);
});

test('lo guardado: los paquetes de cada pista, tal cual, y lo que falta por separar', () => {
  const p = (n, v) => new Uint8Array(n).fill(v);
  const seg = (t0, v) => ({ t0, n: 96000, stems: STEMS.map((_, s) => [p(3, v + s), p(5, v + s), p(1, v)]) });
  let st = addSeg(null, seg(10, 1), 48000, new Uint8Array([9, 8, 7]));
  st = addSeg(st, seg(0, 50), 48000, new Uint8Array([1]));
  assert.deepEqual(st.segs.map((s) => s.t0), [0, 10]);
  const back = unpackStems(packStems(st));
  assert.deepEqual([...back.desc], [9, 8, 7]);
  assert.equal(back.sr, 48000);
  assert.deepEqual(back.segs.map((s) => [s.t0, s.n]), [[0, 96000], [10, 96000]]);
  assert.deepEqual([...back.segs[1].stems[3][1]], [4, 4, 4, 4, 4]);
  assert.deepEqual([...back.segs[0].stems[5][2]], [50]);
  assert.equal(unpackStems(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8])), null);
  // Con la voz en principal y coros, detrás (y lo de antes sigue saliendo igual)
  const pk = (n, v) => Array.from({ length: n }, () => new Uint8Array([v, v]));
  const withSubs = { ...st, subs: { vocals: { segs: [{ t0: 0, n: 96000, stems: [pk(3, 21), pk(3, 22)] }] } } };
  const b2 = unpackStems(packStems(withSubs));
  assert.deepEqual(b2.segs.map((s) => s.stems.map((x) => x.map((p) => [...p]))), back.segs.map((s) => s.stems.map((x) => x.map((p) => [...p]))));
  assert.deepEqual(b2.subs.vocals.segs[0].stems.map((x) => x.map((p) => p[0])), [[21, 21, 21], [22, 22, 22]]);
  assert.equal(b2.subs.vocals.segs[0].n, 96000);
  assert.equal(back.subs, undefined);
  assert.deepEqual(sepRuns(back), [[0, 2], [10, 12]]);
  // Escuchado de 0 a 20: falta de 2 a 10 y de 12 a 20; lo de menos de 2 s, no
  assert.deepEqual(missing([[0, 20]], sepRuns(back)), [[2, 10], [12, 20]]);
  assert.deepEqual(missing([[1, 3.5], [11, 12]], [[0, 2]], 1), [[2, 3.5], [11, 12]]);
  assert.deepEqual(missing([[1, 3.5], [11, 12]], [[0, 2]]), []);
});

test('onnxF64toF32: las constantes float64 de un ONNX pasan a float32, sin cambiar de tamaño', async () => {
  const { onnxF64toF32 } = await import('../js/stems.js');
  // Un ModelProto mínimo: graph(7) { node(1) { name(3), attribute(5) { name(1), t(5) { dims(1), data_type(2)=11, raw_data(9) } } } }
  const vint = (v) => { const o = []; do { let c = v & 127; v >>>= 7; if (v) c |= 128; o.push(c); } while (v); return o; };
  const len = (f, bytes) => [(f << 3) | 2, ...vint(bytes.length), ...bytes];
  const d = new Uint8Array(new Float64Array([0.5, -2.25, 3]).buffer);
  const t = [8, 3, 16, 11, ...len(9, [...d])];
  const at = [...len(1, [...new TextEncoder().encode('value')]), ...len(5, t)];
  const node = [...len(3, [...new TextEncoder().encode('c')]), ...len(5, at)];
  const model = new Uint8Array([8, 8, ...len(7, len(1, node))]);
  const n0 = model.length;
  assert.equal(onnxF64toF32(model), 1);
  assert.equal(model.length, n0);
  // El tensor, ya en float32: data_type 1 y los tres valores
  const s = [...model].join(',');
  assert.ok(s.includes('16,1,74,12,'), 'data_type FLOAT y raw_data de 12 bytes');
  const p = [...model].findIndex((_, k) => model[k] === 74 && model[k + 1] === 12) + 2;
  assert.deepEqual([...new Float32Array(model.slice(p, p + 12).buffer)], [0.5, -2.25, 3]);
  assert.equal(onnxF64toF32(model), 0, 'ya no queda ninguna');
});

test('pistas recortadas: has y «el resto» se guardan y se leen; se ven solo las que hay', async () => {
  const { visibleParts, REST, PARTS } = await import('../js/stems.js');
  const { applyKeep, wanted, trims } = await import('../js/stems-keep.js');
  const pk = (n, v) => Array.from({ length: n }, (_, i) => new Uint8Array([v, i]));
  const st = { sr: 48000, desc: new Uint8Array([1, 2]), segs: [{ t0: 0, n: 1920, stems: STEMS.map((_, s) => pk(2, s)) }],
    subs: { vocals: { segs: [{ t0: 0, n: 1920, stems: [pk(2, 10), pk(2, 11)] }] } } };
  assert.deepEqual(visibleParts(st).map((p) => p.id), ['drums', 'bass', 'other', 'vocals.lead', 'vocals.back', 'guitar', 'piano']);
  // Solo el bajo y los coros
  const keep = { mode: 'some', parts: ['bass', 'vocals.back'] };
  assert.ok(trims(st, keep));
  const out = await applyKeep(st, keep);
  assert.deepEqual(out.has, [1, 7]);
  assert.deepEqual(out.segs[0].stems.map((p) => p.length), [0, 2, 0, 0, 0, 0]);
  assert.deepEqual(out.subs.vocals.segs[0].stems.map((p) => p.length), [0, 2]);
  const back = unpackStems(packStems(out));
  assert.deepEqual(back.has, [1, 7]);
  assert.deepEqual(visibleParts(back).map((p) => p.id), ['bass', 'vocals.back']);
  assert.ok(!trims(back, keep), 'ya está como se quiere');
  // Con «el resto» guardado (y su configuración de Opus)
  const mixed = { ...st, subs: undefined, has: [3], segs: [{ t0: 0, n: 1920, stems: STEMS.map((_, s) => (s === 3 ? pk(2, 3) : [])) }], rest: { desc: new Uint8Array([9]), segs: [{ t0: 0, n: 1920, stems: [pk(2, 20)] }] } };
  const r = unpackStems(packStems(mixed));
  assert.deepEqual([...r.rest.desc], [9]);
  assert.deepEqual([...r.rest.segs[0].stems[0][1]], [20, 1]);
  assert.deepEqual(visibleParts(r).map((p) => p.id), ['vocals', 'rest']);
  assert.ok(wanted({ mode: 'mix' }).has(REST.i) && PARTS.at(-1) === REST);
  assert.equal(await applyKeep(st, { mode: 'none' }), null);
  assert.equal(await applyKeep(st, { mode: 'all' }), st);
});

test('la tarjeta gráfica: se pide la potente y se nombra corto', async () => {
  const { gpuAdapter, gpuName } = await import('../js/stems.js');
  assert.equal(gpuName({ info: { vendor: 'nvidia' } }), 'NVIDIA');
  assert.equal(gpuName({ info: { vendor: 'intel' } }), 'Intel');
  assert.equal(gpuName({ info: { vendor: 'mesa' } }), 'Mesa');
  assert.equal(gpuName(null), '');
  const asked = [];
  const old = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async (o) => { asked.push(o?.powerPreference); return o ? null : { info: { vendor: 'intel' } }; } } } });
  try {
    assert.equal(gpuName(await gpuAdapter()), 'Intel'); // si la potente no la da, la que haya
    assert.deepEqual(asked, ['high-performance', undefined]);
  } finally { if (old) Object.defineProperty(globalThis, 'navigator', old); else delete globalThis.navigator; }
  // Dos tarjetas distintas: las dos (la potente primero); si las dos preferencias dan la misma, una
  const two = { nvidia: { info: { vendor: 'nvidia', architecture: 'ada' }, features: new Set(['shader-f16']) }, intel: { info: { vendor: 'intel', architecture: 'gen-12lp' }, features: new Set() } };
  const { gpuList } = await import('../js/stems.js');
  for (const [lp, want] of [['intel', [['high-performance', 'NVIDIA', true], ['low-power', 'Intel', false]]], ['nvidia', [['high-performance', 'NVIDIA', true]]]]) {
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { gpu: { requestAdapter: async (o) => (o?.powerPreference === 'low-power' ? two[lp] : two.nvidia) } } });
    try { assert.deepEqual((await gpuList()).map((g) => [g.pref, g.name, g.f16]), want); } finally { if (old) Object.defineProperty(globalThis, 'navigator', old); else delete globalThis.navigator; }
  }
  try { /* nada */ } finally { if (old) Object.defineProperty(globalThis, 'navigator', old); else delete globalThis.navigator; }
});

test('dónde suena una pista: de dB a 0..1, cada una comparada consigo misma', async () => {
  const { levelsNorm } = await import('../js/stem-player.js').catch(() => ({}));
  if (!levelsNorm) return; // stem-player.js necesita el navegador (AudioBuffer…)
  const db = Float32Array.from([-90, -70, -60, -20, -18, -20, NaN, -35]);
  const v = [...levelsNorm(db)];
  assert.deepEqual(v.slice(0, 3), [0, 0, 0]); // silencio y lo que se cuela
  assert.ok(v[3] > 0.9 && v[4] === 1);
  assert.equal(v[6], 0); // aún sin medir
  assert.ok(v[7] > 0.3 && v[7] < 0.6);
});
