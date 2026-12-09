import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  viewFor, defaultRoles, groupRoles, roleNames, nextColor, lineKeys, voicesFor, paint, rangesFor,
  voiceHasPart, dropVoice, emptyVoices, NO_MAIN, sanitizeRoles, sanitizeMembers, sanitizeVoiceMap,
} from '../js/roles.js';

const R = (kind, id = kind) => ({ id, name: id, kind });

test('cada rol ve lo suyo', () => {
  assert.deepEqual(viewFor([]), { chords: 'full', voices: [] });
  assert.deepEqual(viewFor([R('chords')]), { chords: 'full', voices: [] });
  assert.deepEqual(viewFor([R('bass')]), { chords: 'bass', voices: [] });
  assert.deepEqual(viewFor([R('voice', 'v2')]), { chords: 'none', voices: ['v2'] });
  assert.deepEqual(viewFor([R('plain')]), { chords: 'none', voices: [] });
});

test('quien toca y canta ve sus acordes y su voz', () => {
  assert.deepEqual(viewFor([R('voice', 'v1'), R('chords')]), { chords: 'full', voices: ['v1'] });
  assert.deepEqual(viewFor([R('bass'), R('voice', 'v3')]), { chords: 'bass', voices: ['v3'] });
});

test('roles por grupo; los grupos antiguos usan los de siempre', () => {
  const g = { roles: [{ id: 'sax', name: 'Saxo', kind: 'plain' }] };
  assert.equal(roleNames(g, ['sax', 'guitar']), 'Saxo');
  assert.equal(roleNames({}, ['guitar', 'v4']), 'Guitarra, Voz 4');
  assert.equal(groupRoles({ roles: defaultRoles() }).length, 5);
  assert.equal(nextColor(defaultRoles()), 2); // Voz 1 y 2 ya usan 0 y 1
});

test('claves de línea por texto y aparición', () => {
  const a = { type: 'lyrics', text: 'Hola' };
  const b = { type: 'lyrics', text: 'Hola' };
  const k = lineKeys([a, { type: 'blank' }, b]);
  assert.equal(k.get(a), '0|Hola');
  assert.equal(k.get(b), '1|Hola');
});

test('subrayador: pinta, une y borra', () => {
  const text = 'Canta el verso entero';
  const key = '0|' + text;
  let c = paint(emptyVoices(), key, text, 0, 5, 'v1', true); // «Canta»
  c = paint(c, key, text, 6, 8, 'v1', true); // «el» → se une con «Canta»
  assert.deepEqual(rangesFor(c, key), [{ a: 0, b: 8, v: 'v1' }]);
  c = paint(c, key, text, 9, 14, 'v2', true);
  assert.deepEqual(rangesFor(c, key).map((r) => r.v), ['v1', 'v2']);
  c = paint(c, key, text, 0, 5, 'v1', false);
  assert.deepEqual(rangesFor(c, key), [{ a: 6, b: 8, v: 'v1' }, { a: 9, b: 14, v: 'v2' }]);
  c = paint(paint(c, key, text, 6, 8, 'v1', false), key, text, 9, 14, 'v2', false);
  assert.deepEqual(c.marks, {});
});

test('reparto del grupo y ajuste del bolo', () => {
  const song = { id: 's' };
  const group = { voices: { s: { main: 'v1', marks: {} } } };
  assert.equal(voicesFor(song, { group }).scope, 'group');
  assert.equal(voicesFor(song, { group, gig: { voices: { s: emptyVoices() } } }).scope, 'gig');
  assert.equal(voicesFor(song, { group: {} }).scope, null);
});

