import { test } from 'node:test';
import assert from 'node:assert/strict';
import { splitLibrary, joinLibrary, hashText } from '../js/cloud/parts.js';
import { serializeLibrary, parseLibrary } from '../js/sync.js';

const song = (i, extra = '') => ({ id: `s${i}`, title: `Canción ${i}`, lines: [{ type: 'lyrics', text: 'la '.repeat(400) + extra }], updatedAt: 1 });
const lib = (n, edit = -1) => ({
  songs: Array.from({ length: n }, (_, i) => song(i, i === edit ? 'cambio' : '')),
  books: [{ id: 'b1', name: 'Repertorio', entries: [] }], gigs: [], groups: [], deleted: { viejo: 5 },
});

test('trocear y juntar da la misma biblioteca', () => {
  const text = serializeLibrary(lib(30));
  const { parts, hashes } = splitLibrary(text);
  assert.equal(parts.length, hashes.length);
  const back = parseLibrary(joinLibrary(parts));
  const orig = parseLibrary(text);
  for (const c of ['songs', 'books', 'gigs', 'groups']) {
    assert.deepEqual([...back[c]].sort((a, b) => (a.id < b.id ? -1 : 1)), [...orig[c]].sort((a, b) => (a.id < b.id ? -1 : 1)));
  }
  assert.deepEqual(back.deleted, { viejo: 5 });
});

test('una biblioteca grande va en varios trozos de menos de ~1 MiB', () => {
  const { parts } = splitLibrary(serializeLibrary(lib(1200)));
  assert.ok(parts.length > 4);
  assert.ok(parts.every((p) => p.length < 450_000), Math.max(...parts.map((p) => p.length)));
});

test('cambiar una canción cambia un solo trozo', () => {
  const a = splitLibrary(serializeLibrary(lib(1200))).hashes;
  const b = splitLibrary(serializeLibrary(lib(1200, 77))).hashes;
  assert.equal(a.length, b.length);
  assert.equal(a.filter((h, i) => h !== b[i]).length, 1);
});

test('hash estable', () => {
  assert.equal(hashText('hola'), hashText('hola'));
  assert.notEqual(hashText('hola'), hashText('holA'));
});

test('el estado del reproductor va en el trozo 0, que no lleva canciones', () => {
  const player = { song: 's3', audio: 'spotify:x', pos: 12, src: 'gig:g1', open: true, at: 100 };
  const a = splitLibrary(serializeLibrary({ ...lib(1200), player }));
  const b = splitLibrary(serializeLibrary({ ...lib(1200), player: { ...player, pos: 80, at: 200 } }));
  assert.deepEqual(JSON.parse(a.parts[0]).items, []);
  assert.deepEqual(a.hashes.map((h, i) => h !== b.hashes[i]), a.hashes.map((_, i) => i === 0), 'una pausa cambia solo el trozo 0');
  assert.deepEqual(parseLibrary(joinLibrary(b.parts)).player, { ...player, pos: 80, at: 200 });
});

test('se leen también los trozos del formato anterior (con elementos en el trozo 0)', () => {
  const old = [JSON.stringify({ head: { app: 'chordbook' }, collections: ['songs'], deleted: {}, items: [['songs', song(1)]] }), JSON.stringify({ items: [['songs', song(2)]] })];
  assert.deepEqual(parseLibrary(joinLibrary(old)).songs.map((x) => x.id), ['s1', 's2']);
});
