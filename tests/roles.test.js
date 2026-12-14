import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  viewFor, defaultRoles, groupRoles, roleNames, lineKeys, paint, rangesFor, voiceHasPart,
  songVoices, singersFor, voicesOf, setSingers, migrateVoices, voiceColor, setVoiceColors,
  sanitizeRoles, sanitizeMembers, sanitizeSongVoices, sanitizeVoiceMap,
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
  assert.deepEqual(groupRoles({ roles: defaultRoles() }).map((r) => r.name), ['Guitarra', 'Bajo', 'Batería', 'Voz']);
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
  let c = paint(songVoices({}), key, text, 0, 5, 1, true); // «Canta»
  c = paint(c, key, text, 6, 8, 1, true); // «el» → se une con «Canta»
  assert.deepEqual(rangesFor(c, key), [{ a: 0, b: 8, v: 1 }]);
  c = paint(c, key, text, 9, 14, 2, true);
  assert.deepEqual(rangesFor(c, key).map((r) => r.v), [1, 2]);
  c = paint(c, key, text, 0, 5, 1, false);
  assert.deepEqual(rangesFor(c, key), [{ a: 6, b: 8, v: 1 }, { a: 9, b: 14, v: 2 }]);
  c = paint(paint(c, key, text, 6, 8, 1, false), key, text, 9, 14, 2, false);
  assert.deepEqual(c.marks, {});
});

test('voces de la canción: cuántas, principal y partes', () => {
  assert.deepEqual(songVoices({}), { count: 0, main: null, marks: {} });
  const song = { voices: { main: 1, marks: { k: [{ a: 0, b: 1, v: 3 }] } } };
  assert.equal(songVoices(song).count, 3);
  assert.equal(songVoices({ voices: { count: 4, main: null, marks: {} } }).count, 4);
  const c = songVoices(song);
  assert.ok(voiceHasPart(c, 1) && voiceHasPart(c, 3) && !voiceHasPart(c, 2));
  assert.equal(voiceColor(1), 0); assert.equal(voiceColor(7), 6); assert.equal(voiceColor(9), 0);
});

test('colores de las voces elegidos (y los de por defecto si no valen)', () => {
  setVoiceColors({ 2: 6, 3: 99, 4: 'x' });
  assert.equal(voiceColor(1), 0);
  assert.equal(voiceColor(2), 6);
  assert.equal(voiceColor(3), 2);
  assert.equal(voiceColor(4), 3);
  setVoiceColors(null);
  assert.equal(voiceColor(2), 1);
});

test('quién canta cada voz: bolo → cancionero → grupo → voz habitual', () => {
  const song = { id: 's', voices: { main: 1, marks: { k: [{ a: 0, b: 1, v: 2 }] } } };
  const group = { id: 'g', members: [{ id: 'ana', voice: 1 }, { id: 'bea', voice: 2 }, { id: 'eva' }] };
  const who = (place) => [...singersFor(song, place)].map(([n, x]) => `${n}:${x.ids.join('+')}@${x.from}`).join(' ');
  assert.equal(who({ group }), '1:ana@member 2:bea@member');
  // Sin grupo: nadie.
  assert.equal(who({}), '1:@null 2:@null');
  // El grupo dice otra cosa para esta canción.
  setSingers(group, 's', 2, ['eva', 'bea']);
  assert.equal(who({ group }), '1:ana@member 2:eva+bea@group');
  // El cancionero: quién canta la principal por defecto.
  const book = { groupId: 'g', mainSinger: 'eva' };
  assert.equal(who({ group, book }), '1:eva@main 2:eva+bea@group');
  // …salvo que el cancionero lo diga para esta canción.
  setSingers(book, 's', 1, ['bea']);
  assert.equal(who({ group, book }), '1:bea@book 2:eva+bea@group');
  // Y el bolo por encima de todo (también «nadie»).
  const gig = {};
  setSingers(gig, 's', 2, []);
  assert.equal(who({ group, book, gig }), '1:bea@book 2:@gig');
  assert.deepEqual([...voicesOf(song, { group, book, gig }, 'bea')], [1]);
  // Cancionero de otro grupo: no cuenta.
  assert.equal(who({ group, book: { ...book, groupId: 'x' } }), '1:ana@member 2:eva+bea@group');
  // Quitar un ajuste: vuelve a heredar; sin nada, desaparece el mapa.
  setSingers(gig, 's', 2, null);
  assert.equal(gig.voiceMap, undefined);
  // Integrantes que ya no están: no cuentan.
  setSingers(group, 's', 2, ['zz']);
  assert.equal(who({ group }), '1:ana@member 2:@group');
});

