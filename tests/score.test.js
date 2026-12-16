import { test } from 'node:test';
import assert from 'node:assert/strict';
import { guessTempo, quantize, measures, scoreSvg, musicXml, midiBytes, frets, BAR } from '../js/score.js';

// Bajo a 100 negras por minuto (0,6 s), empezando en 1,2 s: negras, una blanca y corcheas
const Q = 0.6, T0 = 1.2;
const bass = { name: 'Bajo', kind: 'bass', ev: [
  [T0, Q, 45], [T0 + Q, Q, 45], [T0 + 2 * Q, 2 * Q, 41],
  [T0 + 4 * Q, Q / 2, 36], [T0 + 4.5 * Q, Q / 2, 38], [T0 + 5 * Q, Q, 40], [T0 + 6 * Q, 2 * Q, 43],
] };

test('el pulso sale de los comienzos', () => {
  const { bpm, beat } = guessTempo(bass.ev);
  assert.ok(Math.abs(bpm - 100) <= 1, `bpm ${bpm}`);
  assert.ok(Math.abs(beat - T0) < 0.05, `beat ${beat}`);
});

test('compases: cada compás suma 16 semicorcheas y respeta las figuras', () => {
  const q = quantize(bass.ev, { bpm: 100, beat: T0 });
  assert.deepEqual(q.map((x) => [x.s, x.l]), [[0, 4], [4, 4], [8, 8], [16, 2], [18, 2], [20, 4], [24, 8]]);
  const bars = measures(q);
  assert.equal(bars.length, 2);
  for (const b of bars) assert.equal(b.reduce((a, x) => a + x.v, 0), BAR);
  // Una nota que cruza la barra se parte y se liga
  const long = measures(quantize([[T0 + 3 * Q, 2 * Q, 40]], { bpm: 100, beat: T0 }));
  assert.ok(long[1].some((x) => x.tie && x.ev));
});

test('trastes cerca de la mano', () => {
  assert.deepEqual(frets([28, 33, 35]).map((f) => [f.st, f.f]), [[0, 0], [1, 0], [1, 2]]);
});

test('partitura en SVG: pentagrama y tablatura para el bajo, cuadro para acordes', () => {
  const svg = scoreSvg(bass, { bpm: 100, beat: T0 });
  assert.match(svg, /^<svg class="score"/);
  assert.ok((svg.match(/class="sc-fr"/g) || []).length === 7);
  assert.match(svg, /♩ = 100/);
  const ch = scoreSvg({ name: 'A', kind: 'chords', ev: [[0, 2.4, 9, 'm'], [2.4, 2.4, 5, '']] }, { bpm: 100, beat: 0, latin: true, off: 2 });
  assert.match(ch, />Sim</);
  assert.match(ch, />Sol</);
});

test('MusicXML con su compás, clave de fa y notas', () => {
  const x = musicXml(bass, { bpm: 100, beat: T0, title: 'Prueba' });
  assert.match(x, /<score-partwise version="4.0">/);
  assert.equal((x.match(/<measure /g) || []).length, 2);
  assert.match(x, /<sign>F<\/sign>/);
  assert.match(x, /<step>A<\/step><octave>2<\/octave>/);
  assert.match(x, /<per-minute>100<\/per-minute>/);
  assert.equal(x.split('<note>').length - 1, 7);
  // Bien anidado
  const stack = [];
  for (const m of x.matchAll(/<(\/?)([a-z-]+)[^>]*?(\/?)>/g)) {
    if (m[3]) continue;
    if (m[1]) assert.equal(stack.pop(), m[2]); else stack.push(m[2]);
  }
  assert.equal(stack.length, 0);
  const c = musicXml({ name: 'A', kind: 'chords', ev: [[0, 2.4, 9, 'm7']] }, { bpm: 100, beat: 0, off: 0 });
  assert.match(c, /<root-step>A<\/root-step><\/root><kind text="m7">minor-seventh/);
});

test('MIDI: cabecera, tempo y notas', () => {
  const b = midiBytes(bass, { bpm: 100, beat: T0 });
  assert.equal(String.fromCharCode(...b.slice(0, 4)), 'MThd');
  assert.equal(String.fromCharCode(...b.slice(14, 18)), 'MTrk');
  const len = (b[18] << 24) | (b[19] << 16) | (b[20] << 8) | b[21];
  assert.equal(len, b.length - 22);
  const us = (b[26] << 16) | (b[27] << 8) | b[28];
  assert.equal(us, 600000);
  let ons = 0;
  for (let i = 22; i < b.length - 2; i++) if (b[i] === 0x90 && b[i + 2] === 90) ons++;
  assert.equal(ons, 7);
});
