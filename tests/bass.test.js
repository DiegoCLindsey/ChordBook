import { test } from 'node:test';
import assert from 'node:assert/strict';
import { bassLine } from '../js/bass.js';

// Una línea de bajo: [midi, empieza, dura] (pulsada: sube de golpe y se apaga), 20 cents alta
const LINE = [[28, 0.2, 0.9], [33, 1.2, 0.22], [33, 1.45, 0.22], [33, 1.7, 0.22], [33, 1.95, 0.22], [38, 2.3, 0.5], [36, 2.9, 0.4], [40, 3.4, 0.6]];
function synth(sr = 48000, secs = 4.2) {
  const x = new Float32Array(Math.round(sr * secs));
  for (const [m, t0, d] of LINE) {
    const f = 440 * 2 ** ((m + 0.2 - 69) / 12);
    for (let i = Math.round(t0 * sr); i < Math.round((t0 + d) * sr); i++) {
      const t = i / sr - t0;
      const env = Math.min(1, t / 0.005) * Math.exp(-t * 2.5) * Math.min(1, (d - t) / 0.01);
      let v = 0;
      for (let h = 1; h <= 5; h++) v += Math.sin(2 * Math.PI * f * h * t) / h;
      x[i] += 0.3 * env * v;
    }
  }
  return x;
}

test('bajo: las notas, las repetidas por separado y la afinación', async () => {
  const { notes, tuning } = await bassLine(synth(), 48000);
  assert.ok(Math.abs(tuning - 0.2) < 0.05, `afinación ${tuning}`);
  assert.deepEqual(notes.map((n) => n.midi), LINE.map((l) => l[0]));
  notes.forEach((n, i) => {
    assert.ok(Math.abs(n.t - LINE[i][1]) < 0.06, `nota ${i}: empieza en ${n.t} (${LINE[i][1]})`);
    assert.ok(Math.abs(n.d - LINE[i][2]) < 0.12, `nota ${i}: dura ${n.d} (${LINE[i][2]})`);
  });
});

test('bajo: silencio, nada', async () => {
  const { notes } = await bassLine(new Float32Array(48000), 48000);
  assert.deepEqual(notes, []);
});

test('acordes al golpe del bajo: su nota antes que la más cercana', async () => {
  const { snapChords } = await import('../js/bass.js');
  const ev = [[0.1, 1.9, 0, ''], [2.15, 1.8, 9, 'm'], [3.95, 2, 5, '', 9]];
  // El bajo: Do en 0, La en 2,0 (y un Mi de paso en 2,1), La en 4,05 (el bajo del F/A), Fa en 3,9
  const bass = [[0, 0.5, 0], [2.0, 0.1, 9], [2.1, 0.3, 4], [3.9, 0.1, 5], [4.05, 0.5, 9]];
  const r = snapChords(ev, bass);
  assert.deepEqual(r.map((e) => e[0]), [0, 2, 4.05]);
  assert.deepEqual(r.map((e) => e[1]), [2, 2.05, 1.9]);
  // Sin bajo cerca: se queda
  assert.deepEqual(snapChords([[1, 1, 0, '']], [[3, 1, 0]]).map((e) => e[0]), [1]);
});
