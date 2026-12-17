import { test } from 'node:test';
import assert from 'node:assert/strict';
import { figures, voiceBars, meterOf, posOf, scoreOf, beatsOf, keyOfChords, fifthsOf, fromSheet, chordOfName, Q } from '../js/score.js';

test('figuras bien colocadas (y silencios sin puntillo)', () => {
  assert.deepEqual(figures(0, 16, 16), [16]);
  assert.deepEqual(figures(2, 6, 16), [6]); // síncopa en el «y» del 1
  assert.deepEqual(figures(6, 4, 16), [2, 2]); // no cruza la mitad del 4/4
  assert.deepEqual(figures(0, 12, 12), [12]);
  assert.deepEqual(figures(4, 12, 16, true), [4, 8]);
  assert.deepEqual(figures(8, 7, 16, true), [4, 2, 1]);
});

test('una voz en compases: silencios, ligaduras en la barra y corcheas unidas', () => {
  const bars = voiceBars([{ s: 12, e: 20, midi: 40 }, { s: 20, e: 22, midi: 43 }, { s: 22, e: 24, midi: 45 }], 2, 16);
  assert.deepEqual(bars[0].map((n) => [n.d, n.midi, n.tie?.join()]), [[8, null, undefined], [4, null, undefined], [4, 40, 'true,false']]);
  assert.deepEqual(bars[1].map((n) => [n.d, n.midi, n.tie?.join(), n.beam?.[0]]),
    [[4, 40, 'false,true', undefined], [2, 43, undefined, 'begin'], [2, 45, undefined, 'end'], [8, null, undefined, undefined]]);
});

test('el compás y el 1, por dónde cambian los acordes', () => {
  assert.deepEqual(meterOf([1, 5, 9, 13], [1, 2, 3, 4, 5]), { per: 4, phase: 1 });
  assert.deepEqual(meterOf([0, 3, 6, 9, 12]), { per: 3, phase: 0 });
  assert.ok(Math.abs(posOf(1.3, [1, 1.5, 2]) - 0.6) < 1e-9);
});

test('el tono por los acordes y su armadura', () => {
  assert.deepEqual(keyOfChords([[0, 2, 0, ''], [2, 2, 9, 'm'], [4, 2, 5, ''], [6, 2, 7, '7'], [8, 2, 0, '']]), { pc: 0, minor: false });
  assert.deepEqual(keyOfChords([[0, 4, 9, 'm'], [4, 2, 2, 'm'], [6, 2, 4, '7'], [8, 4, 9, 'm']]), { pc: 9, minor: true });
  assert.equal(fifthsOf(7), 1); assert.equal(fifthsOf(5), -1); assert.equal(fifthsOf(2, true), -1); assert.equal(fifthsOf(4, true), 1);
});

test('el pulso de unos golpes', () => {
  const sr = 8000, x = new Float32Array(sr * 20);
  for (let t = 0.3; t < 19.5; t += 0.5) for (let j = 0; j < 400; j++) x[Math.round(t * sr) + j] = Math.sin(j * 1.7) * Math.exp(-j / 60);
  const r = beatsOf(x, sr);
  assert.ok(Math.abs(r.bpm - 120) < 1.5, `bpm ${r.bpm}`);
  const off = r.beats.map((b) => Math.abs(((b - 0.3 + 0.25) % 0.5) - 0.25));
  assert.ok(off.filter((d) => d < 0.03).length > off.length * 0.9);
});

