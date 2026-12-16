import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newMix, mixFrom, savedOf, parseSaved, engineParams, normRect, addF, addP, removeF, removeP, moveF, moveP, canAddF, canAddP,
  setCuts, snapLines, zoneAt, addZone, addRect, setRect, removeRect, removeZone, renameZone, toggleZone, invert, clearSel,
  mixerSupport, FSEP, PSEP, SOFT, FMIN, FMAX, MAXZONES, MAXRECTS, setGain, mergeZones, chosen, gainOf, GMIN, GMAX,
} from '../js/mixer.js';
import { Sep } from '../js/sep.js';

const VOZ = [-0.3, 0.3, 180, 5000], BAJO = [-0.3, 0.3, 30, 180], IZQ = [-1, -0.3, 180, 5000], DER = [0.3, 1, 180, 5000];

test('de entrada: sin zonas, suena todo; no hace falta guardarlo', () => {
  const m = newMix();
  assert.deepEqual(m.zones, []);
  assert.deepEqual(engineParams(m), { zones: [], inv: false, floor: 0 });
  assert.equal(savedOf(m), null);
  assert.deepEqual(mixFrom(null), m);
});

test('rectángulos: ordenados, dentro del plano, redondeados; los muy pequeños no valen', () => {
  assert.deepEqual(normRect([0.333, -0.5, 5000.4, 179.6]), [-0.5, 0.33, 180, 5000]);
  assert.deepEqual(normRect([-3, 2, 1, 99999]), [-1, 1, FMIN, FMAX]);
  assert.equal(normRect([0, 0.01, 100, 1000]), null);
  assert.equal(normRect([0, 0.5, 1000, 1050]), null);
  assert.equal(normRect([0, 0.5, 100]), null);
  assert.equal(normRect([0, NaN, 100, 1000]), null);
});

test('zonas: se recuadran (elegidas), se eligen, se nombran y se quitan', () => {
  let m = addZone(newMix(), VOZ);
  m = addZone(m, BAJO, ' Bajo ');
  assert.deepEqual(m.zones, [{ name: 'Zona 1', rects: [VOZ] }, { name: 'Bajo', rects: [BAJO] }]);
  assert.deepEqual(m.sel, [true, true]);
  assert.deepEqual(engineParams(m).zones, [{ rects: [VOZ], g: 1 }, { rects: [BAJO], g: 1 }]);
  m = toggleZone(m, 1);
  assert.deepEqual(engineParams(m), { zones: [{ rects: [VOZ], g: 1 }], inv: false, floor: 0 });
  assert.deepEqual(engineParams(m, true), { zones: [{ rects: [VOZ], g: 1 }], inv: false, floor: SOFT });
  assert.deepEqual(engineParams(invert(m)), { zones: [{ rects: [VOZ], g: 1 }], inv: true, floor: 0 });
  assert.equal(engineParams(invert(clearSel(m))).inv, false, 'invertir nada es oír todo');
  assert.deepEqual(clearSel(invert(m)).sel, [false, false]);
  assert.equal(clearSel(invert(m)).inv, false);
  m = renameZone(m, 0, 'Voz principal');
  assert.equal(m.zones[0].name, 'Voz principal');
  assert.equal(renameZone(m, 0, '  '), m);
  // El nombre por defecto no repite
  assert.equal(addZone(removeZone(addZone(m, IZQ), 0), DER).zones.at(-1).name, 'Zona 4');
  m = removeZone(m, 0);
  assert.deepEqual(m.zones, [{ name: 'Bajo', rects: [BAJO] }]);
  assert.deepEqual(m.sel, [false]);
  // Pequeño o demasiadas: nada
  assert.equal(addZone(m, [0, 0.01, 100, 1000]), m);
  let full = newMix();
  for (let i = 0; i < MAXZONES + 3; i++) full = addZone(full, VOZ);
  assert.equal(full.zones.length, MAXZONES);
});

