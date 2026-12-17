import test from 'node:test';
import assert from 'node:assert/strict';
import { cqtFeatures, estimateTuning, chordInput, decodeChords, chordOf, CHORD_SR, CHORD_BINS, FRAME_SECS, fft, halve } from '../js/chords-ai.js';

const tone = (hz, secs, cents = 0) => {
  const n = Math.round(secs * CHORD_SR), y = new Float32Array(n), f = hz * 2 ** (cents / 1200);
  for (let i = 0; i < n; i++) y[i] = 0.3 * Math.sin((2 * Math.PI * f * i) / CHORD_SR);
  return y;
};
// La casilla del modelo de una frecuencia: 36 por octava desde Do1 (32,7 Hz)
const binOf = (hz) => Math.round(36 * Math.log2(hz / 32.703195662574829));

test('FFT: un seno da su casilla', () => {
  const n = 64, re = new Float64Array(n), im = new Float64Array(n);
  for (let i = 0; i < n; i++) re[i] = Math.cos((2 * Math.PI * 5 * i) / n);
  fft(re, im);
  assert.ok(Math.abs(re[5] - 32) < 1e-9 && Math.abs(re[59] - 32) < 1e-9 && Math.abs(re[6]) < 1e-9);
});

test('bajar a la mitad: lo grave pasa igual, lo agudo se va', () => {
  const lo = halve(tone(500, 1)), hi = halve(tone(9000, 1));
  const rms = (x) => Math.sqrt(x.slice(200, -200).reduce((a, v) => a + v * v, 0) / (x.length - 400));
  assert.ok(Math.abs(rms(lo) - 0.3 / Math.SQRT2) < 0.005, `500 Hz: ${rms(lo)}`);
  assert.ok(rms(hi) < 0.003, `9 kHz: ${rms(hi)}`);
});

test('espectro: cada nota en su casilla, en todas las octavas', () => {
  for (const hz of [55, 220, 440, 1760, 3520]) {
    const f = cqtFeatures(tone(hz, 1)), t = Math.floor(f.length / CHORD_BINS / 2);
    const row = f.subarray(t * CHORD_BINS, (t + 1) * CHORD_BINS);
    let best = 0;
    for (let k = 1; k < CHORD_BINS; k++) if (row[k] > row[best]) best = k;
    assert.equal(best, binOf(hz), `${hz} Hz`);
  }
});

test('afinación: un cuarto de semitono alto (como librosa: casillas de tercio de semitono)', () => {
  assert.ok(Math.abs(estimateTuning(cqtFeatures(tone(440, 2)))) <= 0.03);
  const t = chordInput(tone(440, 2, 25)).tuning; // +0,75 casillas → -0,25
  assert.ok(Math.abs(t + 0.25) <= 0.05, `${t}`);
});

test('Viterbi: cambia de acorde solo si compensa', () => {
  const cfg = { chords: ['N', 'C:maj', 'A:min'], heads: [[0, 0, -1, -1, -1, -1], [1, 1, 0, -1, -1, -1], [2, 10, 0, -1, -1, -1]], change_penalty: 30 };
  const frames = 100, dims = [73, 13, 4, 4, 3, 3], outs = dims.map((d) => new Float32Array(frames * d).fill(1e-3));
  for (let t = 0; t < frames; t++) {
    const tri = t < 50 || (t >= 70 && t < 72) ? 1 : 2; // un parpadeo de dos casillas no cuenta
    outs[0][t * 73 + tri] = 0.99; outs[1][t * 13 + (tri === 1 ? 1 : 10)] = 0.99; outs[2][t * 4] = 0.99;
  }
  const r = decodeChords(outs, frames, cfg);
  // Como el original, empieza en «sin acorde» (la primera casilla)
  assert.deepEqual(r.map((x) => x.label), ['N', 'C:maj', 'A:min']);
  assert.ok(Math.abs(r[2].t - 50 * FRAME_SECS) < 1e-9 && Math.abs(r.reduce((a, x) => a + x.d, 0) - frames * FRAME_SECS) < 1e-9);
});

test('etiquetas del modelo → acordes de las hojas', () => {
  assert.deepEqual(chordOf('C:maj/3'), { root: 0, suffix: '', bass: 4 });
  assert.deepEqual(chordOf('A:min7'), { root: 9, suffix: 'm7', bass: null });
  assert.deepEqual(chordOf('Bb:hdim7'), { root: 10, suffix: 'm7b5', bass: null });
  assert.deepEqual(chordOf('G:sus4(b7)'), { root: 7, suffix: '7sus4', bass: null });
  assert.deepEqual(chordOf('F#:min/b7'), { root: 6, suffix: 'm', bass: 4 });
  assert.equal(chordOf('N'), null);
});
