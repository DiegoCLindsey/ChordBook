// Calendario de los grupos online: bolos y ensayos (propuestos con varias opciones).
//
// Un ensayo: { id, groupId, title, place, note, duration (min), repertoire?: { type, id },
//   options: [{ id, date: 'AAAA-MM-DD', time: 'HH:MM' }], members: [ids de los convocados],
//   closed?: idOpción (cerrada a mano por quien edita, aunque no puedan todos) }.
// Las respuestas van aparte (cada uno escribe la suya): { rid, voter, answers: { idOpción: bool } },
// con voter = correo del integrante o 'm:<id>' si no tiene (responde por él quien edita).
// Se confirma solo: la primera opción en la que todos los convocados han dicho que pueden; o la
// que haya cerrado a mano quien edita.

export const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
export const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const str = (v, max = 500) => String(v ?? '').slice(0, max);

/** Quién responde por un integrante. */
export const voterKey = (m) => (m?.email ? m.email : `m:${m?.id}`);

/** Opciones en orden de fecha y hora. */
export const sortOptions = (opts) =>
  [...opts].sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : a.date + a.time > b.date + b.time ? 1 : 0));

/**
 * Estado de un ensayo con las respuestas dadas (votes: lista de { voter, answers }).
 * Cuentan los integrantes que había al proponerlo y siguen en el grupo.
 * → { people, options: [{ ...opción, yes, no, pending }], confirmed: opción | null, manual }
 * manual: la confirmada la cerró alguien a mano (no la eligió el «pueden todos»).
 */
export function rehearsalStatus(r, group, votes = []) {
  const ids = new Set(r.members || []);
  const people = (group?.members || []).filter((m) => ids.has(m.id));
  const byVoter = new Map(votes.map((v) => [v.voter, v.answers || {}]));
  const options = sortOptions(r.options || []).map((o) => {
    const out = { ...o, yes: [], no: [], pending: [] };
    for (const m of people) {
      const a = byVoter.get(voterKey(m))?.[o.id];
      (a === true ? out.yes : a === false ? out.no : out.pending).push(m);
    }
    return out;
  });
  const closed = r.closed ? options.find((o) => o.id === r.closed) : null;
  if (closed) return { people, options, confirmed: closed, manual: true };
  const confirmed = people.length ? options.find((o) => o.yes.length === people.length) || null : null;
  return { people, options, confirmed, manual: false };
}

/** Semanas (de lunes a domingo) del mes: cada día 'AAAA-MM-DD' o null fuera del mes. month: 0-11. */
export function monthGrid(year, month) {
  const pad = (n) => String(n).padStart(2, '0');
  const first = new Date(Date.UTC(year, month, 1));
  const days = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // lunes = 0
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => `${year}-${pad(month + 1)}-${pad(i + 1)}`)];
  while (cells.length % 7) cells.push(null);
  const weeks = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  return weeks;
}

/** Ensayo limpio (de la nube o de otra versión). */
export function sanitizeRehearsal(r, now = Date.now()) {
  const options = (Array.isArray(r?.options) ? r.options : [])
    .filter((o) => o && DATE_RE.test(o.date) && TIME_RE.test(o.time))
    .map((o) => ({ id: str(o.id, 60) || Math.random().toString(36).slice(2), date: o.date, time: o.time }))
    .slice(0, 20);
  const rep = r?.repertoire;
  return {
    id: str(r?.id, 100),
    groupId: str(r?.groupId, 100),
    title: str(r?.title, 120),
    place: str(r?.place, 200),
    note: str(r?.note, 2000),
    duration: Number.isInteger(r?.duration) && r.duration > 0 && r.duration <= 24 * 60 ? r.duration : 120,
    ...(rep && (rep.type === 'book' || rep.type === 'gig') && typeof rep.id === 'string' ? { repertoire: { type: rep.type, id: rep.id } } : {}),
    options,
    members: (Array.isArray(r?.members) ? r.members : []).filter((x) => typeof x === 'string'),
    ...(typeof r?.closed === 'string' && options.some((o) => o.id === r.closed) ? { closed: r.closed } : {}),
    createdAt: Number(r?.createdAt) || now,
    updatedAt: Number(r?.updatedAt) || now,
  };
}

/** Hora de fin: '20:00' + 90 min → '21:30' (sin pasar de 23:59). */
export function endTime(time, minutes) {
  if (!TIME_RE.test(time)) return '';
  const [h, m] = time.split(':').map(Number);
  const t = Math.min(h * 60 + m + (minutes || 0), 23 * 60 + 59);
  return `${String(Math.floor(t / 60)).padStart(2, '0')}:${String(t % 60).padStart(2, '0')}`;
}