test('una zona puede tener varios recuadros; se mueven, se estiran y se quitan', () => {
  let m = addZone(newMix(), IZQ, 'Guitarras');
  m = addRect(m, 0, DER);
  assert.deepEqual(m.zones[0].rects, [IZQ, DER]);
  assert.deepEqual(zoneAt(m, 0.5, 1000), { k: 0, j: 1 });
  assert.equal(zoneAt(m, 0, 1000), null);
  m = addZone(m, [-0.5, 0.5, 500, 2000], 'Encima');
  assert.deepEqual(zoneAt(m, -0.4, 1000), { k: 1, j: 0 }, 'la última, encima');
  m = setRect(m, 0, 1, [0.4, 1, 200, 6000]);
  assert.deepEqual(m.zones[0].rects[1], [0.4, 1, 200, 6000]);
  assert.equal(setRect(m, 0, 1, [0.4, 0.41, 200, 6000]), m, 'demasiado pequeño: como estaba');
  m = removeRect(m, 0, 0);
  assert.deepEqual(m.zones[0].rects, [[0.4, 1, 200, 6000]]);
  m = removeRect(m, 0, 0);
  assert.deepEqual(m.zones.map((z) => z.name), ['Encima'], 'sin recuadros, sin zona');
  let many = addZone(newMix(), VOZ);
  for (let i = 0; i < MAXRECTS + 2; i++) many = addRect(many, 0, BAJO);
  assert.equal(many.zones[0].rects.length, MAXRECTS);
});

test('volumen de cada zona: en dB, entero, con límites; 0 no se guarda', () => {
  let m = addZone(addZone(newMix(), VOZ, 'Voz'), BAJO, 'Fondo');
  m = setGain(m, 1, 6.4);
  assert.equal(m.zones[1].gain, 6);
  assert.ok(Math.abs(engineParams(m).zones[1].g - 10 ** (6 / 20)) < 1e-9);
  assert.equal(setGain(m, 1, 99).zones[1].gain, GMAX);
  assert.equal(setGain(m, 1, -99).zones[1].gain, GMIN);
  assert.equal(setGain(m, 1, 6), m, 'igual: nada');
  assert.ok(!('gain' in setGain(m, 1, 0).zones[1]));
  assert.equal(gainOf('x'), 0); assert.equal(gainOf(null), 0); assert.equal(gainOf(-3), -3);
  const back = mixFrom(JSON.parse(JSON.stringify(savedOf(m))));
  assert.deepEqual(back.zones, [{ name: 'Voz', rects: [VOZ] }, { name: 'Fondo', rects: [BAJO], gain: 6 }]);
  assert.deepEqual(parseSaved({ fc: [], pc: [], zones: [{ name: 'A', rects: [VOZ], gain: 40 }, { name: 'B', rects: [VOZ], gain: 'x' }] }).zones,
    [{ name: 'A', rects: [VOZ], gain: GMAX }, { name: 'B', rects: [VOZ] }]);
});

test('juntar zonas: la primera se queda con los recuadros de todas, elegida', () => {
  let m = addZone(newMix(), IZQ, 'Fondo izq');
  m = addZone(m, VOZ, 'Voz');
  m = setGain(addZone(m, DER, 'Fondo der'), 0, 4);
  m = toggleZone(m, 1); // la voz, sin elegir
  assert.deepEqual(chosen(m), [0, 2]);
  const j = mergeZones(m, chosen(m));
  assert.deepEqual(j.zones, [{ name: 'Fondo izq', rects: [IZQ, DER], gain: 4 }, { name: 'Voz', rects: [VOZ] }]);
  assert.deepEqual(j.sel, [true, false]);
  assert.equal(mergeZones(m, [1]), m, 'una sola: nada');
  // Sin recuadros repetidos, y como mucho MAXRECTS
  assert.deepEqual(mergeZones(addZone(m, IZQ, 'Otra'), [0, 3]).zones[0].rects, [IZQ]);
  let big = newMix();
  for (let i = 0; i < 3; i++) { big = addZone(big, [-1 + i * 0.1, -0.85 + i * 0.1, 100, 1000]); for (let r = 1; r < 8; r++) big = addRect(big, i, [-1 + i * 0.1, -0.85 + i * 0.1, 100 * 2 ** r, 1000 * 2 ** r]); }
  assert.equal(mergeZones(big, [0, 1, 2]).zones[0].rects.length, MAXRECTS);
});