test('las voces de antes pasan a la canción', () => {
  const songs = [{ id: 's1' }, { id: 's2', voices: { main: 2, marks: {} } }, { id: 's3' }];
  const group = { id: 'g', roles: [{ id: 'gt', kind: 'chords' }, { id: 'v1', kind: 'voice' }, { id: 'v2', kind: 'voice' }],
    members: [{ id: 'ana', roles: ['gt', 'v2'] }, { id: 'bea', roles: ['v1'] }, { id: 'eva', roles: ['gt'] }],
    voices: { s1: { main: 'v2', marks: { k: [{ a: 0, b: 3, v: 'v1' }, { a: 4, b: 6, v: 'v2' }] } }, s2: { main: 'v1', marks: {} } } };
  const book = { id: 'b', groupId: 'g', mainVoice: 'v1', voices: { s3: { main: null, marks: { k: [{ a: 0, b: 1, v: 'v2' }] } } } };
  const gig = { id: 'x', groupId: 'g', voices: {} };
  const lib = { songs, books: [book], gigs: [gig], groups: [group] };
  const changed = migrateVoices(lib);
  assert.deepEqual(songs[0].voices, { main: 2, marks: { k: [{ a: 0, b: 3, v: 1 }, { a: 4, b: 6, v: 2 }] } });
  assert.deepEqual(songs[1].voices, { main: 2, marks: {} }); // ya tenía las suyas
  assert.deepEqual(songs[2].voices, { main: null, marks: { k: [{ a: 0, b: 1, v: 2 }] } }); // del cancionero
  assert.deepEqual(group.members.map((m) => m.voice), [2, 1, undefined]);
  assert.equal(group.voices, undefined); assert.equal(group.voiceModel, 2);
  assert.equal(book.mainSinger, 'bea'); assert.equal(book.mainVoice, undefined); assert.equal(book.voices, undefined);
  assert.equal(gig.voices, undefined);
  assert.equal(changed.size, 5);
  // Una segunda vez no cambia nada.
  assert.equal(migrateVoices(lib).size, 0);
});

test('limpieza de lo importado', () => {
  const roles = sanitizeRoles([{ id: 'a', name: 'A', kind: 'voice', color: 9 }, { id: 'a' }, { id: 'b', kind: 'raro' }, null]);
  assert.deepEqual(roles, [{ id: 'a', name: 'A', kind: 'voice', color: 0 }, { id: 'b', name: 'Rol', kind: 'chords' }]);
  assert.equal(sanitizeRoles(undefined), undefined);
  const [m] = sanitizeMembers([{ id: 'm', name: 'Ana', roles: ['a', 'zz', 'a'] }], roles);
  assert.deepEqual(m.roles, ['a']);
  assert.equal(sanitizeMembers([{ id: 'm', voice: 2 }], roles)[0].voice, 2);
  assert.equal(sanitizeMembers([{ id: 'm', voice: 'x' }], roles)[0].voice, undefined);
  assert.deepEqual(sanitizeSongVoices({ main: 1, marks: { k: [{ a: 0, b: 2, v: 1 }, { a: 3, b: 1, v: 1 }, { a: 0, b: 1, v: 'v1' }] } }),
    { main: 1, marks: { k: [{ a: 0, b: 2, v: 1 }] } });
  assert.equal(sanitizeSongVoices({ main: null, marks: {} }), undefined);
  assert.deepEqual(sanitizeVoiceMap({ s: { 1: ['a', 'a', 3], x: ['b'] }, t: {} }), { s: { 1: ['a'] } });
  assert.equal(sanitizeVoiceMap({ t: {} }), undefined);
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

test('cada instrumento con su emoji y su color; el principal de un integrante', async () => {
  const { roleLook, mainLook } = await import('../js/roles.js');
  assert.deepEqual(roleLook({ name: 'Bajo', kind: 'bass' }), { emoji: '🎸', hue: 255 });
  assert.equal(roleLook({ name: 'Batería', kind: 'plain' }).emoji, '🥁');
  assert.equal(roleLook({ name: 'Teclado', kind: 'chords' }).emoji, '🎹');
  assert.equal(roleLook({ name: 'Cosa rara', kind: 'voice' }).hue, 300, 'sin nombre conocido, por su tipo');
  assert.equal(roleLook({ name: 'Bajo', kind: 'bass', emoji: '🐳' }).emoji, '🐳', 'el elegido manda');
  const g = { roles: [R('voice', 'voz'), { id: 'gtr', name: 'Guitarra', kind: 'chords' }, { id: 'bj', name: 'Bajo', kind: 'bass' }] };
  assert.equal(mainLook(g, { roles: ['voz', 'gtr'] }).name, 'Guitarra', 'el primero que no es voz');
  assert.equal(mainLook(g, { roles: ['voz'] }).role.id, 'voz', 'si solo canta, su voz');
  assert.equal(mainLook({ roles: [{ id: 'm', name: 'Marta', kind: 'voice' }] }, { roles: ['m'] }).name, 'Voz', 'una voz con nombre propio dice «Voz»');
  assert.deepEqual(mainLook(g, { roles: [], voice: 2 }), { role: null, name: 'Voz', emoji: '🎤', hue: 300 });
  assert.equal(mainLook(g, { roles: [] }).name, 'Voz', 'sin nada, voz');
  assert.equal(sanitizeRoles([{ id: 'a', name: 'A', kind: 'chords', emoji: ' 🎻 ' }])[0].emoji, '🎻', 'se guarda el emoji');
});
