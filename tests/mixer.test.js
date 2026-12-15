import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newGrid, parseGrid, cellGains, regrid, addF, addP, removeF, removeP, moveF, moveP, canAddF, canAddP,
  cellName, describe, mixerSupport, FSEP, PSEP,
} from '../js/mixer.js';
import { Sep } from '../js/sep.js';

test('rejilla de entrada: 3×3, sin marcas, suena todo', () => {
  const g = newGrid();
  assert.equal(g.marks.length, 9);
  assert.deepEqual(cellGains(g), new Array(9).fill(1));
  assert.equal(describe(g).lead, 'Suena todo');
  assert.equal(cellName(g, 1, 1), 'voz');
  assert.equal(cellName(g, 0, 1), 'bajo y bombo');
  assert.equal(cellName(g, 2, 0), 'izquierda agudos (>5 kHz)');
});

test('oír lo marcado y quitar lo marcado', () => {
  const g = { ...newGrid(), marks: [false, true, false, false, true, false, false, false, false] };
  assert.deepEqual(cellGains(g), [0, 1, 0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(describe(g), { lead: 'Suena solo', names: ['bajo y bombo', 'voz'] });
  const q = { ...g, mode: 'quitar' };
  assert.deepEqual(cellGains(q), [1, 0, 1, 1, 0, 1, 1, 1, 1]);
  assert.equal(describe(q).lead, 'Suena todo menos');
});

test('al partir una casilla, las dos mitades conservan su marca; al juntar, la del centro', () => {
  let g = { ...newGrid(), marks: [false, false, false, false, true, false, false, false, false] };
  g = addF(g, 1200);
  assert.deepEqual(g.fc, [180, 1200, 5000]);
  assert.deepEqual(g.marks, [false, false, false, false, true, false, false, true, false, false, false, false]);
  g = addP(g, 0.6);
  assert.deepEqual(g.pc, [-0.3, 0.3, 0.6]);
  assert.equal(g.marks.length, 16);
  assert.ok(g.marks[1 * 4 + 1] && g.marks[2 * 4 + 1]);
  g = removeF(removeP(g, 2), 1);
  assert.deepEqual(g, { ...newGrid(), marks: [false, false, false, false, true, false, false, false, false] });
});

test('los cortes no se juntan ni se salen', () => {
  const g = newGrid();
  assert.equal(canAddF(g, 190), false);
  assert.equal(canAddF(g, 180 * FSEP + 1), true);
  assert.equal(canAddF(g, 20), false);
  assert.equal(canAddP(g, 0.35), false);
  assert.equal(canAddP(g, 0.95), false);
  assert.equal(addF(g, 190), g);
  assert.equal(moveF(g, 0, 10000).fc[0], 5000 / FSEP);
  assert.equal(moveF(g, 0, 1).fc[0], 40);
  assert.equal(moveP(g, 1, -1).pc[1], -0.3 + PSEP);
  assert.deepEqual(regrid(g, g.fc, g.pc), g);
});

test('lo guardado se valida', () => {
  assert.deepEqual(parseGrid(null), newGrid());
  assert.deepEqual(parseGrid({ fc: [5000, 180], pc: [-0.3, 0.3] }), newGrid());
  assert.deepEqual(parseGrid({ fc: [180], pc: [], marks: [true, 'x'], mode: 'quitar' }), { fc: [180], pc: [], marks: [true, true], mode: 'quitar' });
  assert.deepEqual(parseGrid({ fc: [180], pc: [], marks: [true] }).marks, [false, false]);
});

test('el mezclador solo se ofrece en Chromium de ordenador con captura', () => {
  const md = { getDisplayMedia() {} };
  const brands = [{ brand: 'Chromium', version: '140' }, { brand: 'Google Chrome', version: '140' }];
  assert.deepEqual(mixerSupport({ userAgentData: { brands, mobile: false }, mediaDevices: md, userAgent: 'X11' }), { ok: true, mobile: false });
  assert.deepEqual(mixerSupport({ userAgentData: { brands, mobile: true }, mediaDevices: {}, userAgent: 'Android' }), { ok: false, mobile: true });
  assert.equal(mixerSupport({ mediaDevices: md, userAgent: 'Firefox' }).ok, false);
  assert.equal(mixerSupport({ mediaDevices: md, userAgent: 'Mozilla/5.0 (iPad) Safari' }).mobile, true);
  assert.equal(mixerSupport(undefined).ok, false);
});

// ---------- Motor ----------
const SR = 44100;
function render(sep, L, R) {
  const oL = new Float32Array(L.length), oR = new Float32Array(L.length);
  for (let i = 0; i < L.length; i += 128) sep.run(L.subarray(i, i + 128), R.subarray(i, i + 128), oL.subarray(i, i + 128), oR.subarray(i, i + 128));
  return [oL, oR];
}
const rms = (a, from) => Math.sqrt(a.subarray(from).reduce((s, x) => s + x * x, 0) / (a.length - from));
const tone = (f, n, g = 0.5) => Float32Array.from({ length: n }, (_, i) => g * Math.sin(2 * Math.PI * f * i / SR));

test('motor: sin tocar nada devuelve lo mismo (con 2048 muestras de retardo)', () => {
  const n = 128 * 200;
  const L = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * 0.4 + Math.sin(i * 0.31) * 0.2);
  const R = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.07) * 0.3 + Math.sin(i * 0.31) * 0.2);
  const sep = new Sep(SR);
  const [oL, oR] = render(sep, L, R);
  let err = 0;
  for (let i = 4096; i < n; i++) err = Math.max(err, Math.abs(oL[i] - L[i - 2048]), Math.abs(oR[i] - R[i - 2048]));
  assert.ok(err < 1e-4, `error ${err}`);
});

test('motor: cada cosa va a su casilla (posición y frecuencia)', () => {
  const n = 128 * 400, from = 8192;
  const cells = (on) => ({ fc: [180, 5000], pc: [-0.3, 0.3], cells: [...Array(9)].map((_, i) => Number(on.includes(i))) });
  const run = (L, R, on) => { const s = new Sep(SR); s.set(cells(on)); return render(s, L, R); };
  // Un tono de 1 kHz en el centro: está en «voz» (4) y no en «bajo y bombo» (1) ni a la izquierda (3).
  const c = tone(1000, n);
  const ref = rms(c, from);
  assert.ok(rms(run(c, c, [4])[0], from) > ref * 0.95);
  assert.ok(rms(run(c, c, [1, 3, 5])[0], from) < ref * 0.05);
  // Un bajo de 80 Hz en el centro, en «bajo y bombo».
  const b = tone(80, n);
  assert.ok(rms(run(b, b, [1])[0], from) > rms(b, from) * 0.9);
  assert.ok(rms(run(b, b, [4])[0], from) < rms(b, from) * 0.1);
  // Una guitarra de 600 Hz solo a la izquierda: medios izquierda (3).
  const g = tone(600, n), z = new Float32Array(n);
  assert.ok(rms(run(g, z, [3])[0], from) > rms(g, from) * 0.95);
  assert.ok(rms(run(g, z, [4, 5])[0], from) < rms(g, from) * 0.05);
});
