import { test } from 'node:test';
import assert from 'node:assert/strict';
import { viewFor, sectionVoices, toggleVoice, sanitizeVoices, sanitizeMembers, roleNames } from '../js/roles.js';

test('cada rol ve lo suyo', () => {
  assert.deepEqual(viewFor([]), { chords: 'full', voices: [] });
  assert.deepEqual(viewFor(['guitar']), { chords: 'full', voices: [] });
  assert.deepEqual(viewFor(['bass']), { chords: 'bass', voices: [] });
  assert.deepEqual(viewFor(['v2']), { chords: 'none', voices: ['v2'] });
  assert.deepEqual(viewFor(['drums']), { chords: 'none', voices: [] });
});

test('quien toca y canta ve sus acordes y su voz marcada', () => {
  assert.deepEqual(viewFor(['v1', 'guitar']), { chords: 'full', voices: ['v1'] });
  assert.deepEqual(viewFor(['bass', 'v3']), { chords: 'bass', voices: ['v3'] });
  assert.deepEqual(viewFor(['bass', 'keys']), { chords: 'full', voices: [] });
});

test('roles desconocidos no cuentan', () => {
  assert.deepEqual(viewFor(['kazoo']), { chords: 'full', voices: [] });
  assert.equal(roleNames(['guitar', 'kazoo', 'v1']), 'Guitarra, Voz 1');
});

test('marcar y desmarcar voces por sección', () => {
  let v = toggleVoice({}, 'estribillo#1', 'v2');
  v = toggleVoice(v, 'estribillo#1', 'v1');
  assert.deepEqual(v, { 'estribillo#1': ['v1', 'v2'] });
  assert.deepEqual(sectionVoices({ voices: v }, 'estribillo#1'), ['v1', 'v2']);
  assert.deepEqual(sectionVoices({ voices: v }, 'verso#1'), []);
  v = toggleVoice(toggleVoice(v, 'estribillo#1', 'v1'), 'estribillo#1', 'v2');
  assert.deepEqual(v, {});
});

test('limpieza de lo importado', () => {
  assert.deepEqual(sanitizeVoices({ a: ['v1', 'x', 'v1'], b: [], c: 'v2' }), { a: ['v1'] });
  const [m] = sanitizeMembers([{ id: 'm', name: 'Ana', roles: ['bass', 'v1', 'nope', 'v1'] }, null]);
  assert.deepEqual(m, { id: 'm', name: 'Ana', roles: ['bass', 'v1'] });
});

test('los grupos se sincronizan y fusionan como lo demás', async () => {
  const { mergeLibraries, parseLibrary, serializeLibrary } = await import('../js/sync.js');
  const g = (id, name, t) => ({ id, name, members: [{ id: 'm', name: 'Ana', roles: ['v1'] }], updatedAt: t });
  const local = { songs: [], books: [], gigs: [], groups: [g('a', 'Banda', 5)], deleted: {} };
  const remote = { songs: [], books: [], gigs: [], groups: [g('a', 'La Banda', 9), g('b', 'Otra', 1)], deleted: {} };
  const m = mergeLibraries(local, remote);
  assert.deepEqual(m.groups.map((x) => x.name).sort(), ['La Banda', 'Otra']);
  assert.equal(parseLibrary(serializeLibrary(m)).groups.length, 2);
  // Una copia de antes de los grupos se lee sin ellos.
  assert.deepEqual(parseLibrary({ songs: [], books: [], gigs: [] }).groups, []);
});
