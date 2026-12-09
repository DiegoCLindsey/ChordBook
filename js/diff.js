// Diferencias legibles entre dos versiones de una canción, cancionero o bolo
// (para elegir con cuál quedarse al cargar, guardar o resolver un conflicto).

import { serialize, formatDuration } from './chordpro.js';
import { makeCtx } from './music.js';
import { roleNames, groupRoles } from './roles.js';
import { SCALES } from './fretboard.js';
import { audioOf, audioSrc, SOURCES } from './audio.js';

/** Diferencia línea a línea (LCS): [{ op: ' ' | '-' | '+', text }]. '-' solo en a, '+' solo en b. */
export function lineDiff(a, b) {
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  }
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ op: ' ', text: a[i] }); i++; j++; }
    else if (dp[i + 1][j] >= dp[i][j + 1]) out.push({ op: '-', text: a[i++] });
    else out.push({ op: '+', text: b[j++] });
  }
  while (i < n) out.push({ op: '-', text: a[i++] });
  while (j < m) out.push({ op: '+', text: b[j++] });
  return out;
}

/** Solo los cambios con `context` líneas alrededor; los saltos se marcan con { op: '…' }. */
export function compact(ops, context = 1) {
  const keep = ops.map(() => false);
  ops.forEach((o, i) => {
    if (o.op === ' ') return;
    for (let k = Math.max(0, i - context); k <= Math.min(ops.length - 1, i + context); k++) keep[k] = true;
  });
  const out = [];
  let skipped = false;
  ops.forEach((o, i) => {
    if (keep[i]) {
      if (skipped) out.push({ op: '…', text: '' });
      out.push(o);
      skipped = false;
    } else skipped = true;
  });
  return out;
}

const songText = (s) => serialize(s.lines || [], makeCtx(s.lines || [], 0, 'american', false, 'auto', s.key)).split('\n');
const tone = (t) => (t ? (t > 0 ? `+${t}` : `−${-t}`) : 'original');
const list = (xs) => (xs.length ? xs.join(' · ') : '(vacío)');
const KINDS = { songs: 'Canción', books: 'Cancionero', gigs: 'Bolo', groups: 'Grupo' };
/** Resumen de las voces de una canción: «3 voces, principal Voz 1, 12 trozos». */
const songVoicesText = (v) => (v ? [v.count ? `${v.count} voces` : '', v.main ? `principal Voz ${v.main}` : '', `${Object.values(v.marks || {}).flat().length} trozos`].filter(Boolean).join(', ') : '—');
/** Resumen de quién canta { songId: { n: [ids] } }: «Canción: Voz 1 Ana; Voz 2 Bea». */
const singersText = (map = {}, song, member) =>
  list(Object.entries(map).map(([id, slots]) => `${song(id)}: ${Object.entries(slots).map(([n, ids]) => `Voz ${n} ${ids.map(member).join('+') || 'nadie'}`).join('; ')}`).sort());

/**
 * Qué cambia en una diferencia de diffLibraries (sync.js), para enseñarlo.
 * names: { song(id) → título, book(id) → nombre } (buscando en las dos copias).
 * Devuelve { kind, name, fields: [{ label, local, remote }], lines: [...] | null, changed }.
 */
