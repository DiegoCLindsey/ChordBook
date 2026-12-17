// Partitura: de lo sacado de una canción (tiempos, acordes, bajo, palabras) a compases y MusicXML
// (lo abren MuseScore, Sibelius, Dorico, Guitar Pro…). Unidades: semicorcheas (Q por negra). Todo va
// sobre la rejilla de los tiempos de verdad (no un bpm fijo), así que aguanta que el tempo se mueva.
import { beatTrack, PSTEP, parseChords } from './harmony.js';

export const Q = 4; // divisiones por negra

/** Tiempos que cubren de lo primero a lo último (se alargan por los bordes con su periodo). */
export function extendBeats(beats, t0, t1) {
  const b = beats.slice();
  if (b.length < 2) throw new Error('hacen falta al menos dos tiempos');
  while (b[0] > t0) b.unshift(b[0] - (b[1] - b[0]));
  while (b[b.length - 1] < t1) b.push(b[b.length - 1] + (b[b.length - 1] - b[b.length - 2]));
  return b;
}

/** El segundo t como tiempo (fraccionario) de la rejilla. */
export function posOf(t, b) {
  let lo = 0, hi = b.length - 1;
  if (t <= b[0]) return (t - b[0]) / (b[1] - b[0]);
  if (t >= b[hi]) return hi + (t - b[hi]) / (b[hi] - b[hi - 1]);
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (b[m] <= t) lo = m; else hi = m; }
  return lo + (t - b[lo]) / (b[lo + 1] - b[lo]);
}

/**
 * Compás y dónde cae el 1: los cambios de acorde suelen ir en el primer tiempo (y el bajo también
 * ataca ahí). { per: 3|4, phase } — phase: índice del tiempo que es un 1.
 */
export function meterOf(chordPos, bassPos = [], pers = [4, 3]) {
  const near = (p) => Math.abs(p - Math.round(p)) < 0.2;
  const fit = (per, ph) => {
    let c = 0, n = 0;
    for (const p of chordPos) { n++; if (near(p) && ((Math.round(p) - ph) % per + per) % per === 0) c++; }
    let bc = 0, bn = 0;
    for (const p of bassPos) { bn++; if (near(p) && ((Math.round(p) - ph) % per + per) % per === 0) bc++; }
    return (n ? c / n : 0) + 0.25 * (bn ? bc / bn : 0);
  };
  let best = null;
  for (const per of pers) {
    for (let ph = 0; ph < per; ph++) {
      // El 4 por delante salvo que el 3 encaje claramente mejor
      const s = fit(per, ph) - (per === 3 ? 0.15 : 0);
      if (!best || s > best.s) best = { per, phase: ph, s };
    }
  }
  return { per: best.per, phase: best.phase };
}

const SPLITS = { 16: 'whole', 12: 'half', 8: 'half', 6: 'quarter', 4: 'quarter', 3: 'eighth', 2: 'eighth', 1: '16th' };
const DOTTED = new Set([12, 6, 3]);
/** ¿Puede ir una figura de d semicorcheas en la posición r de un compás de L? */
function fits(d, r, L) {
  if (r + d > L) return false;
  if (d === L) return r === 0;
  if (d === 16 || d === 12) return false; // solo si llena el compás
  if (d === 8) return L === 16 ? r % 8 === 0 : r % 4 === 0;
  if (d === 6) return r % 2 === 0 && Math.floor(r / 8) === Math.floor((r + 5) / 8); // no cruza la mitad
  if (d === 4) return r % 2 === 0 && (r % 4 === 0 || Math.floor(r / 8) === Math.floor((r + 3) / 8));
  if (d === 3) return r % 4 === 0 || r % 4 === 1;
  if (d === 2) return r % 2 === 0 || (r % 4 === 1);
  return true;
}
/** Un tramo [r, r+len) de un compás en figuras (de la más larga a la más corta, bien colocadas). */
export function figures(r, len, L, rest = false) {
  const out = [];
  while (len > 0) {
    // Los silencios, sin puntillo y en su sitio (blanca en 1 o 3, negra en un tiempo…)
    const ok = rest ? (x) => (x === L ? r === 0 : x === 8 ? L === 16 && r % 8 === 0 : x === 4 ? r % 4 === 0 : x === 2 ? r % 2 === 0 : x === 1)
      : (x) => fits(x, r, L);
    let d = [16, 12, 8, 6, 4, 3, 2, 1].find((x) => x <= len && ok(x));
    if (!d) d = 1;
    out.push(d); r += d; len -= d;
  }
  return out;
}

