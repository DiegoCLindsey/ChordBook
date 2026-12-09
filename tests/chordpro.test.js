import test from 'node:test';
import assert from 'node:assert/strict';
import { parseChord, makeCtx, chordText, transposeLines } from '../js/music.js';
import { parse, serialize, convertLineType, isChordLine } from '../js/chordpro.js';

// `src` guarda cómo se escribió cada acorde; no forma parte del formato estándar.
const strip = (lines) =>
  JSON.parse(JSON.stringify(lines, (k, v) => (k === 'src' ? undefined : v)));

const am = makeCtx([], 0, 'american');
const name = (s, ctx = am) => chordText(parseChord(s), ctx);

test('reconoce acordes en notación americana y latina', () => {
  assert.deepEqual(parseChord('Am7'), { root: 9, suffix: 'm7', bass: null });
  assert.deepEqual(parseChord('Lam7'), { root: 9, suffix: 'm7', bass: null });
  assert.deepEqual(parseChord('SOL#m'), { root: 8, suffix: 'm', bass: null });
  assert.deepEqual(parseChord('Sib/Re'), { root: 10, suffix: '', bass: 2 });
  assert.deepEqual(parseChord('C-7'), { root: 0, suffix: 'm7', bass: null });
  assert.equal(parseChord('Cmaj7').suffix, 'maj7');
  assert.equal(parseChord('C6/9').suffix, '6/9');
  for (const w of ['Hola', 'la', 'mi', 'Add', 'Go', 'Y']) assert.equal(parseChord(w), null, w);
});

test('normaliza sostenidos y bemoles a la ortografía estándar', () => {
  assert.equal(name('Db'), 'C#');
  assert.equal(name('A#'), 'Bb');
  assert.equal(name('E#'), 'F');
  assert.equal(name('Cb'), 'B');
  assert.equal(name('Fbb'), 'Eb');
  // En Mi mayor se escribe con sostenidos.
  const lines = parse('E Ab Eb').lines;
  const ctx = makeCtx(lines, 0, 'american');
  assert.equal(serialize(lines, ctx), '[E]  [G#]   [D#]'); // se conservan las columnas
  // En Fa mayor, con bemoles.
  const f = parse('F A# Fa').lines;
  assert.equal(serialize(f, makeCtx(f, 0, 'latin')), '[Fa]  [Sib]   [Fa]');
});

test('detecta acordes sobre letra y los convierte al formato estándar', () => {
  const { lines } = parse('G       D\nHola mundo cruel');
  assert.deepEqual(lines.map((l) => l.type), ['chords', 'lyrics']);
  assert.equal(serialize(lines, am), '[G]Hola mun[D]do cruel');
});

test('distingue letra de acordes en notación latina', () => {
  assert.ok(isChordLine('Do   Sol   Lam   Fa'));
  assert.ok(!isChordLine('La vida es bella'));
  assert.ok(!isChordLine('si la ves'));
});

test('reconoce secciones', () => {
  const { lines } = parse('[Estribillo]\nAm\nla la\n\nVerso 2:\nC\nhey\nIntro: G D');
  assert.deepEqual(
    lines.map((l) => l.type + (l.label ? ':' + l.label : '')),
    ['section:Estribillo', 'chords', 'lyrics', 'blank', 'section:Verso 2', 'chords', 'lyrics', 'section:Intro', 'chords'],
  );
});

test('lee directivas ChordPro y metadatos', () => {
  const { lines, meta } = parse('{title: Canción}\n{artist: Yo}\n{soc}\n[C]Hola\n{eoc}\n{c: Puente}');
  assert.equal(meta.title, 'Canción');
  assert.equal(meta.artist, 'Yo');
  assert.deepEqual(lines.map((l) => l.label || l.type), ['Estribillo', 'chords', 'lyrics', 'Puente']);
});

test('el formato estándar conserva el modelo: ocultas, secciones y tipos forzados', () => {
  const src = 'Coro:\n   Am     G\n   Si la ves\nDo Re Mi\n\nC D\nadiós';
  let { lines } = parse(src);
  lines[0].hidden = true; // sección oculta
  lines[1].hidden = true; // acordes ocultos de la pareja
  lines[3] = convertLineType(lines[3], 'lyrics', am); // "Do Re Mi" era letra
  const text = serialize(lines, am);
  assert.deepEqual(strip(parse(text).lines), strip(lines));
  assert.match(text, /\{lyric: Do Re Mi\}/);
  // Y es estable al volver a serializar.
  assert.equal(serialize(parse(text).lines, am), text);
});

test('cambiar letra a acordes y viceversa', () => {
  const lyr = { type: 'lyrics', hidden: false, text: 'Do  Sol' };
  const ch = convertLineType(lyr, 'chords', am);
  assert.equal(ch.items.length, 2);
  assert.equal(convertLineType(ch, 'lyrics', am).text, 'Do  Sol');
});

test('transpone acordes y bajos', () => {
  const { lines } = parse('[G]uno [D/F#]dos [Em]tres');
  const up = transposeLines(lines, 2);
  assert.equal(serialize(up, makeCtx(up, 0, 'american')), '[A]uno [E/G#]dos [F#m]tres');
  assert.equal(serialize(lines, makeCtx(lines, -2, 'latin')), '[Fa]uno [Do/Mi]dos [Rem]tres');
});