test('de lo sacado a MusicXML: 4/4, el 1 en su sitio, cifrado, letra y bajo', () => {
  const B = 0.6, T1 = 1.0, at = (bar, beat) => T1 + (bar * 4 + beat) * B;
  const beats = []; for (let k = 1; k < 4 * 6; k++) beats.push(+(T1 + k * B + (k % 3 - 1) * 0.008).toFixed(3));
  const prog = [[0, ''], [9, 'm'], [5, ''], [7, '7']];
  const chords = prog.map(([r, s], bar) => [at(bar, bar === 3 ? -0.5 : 0), B * 4, r, s]);
  const bass = []; prog.forEach(([r], bar) => { for (let e = 0; e < 4; e++) bass.push([at(bar, e), B * 0.9, r, '', undefined, 36 + r - (r > 4 ? 12 : 0)]); });
  const words = [['When', 0, 0], ['I', 0, 1], ['find', 0, 1.5], ['my-', 0, 2], ['self', 0, 3], ['in', 1, 0.5]].map(([w, bar, beat]) => ({ w, t: at(bar, beat) + 0.02, e: at(bar, beat) + 0.4 }));
  const r = scoreOf({ title: 'Prueba & co', beats, key: keyOfChords(chords), chords, bass, words });
  assert.equal(r.per, 4); assert.equal(Math.round(r.bpm), 100); assert.equal(r.nBars, 4);
  const m1 = r.xml.match(/<measure number="1">.*?<\/measure>/s)[0];
  assert.match(m1, /<root-step>C<\/root-step>/);
  assert.match(m1, /<text>When<\/text>/);
  assert.match(m1, /<syllabic>begin<\/syllabic><text>my<\/text>/);
  assert.match(r.xml, /<syllabic>end<\/syllabic><text>self<\/text>/);
  assert.match(r.xml, /<work-title>Prueba &amp; co<\/work-title>/);
  // G7 anticipado: en el «y» del 4 del compás 3
  const m3 = r.xml.match(/<measure number="3">.*?<\/measure>/s)[0];
  assert.match(m3, /<root-step>G<\/root-step><\/root><kind text="7">dominant<\/kind>/);
  // Bajo en clave de fa (sonando una octava abajo): A1 → se escribe A2
  assert.match(r.xml, /<part-name>Bajo<\/part-name>/);
  assert.match(r.xml.match(/<part id="P2">.*?<measure number="2">.*?<\/measure>/s)[0], /<step>A<\/step><octave>2<\/octave>/);
  // Mover el 1 un tiempo
  assert.equal(scoreOf({ beats, chords, bass, words }, { shift: 1 }).phase, (r.phase + 1) % 4);
  assert.equal(scoreOf({ beats, chords, bass, words }, { per: 3 }).per, 3);
  assert.equal(scoreOf({ beats, chords: [], bass: [], words: [] }), null);
  // Cada compás suma lo que debe
  for (const part of r.xml.split('<part id=').slice(1)) {
    for (const mm of part.split('<measure ').slice(1)) {
      const tot = [...mm.replace(/<backup>.*?<\/backup>/g, '').matchAll(/<note>.*?<duration>(\d+)<\/duration>/gs)].reduce((a, x) => a + Number(x[1]), 0);
      assert.equal(tot, 4 * Q);
    }
  }
});

test('lo corregido en la hoja: acordes y letra con los tiempos de Whisper', () => {
  const text = '[C]\n\n[Am]And so, my [F]fellow ameri[G7]canos,\n[Dm]ask';
  const rowT = [0, null, 2, 5];
  const timed = [['And', 2, 2.3], ['so,', 2.3, 2.6], ['my', 2.6, 2.9], ['fellow', 3, 3.4], ['Americans,', 3.5, 4.5], ['ask', 5, 5.4]].map(([w, t, e]) => ({ w, t, e }));
  const ev = [[0.1, 2, 0, ''], [2, 1, 9, 'm']];
  const r = fromSheet(text, rowT, timed, ev, 6);
  assert.deepEqual(r.words.map((w) => w.w), ['And', 'so,', 'my', 'fellow', 'americanos,', 'ask']);
  assert.deepEqual(r.chords.map((e) => [e[0], e[2], e[3]]), [[0.1, 0, ''], [2, 9, 'm'], [3, 5, ''], [3.955, 7, '7'], [5, 2, 'm']]);
  assert.equal(r.chords[0][1], 1.9);
  assert.deepEqual(chordOfName('Lam/Do'), [9, 'm', 0]);
  assert.equal(chordOfName('x?'), null);
});
