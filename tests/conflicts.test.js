import test from 'node:test';
import assert from 'node:assert/strict';
import { diffLibraries, findConflicts, applyChoices, baseOf, sameItem, SyncEngine, serializeLibrary, mergeLibraries } from '../js/sync.js';

const song = (id, title, t, extra = {}) => ({ id, title, artist: '', lines: [], viewTranspose: 0, createdAt: 1, updatedAt: t, ...extra });
const lib = (songs = [], extra = {}) => ({ songs, books: [], gigs: [], deleted: {}, ...extra });

test('diferencias: ignora fechas y orden de claves', () => {
  assert.ok(sameItem(song('a', 'X', 5), { updatedAt: 9, title: 'X', id: 'a', artist: '', lines: [], viewTranspose: 0, createdAt: 3 }));
  const d = diffLibraries(lib([song('a', 'X', 5), song('b', 'B', 5)]), lib([song('a', 'Y', 6), song('c', 'C', 6)], { deleted: { b: 7 } }));
  const by = Object.fromEntries(d.map((x) => [x.id, x]));
  assert.equal(d.length, 3);
  assert.equal(by.a.local.title, 'X');
  assert.equal(by.a.remote.title, 'Y');
  assert.equal(by.b.remote, null);
  assert.equal(by.b.remoteDeleted, 7);
  assert.equal(by.c.local, null);
  assert.equal(by.c.localDeleted, undefined);
});

test('conflictos: solo lo cambiado en los dos sitios desde la base', () => {
  const base = { a: 10, b: 10, c: 10, d: 10 };
  const local = lib([song('a', 'aquí', 20), song('b', 'B', 10), song('c', 'aquí', 20), song('n', 'nueva aquí', 30)], { deleted: { d: 25 } });
  const remote = lib([song('a', 'allí', 21), song('b', 'allí', 22), song('c', 'aquí', 23), song('d', 'editada allí', 24)]);
  const ids = findConflicts(local, remote, base).map((x) => x.id).sort();
  // a: editada en los dos · b: solo allí · c: igual en los dos · d: borrada aquí y editada allí · n: solo aquí
  assert.deepEqual(ids, ['a', 'd']);
});

test('aplicar lo elegido: lo elegido gana con fecha nueva; el resto se fusiona', () => {
  const local = lib([song('a', 'aquí', 20), song('x', 'solo aquí', 5)]);
  const remote = lib([song('a', 'allí', 21), song('d', 'allí', 24)], { deleted: {} });
  let r = applyChoices(local, remote, { a: 'local' }, 100);
  assert.equal(r.songs.find((s) => s.id === 'a').title, 'aquí');
  assert.equal(r.songs.find((s) => s.id === 'a').updatedAt, 100);
  assert.ok(r.songs.some((s) => s.id === 'x') && r.songs.some((s) => s.id === 'd'), 'lo demás se fusiona');
  // Elegir «borrada»
  r = applyChoices(lib([]), remote, { d: 'local' }, 100);
  assert.ok(!r.songs.some((s) => s.id === 'd'));
  assert.equal(r.deleted.d, 100);
  // Y al fusionarlo en el otro dispositivo, se respeta
  assert.ok(!mergeLibraries(remote, r, 200).songs.some((s) => s.id === 'd'));
  // Elegir la nube cuando aquí no existe nada: aparece
  r = applyChoices(lib([], { deleted: { d: 50 } }), remote, { d: 'remote' }, 100);
  assert.equal(r.songs.find((s) => s.id === 'd').updatedAt, 100);
  assert.equal(r.deleted.d, undefined);
  // Reloj atrasado: la fecha nueva sigue quedando por delante
  r = applyChoices(local, remote, { a: 'local' }, 1);
  assert.ok(r.songs.find((s) => s.id === 'a').updatedAt > 21);
});

// Nube de mentira para el motor.
function fakeCloud(initial = null) {
  let doc = initial ? { text: serializeLibrary(initial), rev: 1 } : null;
  return {
    get lib() { return doc && JSON.parse(doc.text); },
    async download() { return doc && { ...doc }; },
    async upload(text, baseRev) {
      if ((doc?.rev ?? null) !== (baseRev ?? null)) { const e = new Error('c'); e.conflict = true; throw e; }
      doc = { text, rev: (doc?.rev || 0) + 1 };
      return doc.rev;
    },
    edit(fn) { const l = JSON.parse(doc.text); fn(l); doc = { text: serializeLibrary(l), rev: doc.rev + 1 }; },
  };
}
function device(cloud, songs) {
  const d = { lib: lib(songs), meta: {}, conflicts: null };
  d.engine = new SyncEngine({
    provider: cloud,
    read: () => structuredClone(d.lib),
    apply: (l) => { d.lib = structuredClone(l); },
    meta: {},
    saveMeta: (m) => { d.meta = m; },
    onConflict: (c) => { d.conflicts = c; },
  });
  return d;
}

