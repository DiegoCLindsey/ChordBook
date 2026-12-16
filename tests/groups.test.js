import test from 'node:test';
import assert from 'node:assert/strict';
import { proposeGroups, cellRects, isGroupName, MIN_TICKS } from '../js/groups.js';
import { CELL_P, CELL_B, CELLS, CELL_F, FMIN, FMAX } from '../js/mixer.js';

const CL = CELL_B * CELL_P;
const rng = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };
/** Lo que mandaría el motor con unas fuentes: cada una, unas celdas (capa, octavas, columnas) y cuándo suena. */
function song(T, sources, seed = 3) {
  const rand = rng(seed);
  const frames = Array.from({ length: T }, () => Float32Array.from({ length: CELLS }, () => rand() * 1e-4));
  for (const s of sources) {
    const shape = s.cells.map(() => 0.5 + rand());
    for (let t = 0; t < T; t++) {
      const e = s.env(t, rand);
      if (!e) continue;
      s.cells.forEach(([l, b, p], i) => { frames[t][l * CL + b * CELL_P + p] += e * shape[i] * s.g; });
    }
  }
  return frames;
}
const cellsOf = (l, bs, ps) => bs.flatMap((b) => ps.map((p) => [l, b, p]));
const range = (a, b) => Array.from({ length: b - a + 1 }, (_, i) => a + i);
/** Frases: a ratos sí, a ratos no (cada fuente con su ritmo). */
const phrases = (len, seed) => { const r = rng(seed); const on = []; let v = 0; for (let t = 0; t < 2000; t++) { if (t % len === 0) v = r() < 0.55 ? 0.5 + r() : 0; on.push(v); } return (t) => on[t] * (0.8 + 0.4 * Math.sin(t / 3)); };

test('zonas automáticas: voz, guitarras abiertas, bajo y batería, cada uno en su zona y su capa', async () => {
  const T = 700;
  const frames = song(T, [
    { name: 'voz', g: 1, cells: cellsOf(0, [3, 4, 5], [7, 8]), env: phrases(23, 1) },
    { name: 'guitarras', g: 0.8, cells: [...cellsOf(0, [2, 3, 4], [1]), ...cellsOf(0, [2, 3, 4], [14])], env: phrases(31, 2) },
    { name: 'bajo', g: 1.5, cells: cellsOf(0, [0, 1], [7, 8]), env: phrases(17, 3) },
    { name: 'batería', g: 0.7, cells: cellsOf(2, range(0, 8), range(4, 11)), env: (t) => (t % 6 === 0 ? 1 : t % 6 === 1 ? 0.3 : 0) },
  ]);
  const groups = await proposeGroups(frames, { K: 6 });
  assert.ok(groups && groups.length >= 4, `grupos: ${JSON.stringify(groups)}`);
  const has = (layer, rects) => groups.some((g) => g.layer === layer && JSON.stringify(g.rects.slice().sort()) === JSON.stringify(rects.slice().sort()));
  const C = (n) => Math.round(CELL_F[n]);
  assert.ok(has('dir', [[-0.125, 0.125, C(3), C(6)]]), 'la voz: centro, Do4–Do7 ' + JSON.stringify(groups.map((g) => [g.layer, g.rects])));
  assert.ok(has('dir', [[-0.875, -0.75, C(2), C(5)], [0.75, 0.875, C(2), C(5)]]), 'las guitarras: una zona con los dos lados');
  assert.ok(has('dir', [[-0.125, 0.125, FMIN, C(2)]]), 'el bajo');
  assert.ok(has('perc', [[-0.5, 0.5, FMIN, FMAX]]), 'la batería: golpes, a lo ancho');
  assert.ok(groups.every((g) => isGroupName(g.name)) && groups.some((g) => g.name === 'Golpes 1'), 'nombres: ' + groups.map((g) => g.name));
});

