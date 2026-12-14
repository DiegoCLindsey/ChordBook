import test from 'node:test';
import assert from 'node:assert/strict';
import { mergeLibraries, SyncEngine, ConflictError, parseLibrary, sameLibrary } from '../js/sync.js';

// Marcas de tiempo relativas a ahora (los borrados de más de 180 días se olvidan).
const T = Date.now() - 1000;
const song = (id, updatedAt, title = id) => ({ id, title, updatedAt: T + updatedAt, lines: [] });
const lib = (songs = [], books = [], deleted = {}) => ({ songs, books, deleted });
const ids = (l) => l.songs.map((s) => s.id).sort();

test('fusiona: une, gana lo más reciente y los borrados no resucitan', () => {
  const now = Date.now();
  const local = lib([song('a', 10, 'A local'), song('b', 50), song('c', 5)], [], { d: T + 40 });
  const remote = lib([song('a', 20, 'A nube'), song('d', 30), song('e', 1)], [], { c: T + 60 });
  const m = mergeLibraries(local, remote, now);
  assert.deepEqual(ids(m), ['a', 'b', 'e']); // c y d borrados después de su última edición
  assert.equal(m.songs.find((s) => s.id === 'a').title, 'A nube');
  assert.deepEqual(m.deleted, { c: T + 60, d: T + 40 });
});

test('una canción editada después de borrarse en otro dispositivo se conserva', () => {
  const m = mergeLibraries(lib([song('a', 100)]), lib([], [], { a: T + 50 }));
  assert.deepEqual(ids(m), ['a']);
});

test('olvida los borrados muy antiguos', () => {
  const now = Date.now();
  const m = mergeLibraries(lib([], [], { viejo: now - 200 * 864e5, nuevo: now }), lib(), now);
  assert.deepEqual(Object.keys(m.deleted), ['nuevo']);
});

/** Nube en memoria con revisiones, como Dropbox/Drive. */
function fakeCloud(initial = null) {
  let text = initial ? JSON.stringify(initial) : null;
  let rev = initial ? 1 : 0;
  return {
    uploads: 0,
    get lib() { return text && parseLibrary(text); },
    set(l) { text = JSON.stringify(l); rev++; },
    async download() { return text ? { text, rev: String(rev) } : null; },
    async upload(t, base) {
      if ((base ?? '0') !== String(rev)) throw new ConflictError();
      this.uploads++;
      text = t;
      rev++;
      return String(rev);
    },
  };
}

function device(cloud, initial) {
  let local = initial;
  const engine = new SyncEngine({
    provider: cloud, read: () => local, apply: (l) => (local = l),
    meta: {}, saveMeta: () => {},
  });
  return {
    engine,
    get lib() { return local; },
    edit(fn) { local = fn(local); engine.changed(); engine.stop(); },
  };
}

test('dos dispositivos convergen sin perder cambios', async () => {
  const cloud = fakeCloud();
  const phone = device(cloud, lib([song('a', 1)]));
  const tablet = device(cloud, lib([song('b', 2)]));
  await phone.engine.sync();
  await tablet.engine.sync();
  await phone.engine.sync();
  assert.deepEqual(ids(phone.lib), ['a', 'b']);
  assert.deepEqual(ids(tablet.lib), ['a', 'b']);

  phone.edit((l) => ({ ...l, songs: [...l.songs, song('c', 3)] }));
  tablet.edit((l) => ({ ...l, songs: l.songs.filter((s) => s.id !== 'a'), deleted: { a: T + 4 } }));
  await phone.engine.sync();
  await tablet.engine.sync();
  await phone.engine.sync();
  assert.deepEqual(ids(phone.lib), ['b', 'c']);
  assert.ok(sameLibrary(phone.lib, tablet.lib));
  assert.ok(sameLibrary(cloud.lib, phone.lib));
});

test('si la nube cambia durante la subida, vuelve a fusionar', async () => {
  const cloud = fakeCloud(lib([song('a', 1)]));
  const phone = device(cloud, lib([song('p', 5)]));
  const realUpload = cloud.upload.bind(cloud);
  let raced = false;
  cloud.upload = async (t, base) => {
    if (!raced) { raced = true; cloud.set(lib([song('a', 1), song('t', 6)])); }
    return realUpload(t, base);
  };
  await phone.engine.sync();
  assert.deepEqual(ids(cloud.lib), ['a', 'p', 't']);
  assert.deepEqual(ids(phone.lib), ['a', 'p', 't']);
});

test('sin cambios no vuelve a subir', async () => {
  const cloud = fakeCloud();
  const phone = device(cloud, lib([song('a', 1)]));
  await phone.engine.sync();
  await phone.engine.sync();
  await phone.engine.sync();
  assert.equal(cloud.uploads, 1);
  assert.equal(phone.engine.status.state, 'idle');
});

test('los bolos se fusionan y una copia antigua sin bolos no los borra', () => {
  const gig = (id, t, name = id) => ({ id, name, updatedAt: T + t, items: [] });
  const local = { ...lib(), gigs: [gig('g1', 10, 'local'), gig('g2', 5)] };
  const remote = { ...lib(), gigs: [gig('g1', 20, 'nube')] };
  const m = mergeLibraries(local, remote);
  assert.deepEqual(m.gigs.map((g) => g.name).sort(), ['g2', 'nube']);
  const old = parseLibrary(JSON.stringify({ songs: [], books: [] }));
  assert.deepEqual(old.gigs, []);
  assert.equal(mergeLibraries(local, old).gigs.length, 2);
  assert.ok(!sameLibrary(local, { ...local, gigs: [] }));
});

test('el estado del reproductor viaja con la biblioteca y gana el más reciente', async () => {
  const { mergeLibraries, serializeLibrary, parseLibrary, sameLibrary, libraryOf } = await import('../js/sync.js');
  const base = { songs: [], books: [], gigs: [], groups: [], deleted: {} };
  const p = (at, song = 's1', pos = 10) => ({ song, audio: 'spotify:x', pos, src: 'gig:g1', open: true, at });
  // Ida y vuelta (y lo que no vale, fuera)
  assert.deepEqual(parseLibrary(serializeLibrary({ ...base, player: p(5) })).player, p(5));
  assert.equal(parseLibrary(serializeLibrary({ ...base, player: { song: 's1' } })).player, undefined);
  assert.equal(libraryOf({ ...base, player: null }).player, undefined);
  // Gana el más reciente, esté donde esté; en empate, el de aquí
  assert.equal(mergeLibraries({ ...base, player: p(5, 'aqui') }, { ...base, player: p(9, 'alli') }).player.song, 'alli');
  assert.equal(mergeLibraries({ ...base, player: p(9, 'aqui') }, { ...base, player: p(5, 'alli') }).player.song, 'aqui');
  assert.equal(mergeLibraries({ ...base, player: p(5, 'aqui') }, { ...base, player: p(5, 'alli') }).player.song, 'aqui');
  assert.equal(mergeLibraries(base, { ...base, player: p(5) }).player.song, 's1');
  // Un cambio del reproductor es un cambio de la biblioteca (se sube)
  assert.ok(!sameLibrary({ ...base, player: p(5) }, { ...base, player: p(6, 's1', 80) }));
  assert.ok(sameLibrary({ ...base, player: p(5) }, { ...base, player: p(5) }));
});