test('cancionero: reparto propio y voz principal por defecto', () => {
  const song = { id: 's' };
  const group = { id: 'g', roles: [{ id: 'v1', name: 'V1', kind: 'voice' }, { id: 'v2', name: 'V2', kind: 'voice' }], voices: { s: { main: null, marks: { k: [{ a: 0, b: 1, v: 'v1' }] } } } };
  const book = { groupId: 'g', mainVoice: 'v2' };
  // Sin reparto propio: marcas del grupo y principal del cancionero.
  let r = voicesFor(song, { group, book });
  assert.equal(r.scope, 'group'); assert.equal(r.eff.main, 'v2'); assert.equal(r.def, 'v2');
  // La canción elige otra principal o «ninguna» a propósito.
  group.voices.s.main = 'v1';
  assert.equal(voicesFor(song, { group, book }).eff.main, 'v1');
  group.voices.s.main = NO_MAIN;
  assert.equal(voicesFor(song, { group, book }).eff.main, null);
  // Reparto propio del cancionero, y el del bolo por encima.
  book.voices = { s: { main: null, marks: {} } };
  r = voicesFor(song, { group, book });
  assert.equal(r.scope, 'book'); assert.equal(r.eff.main, 'v2');
  assert.equal(voicesFor(song, { group, book, gig: { voices: { s: { main: 'v1', marks: {} } } } }).eff.main, 'v1');
  // Cancionero de otro grupo (o sin grupo): no cuenta.
  r = voicesFor(song, { group, book: { ...book, groupId: 'otro' } });
  assert.equal(r.scope, 'group'); assert.equal(r.def, null);
  // Voz por defecto que ya no existe en el grupo: no cuenta.
  assert.equal(voicesFor({ id: 'x' }, { group, book: { groupId: 'g', mainVoice: 'zz' } }).eff.main, null);
});

test('voz principal, partes y quitar una voz', () => {
  const c = { main: 'v1', marks: { '0|x y': [{ a: 0, b: 1, v: 'v2' }] } };
  assert.ok(voiceHasPart(c, 'v1') && voiceHasPart(c, 'v2') && !voiceHasPart(c, 'v3'));
  assert.deepEqual(dropVoice(c, 'v1'), { main: null, marks: c.marks });
  assert.deepEqual(dropVoice(c, 'v2'), { main: 'v1', marks: {} });
});

test('limpieza de lo importado', () => {
  const roles = sanitizeRoles([{ id: 'a', name: 'A', kind: 'voice', color: 9 }, { id: 'a' }, { id: 'b', kind: 'raro' }, null]);
  assert.deepEqual(roles, [{ id: 'a', name: 'A', kind: 'voice', color: 0 }, { id: 'b', name: 'Rol', kind: 'chords' }]);
  assert.equal(sanitizeRoles(undefined), undefined);
  const [m] = sanitizeMembers([{ id: 'm', name: 'Ana', roles: ['a', 'zz', 'a'] }], roles);
  assert.deepEqual(m.roles, ['a']);
  const map = sanitizeVoiceMap({ s: { main: 'a', marks: { k: [{ a: 0, b: 2, v: 'a' }, { a: 3, b: 1, v: 'a' }] } }, t: {} });
  assert.deepEqual(map, { s: { main: 'a', marks: { k: [{ a: 0, b: 2, v: 'a' }] } } });
  assert.deepEqual(Object.keys(sanitizeVoiceMap({ t: {} }, true)), ['t']);
});

test('los grupos se sincronizan y fusionan como lo demás', async () => {
  const { mergeLibraries, parseLibrary, serializeLibrary } = await import('../js/sync.js');
  const g = (id, name, t) => ({ id, name, members: [{ id: 'm', name: 'Ana', roles: ['v1'] }], updatedAt: t });
  const local = { songs: [], books: [], gigs: [], groups: [g('a', 'Banda', 5)], deleted: {} };
  const remote = { songs: [], books: [], gigs: [], groups: [g('a', 'La Banda', 9), g('b', 'Otra', 1)], deleted: {} };
  const m = mergeLibraries(local, remote);
  assert.deepEqual(m.groups.map((x) => x.name).sort(), ['La Banda', 'Otra']);
  assert.equal(parseLibrary(serializeLibrary(m)).groups.length, 2);
  assert.deepEqual(parseLibrary({ songs: [], books: [], gigs: [] }).groups, []);
});