/**
 * Una voz (eventos { s, e, midi|null, lyric?, harmony? } en semicorcheas, sin solaparse) en
 * compases: los huecos son silencios; se parte por las barras, por `cuts` y en figuras, con
 * ligaduras. → [[{ d, midi, tie: [start?, stop?], lyric, harmony, measureRest }…] por compás]
 */
export function voiceBars(events, nBars, L, cuts = []) {
  const ev = events.slice().sort((a, b) => a.s - b.s);
  const total = nBars * L;
  const seq = [];
  let at = 0;
  for (const e of ev) {
    const s = Math.max(e.s, at), en = Math.min(e.e, total);
    if (en <= s) continue;
    if (s > at) seq.push({ s: at, e: s, midi: null });
    seq.push({ ...e, s, e: en });
    at = en;
  }
  if (at < total) seq.push({ s: at, e: total, midi: null });
  const cutSet = new Set(cuts);
  const bars = Array.from({ length: nBars }, () => []);
  for (const x of seq) {
    // Puntos donde partir: barras y cortes (los acordes, para que tengan dónde ir)
    const pts = [x.s];
    for (let p = x.s + 1; p < x.e; p++) if (p % L === 0 || cutSet.has(p)) pts.push(p);
    pts.push(x.e);
    const pieces = [];
    for (let i = 0; i + 1 < pts.length; i++) {
      const s = pts[i], bar = Math.floor(s / L), r = s - bar * L;
      if (x.midi === null && r === 0 && pts[i + 1] - s === L) { pieces.push({ bar, d: L, measureRest: true, s }); continue; }
      let rr = r;
      for (const d of figures(r, pts[i + 1] - s, L, x.midi === null)) { pieces.push({ bar, d, s: bar * L + rr }); rr += d; }
    }
    pieces.forEach((p, i) => {
      const n = { d: p.d, s: p.s, midi: x.midi, measureRest: !!p.measureRest };
      if (i === 0) { n.lyric = x.lyric; n.harmony = x.harmony; }
      if (x.midi !== null && pieces.length > 1) n.tie = [i < pieces.length - 1, i > 0];
      bars[p.bar].push(n);
    });
  }
  for (const bar of bars) beams(bar);
  return bars;
}

/** Barras de unión: las corcheas y semicorcheas seguidas dentro de un mismo tiempo. */
function beams(bar) {
  let group = [];
  const flush = () => {
    if (group.length > 1) {
      group.forEach((n, i) => {
        n.beam = [i === 0 ? 'begin' : i === group.length - 1 ? 'end' : 'continue'];
        // Segundo nivel: semicorcheas seguidas (o gancho si va sola)
        if (n.d === 1 || n.d === 3) {
          const p = group[i - 1], q = group[i + 1], pp = p && p.d === 1, qq = q && q.d === 1;
          if (n.d === 1) n.beam.push(pp && qq ? 'continue' : pp ? 'end' : qq ? 'begin' : i === 0 ? 'forward hook' : 'backward hook');
        }
      });
    }
    group = [];
  };
  for (const n of bar) {
    const beamable = n.midi !== null && n.d < 4;
    const beat = Math.floor(n.s / Q), sameBeat = group.length && Math.floor(group[0].s / Q) === beat && Math.floor((n.s + n.d - 1) / Q) === beat;
    if (!beamable) { flush(); continue; }
    if (!sameBeat) flush();
    if (Math.floor((n.s + n.d - 1) / Q) !== beat) { flush(); continue; }
    group.push(n);
  }
  flush();
}

