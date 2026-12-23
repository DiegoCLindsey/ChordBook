import { test } from 'node:test';
import assert from 'node:assert/strict';
import { sanitizeRemix, markList, pointsOf, refTime, refLabel, partsOf, planOf, locate, gainAt, windowOf, blocksOf, FADE } from '../js/remix.js';

const remix = { marks: [{ id: 'b', t: 60 }, { id: 'a', t: 20 }, { id: 'c', t: 95.5 }], versions: [] };
const secs = [{ key: 'v', label: 'Verso', t: 10 }, { key: 'e', label: 'Estribillo', t: 40 }, { key: 'x', label: 'Puente', t: undefined }];

test('las marcas, numeradas por orden de tiempo, y los puntos de la canción', () => {
  assert.deepEqual(markList(remix).map((m) => [m.id, m.n]), [['a', 1], ['b', 2], ['c', 3]]);
  const pts = pointsOf(remix, secs, 120);
  assert.deepEqual(pts.map((p) => p.label), ['Inicio', 'Verso', '1', 'Estribillo', '2', '3', 'Fin']);
  assert.equal(pts.at(-1).t, 120);
  assert.equal(pointsOf(remix, secs).at(-1).t, null); // sin saber lo que dura
  assert.equal(refTime('m:b', remix, secs, 120), 60);
  assert.equal(refTime('s:e', remix, secs, 120), 40);
  assert.equal(refTime('s:x', remix, secs, 120), null);
  assert.equal(refTime('m:zz', remix, secs, 120), null);
  assert.equal(refLabel('m:c', remix, secs), '3');
  assert.equal(refLabel('s:v', remix, secs), 'Verso');
});

test('guardar: solo lo que vale', () => {
  assert.equal(sanitizeRemix(null), null);
  assert.equal(sanitizeRemix({ marks: [], versions: [] }), null);
  const r = sanitizeRemix({ marks: [{ id: 'a', t: 1.234 }, { id: '', t: 2 }, { id: 'b', t: -1 }], versions: [{ id: 'v1', name: '', parts: [{ a: 'start', b: 'm:a' }, { a: 'x', b: 'end' }] }], fade: 99 });
  assert.deepEqual(r, { marks: [{ id: 'a', t: 1.23 }], versions: [{ id: 'v1', name: 'Versión', parts: [{ a: 'start', b: 'm:a' }] }], fade: 6 });
});

test('una versión: tramos reordenados y repetidos, con fundido donde no van seguidos', () => {
  const v = { parts: [{ a: 'start', b: 'm:a' }, { a: 's:e', b: 'm:b' }, { a: 's:e', b: 'm:b' }, { a: 'm:b', b: 'end' }, { a: 'm:zz', b: 'end' }, { a: 'm:b', b: 'm:a' }] };
  const parts = partsOf(v, remix, secs, 120);
  assert.deepEqual(parts.map((p) => [p.a, p.b, p.i]), [[0, 20, 0], [40, 60, 1], [40, 60, 2], [60, 120, 3]]); // los que no valen, fuera
  const plan = planOf(parts, 2);
  assert.equal(plan.total, 20 + 20 + 20 + 60);
  assert.deepEqual(plan.parts.map((p) => [p.v0, p.v1, p.fin, p.fout]), [[0, 20, 0, 2], [20, 40, 2, 2], [40, 60, 2, 0], [60, 120, 0, 0]]); // 60 → 60: seguidos, sin fundido
  assert.deepEqual(locate(plan, 25), { k: 1, t: 45 });
  assert.deepEqual(locate(plan, 61), { k: 3, t: 61 });
  assert.deepEqual(windowOf(plan.parts[1]), [19, 41]);
  // Fundido de igual potencia: en el corte, los dos a 0,707
  const [p0, p1] = plan.parts;
  assert.ok(Math.abs(gainAt(p0, 20) - Math.SQRT1_2) < 1e-9 && Math.abs(gainAt(p1, 20) - Math.SQRT1_2) < 1e-9);
  assert.equal(gainAt(p0, 10), 1);
  assert.equal(gainAt(p1, 18.9), 0);
  assert.equal(gainAt(p0, 21.1), 0);
  // El fundido no pasa de la mitad del tramo
  const short = planOf([{ a: 0, b: 1 }, { a: 50, b: 60 }], FADE);
  assert.equal(short.parts[0].fout, 0.5);
});

test('tramos rápidos: de cada punto al siguiente', () => {
  const b = blocksOf(pointsOf(remix, secs, 120));
  assert.deepEqual(b.map((x) => x.label), ['Inicio → Verso', 'Verso → 1', '1 → Estribillo', 'Estribillo → 2', '2 → 3', '3 → Fin']);
  assert.deepEqual(b[1], { a: 's:v', b: 'm:a', label: 'Verso → 1', len: 10 });
});
