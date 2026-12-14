import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chordPcs, guitarVoicings, songScale, scaleNotes, bassNotes, chordSvg, neckSvg, GUITAR, BASS } from '../js/fretboard.js';
import { parseChord, mod12 } from '../js/music.js';

const pcs = (t) => [...chordPcs(parseChord(t)).pcs].sort((a, b) => a - b);
const shape = (v) => v.frets.map((f) => (f < 0 ? 'x' : f)).join('');

test('notas de cada acorde', () => {
  assert.deepEqual(pcs('C'), [0, 4, 7]);
  assert.deepEqual(pcs('Am'), [0, 4, 9]);
  assert.deepEqual(pcs('G7'), [2, 5, 7, 11]);
  assert.deepEqual(pcs('Cmaj7'), [0, 4, 7, 11]);
  assert.deepEqual(pcs('Dsus4'), [2, 7, 9]);
  assert.deepEqual(pcs('Bdim'), [2, 5, 11]);
  assert.deepEqual(pcs('Bm7b5'), [2, 5, 9, 11]);
  assert.deepEqual(pcs('C9'), [0, 2, 4, 7, 10]);
  assert.deepEqual(pcs('Cadd9'), [0, 2, 4, 7]);
  assert.deepEqual(pcs('E5'), [4, 11]);
  assert.deepEqual(pcs('D/F#'), [2, 6, 9]);
  assert.equal(chordPcs(parseChord('D/F#')).low, 6);
  assert.ok(!chordPcs(parseChord('C')).need.has(7)); // la quinta no es imprescindible
});

test('posiciones de guitarra: las de siempre primero', () => {
  const first = (t) => shape(guitarVoicings(parseChord(t))[0]);
  assert.equal(first('C'), 'x32010');
  assert.equal(first('G'), '320003');
  assert.equal(first('D'), 'xx0232');
  assert.equal(first('A'), 'x02220');
  assert.equal(first('E'), '022100');
  assert.equal(first('Am'), 'x02210');
  assert.equal(first('Em'), '022000');
  assert.equal(first('F'), '133211');
  assert.equal(first('C/E'), '032010');
});

test('cada posición suena bien: bajo abajo, notas del acorde, cuatro dedos', () => {
  for (const t of ['C', 'F#m', 'Bb7', 'Ebmaj7', 'G/B', 'C#m7b5', 'Asus2', 'D9']) {
    const c = parseChord(t);
    const { pcs: all, need, low } = chordPcs(c);
    const vs = guitarVoicings(c);
    assert.ok(vs.length >= 3, `${t}: variantes`);
    for (const v of vs) {
      const sounding = v.frets.map((f, i) => (f >= 0 ? mod12(GUITAR[i] + f) : null)).filter((x) => x != null);
      assert.equal(sounding[0], low, `${t} ${shape(v)}: bajo`);
      assert.ok(sounding.every((p) => all.has(p)), `${t} ${shape(v)}: solo notas del acorde`);
      assert.ok([...need].every((p) => sounding.includes(p)), `${t} ${shape(v)}: completas`);
      const first = v.frets.findIndex((f) => f >= 0);
      assert.ok(v.frets.slice(first).every((f) => f >= 0), `${t} ${shape(v)}: sin cuerdas apagadas en medio`);
    }
  }
});

test('escala de la canción: pentatónica de su tono, o la elegida', () => {
  assert.deepEqual(songScale(null, { pc: 9, minor: true }), { root: 9, type: 'pentMinor' });
  assert.deepEqual(songScale(undefined, { pc: 7, minor: false }), { root: 7, type: 'pentMajor' });
  // La guardada va en el tono original: se transporta con la canción.
  assert.deepEqual(songScale({ type: 'blues', root: 9 }, { pc: 11, minor: true }, 2), { root: 11, type: 'blues' });
  assert.deepEqual(songScale({ type: 'dorian' }, { pc: 2, minor: true }, 0), { root: 2, type: 'dorian' });
  assert.deepEqual([...scaleNotes(9, 'pentMinor')], [[9, 'root'], [0, 'tone'], [2, 'tone'], [4, 'tone'], [7, 'tone']]);
});

test('bajo: nota, quinta y arpegio', () => {
  const c = parseChord('D/F#');
  assert.deepEqual([...bassNotes(c, 0)], [[6, 'root']]);
  assert.deepEqual(new Map(bassNotes(parseChord('A'), 1)), new Map([[4, 'tone'], [9, 'root']]));
  assert.equal(bassNotes(parseChord('Am7'), 2).size, 4);
});

test('dibujos', () => {
  const svg = chordSvg(guitarVoicings(parseChord('F'))[0]);
  assert.match(svg, /class="barre"/);
  assert.match(svg, /class="nut"/);
  const high = guitarVoicings(parseChord('F')).find((v) => v.base > 1);
  assert.match(chordSvg(high), /class="fr-num"/);
  const neck = neckSvg(BASS, bassNotes(parseChord('A'), 0), { frets: 12 });
  // La en el bajo: cuerda Mi traste 5, La al aire y traste 12, Re traste 7, Sol traste 2.
  assert.equal((neck.match(/class="nt root"/g) || []).length, 5);
  // Cada nota lleva su brillo de cristal (el CSS lo enseña con la interfaz de cristal).
  assert.equal((neck.match(/class="gl"/g) || []).length, 5);
  assert.match(neck, /id="cb-gloss"/);
});
