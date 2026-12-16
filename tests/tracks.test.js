import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanTrack, cleanTracks, trackText, parseTrack, parseNote, noteText, bassTab, LowGram } from '../js/tracks.js';
import { Sep } from '../js/sep.js';

test('pistas: notas con octava, en las dos notaciones', () => {
  assert.equal(noteText(33), 'A1');
  assert.equal(noteText(33, true), 'La1');
  assert.equal(parseNote('La1'), 33);
  assert.equal(parseNote('F#2'), 42);
  assert.equal(parseNote('Sib1'), 34);
  assert.equal(parseNote('H2'), null);
});

test('pistas: texto corregible, transpuesto, y vuelta al tono original', () => {
  const bass = { name: 'Bajo', kind: 'bass', ev: [[0, 0.5, 33], [61.5, 1, 28]] };
  const txt = trackText(bass, { latin: true, off: 2 });
  assert.equal(txt, '0:00.0  Si1    0.5\n1:01.5  Fa#1   1');
  assert.deepEqual(parseTrack(txt, 'bass', { off: 2 }), { ev: bass.ev, errors: [] });
  const ch = { name: 'Acordes', kind: 'chords', ev: [[0, 2, 9, 'm'], [2, 2, 5, '7']] };
  assert.deepEqual(parseTrack(trackText(ch, { off: -1 }), 'chords', { off: -1 }).ev, ch.ev);
  // Corregido a mano: comentarios, comas y una línea mala
  const r = parseTrack('# bajo\n0:01,5 Mi1 0,5\n\nmal\n2 Sol1 0', 'bass');
  assert.deepEqual(r, { ev: [[1.5, 0.5, 28]], errors: [4, 5] });
});

test('pistas: se validan para guardar (y sin nombres repetidos)', () => {
  assert.equal(cleanTrack({ name: ' ', kind: 'bass', ev: [[0, 1, 33]] }), null);
  assert.equal(cleanTrack({ name: 'x', kind: 'drums', ev: [[0, 1, 33]] }), null);
  assert.deepEqual(cleanTrack({ name: 'B', kind: 'bass', ev: [[1, 1, 40], [0, 1, 33], [0, -1, 33], 'x'] }).ev, [[0, 1, 33], [1, 1, 40]]);
  assert.equal(cleanTracks([{ name: 'B', kind: 'bass', ev: [[0, 1, 33]] }, { name: 'b', kind: 'bass', ev: [[0, 1, 35]] }]).length, 1);
});

test('pistas: tablatura de bajo (cuerdas Sol arriba, Mi abajo)', () => {
  const tab = bassTab([[0, 0.5, 28], [0.5, 0.5, 33], [1, 0.5, 35], [1.5, 0.5, 43]]);
  const rows = tab.split('\n');
  assert.equal(rows.length, 4);
  assert.match(rows[3], /^E \|0/);
  assert.match(rows[2], /^A \|-+0-+2/);
  assert.match(rows[0], /^G \|.*0--\|$/);
});

test('pistas: la línea de bajo sale del audio, pasando por el motor', () => {
  const SR = 44100, notes = [33, 33, 40, 38, 36, 31], dur = 0.5, n = Math.round(SR * dur * notes.length * 2);
  const x = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR, k = Math.floor(t / dur) % notes.length, f = 440 * 2 ** ((notes[k] - 69) / 12), ph = t % dur;
    // Bajo: fundamental y armónicos, pulsado (se apaga) y un poco de acorde encima
    const env = Math.exp(-ph * 3) * Math.min(1, ph * 200);
    x[i] = env * (0.4 * Math.sin(2 * Math.PI * f * t) + 0.3 * Math.sin(4 * Math.PI * f * t) + 0.15 * Math.sin(6 * Math.PI * f * t)) + 0.05 * Math.sin(2 * Math.PI * 440 * t);
  }
  const s = new Sep(SR), g = new LowGram(), o = new Float32Array(128), o2 = new Float32Array(128);
  for (let i = 0; i + 128 <= n; i += 128) {
    s.run(x.subarray(i, i + 128), x.subarray(i, i + 128), o, o2);
    if (s.tickHops >= 8) { const t = s.takeTick(); g.add((i + 128 - s.delay) / SR - (8 * 512) / SR / 2, t.low); }
  }
  const ev = g.detect();
  const seq = ev.map((e) => e[2]).filter((m, i, a) => i === 0 || m !== a[i - 1]);
  // La vuelta entera (las dos La seguidas suenan como una)
  const want = [33, 40, 38, 36, 31];
  const at = seq.indexOf(33);
  assert.deepEqual(seq.slice(at, at + 5), want, ev.map((e) => `${e[0]} ${noteText(e[2])}`).join(' '));
});