test('motor: dos dispositivos editan la misma canción → se pregunta, no se pisa', async () => {
  const cloud = fakeCloud();
  const a = device(cloud, [song('s', 'original', 10)]);
  await a.engine.sync();
  const b = device(cloud, []);
  await b.engine.sync();
  assert.equal(b.lib.songs[0].title, 'original');
  // Los dos editan sin sincronizar
  a.lib.songs[0] = song('s', 'versión A', 20); a.engine.changed(0); a.engine.stop();
  b.lib.songs[0] = song('s', 'versión B', 21); b.engine.changed(0); b.engine.stop();
  await a.engine.sync(); // A sube primero: sin conflicto
  assert.equal(a.engine.status.state, 'idle');
  assert.equal(cloud.lib.songs[0].title, 'versión A');
  await b.engine.sync(); // B ve que cambió en los dos sitios
  assert.equal(b.engine.status.state, 'conflict');
  assert.equal(b.conflicts.conflicts.length, 1);
  assert.equal(b.lib.songs[0].title, 'versión B', 'nada se pisa mientras tanto');
  assert.equal(cloud.lib.songs[0].title, 'versión A');
  // B elige quedarse con la suya
  await b.engine.commit(b.engine.conflict, { s: 'local' });
  assert.equal(cloud.lib.songs[0].title, 'versión B');
  assert.equal(b.engine.status.state, 'idle');
  // A recibe la elegida sin conflicto (A no había vuelto a tocarla)
  await a.engine.sync();
  assert.equal(a.engine.status.state, 'idle');
  assert.equal(a.lib.songs[0].title, 'versión B');
});

test('motor: cambios en cosas distintas se fusionan sin preguntar', async () => {
  const cloud = fakeCloud();
  const a = device(cloud, [song('s1', 'uno', 10), song('s2', 'dos', 10)]);
  await a.engine.sync();
  const b = device(cloud, []);
  await b.engine.sync();
  a.lib.songs[0] = song('s1', 'uno A', 20); a.engine.changed(0); a.engine.stop();
  b.lib.songs[1] = song('s2', 'dos B', 21); b.engine.changed(0); b.engine.stop();
  await a.engine.sync();
  await b.engine.sync();
  assert.equal(b.engine.status.state, 'idle');
  await a.engine.sync();
  assert.deepEqual(a.lib.songs.map((s) => s.title).sort(), ['dos B', 'uno A']);
});

test('motor: cargar y guardar', async () => {
  const cloud = fakeCloud(lib([song('s1', 'nube', 10), song('s2', 'solo nube', 10)]));
  const d = device(cloud, [song('s1', 'aquí', 30), song('s3', 'solo aquí', 30)]);
  const cmp = await d.engine.compare();
  assert.deepEqual(cmp.diffs.map((x) => x.id).sort(), ['s1', 's2', 's3']);
  // «Cargar»: todo de la nube
  await d.engine.commit(cmp, Object.fromEntries(cmp.diffs.map((x) => [x.id, 'remote'])));
  assert.deepEqual(d.lib.songs.map((s) => s.title).sort(), ['nube', 'solo nube']);
  assert.ok(d.lib.deleted.s3, 'lo que solo estaba aquí queda borrado (y no vuelve)');
  // «Guardar»: lo de aquí manda
  d.lib.songs.find((s) => s.id === 's1').title = 'aquí otra vez';
  const cmp2 = await d.engine.compare();
  await d.engine.commit(cmp2, Object.fromEntries(cmp2.diffs.map((x) => [x.id, 'local'])));
  assert.equal(cloud.lib.songs.find((s) => s.id === 's1').title, 'aquí otra vez');
  // La nube cambió mientras se elegía
  const cmp3 = await d.engine.compare();
  cloud.edit((l) => l.songs.push(song('z', 'otro', 99)));
  d.lib.songs[0].title = 'cambio';
  const cmp4 = await d.engine.compare();
  cloud.edit((l) => l.songs.push(song('y', 'otro más', 99)));
  await assert.rejects(d.engine.commit(cmp4, Object.fromEntries(cmp4.diffs.map((x) => [x.id, 'local']))), /cambió mientras elegías/);
  assert.ok(cmp3);
});

test('base: versión de cada elemento', () => {
  assert.deepEqual(baseOf(lib([song('a', 'x', 5)])), { a: 5 });
});

test('diferencias legibles', async () => {
  const { lineDiff, compact, describe } = await import('../js/diff.js');
  const { parse } = await import('../js/chordpro.js');
  assert.deepEqual(lineDiff(['a', 'b', 'c'], ['a', 'x', 'c']).map((o) => o.op + o.text), [' a', '-b', '+x', ' c']);
  const ops = lineDiff(['1', '2', '3', '4', '5', '6'], ['1', '2', '3', '4', '5', 'X']);
  assert.deepEqual(compact(ops).map((o) => o.op), ['…', ' ', '-', '+']);
  const a = { id: 's', title: 'Hola', artist: 'Yo', lines: parse('[G]uno\n[C]dos').lines, viewTranspose: 0, duration: 200 };
  const b = { ...a, title: 'Hola!', lines: parse('[G]uno\n[D]dos').lines, viewTranspose: 2 };
  const info = describe({ collection: 'songs', local: a, remote: b }, { song: () => '', book: () => '' });
  assert.equal(info.kind, 'Canción');
  assert.deepEqual(info.fields.map((f) => f.label), ['Título', 'Tono']);
  assert.ok(info.lines.some((o) => o.op === '-' && o.text.includes('[C]')) && info.lines.some((o) => o.op === '+' && o.text.includes('[D]')));
  const bk = describe({ collection: 'books', local: { name: 'Set', entries: [{ songId: '1' }, { songId: '2' }] }, remote: { name: 'Set', entries: [{ songId: '2' }, { songId: '1' }] } },
    { song: (id) => `S${id}`, book: () => '' });
  assert.deepEqual(bk.fields, [{ label: 'Canciones', local: 'S1 · S2', remote: 'S2 · S1' }]);
});
