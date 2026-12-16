/**
 * Pistas de una canción: lo sacado del audio en el mezclador (los acordes o la línea de bajo),
 * corregible a mano y guardado con la canción bajo un nombre; se oye sintetizado en cualquier
 * dispositivo y el bajo se pasa a tablatura.
 *
 * Una pista: { name, kind: 'bass' | 'chords', ev }. Cada suceso, en segundos de la canción (en su
 * tono original, el del audio): bajo [t, d, midi]; acordes [t, d, raíz (0–11), sufijo].
 *
 * En texto (lo que se ve y se corrige), una línea por suceso: «minuto  nota-o-acorde  duración»,
 * en el tono en que se toca (se le resta al leerlo):
 *     0:01.5  La1  0.5        0:00.0  Am  2
 * Las líneas vacías o que empiezan por # no cuentan. Sin DOM: lo usan la app, la ventana y las pruebas.
 */
import { LOW0, LOW_N } from './mixer.js';

export const KINDS = ['bass', 'chords'];
const NAMELEN = 40, MAXEV = 4000;
const mod12 = (n) => ((n % 12) + 12) % 12;
const r2 = (x) => Math.round(x * 100) / 100;

// ---------- Notas ----------
const EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const LA = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
const BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };
/** Nombre de una clase de nota. */
export const pcText = (pc, latin = false) => (latin ? LA : EN)[mod12(pc)];
/** Nombre de una nota MIDI con su octava (La1 = 33, Do4 = 60). */
export const noteText = (m, latin = false) => `${pcText(m, latin)}${Math.floor(m / 12) - 1}`;
/** Raíz de un nombre (C, Db, Do#, Sib…): { pc, rest } o null. */
function rootOf(s) {
  const m = /^(do|re|mi|fa|sol|la|si|[a-g])([#b♯♭]?)(.*)$/i.exec(s);
  if (!m) return null;
  const acc = m[2] === '#' || m[2] === '♯' ? 1 : m[2] === 'b' || m[2] === '♭' ? -1 : 0;
  return { pc: mod12(BASE[m[1].toLowerCase()] + acc), rest: m[3] };
}
/** Nota con octava («La1», «A1», «F#2») a MIDI, o null. */
export function parseNote(s) {
  const r = rootOf(s);
  if (!r || !/^-?\d$/.test(r.rest)) return null;
  const m = (Number(r.rest) + 1) * 12 + r.pc;
  return m >= 12 && m <= 108 ? m : null;
}

// ---------- Datos ----------
/** Una pista válida (o null): lo que se guarda y lo que llega de otro dispositivo. */
export function cleanTrack(t) {
  if (!t || !KINDS.includes(t.kind) || !Array.isArray(t.ev)) return null;
  const name = String(t.name || '').trim().slice(0, NAMELEN);
  if (!name) return null;
  const ev = t.ev.slice(0, MAXEV).flatMap((e) => {
    if (!Array.isArray(e) || !(e[0] >= 0) || !(e[1] > 0)) return [];
    if (t.kind === 'bass') return Number.isInteger(e[2]) && e[2] >= 12 && e[2] <= 108 ? [[r2(e[0]), r2(e[1]), e[2]]] : [];
    return Number.isInteger(e[2]) && e[2] >= 0 && e[2] < 12 ? [[r2(e[0]), r2(e[1]), e[2], String(e[3] ?? '').slice(0, 10)]] : [];
  }).sort((a, b) => a[0] - b[0]);
  if (!ev.length) return null;
  const out = { name, kind: t.kind, ev };
  // El pulso de la partitura (score.js), si se fijó: negras por minuto y un tiempo fuerte (s)
  if (t.bpm >= 40 && t.bpm <= 240 && t.beat >= 0) { out.bpm = Math.round(t.bpm * 10) / 10; out.beat = Math.round(t.beat * 1000) / 1000; }
  return out;
}
/** Las pistas de una canción, válidas y sin nombres repetidos (vale la última). */
export function cleanTracks(list) {
  if (!Array.isArray(list)) return [];
  const by = new Map();
  for (const t of list.map(cleanTrack).filter(Boolean)) by.set(t.name.toLowerCase(), t);
  return [...by.values()];
}

// ---------- Texto ----------
const clockText = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
/** Una pista en texto, en el tono en que se toca (off semitonos sobre el original). */
export function trackText(t, { latin = false, off = 0 } = {}) {
  return t.ev.map((e) => {
    const what = t.kind === 'bass' ? noteText(e[2] + off, latin) : `${pcText(e[2] + off, latin)}${e[3]}`;
    return `${clockText(e[0]).padEnd(7)} ${what.padEnd(6)} ${e[1]}`;
  }).join('\n');
}
/** Lee el texto de una pista: { ev, errors: [número de línea…] } (en el tono original). */
export function parseTrack(text, kind, { off = 0 } = {}) {
  const ev = [], errors = [];
  String(text || '').split('\n').forEach((line, i) => {
    const l = line.trim();
    if (!l || l.startsWith('#')) return;
    const m = /^(?:(\d+):)?(\d+(?:[.,]\d+)?)\s+(\S+)\s+(\d+(?:[.,]\d+)?)$/.exec(l);
    const t = m ? Number(m[1] || 0) * 60 + Number(m[2].replace(',', '.')) : NaN, d = m ? Number(m[4].replace(',', '.')) : NaN;
    if (!m || !(d > 0)) { errors.push(i + 1); return; }
    if (kind === 'bass') {
      const n = parseNote(m[3]);
      if (n === null) errors.push(i + 1); else ev.push([r2(t), r2(d), n - off]);
    } else {
      const r = rootOf(m[3]);
      if (!r || r.rest.length > 10) errors.push(i + 1); else ev.push([r2(t), r2(d), mod12(r.pc - off), r.rest]);
    }
  });
  return { ev: ev.sort((a, b) => a[0] - b[0]), errors };
}

// ---------- Tablatura (bajo de 4 cuerdas: Mi1 La1 Re2 Sol2) ----------
const TUNING = [28, 33, 38, 43];
/** Tablatura en texto del bajo (en el tono en que se toca); cada suceso, separado según lo que dura. */
export function bassTab(ev, { off = 0, width = 64, latin = false } = {}) {
  const names = latin ? ['Mi', 'La', 'Re', 'So'] : ['E', 'A', 'D', 'G'];
  let pos = 3;
  const cols = ev.map(([, d, m]) => {
    const n = m + off;
    let best = null;
    TUNING.forEach((open, s) => {
      const f = n - open;
      if (f < 0 || f > 22) return;
      const cost = Math.abs(f - pos) + 0.3 * f;
      if (!best || cost < best.cost) best = { s, f, cost };
    });
    if (best) pos = best.f || pos;
    return { s: best?.s ?? -1, txt: best ? String(best.f) : '?', w: Math.max(1, Math.min(8, Math.round(d / 0.25))) };
  });
  const out = [];
  for (let i = 0; i < cols.length;) {
    const rows = [3, 2, 1, 0].map((s) => `${names[s].padEnd(2)}|`);
    let len = 0;
    while (i < cols.length && len < width) {
      const c = cols[i++], cw = c.txt.length + c.w;
      [3, 2, 1, 0].forEach((s, r) => { rows[r] += (c.s === s || (c.s < 0 && s === 0) ? c.txt : '-'.repeat(c.txt.length)) + '-'.repeat(c.w); });
      len += cw;
    }
    out.push(rows.map((r) => `${r}|`).join('\n'));
  }
  return out.join('\n\n');
}

// ---------- Sacar el bajo de lo escuchado ----------
export const STEP = 0.1; // segundos por casilla
/** Lo grave escuchado de una canción, por casillas de 0,1 s (las escuchas se suman). */
export class LowGram {
  constructor() { this.sum = new Float32Array(0); this.n = new Float32Array(0); }
  add(t, low) {
    const s = Math.floor(t / STEP);
    if (s < 0 || s > 36000) return;
    if (s >= this.n.length) {
      const len = Math.max(s + 1, this.n.length * 2, 600), sum = new Float32Array(len * LOW_N), n = new Float32Array(len);
      sum.set(this.sum); n.set(this.n); this.sum = sum; this.n = n;
    }
    for (let j = 0; j < LOW_N; j++) this.sum[s * LOW_N + j] += low[j];
    this.n[s]++;
  }
  secs() { let c = 0; for (const x of this.n) if (x) c++; return c * STEP; }
  /** La línea de bajo: [[t, d, midi]] (sin las casillas que no suenan). */
  detect() { return detectBass(this.sum, this.n); }
}
/**
 * Por casilla, la nota grave que manda (sumando sus armónicos: la fundamental de un bajo puede sonar
 * menos que su octava); las casillas flojas, silencio. Se suaviza (la más votada de 5) y se juntan
 * en notas de 0,2 s como poco.
 */
export function detectBass(sum, n) {
  const S = n.length, e = new Float32Array(LOW_N), lab = new Int16Array(S).fill(-1), en = new Float32Array(S);
  for (let s = 0; s < S; s++) {
    if (!n[s]) continue;
    e.fill(0);
    for (let k = Math.max(0, s - 1); k <= Math.min(S - 1, s + 1); k++) if (n[k]) for (let j = 0; j < LOW_N; j++) e[j] += sum[k * LOW_N + j] / n[k];
    let best = -1, bs = 0, tot = 0;
    for (let j = 0; j < LOW_N; j++) {
      tot += e[j];
      const sc = e[j] + 0.5 * (e[j + 12] || 0) + 0.3 * (e[j + 19] || 0);
      if (sc > bs) { bs = sc; best = j; }
    }
    lab[s] = best; en[s] = tot;
  }
  const heard = [...en].filter((x) => x > 0).sort((a, b) => a - b);
  if (!heard.length) return [];
  const ref = heard[Math.floor(heard.length * 0.9)];
  for (let s = 0; s < S; s++) if (en[s] < ref * 0.06) lab[s] = -1;
  // La más votada de 5 (quita saltos sueltos)
  const sm = Int16Array.from(lab, (_, s) => {
    const votes = new Map();
    for (let k = Math.max(0, s - 2); k <= Math.min(S - 1, s + 2); k++) votes.set(lab[k], (votes.get(lab[k]) || 0) + 1);
    return [...votes].sort((a, b) => b[1] - a[1] || (a[0] === lab[s] ? -1 : 1))[0][0];
  });
  const out = [];
  for (let s = 0; s < S;) {
    let e2 = s;
    while (e2 + 1 < S && sm[e2 + 1] === sm[s]) e2++;
    if (sm[s] >= 0 && (e2 - s + 1) * STEP >= 0.2) out.push([r2(s * STEP), r2((e2 - s + 1) * STEP), LOW0 + sm[s]]);
    s = e2 + 1;
  }
  return out;
}

// ---------- Oírla ----------
const IV = (suffix) => {
  const sfx = String(suffix || ''), minor = /^m(?!aj)/.test(sfx);
  const iv = [0, minor ? 3 : 4, 7];
  if (/maj7|7M|Δ/.test(sfx)) iv.push(11); else if (/7/.test(sfx)) iv.push(10);
  return iv;
};
/**
 * Toca una pista sintetizada en un AudioContext (en el tono off), desde su primer suceso.
 * Devuelve { stop, dur }; onAt(i) avisa del suceso que empieza a sonar (y -1 al acabar).
 */
export function playTrack(ctx, t, { off = 0, onAt = null, gain = 0.16 } = {}) {
  const out = ctx.createGain(), hz = (m) => 440 * 2 ** ((m - 69) / 12), timers = [];
  out.gain.value = gain; out.connect(ctx.destination);
  const note = (m, at, d, type, g, pluck) => {
    const o = ctx.createOscillator(), e = ctx.createGain();
    o.type = type; o.frequency.value = hz(m);
    e.gain.setValueAtTime(0, at); e.gain.linearRampToValueAtTime(g, at + 0.015);
    e.gain.exponentialRampToValueAtTime(g * (pluck ? 0.3 : 0.5), at + Math.min(d, pluck ? 0.25 : 0.4));
    e.gain.setValueAtTime(g * (pluck ? 0.3 : 0.5), at + Math.max(0.02, d - 0.06));
    e.gain.linearRampToValueAtTime(0, at + d);
    o.connect(e).connect(out); o.start(at); o.stop(at + d + 0.05);
  };
  const t0 = t.ev[0]?.[0] || 0, start = ctx.currentTime + 0.1;
  let end = 0;
  t.ev.forEach((e, i) => {
    const at = start + e[0] - t0, d = e[1];
    if (t.kind === 'bass') { note(e[2] + off, at, d, 'triangle', 0.6, true); note(e[2] + off + 12, at, d, 'sine', 0.2, true); }
    else {
      const root = mod12(e[2] + off);
      for (const x of IV(e[3])) note(57 + mod12(root + x - 9), at, d, 'triangle', 0.25, false);
      note(36 + root, at, d, 'sine', 0.5, false);
    }
    if (onAt) timers.push(setTimeout(() => onAt(i), (at - ctx.currentTime) * 1000));
    end = Math.max(end, e[0] - t0 + d);
  });
  if (onAt) timers.push(setTimeout(() => onAt(-1), (start - ctx.currentTime + end) * 1000 + 50));
  return { dur: end, stop: () => { timers.forEach(clearTimeout); out.disconnect(); } };
}