// ---------- Escritura ----------
const SHARP = ['C', 'C', 'D', 'D', 'E', 'F', 'F', 'G', 'G', 'A', 'A', 'B'];
const SHARP_ALT = [0, 1, 0, 1, 0, 0, 1, 0, 1, 0, 1, 0];
const FLAT = ['C', 'D', 'D', 'E', 'E', 'F', 'G', 'G', 'A', 'A', 'B', 'B'];
const FLAT_ALT = [0, -1, 0, -1, 0, 0, -1, 0, -1, 0, -1, 0];
const mod12 = (n) => ((n % 12) + 12) % 12;
/** Quintas de la armadura de un tono (pc, menor). */
export function fifthsOf(pc, minor = false) {
  const major = minor ? mod12(pc + 3) : mod12(pc);
  const f = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5][major];
  return f === 6 ? 6 : f; // F# mejor que Gb
}
const spell = (pc, flats) => (flats ? [FLAT[pc], FLAT_ALT[pc]] : [SHARP[pc], SHARP_ALT[pc]]);
const KIND = {
  '': 'major', m: 'minor', 7: 'dominant', m7: 'minor-seventh', maj7: 'major-seventh', dim: 'diminished',
  dim7: 'diminished-seventh', m7b5: 'half-diminished', aug: 'augmented', sus2: 'suspended-second',
  sus4: 'suspended-fourth', 6: 'major-sixth', m6: 'minor-sixth', 9: 'dominant-ninth', maj9: 'major-ninth',
  m9: 'minor-ninth', 11: 'dominant-11th', 13: 'dominant-13th', '7sus4': 'dominant',
};
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function harmonyXML(h, flats) {
  const [st, al] = spell(h.root, flats);
  let x = `<harmony print-frame="no"><root><root-step>${st}</root-step>${al ? `<root-alter>${al}</root-alter>` : ''}</root>`;
  x += `<kind text="${esc(h.suffix)}">${KIND[h.suffix] || 'major'}</kind>`;
  if (Number.isInteger(h.bass)) {
    const [bs, ba] = spell(h.bass, flats);
    x += `<bass><bass-step>${bs}</bass-step>${ba ? `<bass-alter>${ba}</bass-alter>` : ''}</bass>`;
  }
  return `${x}</harmony>`;
}

function noteXML(n, { flats, slash, written = 0 }) {
  let x = '';
  if (n.harmony) x += harmonyXML(n.harmony, flats);
  x += '<note>';
  if (n.midi === null) x += n.measureRest ? '<rest measure="yes"/>' : '<rest/>';
  else if (slash) x += '<unpitched><display-step>B</display-step><display-octave>4</display-octave></unpitched>';
  else {
    const m = n.midi + written, [st, al] = spell(mod12(m), flats);
    x += `<pitch><step>${st}</step>${al ? `<alter>${al}</alter>` : ''}<octave>${Math.floor(m / 12) - 1}</octave></pitch>`;
  }
  x += `<duration>${n.d}</duration>`;
  if (n.tie?.[1]) x += '<tie type="stop"/>';
  if (n.tie?.[0]) x += '<tie type="start"/>';
  x += '<voice>1</voice>';
  if (!n.measureRest) x += `<type>${SPLITS[n.d] || '16th'}</type>${DOTTED.has(n.d) ? '<dot/>' : ''}`;
  if (slash && n.midi !== null) x += '<stem>up</stem><notehead>slash</notehead>';
  (n.beam || []).forEach((b, i) => { x += `<beam number="${i + 1}">${b}</beam>`; });
  if (n.tie) x += `<notations>${n.tie[1] ? '<tied type="stop"/>' : ''}${n.tie[0] ? '<tied type="start"/>' : ''}</notations>`;
  if (n.lyric) x += `<lyric number="1"><syllabic>${n.lyric.syl || 'single'}</syllabic><text>${esc(n.lyric.text)}</text></lyric>`;
  return `${x}</note>`;
}

/**
 * MusicXML 4.0 (partwise) de unas partes ya en compases.
 * parts: [{ name, abbr, bars, clef: 'G'|'F8'|'perc', slash, written }]
 */
export function musicXML({ title = '', composer = '', fifths = 0, per = 4, bpm = 0, parts }) {
  const flats = fifths < 0;
  let x = '<?xml version="1.0" encoding="UTF-8" standalone="no"?>\n'
    + '<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">\n'
    + '<score-partwise version="4.0">';
  x += `<work><work-title>${esc(title)}</work-title></work>`;
  x += `<identification>${composer ? `<creator type="composer">${esc(composer)}</creator>` : ''}<encoding><software>ChordBook</software></encoding></identification>`;
  x += '<part-list>';
  parts.forEach((p, i) => { x += `<score-part id="P${i + 1}"><part-name>${esc(p.name)}</part-name>${p.abbr ? `<part-abbreviation>${esc(p.abbr)}</part-abbreviation>` : ''}</score-part>`; });
  x += '</part-list>';
  parts.forEach((p, i) => {
    x += `<part id="P${i + 1}">`;
    p.bars.forEach((bar, k) => {
      x += `<measure number="${k + 1}">`;
      if (k === 0) {
        const clef = p.clef === 'F8' ? '<clef><sign>F</sign><line>4</line></clef><transpose><diatonic>0</diatonic><chromatic>0</chromatic><octave-change>-1</octave-change></transpose>'
          : p.clef === 'perc' ? '<clef><sign>percussion</sign></clef>' : '<clef><sign>G</sign><line>2</line></clef>';
        x += `<attributes><divisions>${Q}</divisions><key><fifths>${fifths}</fifths></key><time><beats>${per}</beats><beat-type>4</beat-type></time>${clef}</attributes>`;
        if (bpm && i === 0) x += `<direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(bpm)}"/></direction>`;
      }
      for (const n of bar) x += noteXML(n, p);
      if (k === p.bars.length - 1) x += '<barline location="right"><bar-style>light-heavy</bar-style></barline>';
      x += '</measure>';
    });
    x += '</part>';
  });
  return `${x}</score-partwise>\n`;
}

