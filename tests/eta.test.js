import { test } from 'node:test';
import assert from 'node:assert/strict';
import { plan, learn, rateOf, RATE0, GAP, span, endsAt } from '../js/eta.js';

const all = { sep: true, chords: true, bass: true, lyrics: true, karaoke: false };
const none = { sep: false, chords: false, bass: false, lyrics: false, karaoke: false };

test('learn: media de lo medido; ignora lo que no vale', () => {
  let sp = learn({}, 'sep', 600, 120);
  assert.equal(rateOf(sp, 'sep'), 5);
  sp = learn(sp, 'sep', 360, 120);
  assert.equal(rateOf(sp, 'sep'), 4);
  assert.equal(sp.sep.n, 2);
  assert.equal(learn(sp, 'sep', 10, 2), sp);
  assert.equal(rateOf({}, 'lyrics'), RATE0.lyrics);
});

test('plan: separar va en cadena (suena una mientras se separa la anterior)', () => {
  const sp = { sep: { r: 2 } };
  const p = plan([{ id: 'a', dur: 100, steps: { ...none, sep: true } }, { id: 'b', dur: 100, steps: { ...none, sep: true } }], sp);
  // a: suena 0..104, se separa 104..304; b: suena 104..208, se separa 304..504
  assert.equal(p.items.get('a').end, GAP + 100 + 200);
  assert.equal(p.items.get('b').end, GAP + 100 + 400);
  assert.equal(p.total, GAP + 100 + 400);
});

test('plan: si separar va más rápido que sonar, manda lo que suena', () => {
  const sp = { sep: { r: 0.5 } };
  const p = plan(['a', 'b', 'c'].map((id) => ({ id, dur: 100, steps: { ...none, sep: true } })), sp);
  assert.equal(p.total, 3 * (GAP + 100) + 50);
});

test('plan: lo demás va después de separar, canción a canción', () => {
  const sp = { sep: { r: 1 }, chords: { r: 0.1 }, bass: { r: 0.1 }, lyrics: { r: 1 } };
  const p = plan([{ id: 'a', dur: 100, steps: all }, { id: 'b', dur: 200, steps: { ...all, sep: false } }], sp);
  const sepEnd = GAP + 100 + 100;
  assert.equal(p.items.get('a').end, sepEnd + 120);
  assert.equal(p.items.get('b').end, sepEnd + 120 + 240);
  assert.deepEqual(p.items.get('b').steps, { chords: 20, bass: 20, lyrics: 200 });
  assert.equal(p.items.get('a').steps.sep, GAP + 100 + 100);
});

test('plan: lo que está pasando ahora (sonando, separando, esperando, un paso a medias)', () => {
  const sp = { sep: { r: 2 }, lyrics: { r: 1 } };
  const items = ['a', 'b', 'c', 'd'].map((id) => ({ id, dur: 100, steps: { ...none, sep: true } }));
  // a separándose (le quedan 50), b esperando, c sonando (le quedan 30), d por poner
  const p = plan(items, sp, { run: { id: 'a', left: 50 }, wait: ['b'], cap: { id: 'c', left: 30 } });
  assert.equal(p.items.get('a').end, 50);
  assert.equal(p.items.get('b').end, 250);
  assert.equal(p.items.get('c').end, 450); // empieza a separarse al acabar b
  assert.equal(p.items.get('d').end, 650); // suena 250..354, se separa 450..650
  const k = plan([{ id: 'x', dur: 100, steps: { ...none, lyrics: true, karaoke: true } }], { lyrics: { r: 1 }, karaoke: { r: 0.5 } });
  assert.deepEqual(k.items.get('x').steps, { lyrics: 100, karaoke: 50 });
  const q = plan([{ id: 'x', dur: 100, steps: { ...none, lyrics: true } }, { id: 'y', dur: 100, steps: { ...none, lyrics: true } }], sp, { step: { id: 'x', kind: 'lyrics', left: 30 } });
  assert.equal(q.items.get('x').end, 30);
  assert.equal(q.items.get('y').end, 130);
});

test('span y endsAt', () => {
  assert.equal(span(30), 'menos de un minuto');
  assert.equal(span(600), '10 min');
  assert.equal(span(4800), '1 h 20 min');
  const from = new Date(2026, 0, 1, 23, 0);
  assert.equal(endsAt(1800, from), 'las 23:30');
  assert.match(endsAt(3 * 3600, from), /^mañana a las 0?2:00$/);
});
