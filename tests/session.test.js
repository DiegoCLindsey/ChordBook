import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildTimeline, positionAt, pointOf, clockAt, makeCode, CODE_RE, normCode } from '../js/session.js';

const L = (text) => ({ type: 'lyrics', text });
const S = (label, pause = 0) => ({ type: 'section', label, ...(pause ? { pause } : {}) });
const song1 = [S('Verso'), L('a'), L('b'), L('c'), S('Solo', 10), L('x'), S('Estribillo'), L('d'), L('e'), L('f'), L('g')];
const song2 = [L('intro'), S('Final'), L('h')];
const tl = buildTimeline([{ lines: song1, dur: 80 }, { lines: song2, dur: 20 }]);

test('la línea de tiempo reparte cada canción por líneas y espera en los instrumentales', () => {
  // Canción 1: 80 s en 8 líneas (3 + 1 + 4) → 30, 10 (+10 de pausa), 40. Canción 2: 10 + 10.
  assert.equal(tl.total, 80 + 10 + 20);
  const solo = tl.segs.filter((s) => s.i === 0 && s.gi === 1);
  assert.deepEqual(solo.map((s) => [s.hold, s.start, s.len]), [[true, 30, 10], [false, 40, 10]]);
});

test('punto → sección y fracción', () => {
  assert.deepEqual(positionAt(tl, 15), { i: 0, gi: 0, f: 0.5, left: 0, end: false });
  assert.deepEqual(positionAt(tl, 34), { i: 0, gi: 1, f: 0, left: 6, end: false }, 'en el instrumental: espera');
  assert.equal(positionAt(tl, 45).f, 0.5);
  assert.deepEqual([positionAt(tl, 95).i, positionAt(tl, 95).gi], [1, 0]);
  assert.equal(positionAt(tl, 500).end, true);
});

test('sección y fracción → punto (ida y vuelta)', () => {
  for (const c of [0, 12, 41, 60, 99, 105]) {
    const p = positionAt(tl, c);
    assert.ok(Math.abs(pointOf(tl, p.i, p.gi, p.f) - c) < 1e-9 || p.left > 0, `c=${c}`);
  }
  assert.equal(pointOf(tl, 0, 1, 0), 30, 'al principio de un instrumental, antes de la pausa');
});

test('secciones ocultas no cuentan', () => {
  const t2 = buildTimeline([{ lines: song1, dur: 80, hidden: (g) => g.label === 'Solo' }]);
  assert.equal(t2.total, 80);
  assert.equal(pointOf(t2, 0, 1, 0.5), t2.segs.find((s) => s.gi === 2).start, 'la oculta lleva a la siguiente');
});

test('reloj compartido', () => {
  const st = { playing: true, c: 10, at: 1000, pct: 100 };
  assert.equal(clockAt(st, 3000), 12);
  assert.equal(clockAt({ ...st, pct: 50 }, 3000), 11);
  assert.equal(clockAt({ ...st, playing: false }, 9000), 10);
  assert.equal(clockAt(st, 1e9, 110), 110);
});

test('códigos', () => {
  const c = makeCode();
  assert.match(c, CODE_RE);
  assert.equal(normCode(' ab-c d2 3 '), 'ABCD23');
});
