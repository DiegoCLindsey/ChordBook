import { test } from 'node:test';
import assert from 'node:assert/strict';
import { encodeImport, decodeImport, bookmarklet } from '../js/grab.js';
import { parse } from '../js/chordpro.js';

test('importar: la canción va y vuelve por la dirección (con tildes y sin caracteres raros)', () => {
  const song = { title: 'Canción ñ', artist: 'Él', text: 'G   D\nCorazón', url: 'https://www.lacuerda.net/x' };
  const code = encodeImport(song);
  assert.match(code, /^[A-Za-z0-9_-]+$/);
  assert.deepEqual(decodeImport(code), song);
  assert.equal(decodeImport('basura!'), null);
  assert.equal(decodeImport(encodeImport({ title: 'x', text: '  ' })), null, 'sin texto no hay canción');
  assert.equal(decodeImport(encodeImport({ text: 'a', title: 5 })).title, '', 'campos raros, vacíos');
});

test('marcador: es código válido y lleva la dirección de la app', () => {
  const b = bookmarklet('https://x.github.io/ChordBook/');
  assert.ok(b.startsWith('javascript:'));
  const src = decodeURIComponent(b.slice(11));
  assert.ok(src.includes('"https://x.github.io/ChordBook/"'));
  assert.doesNotThrow(() => new Function(src));
});

test('«[Intro] G D Em C» es una sección con sus acordes', () => {
  const { lines } = parse('[Intro] G  D  Em  C\n[Refrão]\nC   D\nOh oh\n[G]Canta con[D]migo');
  assert.deepEqual(lines.map((l) => l.type), ['section', 'chords', 'section', 'chords', 'lyrics', 'chords', 'lyrics']);
  assert.equal(lines[0].label, 'Intro');
  assert.deepEqual(lines[1].items.map((i) => i.src), ['G', 'D', 'Em', 'C']);
});
