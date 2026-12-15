import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newMix, mixFrom, savedOf, parseSaved, cellGains, regrid, addF, addP, removeF, removeP, moveF, moveP, canAddF, canAddP,
  toggleCell, invert, clearSel, tagOn, toggleTag, addTag, renameTag, removeTag, mixerSupport, FSEP, PSEP, SOFT,
} from '../js/mixer.js';
import { Sep } from '../js/sep.js';

const sel = (m, ...cells) => cells.reduce((x, i) => toggleCell(x, i), m);
const on = (m) => m.sel.flatMap((s, i) => (s ? [i] : []));

test('rejilla de entrada: 3×3, sin marcas, suena todo; no hace falta guardarla', () => {
  const m = newMix();
  assert.equal(m.sel.length, 9);
  assert.deepEqual(cellGains(m), new Array(9).fill(1));
  assert.equal(savedOf(m), null);
  assert.deepEqual(mixFrom(null), m);
});

test('aislar quita lo no marcado; realzar lo deja más bajo', () => {
  const m = sel(newMix(), 1, 4);
  assert.deepEqual(cellGains(m), [0, 1, 0, 0, 1, 0, 0, 0, 0]);
  assert.deepEqual(cellGains(m, true), [SOFT, 1, SOFT, SOFT, 1, SOFT, SOFT, SOFT, SOFT]);
  assert.deepEqual(on(invert(m)), [0, 2, 3, 5, 6, 7, 8]);
  assert.deepEqual(on(clearSel(m)), []);
});

test('etiquetas: se crean con lo marcado, marcan sus casillas y se suman', () => {
  let m = addTag(sel(newMix(), 4), ' Voz principal ');
  m = addTag(sel(clearSel(m), 1), 'Bajo');
  m = clearSel(m);
  assert.deepEqual(m.tags, [{ name: 'Voz principal', cells: [4] }, { name: 'Bajo', cells: [1] }]);
  m = toggleTag(m, 0);
  assert.deepEqual(on(m), [4]);
  assert.ok(tagOn(m, m.tags[0]) && !tagOn(m, m.tags[1]));
  m = toggleTag(m, 1);
  assert.deepEqual(on(m), [1, 4]);
  m = toggleTag(m, 0);
  assert.deepEqual(on(m), [1]);
  // Mismo nombre: la sustituye; sin nada marcado o sin nombre, nada
  assert.deepEqual(addTag(sel(clearSel(m), 7, 4), 'voz principal').tags[0], { name: 'voz principal', cells: [4, 7] });
  const none = clearSel(m);
  assert.equal(addTag(none, 'Otra'), none);
  assert.equal(addTag(m, '  '), m);
  assert.equal(renameTag(m, 0, 'Voz').tags[0].name, 'Voz');
  assert.equal(renameTag(m, 0, 'bajo'), m, 'no repite nombre');
  assert.deepEqual(removeTag(m, 0).tags, [{ name: 'Bajo', cells: [1] }]);
});

test('al partir una casilla, las dos mitades conservan marca y etiquetas; al juntar, la del centro', () => {
  let m = addTag(sel(newMix(), 4), 'Voz');
  m = addF(m, 1200);
  assert.deepEqual(m.fc, [180, 1200, 5000]);
  assert.deepEqual(on(m), [4, 7]);
  assert.deepEqual(m.tags[0].cells, [4, 7]);
  m = addP(m, 0.6);
  assert.deepEqual(m.pc, [-0.3, 0.3, 0.6]);
  assert.deepEqual(m.tags[0].cells, [5, 9]);
  m = removeF(removeP(m, 2), 1);
  assert.deepEqual(m, addTag(sel(newMix(), 4), 'Voz'));
});

test('los cortes no se juntan ni se salen', () => {
  const m = newMix();
  assert.equal(canAddF(m, 190), false);
  assert.equal(canAddF(m, 180 * FSEP + 1), true);
  assert.equal(canAddF(m, 20), false);
  assert.equal(canAddP(m, 0.35), false);
  assert.equal(canAddP(m, 0.95), false);
  assert.equal(addF(m, 190), m);
  assert.equal(moveF(m, 0, 10000).fc[0], 5000 / FSEP);
  assert.equal(moveF(m, 0, 1).fc[0], 40);
  assert.equal(moveP(m, 1, -1).pc[1], -0.3 + PSEP);
  assert.deepEqual(regrid(m, m.fc, m.pc), m);
});

test('lo guardado se valida y vuelve igual', () => {
  assert.equal(parseSaved(null), null);
  assert.equal(parseSaved({ fc: [5000, 180], pc: [-0.3, 0.3] }), null);
  assert.deepEqual(parseSaved({ fc: [180], pc: [], tags: [{ name: ' A ', cells: [1, 1, 0, 9, 'x'] }, { name: '', cells: [0] }, { name: 'B', cells: [] }] }),
    { fc: [180], pc: [], tags: [{ name: 'A', cells: [0, 1] }] });
  const m = addTag(sel(addF(newMix(), 1200), 4), 'Voz');
  const back = mixFrom(JSON.parse(JSON.stringify(savedOf(m))));
  assert.deepEqual(back, clearSel(m));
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
