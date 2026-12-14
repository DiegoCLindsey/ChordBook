import { test } from 'node:test';
import assert from 'node:assert/strict';
import { rehearsalStatus, monthGrid, sanitizeRehearsal, voterKey, endTime, sortOptions } from '../js/calendar.js';

const group = { members: [
  { id: 'a', name: 'Ana', email: 'ana@x.com' },
  { id: 'b', name: 'Bea', email: 'bea@x.com' },
  { id: 'c', name: 'Carla' }, // sin correo: responde por ella quien edita
  { id: 'd', name: 'Dani', email: 'dani@x.com' }, // llegó después
] };
const r = { options: [{ id: 'o2', date: '2026-12-17', time: '19:00' }, { id: 'o1', date: '2026-12-15', time: '20:00' }], members: ['a', 'b', 'c'] };

test('quién responde por cada integrante', () => {
  assert.equal(voterKey(group.members[0]), 'ana@x.com');
  assert.equal(voterKey(group.members[2]), 'm:c');
});

test('sin todas las respuestas, tentativo', () => {
  const st = rehearsalStatus(r, group, [{ voter: 'ana@x.com', answers: { o1: true, o2: true } }]);
  assert.equal(st.confirmed, null);
  assert.deepEqual(st.people.map((m) => m.id), ['a', 'b', 'c'], 'Dani no cuenta: llegó después');
  assert.deepEqual(st.options.map((o) => o.id), ['o1', 'o2'], 'en orden de fecha');
  assert.equal(st.options[0].pending.length, 2);
});

test('se confirma la primera opción en la que pueden todos', () => {
  const votes = [
    { voter: 'ana@x.com', answers: { o1: true, o2: true } },
    { voter: 'bea@x.com', answers: { o1: false, o2: true } },
    { voter: 'm:c', answers: { o1: true, o2: true } },
  ];
  assert.equal(rehearsalStatus(r, group, votes).confirmed.id, 'o2');
  votes[1].answers.o1 = true;
  assert.equal(rehearsalStatus(r, group, votes).confirmed.id, 'o1');
  votes[1].answers = { o1: false, o2: false };
  assert.equal(rehearsalStatus(r, group, votes).confirmed, null, 'si alguien deja de poder, vuelve a tentativo');
});

test('quien sale del grupo deja de contar', () => {
  const g = { members: group.members.filter((m) => m.id !== 'b') };
  const st = rehearsalStatus(r, g, [{ voter: 'ana@x.com', answers: { o1: true } }, { voter: 'm:c', answers: { o1: true } }]);
  assert.equal(st.confirmed.id, 'o1');
});

test('sin nadie que cuente, nunca se confirma', () => {
  assert.equal(rehearsalStatus({ ...r, members: [] }, group, []).confirmed, null);
});

test('cuadrícula del mes, de lunes a domingo', () => {
  const w = monthGrid(2026, 11); // diciembre de 2026: empieza en martes
  assert.equal(w[0][0], null);
  assert.equal(w[0][1], '2026-12-01');
  assert.equal(w.at(-1).filter(Boolean).at(-1), '2026-12-31');
  assert.ok(w.every((x) => x.length === 7));
  assert.equal(monthGrid(2026, 1).flat().filter(Boolean).length, 28);
});

test('limpia ensayos', () => {
  const s = sanitizeRehearsal({ id: 'x', options: [{ id: 'o', date: '2026-12-15', time: '20:00' }, { date: 'mal', time: '25:00' }], duration: -3, repertoire: { type: 'nada', id: 1 } });
  assert.equal(s.options.length, 1);
  assert.equal(s.duration, 120);
  assert.equal(s.repertoire, undefined);
  assert.deepEqual(s.members, []);
});

test('hora de fin y orden', () => {
  assert.equal(endTime('20:00', 90), '21:30');
  assert.equal(endTime('23:00', 120), '23:59');
  assert.deepEqual(sortOptions([{ date: '2026-01-02', time: '10:00' }, { date: '2026-01-01', time: '11:00' }]).map((o) => o.date), ['2026-01-01', '2026-01-02']);
});

test('cerrar a mano una opción aunque no puedan todos', () => {
  const votes = [{ voter: 'ana@x.com', answers: { o1: true, o2: false } }];
  const st = rehearsalStatus({ ...r, closed: 'o2' }, group, votes);
  assert.equal(st.confirmed.id, 'o2');
  assert.equal(st.manual, true);
  assert.equal(rehearsalStatus(r, group, votes).manual, false);
  assert.equal(rehearsalStatus({ ...r, closed: 'nada' }, group, votes).confirmed, null, 'una opción que ya no existe no cuenta');
  assert.equal(sanitizeRehearsal({ ...r, closed: 'o2' }).closed, 'o2');
  assert.equal(sanitizeRehearsal({ ...r, closed: 'zz' }).closed, undefined);
});

test('solo cuentan los convocados', () => {
  const st = rehearsalStatus({ ...r, members: ['a'] }, group, [{ voter: 'ana@x.com', answers: { o1: true } }]);
  assert.deepEqual(st.people.map((m) => m.id), ['a']);
  assert.equal(st.confirmed.id, 'o1');
});

test('ausencias marcadas con antelación', async () => {
  const { awayRanges, awayOn, AWAY_RID } = await import('../js/calendar.js');
  const votes = [
    { rid: AWAY_RID, voter: 'bea@x.com', answers: { w1: { from: '2026-12-16', to: '2026-12-18', note: 'Boda' }, mal: { from: 'x' } } },
    { rid: 'otro', voter: 'ana@x.com', answers: { o1: true } },
  ];
  const away = awayRanges(votes);
  assert.equal(away.get('bea@x.com').length, 1, 'descarta las que no tienen fecha');
  assert.equal(awayOn(away, 'bea@x.com', '2026-12-17').note, 'Boda');
  assert.equal(awayOn(away, 'bea@x.com', '2026-12-19'), null);
  // Bea no está el 17 (o2) y no ha respondido: cuenta como «no»; el 15 (o1) sigue pendiente.
  const st = rehearsalStatus(r, group, votes, away);
  const o2 = st.options.find((o) => o.id === 'o2');
  assert.ok(o2.no.some((m) => m.id === 'b') && o2.away.b.note === 'Boda');
  assert.ok(st.options.find((o) => o.id === 'o1').pending.some((m) => m.id === 'b'));
  // Si responde que puede, manda su respuesta.
  const st2 = rehearsalStatus(r, group, [...votes, { rid: 'x', voter: 'bea@x.com', answers: { o2: true } }], away);
  assert.ok(st2.options.find((o) => o.id === 'o2').yes.some((m) => m.id === 'b'));
});
