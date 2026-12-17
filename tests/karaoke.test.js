import { test } from 'node:test';
import assert from 'node:assert/strict';
import { stft2, istft2, features, normFrames, applyMask, framesOf, chunkPlan, KaraokeJoin, K_BINS, K_FEAT, K_HOP, K_SR } from '../js/karaoke.js';

const noise = (n, seed) => { let s = seed; const x = new Float32Array(n); for (let i = 0; i < n; i++) { s = (s * 1103515245 + 12345) >>> 0; x[i] = s / 2 ** 31 - 1; } return x; };
const maxDiff = (a, b) => { let m = 0; for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i])); return m; };

test('STFT y vuelta: sale lo mismo', () => {
  const n = 9000, L = noise(n, 1), R = noise(n, 2);
  const S = stft2(L, R);
  assert.equal(S.T, framesOf(n));
  const [l, r] = istft2(S, n);
  assert.ok(maxDiff(L, l) < 1e-4, `izquierda ${maxDiff(L, l)}`);
  assert.ok(maxDiff(R, r) < 1e-4, `derecha ${maxDiff(R, r)}`);
});

test('STFT: un seno a 1 kHz en la izquierda, nada en la derecha', () => {
  const n = 8192, f0 = (K_SR * 93) / 2048; // justo en la casilla 93
  const L = new Float32Array(n).map((_, i) => Math.sin((2 * Math.PI * f0 * i) / K_SR)), R = new Float32Array(n);
  const S = stft2(L, R), t = 5, o = t * K_BINS;
  const mag = (c, f) => Math.hypot(S.re[c][o + f], S.im[c][o + f]);
  assert.ok(Math.abs(mag(0, 93) - 512) < 1, `pico ${mag(0, 93)}`); // N/4 con Hann
  assert.ok(mag(0, 200) < 1e-3 && mag(1, 93) < 1e-3);
});

test('features y máscara: el orden de lo que entra y sale del modelo', () => {
  const L = noise(2000, 3), R = noise(2000, 4), S = stft2(L, R), T = S.T;
  const F = features(S);
  assert.equal(F.length, T * K_FEAT);
  const t = 2, f = 7;
  assert.equal(F[t * K_FEAT + (2 * f + 1) * 2], S.re[1][t * K_BINS + f]);
  assert.equal(F[t * K_FEAT + (2 * f) * 2 + 1], S.im[0][t * K_BINS + f]);
  // Máscara 1 en la izquierda, i en la derecha
  const M = new Float32Array(2 * K_BINS * T * 2);
  for (let ff = 0; ff < K_BINS; ff++) for (let tt = 0; tt < T; tt++) { M[((2 * ff) * T + tt) * 2] = 1; M[((2 * ff + 1) * T + tt) * 2 + 1] = 1; }
  const Y = applyMask(S, M), k = t * K_BINS + f;
  assert.equal(Y.re[0][k], S.re[0][k]);
  assert.ok(Math.abs(Y.re[1][k] + S.im[1][k]) < 1e-6 && Math.abs(Y.im[1][k] - S.re[1][k]) < 1e-6);
});

test('trozos con solape: con la máscara 1, la principal es todo y los coros nada', () => {
  const n = 30000, L = noise(n, 5), R = noise(n, 6), chunk = 4410 * 2;
  const p = chunkPlan(n, chunk);
  assert.ok(p.total >= n + 2 * p.pad);
  const j = new KaraokeJoin(L, R, chunk);
  for (let i = 0; i < p.count; i++) j.add(i, j.input(i));
  const { lead, back } = j.result();
  assert.ok(maxDiff(lead[0], L) < 1e-5 && maxDiff(lead[1], R) < 1e-5);
  assert.ok(Math.max(...back[0].map(Math.abs)) < 1e-5);
  assert.equal(K_HOP, 441);
});

test('normFrames: cada trama a la misma norma (en media precisión no se desborda), sin cambiar sus proporciones', () => {
  const T = 3, f = new Float32Array(T * K_FEAT);
  for (let i = 0; i < K_FEAT; i++) { f[i] = 400 * Math.sin(i); f[K_FEAT + i] = 1e-3 * Math.cos(i); }
  f[5] = 1e-9; // casi nada, al lado de lo fuerte: a cero
  const ratio = f[1] / f[2];
  normFrames(f, T);
  for (let t = 0; t < 2; t++) {
    let s = 0; for (let i = 0; i < K_FEAT; i++) s += f[t * K_FEAT + i] ** 2;
    assert.ok(Math.abs(Math.sqrt(s) - 64) < 0.05, `trama ${t}: ${Math.sqrt(s)}`);
  }
  assert.ok(Math.abs(f[1] / f[2] - ratio) < 1e-4);
  assert.equal(f[5], 0);
  assert.ok(f.subarray(2 * K_FEAT).every((x) => x === 0), 'el silencio sigue en silencio');
  assert.ok(f.every((x) => Math.abs(x) < 255), 'nada que al cuadrado pase de lo que cabe en f16');
});
