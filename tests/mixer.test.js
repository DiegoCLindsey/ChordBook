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

// ---------- Mapa de calor ----------
import { HEAT_F, HEAT_P, HEAT_V, packHeat, mergeHeat, heatValues, parseHeat, proposeCuts } from '../js/mixer.js';

const rowOf = (hz) => Math.floor(Math.log(hz / 30) / Math.log(16000 / 30) * HEAT_F);
const colOf = (pan) => Math.min(HEAT_P - 1, Math.floor((pan + 1) / 2 * HEAT_P));
/** Un mapa con «instrumentos»: [pan, desde Hz, hasta Hz, energía]. */
function fakeHeat(parts) {
  const h = new Float64Array(HEAT_F * HEAT_P);
  for (const [pan, f0, f1, e] of parts) for (let f = rowOf(f0); f <= rowOf(f1); f++) h[f * HEAT_P + colOf(pan)] += e;
  return h;
}

test('mapa de calor: se guarda en poco, se lee igual y se va juntando por segundos', () => {
  const a = packHeat(fakeHeat([[0, 100, 1000, 1]]), 30);
  assert.equal(a.v, HEAT_V);
  assert.equal(a.secs, 30);
  assert.ok(a.data.length < 2000);
  assert.deepEqual(parseHeat(JSON.parse(JSON.stringify(a))), a);
  assert.equal(parseHeat({ ...a, v: HEAT_V + 1 }), null, 'otra versión del cálculo: se rehace');
  assert.equal(parseHeat({ ...a, data: 'AAAA' }), null);
  const va = heatValues(a);
  assert.ok(Math.abs(va.reduce((t, v) => t + v, 0) - 1) < 1e-9);
  // 30 s de una cosa y 10 s de otra: la segunda pesa un cuarto
  const m = mergeHeat(a, fakeHeat([[0.9, 3000, 6000, 1]]), 10);
  assert.equal(m.secs, 40);
  const vm = heatValues(m);
  const right = vm.reduce((t, v, i) => t + (i % HEAT_P === colOf(0.9) ? v : 0), 0);
  assert.ok(Math.abs(right - 0.25) < 0.03, `la parte nueva pesa ${right}`);
  assert.equal(mergeHeat(a, null, 0), a);
  assert.equal(mergeHeat(null, null, 0), null);
});

test('proponer cortes: una columna por grupo a lo ancho y franjas donde cambia el reparto', () => {
  // Guitarra a la izquierda (150 Hz-5 kHz), voz y bajo en el centro, platos a la derecha (arriba)
  const heat = packHeat(fakeHeat([[-0.8, 150, 5000, 1], [0, 40, 5000, 2], [0.75, 150, 12000, 0.6]]), 60);
  const { fc, pc } = proposeCuts(heat);
  assert.equal(pc.length, 2, `dos cortes de posición: ${pc}`);
  assert.ok(pc[0] > -0.8 && pc[0] < 0 && pc[1] > 0 && pc[1] < 0.75, `entre los grupos: ${pc}`);
  assert.ok(fc.some((f) => f > 90 && f < 220), `un corte donde empiezan los lados (~150 Hz): ${fc}`);
  // Todo en el centro: centro y lados de siempre
  assert.deepEqual(proposeCuts(packHeat(fakeHeat([[0, 40, 8000, 1]]), 10)).pc, [-0.3, 0.3]);
  assert.equal(proposeCuts(null), null);
});

test('el motor apunta en el mapa dónde suena cada cosa', () => {
  const n = 128 * 300, sep = new Sep(SR);
  const g = tone(600, n), z = new Float32Array(n);
  render(sep, g, z); // a la izquierda
  const left = sep.heat.reduce((t, v, i) => t + (i % HEAT_P === 0 ? v : 0), 0), all = sep.heat.reduce((t, v) => t + v, 0);
  assert.ok(left / all > 0.95, 'a la izquierda');
  assert.ok(sep.heat.reduce((t, v, i) => t + (Math.floor(i / HEAT_P) === rowOf(600) ? v : 0), 0) / all > 0.6, 'en su franja');
  assert.ok(sep.heatFrames > 0);
  sep.heatReset();
  render(sep, tone(1000, n), tone(1000, n)); // en el centro
  const mid = sep.heat.reduce((t, v, i) => t + (Math.abs(i % HEAT_P - HEAT_P / 2) <= 1 ? v : 0), 0);
  assert.ok(mid / sep.heat.reduce((t, v) => t + v, 0) > 0.95, 'en el centro');
});