test('la rejilla es solo de ayuda: sus cortes no tocan las zonas', () => {
  const m = addZone(newMix(), VOZ, 'Voz');
  const n = addP(addF(m, 1200), 0.6);
  assert.deepEqual(n.fc, [180, 1200, 5000]);
  assert.deepEqual(n.pc, [-0.3, 0.3, 0.6]);
  assert.deepEqual(n.zones, m.zones);
  assert.deepEqual(snapLines(n), { p: [-1, -0.3, 0.3, 0.6, 1], f: [FMIN, 180, 1200, 5000, FMAX] });
  assert.deepEqual(removeF(removeP(n, 2), 1), m);
  assert.deepEqual(setCuts(m, [100], [0]).zones, m.zones);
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
});

test('lo guardado se valida y vuelve igual', () => {
  assert.equal(parseSaved(null), null);
  assert.equal(parseSaved({ fc: [5000, 180], pc: [-0.3, 0.3] }), null);
  assert.deepEqual(parseSaved({ fc: [180], pc: [], zones: [{ name: ' A ', rects: [[0.5, -0.5, 100, 1000], [0, 0.01, 1, 2], 'x'] }, { name: '', rects: [VOZ] }, { name: 'B', rects: [] }] }),
    { fc: [180], pc: [], zones: [{ name: 'A', rects: [[-0.5, 0.5, 100, 1000]] }] });
  const m = toggleZone(addRect(addZone(addF(newMix(), 1200), VOZ, 'Voz'), 0, BAJO), 0);
  const back = mixFrom(JSON.parse(JSON.stringify(savedOf(m))));
  assert.deepEqual(back, m);
  assert.deepEqual(mixFrom(savedOf(invert(toggleZone(m, 0)))), m, 'lo elegido y el invertir no se guardan');
});