export function describe(d, names) {
  const l = d.local;
  const r = d.remote;
  const any = l || r;
  const kind = KINDS[d.collection] || 'Elemento';
  const name = d.collection === 'songs' ? any.title : any.name;
  const fields = [];
  const field = (label, a, b) => {
    if (a !== b) fields.push({ label, local: a, remote: b });
  };
  let lines = null;
  if (l && r) {
    if (d.collection === 'songs') {
      field('Título', l.title, r.title);
      field('Artista', l.artist || '—', r.artist || '—');
      field('Duración', l.duration ? formatDuration(l.duration) : 'estimada', r.duration ? formatDuration(r.duration) : 'estimada');
      field('Tono', tone(l.viewTranspose), tone(r.viewTranspose));
      field('Voces', songVoicesText(l.voices), songVoicesText(r.voices));
      const scale = (x) => (x.scale ? `${SCALES[x.scale.type]?.name || x.scale.type}${Number.isInteger(x.scale.root) ? ` (${x.scale.root})` : ''}` : 'por defecto');
      field('Escala', scale(l), scale(r));
      const marks = (x) => { const a = audioOf(x); const n = a && x.sync && (x.sync.track === a || `spotify:${x.sync.track}` === a) ? Object.keys(x.sync.at || {}).length : 0; return n ? `${n} marcadas` : '—'; };
      field('Secciones en el audio', marks(l), marks(r));
      const src = (x) => (audioOf(x) ? SOURCES[audioSrc(audioOf(x))] : '—');
      field('Audio', src(l), audioOf(r) && audioOf(r) !== audioOf(l) && audioOf(l) ? `${src(r)} (otro enlace)` : src(r));
      const diff = lineDiff(songText(l), songText(r));
      if (diff.some((o) => o.op !== ' ')) lines = compact(diff);
      else if (JSON.stringify(l.lines) !== JSON.stringify(r.lines)) fields.push({ label: 'Letra', local: 'líneas ocultas o tipos distintos', remote: '' });
    } else if (d.collection === 'books') {
      field('Nombre', l.name, r.name);
      const ls = (l.entries || []).map((e) => names.song(e.songId));
      const rs = (r.entries || []).map((e) => names.song(e.songId));
      field('Canciones', list(ls), list(rs));
      const by = new Map((r.entries || []).map((e) => [e.songId, e]));
      const own = (l.entries || []).filter((e) => {
        const o = by.get(e.songId);
        return o && JSON.stringify([e.transpose ?? null, e.sections || {}]) !== JSON.stringify([o.transpose ?? null, o.sections || {}]);
      }).length;
      if (own) fields.push({ label: 'Tono o secciones', local: `distintos en ${own === 1 ? '1 canción' : `${own} canciones`}`, remote: '' });
      field('Pasillos', l.transitions ? 'sí' : 'no', r.transitions ? 'sí' : 'no');
      field('Grupo', names.group?.(l.groupId) || '—', names.group?.(r.groupId) || '—');
      const member = (b) => (id) => names.member?.(b.groupId, id) || '?';
      field('Canta la principal', l.mainSinger ? member(l)(l.mainSinger) : '—', r.mainSinger ? member(r)(r.mainSinger) : '—');
      field('Quién canta', singersText(l.voiceMap, names.song, member(l)), singersText(r.voiceMap, names.song, member(r)));
    } else if (d.collection === 'groups') {
      field('Nombre', l.name, r.name);
      const members = (g) => (g.members || []).map((m) => `${m.name}${m.roles?.length ? ` (${roleNames(g, m.roles)})` : ''}`);
      field('Integrantes', list(members(l)), list(members(r)));
      field('Instrumentos y voces', list(groupRoles(l).map((x) => x.name)), list(groupRoles(r).map((x) => x.name)));
      field('Voces habituales', list((l.members || []).filter((m) => m.voice).map((m) => `${m.name}: Voz ${m.voice}`)), list((r.members || []).filter((m) => m.voice).map((m) => `${m.name}: Voz ${m.voice}`)));
      const gm = (g) => (id) => g.members?.find((m) => m.id === id)?.name || '?';
      field('Quién canta', singersText(l.voiceMap, names.song, gm(l)), singersText(r.voiceMap, names.song, gm(r)));
    } else {
      field('Nombre', l.name, r.name);
      field('Grupo', names.group?.(l.groupId) || '—', names.group?.(r.groupId) || '—');
      field('Fecha', l.date || '—', r.date || '—');
      field('Lugar', l.place || '—', r.place || '—');
      const items = (g) => (g.items || []).map((it) => (it.type === 'book' ? `[${names.book(it.bookId)}]` : names.song(it.songId)));
      field('Repertorio', list(items(l)), list(items(r)));
      const tones = (g) => (g.items || []).map((it) => (it.type === 'book' ? Object.entries(it.tones || {}) : Number.isFinite(it.transpose) ? [[it.songId, it.transpose]] : []))
        .flat().map(([id, t]) => `${names.song(id)} ${tone(t)}`).sort();
      field('Tonos propios', list(tones(l)), list(tones(r)));
      const member = (g) => (id) => names.member?.(g.groupId, id) || '?';
      field('Quién canta (bolo)', singersText(l.voiceMap, names.song, member(l)), singersText(r.voiceMap, names.song, member(r)));
      field('Pasillos', l.transitions ? 'sí' : 'no', r.transitions ? 'sí' : 'no');
    }
  }
  return { kind, name: name || '(sin nombre)', fields, lines };
}