// ---------- De lo sacado a la partitura ----------
/**
 * song: { title, beats: [s…], key: { pc, minor }?, chords: [[t, d, raíz, sufijo, bajo?]…],
 *         bass: [[t, d, raíz, '', , midi]…], words: [{ w, t, e }…] }
 * opts: per (3|4, o null: el que mejor encaje), shift (mover el 1 tantos tiempos).
 * → { xml, per, phase, bpm, nBars } (null si no hay nada que poner)
 */
export function scoreOf(song, { per: forcePer = null, shift = 0 } = {}) {
  const chords = song.chords || [], bassIn = song.bass || [], words = song.words || [];
  const starts = [...chords.map((e) => e[0]), ...bassIn.map((e) => e[0]), ...words.map((w) => w.t)];
  if (!starts.length || !(song.beats?.length >= 2)) return null;
  const t0 = Math.min(...starts), t1 = Math.max(...chords.map((e) => e[0] + e[1]), ...bassIn.map((e) => e[0] + e[1]), ...words.map((w) => w.e ?? w.t));
  const b = extendBeats(song.beats, t0 - 4, t1 + 4);
  const P = (t) => posOf(t, b);
  const m = meterOf(chords.map((e) => P(e[0])), bassIn.map((e) => P(e[0])), forcePer ? [forcePer] : [4, 3]);
  const per = m.per, phase = (((m.phase + shift) % per) + per) % per;
  // El primer compás: el que tiene lo primero
  const first = Math.floor((P(t0) + 0.25 - phase) / per) * per + phase;
  const L = per * Q;
  const S = (t, grid = 1) => Math.round(((P(t) - first) * Q) / grid) * grid; // en semicorcheas desde el 1 del primer compás
  // Bajo: semicorcheas; cada nota hasta su fin o el ataque siguiente
  const bassEv = [];
  bassIn.forEach((e, i) => {
    const s = S(e[0]);
    let en = Math.max(s + 1, S(e[0] + e[1]));
    const next = bassIn[i + 1];
    if (next) en = Math.min(en, Math.max(s + 1, S(next[0])));
    if (bassEv.length && bassEv[bassEv.length - 1].e > s) bassEv[bassEv.length - 1].e = s;
    if (bassEv.length && bassEv[bassEv.length - 1].s >= s) bassEv.pop();
    bassEv.push({ s, e: en, midi: Number.isFinite(e[5]) ? e[5] : 40 + mod12(e[2] - 4) });
  });
  // Acordes: a la corchea
  const chordAt = new Map();
  for (const e of chords) chordAt.set(S(e[0], 2), { root: e[2], suffix: e[3] || '', bass: e[4] });
  // Voz (F1, sin alturas): el ritmo de las palabras; cada una hasta la siguiente (como mucho 2 tiempos)
  const voiceEv = [];
  words.forEach((w, i) => {
    const s = S(w.t, 2);
    const next = words[i + 1];
    let en = Math.max(s + 2, S(w.e ?? w.t, 2));
    en = Math.min(en, s + 2 * Q);
    if (next) en = Math.min(en, Math.max(s + 2, S(next.t, 2)));
    if (voiceEv.length && voiceEv[voiceEv.length - 1].s >= s) return; // dos en la misma corchea: la primera
    if (voiceEv.length && voiceEv[voiceEv.length - 1].e > s) voiceEv[voiceEv.length - 1].e = s;
    const prev = voiceEv[voiceEv.length - 1]?.lyric, open = prev && (prev.syl === 'begin' || prev.syl === 'middle');
    const more = /-$/.test(w.w), text = w.w.replace(/[.,;:!?¡¿"«»]/g, '').replace(/-$/, '');
    const syl = more ? (open ? 'middle' : 'begin') : open ? 'end' : 'single';
    voiceEv.push({ s, e: en, midi: 71, lyric: { text, syl } });
  });
  const end = Math.max(1, ...bassEv.map((x) => x.e), ...voiceEv.map((x) => x.e), ...[...chordAt.keys()].map((k) => k + 1));
  const nBars = Math.max(1, Math.ceil(end / L));
  // Los acordes van en la voz (partiendo lo que haga falta para que tengan nota o silencio donde ir)
  const cuts = [...chordAt.keys()].filter((k) => k >= 0);
  const vBars = voiceBars(voiceEv, nBars, L, cuts);
  for (const bar of vBars) for (const n of bar) if (n.tie?.[1] !== true && chordAt.has(n.s)) n.harmony = chordAt.get(n.s);
  // Las notas ligadas (continuación) también pueden llevar el acorde
  for (const bar of vBars) for (const n of bar) if (n.tie?.[1] && chordAt.has(n.s)) n.harmony = chordAt.get(n.s);
  const bBars = voiceBars(bassEv, nBars, L);
  const fifths = song.key ? fifthsOf(song.key.pc, song.key.minor) : 0;
  // El tempo: la recta que mejor sigue los tiempos (lo que tiemblan uno a uno se compensa)
  const bt = song.beats, nb = bt.length, mi = (nb - 1) / 2, mt = bt.reduce((a, t) => a + t, 0) / nb;
  let sxy = 0, sxx = 0;
  bt.forEach((t, i) => { sxy += (i - mi) * (t - mt); sxx += (i - mi) ** 2; });
  const bpm = 60 / (sxy / sxx);
  const parts = [{ name: 'Voz', abbr: 'V.', bars: vBars, clef: 'G', slash: true }];
  if (bassEv.length) parts.push({ name: 'Bajo', abbr: 'B.', bars: bBars, clef: 'F8', written: 12 });
  const xml = musicXML({ title: song.title, fifths, per, bpm, parts });
  return { xml, per, phase, bpm, nBars };
}

// ---------- El pulso y el tono, de lo que ya hay ----------
/**
 * Los tiempos de una canción desde su audio (mejor la batería y el bajo): lo que sube de energía
 * cada PSTEP, y de ahí el pulso con beatTrack. { bpm, beats } o null.
 */
export function beatsOf(x, sr) {
  const hop = Math.round(PSTEP * sr), win = hop * 2, n = Math.floor((x.length - win) / hop);
  if (n < 10) return null;
  const sum = new Float32Array(n), cnt = new Float32Array(n).fill(1);
  let prev = 0;
  for (let k = 0; k < n; k++) {
    let e = 0;
    // Diferencia de primer orden: pesa más lo agudo (los golpes) que lo grave que dura
    for (let j = k * hop + 1, end = k * hop + win; j < end; j++) { const d = x[j] - x[j - 1]; e += d * d; }
    const l = Math.log(1e-9 + e / win);
    if (k) sum[k] = Math.max(0, l - prev);
    prev = l;
  }
  return beatTrack(sum, cnt);
}

const MAJ = [0, 2, 4, 5, 7, 9, 11];
/** El tono por los acordes (lo que dura cada uno): { pc, minor }, o null si no hay acordes. */
export function keyOfChords(ev) {
  if (!ev.length) return null;
  let best = null;
  for (let pc = 0; pc < 12; pc++) {
    for (const minor of [false, true]) {
      const tonic = minor ? (pc + 3) % 12 : pc; // la relativa mayor tiene las mismas notas
      let sc = 0;
      for (const e of ev) {
        const deg = ((e[2] - tonic) % 12 + 12) % 12, d = e[1] || 1, m = /^m(?!aj)/.test(e[3] || '');
        if (!MAJ.includes(deg)) { sc -= d; continue; }
        // Que el tipo cuadre con el grado (I, IV, V mayores; ii, iii, vi menores)
        const shouldMinor = [2, 4, 9].includes(deg);
        if (deg !== 11 && m === shouldMinor) sc += d; else sc += 0.3 * d;
        if (e[2] === pc && m === minor) sc += 1.2 * d; // la tónica
      }
      if (!best || sc > best.sc) best = { pc, minor, sc };
    }
  }
  return { pc: best.pc, minor: best.minor };
}

// ---------- Lo corregido en la hoja ----------
/** Un nombre de acorde («Am7», «Lam/Do») → [raíz, sufijo, bajo?], o null. */
export function chordOfName(name) {
  const e = parseChords(`0 ${String(name).trim()} 1`).ev[0];
  return e ? e.slice(2) : null;
}
/**
 * Los acordes y la letra de la hoja (ChordPro, quizá corregida a mano) con sus tiempos: cada línea
 * lleva su minuto (rowT, null en las vacías); sus palabras toman el tiempo de las que entendió
 * Whisper en ese tramo (en orden; si no son tantas, repartidas), y cada acorde, el de la palabra en
 * la que cae (dentro de ella, en proporción). Las líneas solo de acordes: los sacados de ese tramo
 * si son tantos, o repartidos. → { chords: [[t, d, raíz, sufijo, bajo?]…], words: [{ w, t, e }…] }
 */
export function fromSheet(text, rowT, timed = [], ev = [], end = null) {
  const rows = String(text || '').split('\n');
  const tOf = rows.map((_, i) => (Number.isFinite(rowT?.[i]) ? rowT[i] : null));
  const lastT = Math.max(0, ...timed.map((w) => w.e ?? w.t), ...ev.map((e) => e[0] + e[1]), ...tOf.filter((t) => t != null));
  const fin = Number.isFinite(end) ? end : lastT + 2;
  const nextT = (i) => { for (let k = i + 1; k < rows.length; k++) if (tOf[k] != null) return tOf[k]; return Math.max(fin, (tOf[i] ?? 0) + 1); };
  const marks = [], words = [];
  rows.forEach((row, i) => {
    const t0 = tOf[i];
    if (t0 == null || !row.trim()) return;
    const t1 = Math.max(t0 + 0.2, nextT(i));
    // La letra sin acordes, y dónde cae cada acorde en ella
    let lyric = '';
    const ch = [];
    for (const part of row.split(/(\[[^\]]*\])/)) {
      const m = /^\[([^\]]*)\]$/.exec(part);
      if (m) { const c = chordOfName(m[1]); if (c) ch.push({ at: lyric.length, c }); } else lyric += part;
    }
    const ws = [...lyric.matchAll(/\S+/g)].map((m) => ({ w: m[0], a: m.index, b: m.index + m[0].length }));
    if (!ws.length) {
      // Solo acordes: los sacados de este tramo, si cuadran; si no, repartidos
      const got = ev.filter((e) => e[0] >= t0 - 0.05 && e[0] < t1 - 0.05);
      ch.forEach((x, k) => marks.push({ t: got.length === ch.length ? got[k][0] : t0 + ((t1 - t0) * k) / ch.length, c: x.c }));
      return;
    }
    const tw = timed.filter((w) => w.t >= t0 - 0.05 && w.t < t1 - 0.05);
    const tim = ws.map((w, k) => {
      if (tw.length) { const x = tw[tw.length === ws.length ? k : Math.min(tw.length - 1, Math.floor((k * tw.length) / ws.length))]; return { t: x.t, e: x.e ?? x.t + 0.3 }; }
      const step = Math.min(0.6, (t1 - t0) / ws.length);
      return { t: t0 + k * step, e: t0 + (k + 1) * step };
    });
    // Si varias palabras de la hoja cayeron en la misma de Whisper, se reparten su tiempo
    for (let k = 0; k < tim.length;) {
      let j = k; while (j + 1 < tim.length && tim[j + 1].t === tim[k].t) j++;
      if (j > k) { const a = tim[k].t, b = Math.max(tim[j].e, a + 0.1 * (j - k + 1)); for (let q = k; q <= j; q++) tim[q] = { t: a + ((b - a) * (q - k)) / (j - k + 1), e: a + ((b - a) * (q - k + 1)) / (j - k + 1) }; }
      k = j + 1;
    }
    ws.forEach((w, k) => words.push({ w: w.w, t: +tim[k].t.toFixed(3), e: +tim[k].e.toFixed(3) }));
    for (const x of ch) {
      const k = ws.findIndex((w) => x.at < w.b);
      if (k < 0) { marks.push({ t: tim.at(-1).e, c: x.c }); continue; }
      const w = ws[k], f = x.at <= w.a ? 0 : (x.at - w.a) / (w.b - w.a);
      marks.push({ t: tim[k].t + f * (tim[k].e - tim[k].t), c: x.c });
    }
  });
  marks.sort((a, b) => a.t - b.t);
  const chords = marks.map((m, k) => {
    const nx = marks[k + 1]?.t ?? Math.max(fin, m.t + 1);
    return [+m.t.toFixed(3), +Math.max(0.1, nx - m.t).toFixed(3), ...m.c];
  });
  return { chords, words };
}