test('las etiquetas de casillas de antes pasan a ser zonas', () => {
  // Rejilla 3×3: casilla = fila (desde los graves) × 3 + columna
  const old = { fc: [180, 5000], pc: [-0.3, 0.3], tags: [{ name: 'Voz', cells: [4, 7] }, { name: 'Lados', cells: [3, 5] }, { name: 'Nada', cells: [] }] };
  assert.deepEqual(parseSaved(old).zones, [
    { name: 'Voz', rects: [[-0.3, 0.3, 180, FMAX]] },
    { name: 'Lados', rects: [IZQ, DER] },
  ]);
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

test('motor: cada cosa suena en su zona (posición y frecuencia)', () => {
  const n = 128 * 400, from = 8192;
  const run = (L, R, rects, extra = {}) => { const s = new Sep(SR); s.set({ zones: rects.length ? [{ rects, g: 1 }] : [], ...extra }); return render(s, L, R); };
  // Un tono de 1 kHz en el centro: está en la voz, no en el bajo ni a los lados.
  const c = tone(1000, n);
  const ref = rms(c, from);
  assert.ok(rms(run(c, c, [VOZ])[0], from) > ref * 0.95);
  assert.ok(rms(run(c, c, [BAJO, IZQ, DER])[0], from) < ref * 0.05);
  // Al revés: todo menos la voz
  assert.ok(rms(run(c, c, [VOZ], { inv: true })[0], from) < ref * 0.05);
  assert.ok(rms(run(c, c, [BAJO], { inv: true })[0], from) > ref * 0.95);
  // Realzar: lo demás, más bajo
  const soft = rms(run(c, c, [BAJO], { floor: SOFT })[0], from) / ref;
  assert.ok(Math.abs(soft - SOFT) < 0.03, `realzar ${soft}`);
  // Un bajo de 80 Hz en el centro: en el bajo (que llega hasta abajo del todo).
  const b = tone(80, n);
  assert.ok(rms(run(b, b, [BAJO])[0], from) > rms(b, from) * 0.9);
  assert.ok(rms(run(b, b, [VOZ])[0], from) < rms(b, from) * 0.1);
  // Una guitarra de 600 Hz solo a la izquierda.
  const g = tone(600, n), z = new Float32Array(n);
  assert.ok(rms(run(g, z, [IZQ])[0], from) > rms(g, from) * 0.95);
  assert.ok(rms(run(g, z, [VOZ, DER])[0], from) < rms(g, from) * 0.05);
  // Recuadros que se tocan suman sin agujero: centro-izquierda y centro-derecha
  assert.ok(rms(run(c, c, [[-0.3, 0, 180, 5000], [0, 0.3, 180, 5000]])[0], from) > ref * 0.95);
  // Volumen: +6 dB, el doble; al revés no cuenta
  const q = tone(1000, n, 0.2), qref = rms(q, from); // flojo: sin que salte el limitador
  const boost = (zones, extra = {}, x = q) => { const s = new Sep(SR); s.set({ zones, ...extra }); return render(s, x, x)[0]; };
  assert.ok(Math.abs(rms(boost([{ rects: [VOZ], g: 2 }]), from) / qref - 2) < 0.05);
  assert.ok(rms(boost([{ rects: [BAJO], g: 2 }], { inv: true }), from) / qref > 0.95);
  // Dos zonas que se tocan con volúmenes distintos: en el borde, la media; dentro, el suyo
  const two = [{ rects: [[-0.3, 0, 180, 5000]], g: 1 }, { rects: [[0, 0.3, 180, 5000]], g: 3 }];
  assert.ok(Math.abs(rms(boost(two), from) / qref - 2) < 0.1, 'centro justo en el borde: media');
  const r = tone(1000, n, 0.2), l = tone(1000, n, 0.172); // algo a la derecha (posición 0,15)
  const s3 = new Sep(SR); s3.set({ zones: two });
  assert.ok(rms(render(s3, l, r)[1], from) / rms(r, from) > 2.5);
  // Subido de más: el limitador no deja pasar de 0,95
  const loud = boost([{ rects: [VOZ], g: 4 }], {}, tone(1000, n, 0.9));
  assert.ok(Math.max(...loud.subarray(from).map(Math.abs)) <= 0.951);
  // Sin recuadros, todo (aunque pida invertir)
  assert.ok(rms(run(c, c, [], { inv: true })[0], from) > ref * 0.95);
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
  assert.ok(a.data.length < 4200); // unos 4 KB (va solo en el navegador)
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

test('mapa de calor de la versión 1 (40 × 32): se pasa a la rejilla de ahora, en su sitio', () => {
  // Uno de antes con todo en la casilla de 1 kHz, a la derecha (fila 22 de 40, columna 28 de 32)
  const q = new Uint8Array(40 * 32);
  q[22 * 32 + 28] = 255;
  const old = { v: 1, secs: 20, data: Buffer.from(q).toString('base64') };
  const h = parseHeat(old);
  assert.equal(h.v, HEAT_V);
  assert.equal(h.secs, 20);
  const vals = heatValues(h);
  let best = 0;
  vals.forEach((v, i) => { if (v > vals[best]) best = i; });
  const f = Math.floor(best / HEAT_P), p = best % HEAT_P;
  assert.ok(Math.abs((f + 0.5) / HEAT_F - 22.5 / 40) < 0.03 && Math.abs((p + 0.5) / HEAT_P - 28.5 / 32) < 0.03, `en su sitio: fila ${f}, columna ${p}`);
  assert.equal(parseHeat({ v: 1, secs: 20, data: 'AAAA' }), null);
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

test('en los graves, más finos que la FFT, no quedan filas vacías en el mapa', () => {
  const n = 128 * 300, sep = new Sep(SR);
  let x = 1;
  const noise = Float32Array.from({ length: n }, () => { x = (x * 16807) % 2147483647; return (x / 2147483647 - 0.5) * 0.2; });
  render(sep, noise, noise);
  const rows = Array.from({ length: HEAT_F }, (_, f) => sep.heat.slice(f * HEAT_P, (f + 1) * HEAT_P).reduce((t, v) => t + v, 0));
  const empty = rows.flatMap((v, f) => (v > 0 ? [] : [f]));
  assert.deepEqual(empty, [], 'todas las filas con algo');
});
