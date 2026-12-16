import test from 'node:test';
import assert from 'node:assert/strict';
import { detectChords, Chromagram, STEP, keyOf, clock } from '../js/harmony.js';
import { Sep } from '../js/sep.js';

const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const name = (g) => NAMES[g.root] + g.suffix;
const rng = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
/** Notas de un acorde (pc) con su peso. */
const CH = { Am: [[9, 1], [0, 0.8], [4, 0.9]], F: [[5, 1], [9, 0.8], [0, 0.9]], C: [[0, 1], [4, 0.8], [7, 0.9]], G: [[7, 1], [11, 0.8], [2, 0.9]], G7: [[7, 1], [11, 0.8], [2, 0.9], [5, 0.7]], Dm: [[2, 1], [5, 0.8], [9, 0.9]] };

test('acordes: una progresión con ruido sale entera, en su sitio y sin saltos', () => {
  const rand = rng(5), prog = ['Am', 'F', 'C', 'G', 'Am', 'F', 'C', 'G'], len = 20; // 2 s cada uno
  const g = new Chromagram();
  prog.forEach((c, k) => {
    for (let s = 0; s < len; s++) {
      const v = new Float64Array(12).map(() => rand() * 0.25); // ruido y notas de paso
      for (const [pc, w] of CH[c]) v[pc] += w;
      if (rand() < 0.1) v[Math.floor(rand() * 12)] += 0.8; // alguna nota suelta fuerte
      g.add((k * len + s) * STEP, v);
    }
  });
  const { segs } = g.detect();
  assert.deepEqual(segs.map(name), prog, segs.map((x) => `${clock(x.t0)} ${name(x)}`).join(' '));
  segs.forEach((x, k) => assert.ok(Math.abs(x.t0 - k * 2) <= 0.3, `${name(x)} empieza en ${x.t0}`));
  assert.ok(Math.abs(g.secs() - 16) < 0.2);
});

test('acordes: séptimas, huecos sin escuchar y la tonalidad', () => {
  const g = new Chromagram();
  const put = (c, from, n) => { for (let s = 0; s < n; s++) { const v = new Float64Array(12); for (const [pc, w] of CH[c]) v[pc] += w; g.add((from + s) * STEP, v); } };
  put('C', 0, 20); put('Dm', 20, 20); put('G7', 40, 20); put('C', 80, 20); // de 6 a 8 s, sin escuchar
  const { segs, key } = g.detect();
  assert.deepEqual(segs.map(name), ['C', 'Dm', 'G7', 'C']);
  assert.ok(Math.abs(segs[2].t1 - 6) < 0.15 && Math.abs(segs[3].t0 - 8) < 0.15, 'el hueco corta');
  assert.deepEqual(key, { pc: 0, minor: false }, 'Do mayor');
  assert.equal(keyOf([null]), null);
  assert.equal(clock(65.4), '1:05');
});

test('acordes: del audio, pasando por el motor (con el bajo y sus armónicos)', () => {
  const SR = 44100, secs = 8, n = SR * secs;
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  // Am F C G, 2 s cada uno: tríada en la 4.ª octava, con armónicos, y el bajo en la raíz
  const prog = [[57, [69, 72, 76]], [53, [65, 69, 72]], [48, [64, 67, 72]], [55, [67, 71, 74]]];
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const [bass, notes] = prog[Math.floor(i / (2 * SR)) % 4];
    let v = 0.25 * Math.sin(2 * Math.PI * hz(bass - 12) * i / SR);
    for (const m of notes) for (let h = 1; h <= 4; h++) v += (0.12 / h) * Math.sin(2 * Math.PI * hz(m) * h * i / SR);
    x[i] = v * 0.6;
  }
  const s = new Sep(SR), g = new Chromagram(), o = new Float32Array(128), o2 = new Float32Array(128);
  for (let i = 0; i + 128 <= n; i += 128) {
    s.run(x.subarray(i, i + 128), x.subarray(i, i + 128), o, o2);
    if (s.tickHops >= 8) { const t = s.takeTick(); g.add((i + 128 - s.delay) / SR - (8 * 512) / SR / 2, t.chroma); }
  }
  const { segs, key } = g.detect();
  assert.deepEqual(segs.map(name), ['Am', 'F', 'C', 'G'], segs.map((z) => `${z.t0.toFixed(1)} ${name(z)}`).join(' '));
  segs.slice(1).forEach((z, k) => assert.ok(Math.abs(z.t0 - (k + 1) * 2) <= 0.3, `${name(z)} en ${z.t0}`));
  assert.ok(key && [[0, false], [9, true]].some(([pc, m]) => key.pc === pc && key.minor === m), `Do mayor o La menor: ${JSON.stringify(key)}`);
});