test('zonas automáticas: con poco escuchado, nada; recuadros de celdas sueltas', async () => {
  assert.equal(await proposeGroups(song(MIN_TICKS - 1, [{ g: 1, cells: [[0, 3, 7]], env: () => 1 }])), null);
  assert.deepEqual(cellRects([{ b: 3, p: 7, w: 1 }, { b: 4, p: 7, w: 1 }, { b: 3, p: 8, w: 1 }, { b: 4, p: 8, w: 1 }]), [[-0.125, 0.125, 262, 1047]]);
  assert.deepEqual(cellRects([{ b: 0, p: 0, w: 2 }, { b: 2, p: 0, w: 1 }]).length, 2, 'dos tramos en una columna');
  assert.ok(!isGroupName('Voz') && isGroupName('Ambiente 2'));
});

test('zonas automáticas: una mancha casi llena, un recuadro; una escalera, por columnas', () => {
  // Triángulo de 6 celdas en una caja de 3 × 3: llena 2/3 → un recuadro
  const tri = [[0, 0], [1, 0], [2, 0], [1, 1], [2, 1], [2, 2]].map(([b, p]) => ({ b, p, w: 1 }));
  assert.equal(cellRects(tri).length, 1);
  // Una L larga y fina (5 + 4 celdas en una caja de 5 × 5): por columnas
  const L = [...[0, 1, 2, 3, 4].map((b) => ({ b, p: 0, w: 1 })), ...[1, 2, 3, 4].map((p) => ({ b: 0, p, w: 1 }))];
  assert.equal(cellRects(L).length, 2);
});

test('zonas automáticas por capas: la voz y su eco aparte; el bombo y los platos, cada uno; sin trocear', async () => {
  const T = 700;
  const voz = phrases(23, 1), eco = (t) => 0.6 * voz(t) + 0.3 * (t > 0 ? voz(t - 1) : 0);
  const frames = song(T, [
    { name: 'voz', g: 1, cells: cellsOf(0, [3, 4, 5], [7, 8]), env: voz },
    { name: 'eco', g: 0.5, cells: cellsOf(1, [3, 4, 5], range(4, 11)), env: eco },
    { name: 'guitarra', g: 0.8, cells: cellsOf(0, [2, 3, 4], [2, 3]), env: phrases(31, 2) },
    { name: 'bombo', g: 1, cells: cellsOf(2, [0, 1], range(6, 9)), env: (t) => (t % 8 === 0 ? 1 : 0) },
    { name: 'platos', g: 0.6, cells: cellsOf(2, [6, 7, 8], range(3, 12)), env: (t) => (t % 3 === 1 ? 1 : 0) },
  ]);
  const groups = await proposeGroups(frames, { K: 6 });
  const C = (n) => Math.round(CELL_F[n]);
  const show = JSON.stringify(groups.map((g) => [g.name, g.layer, g.rects]));
  const has = (layer, rects) => groups.some((g) => g.layer === layer && JSON.stringify(g.rects) === JSON.stringify(rects));
  assert.ok(has('dir', [[-0.125, 0.125, C(3), C(6)]]), 'la voz, en lo directo ' + show);
  assert.ok(has('amb', [[-0.5, 0.5, C(3), C(6)]]), 'su eco, aparte, en el ambiente ' + show);
  assert.ok(has('dir', [[-0.75, -0.5, C(2), C(5)]]), 'la guitarra ' + show);
  assert.ok(has('perc', [[-0.25, 0.25, FMIN, C(2)]]), 'el bombo ' + show);
  assert.ok(has('perc', [[-0.625, 0.625, C(6), FMAX]]), 'los platos ' + show);
  assert.equal(groups.filter((g) => g.layer === 'perc').length, 2, 'dos de golpes, no más trozos ' + show);
  assert.equal(groups.filter((g) => g.layer === 'amb').length, 1, 'un ambiente ' + show);
  assert.ok(groups.every((g) => g.layer !== 'all'), 'cada grupo, de una capa');
});
