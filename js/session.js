// Modo sesión: un teleprompter compartido. Todos van por el mismo sitio.
//
// Cada dispositivo pinta a su manera (tamaño de letra, rol, notación), así que la posición
// compartida no son píxeles: es un punto de una línea de tiempo común, en segundos «a ritmo
// 100 %». Cada canción dura lo suyo; dentro, cada sección ocupa en proporción a sus líneas, y
// las de instrumental esperan su pausa antes de pasar. Cada dispositivo convierte ese punto en
// su sección y la fracción dentro de ella, y de ahí a su scroll.
//
// Estado compartido: { playing, c (segundos), at (ms del servidor), pct (ritmo %) }. Solo se
// escribe al pausar, seguir, mover la hoja o cambiar el ritmo: mientras avanza, cada uno lo
// calcula con su reloj (corregido con el del servidor).

import { groupSections } from './chordpro.js';

const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // sin 0/O ni 1/I
export const CODE_RE = /^[A-HJ-NP-Z2-9]{6}$/;

/** Código de sesión de 6 letras y números fáciles de dictar. */
export function makeCode(rand = Math.random) {
  let s = '';
  for (let i = 0; i < 6; i++) s += CODE_CHARS[Math.floor(rand() * CODE_CHARS.length)];
  return s;
}
export const normCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 6);

/**
 * Línea de tiempo de un repertorio. steps: [{ lines, dur (s, sin pausas), hidden(g) → bool }].
 * → { segs: [{ i, gi, hold (bool), start, len }], total }
 */
export function buildTimeline(steps) {
  const segs = [];
  let t = 0;
  steps.forEach((st, i) => {
    const groups = groupSections(st.lines || []).map((g, gi) => ({ g, gi })).filter(({ g }) => !st.hidden?.(g));
    const weight = (g) => Math.max(1, g.lines.filter((l) => !l.hidden).length);
    const total = groups.reduce((a, { g }) => a + weight(g), 0) || 1;
    const dur = Math.max(10, st.dur || 60);
    for (const { g, gi } of groups) {
      if (g.pause > 0) { segs.push({ i, gi, hold: true, start: t, len: g.pause }); t += g.pause; }
      const len = (dur * weight(g)) / total;
      segs.push({ i, gi, hold: false, start: t, len });
      t += len;
    }
  });
  return { segs, total: t };
}

/** Punto c → { i, gi, f (0-1 dentro de la sección), left (s de instrumental que quedan, o 0), end }. */
export function positionAt(tl, c) {
  if (!tl.segs.length) return { i: 0, gi: 0, f: 0, left: 0, end: true };
  if (c >= tl.total) { const s = tl.segs.at(-1); return { i: s.i, gi: s.gi, f: 1, left: 0, end: true }; }
  const x = Math.max(0, c);
  let lo = 0;
  let hi = tl.segs.length - 1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (tl.segs[mid].start <= x) lo = mid; else hi = mid - 1; }
  const s = tl.segs[lo];
  return s.hold
    ? { i: s.i, gi: s.gi, f: 0, left: s.start + s.len - x, end: false }
    : { i: s.i, gi: s.gi, f: s.len ? (x - s.start) / s.len : 0, left: 0, end: false };
}

/** Sección (i, gi) y fracción f → punto c. Al principio de un instrumental, antes de su pausa. */
export function pointOf(tl, i, gi, f) {
  const segs = tl.segs.filter((s) => s.i === i && s.gi === gi);
  if (!segs.length) {
    // Sección que no cuenta (oculta): la siguiente que sí.
    const next = tl.segs.find((s) => s.i > i || (s.i === i && s.gi > gi));
    return next ? next.start : tl.total;
  }
  const scroll = segs.find((s) => !s.hold);
  if (f <= 0.02 && segs[0].hold) return segs[0].start;
  return scroll.start + Math.min(1, Math.max(0, f)) * scroll.len;
}

/** Dónde va la sesión ahora: now y at en ms del mismo reloj (el del servidor). */
export function clockAt(st, now, total = Infinity) {
  if (!st) return 0;
  const c = st.playing ? st.c + (Math.max(0, now - st.at) / 1000) * (st.pct / 100) : st.c;
  return Math.min(total, Math.max(0, c));
}