test('las secciones tienen una clave estable para los cancioneros', async () => {
  const { groupSections } = await import('../js/chordpro.js');
  const { lines } = parse('[C]intro\n[Estribillo]\nla\nVerso:\nle\nestribillo\nlo');
  assert.deepEqual(groupSections(lines).map((g) => g.key), [null, 'estribillo#1', 'verso#1', 'estribillo#2']);
});

test('sostenidos o bemoles forzados', () => {
  const { lines } = parse('[Bb]uno [F#m]dos [Eb/G]tres');
  const sharp = makeCtx(lines, 0, 'american', false, 'sharp');
  const flat = makeCtx(lines, 0, 'american', false, 'flat');
  assert.equal(serialize(lines, sharp), '[A#]uno [F#m]dos [D#/G]tres');
  assert.equal(serialize(lines, flat), '[Bb]uno [Gbm]dos [Eb/G]tres');
  assert.equal(serialize(lines, makeCtx(lines, 0, 'latin', false, 'sharp')), '[La#]uno [Fa#m]dos [Re#/Sol]tres');
  // Las notas naturales no cambian nunca
  const nat = parse('[C]a [E]b [B]c').lines;
  assert.equal(serialize(nat, makeCtx(nat, 0, 'american', false, 'flat')), '[C]a [E]b [B]c');
});

test('ignora caracteres invisibles y espacios especiales al pegar', () => {
  const Z = '​';
  const text = [`${Z}D                    D7`, `${Z}Cuando me hiciste llamar`, `${Z}            C    A7`, `${Z}no sospechaba`,
    `${Z}`, `﻿       F#m`, `${Z}las 7 y 27 o no?`].join('\r\n');
  const { lines } = parse(text);
  assert.deepEqual(lines.map((l) => l.type), ['chords', 'lyrics', 'chords', 'lyrics', 'blank', 'chords', 'lyrics']);
  assert.deepEqual(lines[2].items.map((i) => i.at), [12, 17]);
  assert.equal(lines[5].items[0].at, 7, 'el espacio no separable cuenta como espacio');
  assert.equal(lines[1].text, 'Cuando me hiciste llamar');
});

test('duración: leer, escribir y estimar', async () => {
  const { parseDuration, formatDuration, formatLong, estimateDuration, parse } = await import('../js/chordpro.js');
  assert.equal(parseDuration('3:45'), 225);
  assert.equal(parseDuration(" 3'05 "), 185);
  assert.equal(parseDuration('4'), 240);
  assert.equal(parseDuration('4 min'), 240);
  assert.equal(parseDuration('200'), 200);
  assert.equal(parseDuration('90s'), 90);
  assert.equal(parseDuration(''), null);
  assert.ok(Number.isNaN(parseDuration('3:75')));
  assert.ok(Number.isNaN(parseDuration('pronto')));
  assert.equal(formatDuration(185), '3:05');
  assert.equal(formatLong(48 * 60), '48 min');
  assert.equal(formatLong(65 * 60), '1 h 05 min');
  assert.equal(parse('{title: X}\n{duration: 3:45}\n[G]Hola').meta.duration, 225);

  // Verso de 6 palabras: 1,5 + 3 = 4,5 s; intro de 4 acordes sin letra: 10 s.
  const { lines } = parse('G D Em C\n\nG         D\nCanta conmigo esta canción tan bonita');
  assert.equal(estimateDuration(lines), 30); // mínimo 30 s
  const long = parse(Array.from({ length: 40 }, () => 'C   G\nuna línea de letra con siete palabras').join('\n')).lines;
  assert.equal(estimateDuration(long), 200); // 40 × 5 s
  assert.equal(estimateDuration([]), 0);
});

test('secciones instrumentales con pausa', async () => {
  const { parse, serialize, splitPause, groupSections, convertLineType } = await import('../js/chordpro.js');
  const { makeCtx } = await import('../js/music.js');
  assert.deepEqual(splitPause('Solo (0:20)'), { label: 'Solo', pause: 20 });
  assert.deepEqual(splitPause('Instrumental (15s)'), { label: 'Instrumental', pause: 15 });
  assert.deepEqual(splitPause('Verso (x2)'), { label: 'Verso (x2)', pause: 0 });
  const { lines } = parse('[Solo de guitarra (0:20)]\nG D\n\nInstrumental (1:05):\nEm\n{start_of_section: Puente (10 seg)}\nla la');
  const secs = lines.filter((l) => l.type === 'section');
  assert.deepEqual(secs.map((l) => [l.label, l.pause]), [['Solo de guitarra', 20], ['Instrumental', 65], ['Puente', 10]]);
  assert.deepEqual(groupSections(lines).map((g) => g.pause), [20, 65, 10]);
  const again = parse(serialize(lines, makeCtx(lines, 0))).lines.filter((l) => l.type === 'section');
  assert.deepEqual(again.map((l) => [l.label, l.pause]), [['Solo de guitarra', 20], ['Instrumental', 65], ['Puente', 10]]);
  assert.equal(convertLineType({ type: 'lyrics', text: 'Solo (0:30)' }, 'section').pause, 30);
});
