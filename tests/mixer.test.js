import test from 'node:test';
import assert from 'node:assert/strict';
import {
  newMix, mixFrom, savedOf, parseSaved, engineParams, normRect, zoneAt, addZone, addRect, setRect, removeRect, removeZone, renameZone, toggleZone, invert, clearSel,
  mixerSupport, SOFT, FMIN, FMAX, MAXZONES, MAXRECTS, setGain, mergeZones, chosen, gainOf, GMIN, GMAX,
  GRID_P, gridF, LINES_F, C1, noteOf, cellsRect, wrapRect, snapP, presetRects, presetName, subtractZone, stateOf, setGate,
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
  assert.deepEqual(normRect([0.3333, -0.5, 5000.4, 179.6]), [-0.5, 0.333, 180, 5000]);
  assert.deepEqual(normRect([0.125, 0.375, 100, 1000]), [0.125, 0.375, 100, 1000]);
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
  assert.deepEqual(engineParams(m).zones, [{ rects: [VOZ], g: 1, layer: 'dir' }, { rects: [BAJO], g: 1, layer: 'dir' }]);
  m = toggleZone(m, 1);
  assert.deepEqual(engineParams(m), { zones: [{ rects: [VOZ], g: 1, layer: 'dir' }], inv: false, floor: 0 });
  assert.deepEqual(engineParams(m, true), { zones: [{ rects: [VOZ], g: 1, layer: 'dir' }], inv: false, floor: SOFT });
  assert.deepEqual(engineParams(invert(m)), { zones: [{ rects: [VOZ], g: 1, layer: 'dir' }], inv: true, floor: 0 });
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

test('cuadrícula: 16 columnas y una línea cada 3 semitonos, más gruesa en cada Do', () => {
  assert.equal(GRID_P.length, 17);
  assert.equal(GRID_P[2], -0.75);
  const g = gridF(true);
  assert.equal(g[0].f, FMIN);
  assert.equal(g.at(-1).f, FMAX);
  assert.equal(g[1].name, 'Mi♭1', 'el Do1 está pegado al borde de abajo: no hay casilla tan fina');
  const do4 = g.find((l) => l.name === 'Do4');
  assert.ok(do4.oct && Math.abs(do4.f - 261.63) < 0.01);
  assert.equal(g.find((l) => Math.abs(l.f - 440) < 0.01).name, 'La4');
  assert.equal(gridF()[g.indexOf(do4)].name, 'C4');
  assert.ok(g.every((l, i) => !i || l.f / g[i - 1].f > 1.12), 'ninguna casilla demasiado fina');
  assert.equal(LINES_F.length, g.length);
  assert.equal(noteOf(262, true), 'Do4');
  assert.equal(noteOf(FMAX), '');
  assert.equal(C1 * 2 ** 4, g.find((l) => l.name === 'Do5').f);
});

test('cuadrícula: lo que se dibuja cubre las casillas tocadas (una como poco)', () => {
  const [p0, p1, f0, f1] = cellsRect(0.2, 300, -0.1, 1000);
  assert.deepEqual([p0, p1], [-0.125, 0.25]);
  assert.ok(f0 <= 300 && f0 > 300 / 1.2 && f1 >= 1000 && f1 < 1000 * 1.2, `${f0}–${f1}`);
  // Un clic: una casilla
  const one = cellsRect(0.01, 440, 0.01, 440);
  assert.deepEqual(one.slice(0, 2), [0, 0.125]);
  assert.ok(Math.abs(one[2] - 440) < 0.01 && Math.abs(one[3] / 440 - 2 ** 0.25) < 1e-6, 'del La4 al Do5');
  // Por fuera, por detrás (radar): se parte en dos
  const back = cellsRect(0.9, 100, 1.2, 200);
  assert.deepEqual(back.slice(0, 2), [0.875, 1.25]);
  assert.deepEqual(wrapRect(back).map((r) => r.slice(0, 2)), [[0.875, 1], [-1, -0.75]]);
  assert.deepEqual(wrapRect([-2, 0.5, 1, 2]), [[-1, 1, 1, 2]]);
  assert.equal(snapP(0.3), 0.25);
  assert.equal(snapP(1.1), 1.125);
});

test('presets: un rumbo y las bandas elegidas', () => {
  const do4 = 262, do8 = 4186;
  assert.deepEqual(presetRects('N'), [[-0.125, 0.125, FMIN, FMAX]]);
  assert.deepEqual(presetRects('NE', [false, true, false]), [[0.125, 0.375, do4, do8]]);
  assert.deepEqual(presetRects('O', [true, false, true]), [[-0.625, -0.375, FMIN, do4], [-0.625, -0.375, do8, FMAX]]);
  assert.deepEqual(presetRects('S', [true, true, false]), [[0.875, 1, FMIN, do8], [-1, -0.875, FMIN, do8]], 'el sur, a los dos lados');
  assert.deepEqual(presetRects(null, [false, false, true]), [[-1, 1, do8, FMAX]]);
  assert.deepEqual(presetRects('N', [false, false, false]), []);
  assert.deepEqual(presetRects('X'), []);
  assert.equal(presetName('NE'), 'NE');
  assert.equal(presetName('NE', [false, true, false]), 'NE · medios');
  assert.equal(presetName(null, [true, false, true]), 'Bajos y altos');
  assert.equal(presetName(null), 'Todo');
});

test('lo guardado se valida y vuelve igual', () => {
  assert.equal(parseSaved(null), null);
  assert.equal(parseSaved({ fc: [5000, 180], pc: [-0.3, 0.3] }), null);
  assert.deepEqual(parseSaved({ fc: [180], pc: [], zones: [{ name: ' A ', rects: [[0.5, -0.5, 100, 1000], [0, 0.01, 1, 2], 'x'] }, { name: '', rects: [VOZ] }, { name: 'B', rects: [] }] }),
    { fc: [180], pc: [], zones: [{ name: 'A', rects: [[-0.5, 0.5, 100, 1000]] }] });
  const m = toggleZone(addRect(addZone(newMix(), VOZ, 'Voz'), 0, BAJO), 0);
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

test('motor: sin tocar nada devuelve lo mismo (con su retardo: 2048 muestras más lo que mira hacia delante)', () => {
  const n = 128 * 200;
  const L = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.05) * 0.4 + Math.sin(i * 0.31) * 0.2);
  const R = Float32Array.from({ length: n }, (_, i) => Math.sin(i * 0.07) * 0.3 + Math.sin(i * 0.31) * 0.2);
  const sep = new Sep(SR), d = sep.delay;
  assert.equal(d, 2048 + 6 * 512);
  const [oL, oR] = render(sep, L, R);
  let err = 0;
  for (let i = 2 * d; i < n; i++) err = Math.max(err, Math.abs(oL[i] - L[i - d]), Math.abs(oR[i - 0] - R[i - d]));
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
import { HEAT_F, HEAT_P, HEAT_V, HEAT_L, packHeat, mergeHeat, heatValues, heatLayer, parseHeat, setLayer, LAYERS, inMap } from '../js/mixer.js';
const FP = HEAT_F * HEAT_P;

const rowOf = (hz) => Math.floor(Math.log(hz / 30) / Math.log(16000 / 30) * HEAT_F);
const colOf = (pan) => Math.min(HEAT_P - 1, Math.floor((pan + 1) / 2 * HEAT_P));
/** Un mapa con «instrumentos»: [pan, desde Hz, hasta Hz, energía]. */
function fakeHeat(parts) {
  const h = new Float64Array(HEAT_L * HEAT_F * HEAT_P); // en lo directo
  for (const [pan, f0, f1, e] of parts) for (let f = rowOf(f0); f <= rowOf(f1); f++) h[f * HEAT_P + colOf(pan)] += e;
  return h;
}

test('mapa de calor: se guarda en poco, se lee igual y se va juntando por segundos', () => {
  const a = packHeat(fakeHeat([[0, 100, 1000, 1]]), 30);
  assert.equal(a.v, HEAT_V);
  assert.equal(a.secs, 30);
  assert.ok(a.data.length < 50000); // unos 48 KB, las tres capas (va solo en el navegador)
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

test('mapa de calor de la versión 2 (64 × 48): se pasa a la rejilla de ahora, en su sitio', () => {
  const q = new Uint8Array(64 * 48);
  q[40 * 48 + 10] = 255; // fila 40 de 64, columna 10 de 48
  const h = parseHeat({ v: 2, secs: 15, data: Buffer.from(q).toString('base64') });
  assert.equal(h.v, HEAT_V);
  assert.equal(h.secs, 15);
  const vals = heatValues(h);
  let best = 0;
  vals.forEach((v, i) => { if (v > vals[best]) best = i; });
  const f = Math.floor(best / HEAT_P), p = best % HEAT_P;
  assert.ok(Math.abs((f + 0.5) / HEAT_F - 40.5 / 64) < 0.02 && Math.abs((p + 0.5) / HEAT_P - 10.5 / 48) < 0.02, `en su sitio: fila ${f}, columna ${p}`);
  assert.equal(parseHeat({ v: 2, secs: 15, data: 'AAAA' }), null);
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

test('el motor apunta en el mapa dónde suena cada cosa', () => {
  const n = 128 * 300, sep = new Sep(SR);
  const g = tone(600, n), z = new Float32Array(n);
  render(sep, g, z); // a la izquierda
  const dir = sep.heat.subarray(0, FP);
  assert.ok(dir.reduce((t, v) => t + v, 0) / sep.heat.subarray(0, 2 * FP).reduce((t, v) => t + v, 0) > 0.99, 'un tono: directo');
  const left = dir.reduce((t, v, i) => t + (i % HEAT_P === 0 ? v : 0), 0), all = dir.reduce((t, v) => t + v, 0);
  assert.ok(left / all > 0.95, 'a la izquierda');
  assert.ok(dir.reduce((t, v, i) => t + (Math.abs(Math.floor(i / HEAT_P) - rowOf(600)) <= 2 ? v : 0), 0) / all > 0.8, 'en su franja (±1/7 de octava: lo que da la FFT)');
  assert.ok(sep.heatFrames > 0);
  sep.heatReset();
  render(sep, tone(1000, n), tone(1000, n)); // en el centro
  const d2 = sep.heat.subarray(0, FP), mid = d2.reduce((t, v, i) => t + (Math.abs(i % HEAT_P - HEAT_P / 2) <= 1 ? v : 0), 0);
  assert.ok(mid / d2.reduce((t, v) => t + v, 0) > 0.95, 'en el centro');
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

// ---------- Capas: directo / ambiente, golpes / sostenido ----------
/** Ruido de semilla fija. */
const noise = (n, seed, g = 0.2) => { let x = seed; return Float32Array.from({ length: n }, () => { x = (x * 16807) % 2147483647; return (x / 2147483647 - 0.5) * g; }); };
/** Golpes: un chasquido (ruido corto que se apaga) cada cuarto de segundo. */
const clicks = (n, g = 0.6) => { const a = noise(n, 7, 2 * g); for (let i = 0; i < n; i++) a[i] *= Math.exp(-(i % 11025) / 150); return a; };
const ALL = [-1, 1, 30, 16000];
const runL = (L, R, layer) => { const s = new Sep(SR); s.set({ zones: [{ rects: [ALL], g: 1, layer }] }); return render(s, L, R); };

test('capas: lo abierto (distinto en cada lado) es ambiente; lo que suena igual, directo', () => {
  const n = 128 * 400, from = 12000;
  const c = tone(700, n, 0.2), nl = noise(n, 11), nr = noise(n, 23);
  const L = c.map((v, i) => v + nl[i]), R = c.map((v, i) => v + nr[i]);
  const at = (o, f) => { // nivel de una frecuencia (por correlación con el tono) en la salida
    let a = 0, b = 0; for (let i = from; i < o.length; i++) { a += o[i] * Math.sin(2 * Math.PI * f * i / SR); b += o[i] * Math.cos(2 * Math.PI * f * i / SR); }
    return Math.hypot(a, b) / (o.length - from) * 2;
  };
  const d = new Sep(SR).delay, shift = (o) => o.subarray(d);
  const [dl] = runL(L, R, 'dir'), [al] = runL(L, R, 'amb'), [tl] = runL(L, R, 'all');
  assert.ok(at(shift(dl), 700) > 0.15, `directo: el tono (${at(shift(dl), 700)})`);
  assert.ok(at(shift(al), 700) < 0.04, `ambiente: sin el tono (${at(shift(al), 700)})`);
  const noiseLeft = (o) => rms(o, from) ** 2 - at(shift(o), 700) ** 2 / 2;
  assert.ok(noiseLeft(al) > 4 * noiseLeft(dl), `el ruido abierto, más en el ambiente (${noiseLeft(al)} frente a ${noiseLeft(dl)})`);
  assert.ok(Math.abs(rms(tl, from) / rms(L, from) - 1) < 0.03, 'las dos: todo');
  // En el mapa: el ruido, en la capa de ambiente
  const s = new Sep(SR); render(s, nl, nr);
  const D = s.heat.subarray(0, FP).reduce((t, v) => t + v, 0), A = s.heat.subarray(FP, 2 * FP).reduce((t, v) => t + v, 0);
  assert.ok(A > D, `ruido abierto: más ambiente (${A}) que directo (${D})`);
});

test('capas: los golpes, aparte de lo que se sostiene', () => {
  const n = 128 * 500, from = 16000;
  const k = clicks(n), c = tone(440, n, 0.2), x = k.map((v, i) => v + c[i]);
  const d = new Sep(SR).delay;
  const parts = (o) => { // lo que queda del tono y de los golpes en la salida
    const t = o.subarray(d), cc = c.subarray(0, n - d), kk = k.subarray(0, n - d);
    let tc = 0, cn = 0, tk = 0, kn = 0;
    for (let i = from; i < t.length; i++) { tc += t[i] * cc[i]; cn += cc[i] * cc[i]; tk += t[i] * kk[i]; kn += kk[i] * kk[i]; }
    return [tc / cn, tk / kn];
  };
  const [pc, pk] = parts(runL(x, x, 'perc')[0]), [hc, hk] = parts(runL(x, x, 'harm')[0]);
  assert.ok(pk > 0.5 && pc < 0.15, `golpes: los chasquidos (${pk.toFixed(2)}) sin el tono (${pc.toFixed(2)})`);
  assert.ok(hc > 0.85 && hk < 0.5, `sin golpes: el tono (${hc.toFixed(2)}), menos chasquidos (${hk.toFixed(2)})`);
  // En el mapa, la capa de golpes
  const s = new Sep(SR); render(s, k, k);
  const P = s.heat.subarray(2 * FP).reduce((t, v) => t + v, 0), all = s.heat.subarray(0, 2 * FP).reduce((t, v) => t + v, 0);
  const s2 = new Sep(SR); render(s2, c, c);
  const P2 = s2.heat.subarray(2 * FP).reduce((t, v) => t + v, 0), all2 = s2.heat.subarray(0, 2 * FP).reduce((t, v) => t + v, 0);
  assert.ok(P / all > 0.5 && P2 / all2 < 0.1, `golpes en su capa (${(P / all).toFixed(2)}), un tono no (${(P2 / all2).toFixed(2)})`);
});

test('capas: cada zona la suya (se guarda, se cambia, va al motor); mapas de antes, como lo directo', () => {
  let m = addZone(newMix(), VOZ, 'Voz');
  assert.equal(m.zones[0].layer, undefined, 'de entrada, lo directo (no se guarda)');
  m = setLayer(m, 0, 'amb');
  assert.equal(m.zones[0].layer, 'amb');
  assert.equal(setLayer(m, 0, 'xx'), m);
  assert.deepEqual(engineParams(m).zones[0].layer, 'amb');
  const back = mixFrom(JSON.parse(JSON.stringify(savedOf(m))));
  assert.equal(back.zones[0].layer, 'amb');
  assert.equal(setLayer(m, 0, 'dir').zones[0].layer, undefined);
  assert.equal(parseSaved({ fc: [180], pc: [], zones: [{ name: 'A', rects: [VOZ], layer: 'raro' }] }).zones[0].layer, undefined);
  assert.deepEqual(LAYERS, ['dir', 'all', 'amb', 'perc', 'harm']);
  // Un mapa de la versión 3 (una capa): pasa a lo directo
  const q = new Uint8Array(FP); q[50 * HEAT_P + 40] = 255;
  const h = parseHeat({ v: 3, secs: 12, data: Buffer.from(q).toString('base64') });
  assert.equal(h.v, HEAT_V);
  const v = heatValues(h);
  assert.equal(v.length, HEAT_L * FP);
  assert.ok(Math.abs(heatLayer(v, 'dir')[50 * HEAT_P + 40] - 1) < 1e-9 && heatLayer(v, 'amb').every((x) => x === 0));
  assert.equal(heatLayer(v, 'all')[50 * HEAT_P + 40], 1);
});

// ---------- Tramos: celdas y croma ----------
import { CELL_P, CELL_B, CELLS } from '../js/mixer.js';
test('tramos: el croma da la nota exacta (también en los graves) y las celdas, dónde suena', () => {
  const n = 128 * 300;
  const NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const take = (L, R) => {
    const s = new Sep(SR), o = new Float32Array(128), o2 = new Float32Array(128), ch = new Float64Array(12), cells = new Float64Array(CELLS);
    for (let i = 0; i < n; i += 128) {
      s.run(L.subarray(i, i + 128), R.subarray(i, i + 128), o, o2);
      if (s.tickHops >= 8) { const t = s.takeTick(); if (i > 20000) { t.chroma.forEach((v, j) => (ch[j] += v)); t.cells.forEach((v, j) => (cells[j] += v)); } }
    }
    return { top: [...ch].map((v, j) => [NAMES[j], v]).sort((a, b) => b[1] - a[1]), cells };
  };
  const mix = (fs) => Float32Array.from({ length: n }, (_, i) => fs.reduce((t, f) => t + 0.2 * Math.sin(2 * Math.PI * f * i / SR), 0));
  assert.equal(take(mix([55]), mix([55])).top[0][0], 'A', 'La1 (55 Hz)');
  assert.equal(take(mix([65.41]), mix([65.41])).top[0][0], 'C', 'Do2');
  const am = take(mix([110, 220, 261.6, 329.6]), mix([110, 220, 261.6, 329.6])).top;
  assert.deepEqual(am.slice(0, 3).map((x) => x[0]).sort(), ['A', 'C', 'E'], 'La menor');
  assert.ok(am[3][1] < am[2][1] * 0.1, 'y nada más');
  // Un tono a la izquierda: en lo directo, columna 0, la octava del Do5 (600 Hz)
  const { cells } = take(mix([600]), new Float32Array(n));
  let best = 0;
  cells.forEach((v, i) => { if (v > cells[best]) best = i; });
  assert.equal(best, 4 * CELL_P + 0, `celda ${best}`);
  assert.equal(CELLS, 3 * CELL_B * CELL_P);
});

test('restar: una zona puede sonar, no contar o restar (-1); la que resta quita lo suyo de lo demás', () => {
  let m = addZone(addZone(newMix(), VOZ), BAJO);
  assert.deepEqual([stateOf(m, 0), stateOf(m, 1)], [1, 1]);
  m = subtractZone(m, 1);
  assert.equal(stateOf(m, 1), -1);
  assert.deepEqual(chosen(m), [0]);
  assert.deepEqual(engineParams(m).zones, [{ rects: [VOZ], g: 1, layer: 'dir' }, { rects: [BAJO], g: 1, layer: 'dir', neg: true }]);
  assert.equal(stateOf(toggleZone(m, 1), 1), 0, 'pulsarla: deja de restar');
  assert.equal(stateOf(subtractZone(m, 1), 1), 0, 'y otra vez restar: tampoco');
  assert.equal(engineParams(invert(toggleZone(m, 0))).inv, false, 'invertir solo lo que resta: nada');
  assert.deepEqual(clearSel(m).sel, [false, false]);
  // En el motor: todo menos los golpes de ahí (una zona de todo y otra de golpes que resta)
  const n = 128 * 500, from = 16000;
  const k = clicks(n), c = tone(440, n, 0.2), x = k.map((v, i) => v + c[i]);
  const d = new Sep(SR).delay;
  const parts = (o) => {
    const t = o.subarray(d), cc = c.subarray(0, n - d), kk = k.subarray(0, n - d);
    let tc = 0, cn = 0, tk = 0, kn = 0;
    for (let i = from; i < t.length; i++) { tc += t[i] * cc[i]; cn += cc[i] * cc[i]; tk += t[i] * kk[i]; kn += kk[i] * kk[i]; }
    return [tc / cn, tk / kn];
  };
  const run = (zones, inv = false) => { const s = new Sep(SR); s.set({ zones, inv }); return parts(render(s, x, x)[0]); };
  const [ac, ak] = run([{ rects: [ALL], g: 1, layer: 'all' }, { rects: [ALL], g: 1, layer: 'perc', neg: true }]);
  assert.ok(ac > 0.85 && ak < 0.5, `todo menos golpes: el tono (${ac.toFixed(2)}), menos chasquidos (${ak.toFixed(2)})`);
  // Solo restando: de todo
  const [oc, ok] = run([{ rects: [ALL], g: 1, layer: 'perc', neg: true }]);
  assert.ok(oc > 0.85 && ok < 0.5, `restar solo: lo demás suena (${oc.toFixed(2)}, ${ok.toFixed(2)})`);
  // Restar lo mismo que suena: nada
  const [zc, zk] = run([{ rects: [ALL], g: 1, layer: 'all' }, { rects: [ALL], g: 1, layer: 'all', neg: true }]);
  assert.ok(Math.abs(zc) < 0.02 && Math.abs(zk) < 0.02, `restar lo mismo: nada (${zc.toFixed(3)}, ${zk.toFixed(3)})`);
});

test('mezclador: qué zonas se ven con el mapa de cada capa', () => {
  const z = (layer) => (layer ? { layer } : {});
  const seen = (view) => [undefined, 'amb', 'perc', 'harm', 'all'].filter((l) => inMap(z(l), view)).map((l) => l || 'dir');
  assert.deepEqual(seen('dir'), ['dir', 'harm', 'all']);
  assert.deepEqual(seen('amb'), ['amb', 'harm', 'all']);
  assert.deepEqual(seen('perc'), ['perc', 'all']);
  assert.deepEqual(seen('all'), ['dir', 'amb', 'perc', 'harm', 'all']);
});

test('puerta: dentro de la zona, lo que no llega al umbral se calla; se guarda y va al motor', () => {
  let m = addZone(newMix(), [-1, 1, 30, 16000]);
  m = setGate(m, 0, -40.4);
  assert.equal(m.zones[0].gate, -40);
  assert.equal(engineParams(m).zones[0].gate, -40);
  assert.equal(parseSaved(savedOf(m)).zones[0].gate, -40);
  assert.equal(setGate(m, 0, -200).zones[0].gate, undefined, 'por debajo del mínimo: sin puerta');
  assert.equal(engineParams(subtractZone(m, 0)).zones[0].gate, undefined, 'la que resta no lleva puerta');
  // En el motor: un tono fuerte (−14 dB) pasa, uno flojo (−54 dB) en otra frecuencia se calla
  const n = 128 * 300, from = 12000;
  const x = Float32Array.from({ length: n }, (_, i) => 0.2 * Math.sin(2 * Math.PI * 440 * i / SR) + 0.002 * Math.sin(2 * Math.PI * 1500 * i / SR));
  const lvl = (o, f) => { let a = 0, b = 0; for (let i = from; i < o.length; i++) { a += o[i] * Math.sin(2 * Math.PI * f * i / SR); b += o[i] * Math.cos(2 * Math.PI * f * i / SR); } return Math.hypot(a, b) / (o.length - from) * 2; };
  const run = (gate) => { const s = new Sep(SR); s.set({ zones: [{ rects: [[-1, 1, 30, 16000]], g: 1, layer: 'all', ...(gate !== undefined ? { gate } : {}) }] }); return render(s, x, x)[0]; };
  const open = run(), shut = run(-40);
  assert.ok(lvl(shut, 440) > 0.9 * lvl(open, 440), `el fuerte pasa (${lvl(shut, 440).toFixed(3)} de ${lvl(open, 440).toFixed(3)})`);
  assert.ok(lvl(shut, 1500) < 0.1 * lvl(open, 1500), `el flojo se calla (${lvl(shut, 1500).toFixed(5)} de ${lvl(open, 1500).toFixed(5)})`);
  assert.ok(lvl(run(-70), 1500) > 0.9 * lvl(open, 1500), 'con el umbral más bajo que él, pasa');
});

import { setTune, tuneOf } from '../js/mixer.js';
test('afinar: lo tonal de la zona, a la nota más cercana (o de la escala) y sin ruido; se guarda y va al motor', () => {
  const SR = 44100, n = SR * 4;
  let x = 7; const rnd = () => ((x = (x * 16807) % 2147483647) / 2147483647) * 2 - 1;
  // Una voz a 450 Hz (38 cents por encima de La4) con armónicos y ruido, en el centro; a la izquierda, un La3 afinado
  const L = new Float32Array(n), R = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR, no = 0.03 * rnd();
    let v = 0; for (let h = 1; h <= 4; h++) v += (0.15 / h) * Math.sin(2 * Math.PI * 450 * h * t);
    L[i] = v + no + 0.1 * Math.sin(2 * Math.PI * 220 * t); R[i] = v + no;
  }
  const run = (tune, extra = {}) => {
    const s = new Sep(SR); s.set({ zones: [{ rects: [[-0.3, 0.3, 20, 20000]], g: 1, layer: 'dir', ...(tune ? { tune } : {}) }], ...extra });
    const oL = new Float32Array(n), oR = new Float32Array(n);
    for (let i = 0; i < n; i += 128) s.run(L.subarray(i, i + 128), R.subarray(i, i + 128), oL.subarray(i, i + 128), oR.subarray(i, i + 128));
    return oR;
  };
  const amp = (y, f) => { let a = 0, b = 0; for (let i = 2 * SR; i < n; i++) { a += y[i] * Math.cos(2 * Math.PI * f * i / SR); b += y[i] * Math.sin(2 * Math.PI * f * i / SR); } return Math.hypot(a, b) / (n - 2 * SR); };
  const top = (y) => { let bf = 0, bv = 0; for (let f = 400; f <= 480; f += 0.5) { const v = amp(y, f); if (v > bv) { bv = v; bf = f; } } return bf; };
  const noise = (y) => { let s = 0; for (let f = 5000; f < 8000; f += 37) s += amp(y, f) ** 2; return Math.sqrt(s); };
  const plain = run(0), tuned = run(1);
  assert.ok(Math.abs(top(plain) - 450) <= 1, `sin afinar: ${top(plain)}`);
  assert.ok(Math.abs(top(tuned) - 440) <= 1, `afinada: ${top(tuned)}`);
  assert.ok(noise(tuned) < noise(plain) / 2.5, `sin ruido: ${noise(tuned)} frente a ${noise(plain)}`);
  // A la escala (sin La: Sol# o Si; aquí, Sol#)
  const sc = [0, 1, 0, 0, 0, 0, 0, 0, 1, 0, 0, 1].map(Boolean), scaled = run(2, { scale: sc });
  assert.ok(amp(scaled, 415.3) > 20 * amp(scaled, 440), 'a Sol#, la nota de la escala más cercana');
  // Se guarda, va al motor solo si la zona suena
  const m = setTune(addZone(newMix(), [-1, 1, 30, 16000]), 0, 2);
  assert.equal(m.zones[0].tune, 2);
  assert.equal(parseSaved(savedOf(m)).zones[0].tune, 2);
  assert.equal(engineParams(m).zones[0].tune, 2);
  assert.equal(engineParams(subtractZone(m, 0)).zones[0].tune, undefined, 'la que resta no se afina');
  assert.equal(setTune(m, 0, 0).zones[0].tune, undefined);
  assert.equal(tuneOf(5), 0);
});
