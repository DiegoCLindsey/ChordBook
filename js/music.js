// Núcleo musical: reconocimiento de acordes, transposición, ortografía y colores.

export const mod12 = (n) => ((n % 12) + 12) % 12;

const NAT_PC = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const PC_NAT = ['C', null, 'D', null, 'E', 'F', null, 'G', null, 'A', null, 'B'];
const LATIN = { C: 'Do', D: 'Re', E: 'Mi', F: 'Fa', G: 'Sol', A: 'La', B: 'Si' };
const LATIN_LETTER = { DO: 'C', RE: 'D', MI: 'E', FA: 'F', SOL: 'G', LA: 'A', SI: 'B' };
const ACC_VALUE = { '#': 1, '♯': 1, '##': 2, '♯♯': 2, b: -1, '♭': -1, bb: -2, '♭♭': -2 };

// Las raíces latinas deben ir con mayúscula inicial (Do, DO) para no confundirlas
// con palabras de la letra ("la", "mi", "si"...). Las americanas, siempre en mayúscula.
const ROOT = '(Do|DO|Re|RE|Mi|MI|Fa|FA|Sol|SOL|La|LA|Si|SI|[A-G])(##|bb|♯♯|♭♭|#|b|♯|♭)?';
const CHORD_RE = new RegExp(`^${ROOT}(.*?)(?:/${ROOT})?$`);
const SUFFIX_RE = /^(?:maj|min|dim|aug|sus|add|alt|omit|no|m|M|°|º|ø|Δ|\+|-|\d{1,2}|#|b|♯|♭|\(|\)|,|\/)*$/;

function notePc(root, acc) {
  const letter = LATIN_LETTER[root.toUpperCase()] || root;
  return mod12(NAT_PC[letter] + (acc ? ACC_VALUE[acc] : 0));
}

function normalizeSuffix(s) {
  s = s.replace(/♯/g, '#').replace(/♭/g, 'b').replace(/º/g, '°').replace(/Δ/g, 'maj');
  if (s.startsWith('min')) s = 'm' + s.slice(3);
  else if (s.startsWith('-')) s = 'm' + s.slice(1);
  if (/^M(?=\d|$)/.test(s)) s = 'maj' + s.slice(1);
  if (s === 'maj') s = '';
  return s;
}

/** Devuelve {root, suffix, bass} (root y bass como clase de altura 0-11) o null. */
export function parseChord(token) {
  if (!token || token.length > 16) return null;
  const m = CHORD_RE.exec(token);
  if (!m || !SUFFIX_RE.test(m[3])) return null;
  return {
    root: notePc(m[1], m[2]),
    suffix: normalizeSuffix(m[3]),
    bass: m[4] ? notePc(m[4], m[5]) : null,
  };
}

export const isMinor = (chord) => /^m(?!aj)/.test(chord.suffix);

export function transposeChord(chord, n) {
  return {
    ...chord,
    root: mod12(chord.root + n),
    bass: chord.bass == null ? null : mod12(chord.bass + n),
  };
}

export function transposeLines(lines, n) {
  return lines.map((l) =>
    l.type !== 'chords'
      ? l
      : { ...l, items: l.items.map((it) => (it.chord ? { at: it.at, chord: transposeChord(it.chord, n) } : it)) },
  );
}

// ---- Ortografía estándar de sostenidos y bemoles según la armadura de la tonalidad ----
// Armadura de cada tonalidad mayor (positivo = sostenidos, negativo = bemoles).
const KEY_SIGNATURE = [0, -5, 2, -3, 4, -1, 6, 1, -4, 3, -2, 5];
const SHARP_ORDER = [6, 1, 8, 3, 10]; // Fa# Do# Sol# Re# La#
const FLAT_ORDER = [10, 3, 8, 1, 6]; // Sib Mib Lab Reb Solb
const DEFAULT_SPELLING = { 1: '#', 3: 'b', 6: '#', 8: 'b', 10: 'b' }; // C# Eb F# Ab Bb

/**
 * Ortografía de las teclas negras. accidentals: 'auto' (según la armadura de la tonalidad),
 * 'sharp' (siempre sostenidos) o 'flat' (siempre bemoles).
 */
export function spellingFor(keyPc, minor, accidentals = 'auto') {
  if (accidentals === 'sharp' || accidentals === 'flat') {
    const a = accidentals === 'sharp' ? '#' : 'b';
    return Object.fromEntries(Object.keys(DEFAULT_SPELLING).map((p) => [p, a]));
  }
  const sig = KEY_SIGNATURE[minor ? mod12(keyPc + 3) : keyPc];
  const map = { ...DEFAULT_SPELLING };
  if (sig > 0) SHARP_ORDER.slice(0, sig).forEach((p) => (map[p] = '#'));
  if (sig < 0) FLAT_ORDER.slice(0, -sig).forEach((p) => (map[p] = 'b'));
  return map;
}

/** Nombre de una nota (pc ya transpuesta) según la notación y la ortografía del contexto. */
export function noteName(pc, ctx) {
  const acc = ctx.spelling[pc];
  let letter = PC_NAT[pc];
  let a = '';
  if (acc === '#') { letter = PC_NAT[mod12(pc - 1)]; a = '#'; }
  else if (acc === 'b') { letter = PC_NAT[mod12(pc + 1)]; a = 'b'; }
  if (ctx.pretty && a) a = a === '#' ? '♯' : '♭';
  return (ctx.notation === 'latin' ? LATIN[letter] : letter) + a;
}

export function chordParts(chord, ctx) {
  const r = mod12(chord.root + ctx.offset);
  const b = chord.bass == null ? null : mod12(chord.bass + ctx.offset);
  let suffix = chord.suffix;
  if (ctx.pretty) suffix = suffix.replace(/#/g, '♯').replace(/b(?=\d)/g, '♭');
  return {
    root: { pc: r, name: noteName(r, ctx) },
    suffix,
    bass: b == null ? null : { pc: b, name: noteName(b, ctx) },
  };
}

export function chordText(chord, ctx) {
  const p = chordParts(chord, ctx);
  return p.root.name + p.suffix + (p.bass ? '/' + p.bass.name : '');
}

export const itemText = (item, ctx) => (item.chord ? chordText(item.chord, ctx) : item.text);

// ---- Tonalidad ----

/** Calidad básica de un acorde: 'maj', 'min' o 'dim' (los de séptima de dominante cuentan como mayores). */
export function quality(chord) {
  const s = chord.suffix;
  if (/^(dim|°|ø|m7b5|m7-5)/.test(s)) return 'dim';
  if (isMinor(chord)) return 'min';
  return 'maj';
}

// Acordes propios de cada tonalidad: grado (semitonos sobre la tónica) → calidades.
const MAJOR_DEGREES = { 0: ['maj'], 2: ['min'], 4: ['min'], 5: ['maj'], 7: ['maj'], 9: ['min'], 11: ['dim'] };
const MINOR_DEGREES = { 0: ['min'], 2: ['dim'], 3: ['maj'], 5: ['min'], 7: ['min', 'maj'], 8: ['maj'], 10: ['maj'], 11: ['dim'] };
const degreesOf = (minor) => (minor ? MINOR_DEGREES : MAJOR_DEGREES);

/** ¿El acorde pertenece a la tonalidad? */
export function inKey(chord, key) {
  return !!degreesOf(key.minor)[mod12(chord.root - key.pc)]?.includes(quality(chord));
}

const chordsOf = (lines) => lines.flatMap((l) => (l.type === 'chords' && !l.hidden ? l.items.filter((it) => it.chord).map((it) => it.chord) : []));
export const firstChord = (lines) => chordsOf(lines)[0] || null;
export const lastChord = (lines) => chordsOf(lines).at(-1) || null;

/**
 * Tonalidad más probable: cada una de las 24 se puntúa por cuántos acordes le pertenecen,
 * con más peso para el primero y el último y un extra si su tónica aparece. Si nada
 * encaja mejor, gana la del primer acorde.
 */
export function detectKey(lines) {
  const chords = chordsOf(lines);
  if (!chords.length) return null;
  const first = chords[0];
  const n = chords.length;
  const candidates = [{ pc: first.root, minor: quality(first) === 'min' }];
  for (let pc = 0; pc < 12; pc++) for (const minor of [false, true]) candidates.push({ pc, minor });
  let best = null;
  let bestScore = -Infinity;
  for (const key of candidates) {
    let score = 0;
    chords.forEach((c, i) => {
      const w = 1 + (i === 0 ? 2 : 0) + (i === n - 1 ? 2 : 0);
      const deg = mod12(c.root - key.pc);
      const q = quality(c);
      const allowed = degreesOf(key.minor)[deg];
      // Un acorde de séptima de dominante (G7) apunta a la tonalidad que resuelve, no a la suya.
      const dom7 = q === 'maj' && /^7|^9|^13/.test(c.suffix);
      if (allowed?.includes(q)) score += w;
      else if (allowed) score += 0.25 * w;
      else score -= 0.5 * w;
      if (deg === 0 && q === (key.minor ? 'min' : 'maj') && !dom7) score += 0.75 * w;
      if (deg === 7 && dom7) score += 0.5 * w;
    });
    if (score > bestScore + 1e-9) { bestScore = score; best = key; }
  }
  return { pc: best.pc, minor: best.minor };
}

const validKey = (k) => k && Number.isInteger(k.pc) && k.pc >= 0 && k.pc < 12 ? { pc: k.pc, minor: !!k.minor } : null;

/**
 * Contexto de presentación: desplazamiento de transposición, notación
 * ('american' | 'latin'), símbolos tipográficos y ortografía según la tonalidad resultante
 * (o forzada a sostenidos/bemoles con accidentals, ver spellingFor).
 * keyOverride: tonalidad elegida a mano para la canción (en su tono original).
 */
export function makeCtx(lines, offset = 0, notation = 'american', pretty = false, accidentals = 'auto', keyOverride = null) {
  const chosen = validKey(keyOverride);
  const k = chosen || detectKey(lines);
  const pc = mod12((k ? k.pc : 0) + offset);
  const minor = k ? k.minor : false;
  return { offset, notation, pretty, spelling: spellingFor(pc, minor, accidentals), key: { pc, minor }, hasKey: !!k, keyChosen: !!chosen };
}

export const keyLabel = (ctx) => noteName(ctx.key.pc, ctx) + (ctx.key.minor ? 'm' : '');

/**
 * Un color (tono OKLCH) por cada una de las 12 notas, en orden cromático. Así los acordes
 * que suelen ir juntos (a distancia de quinta) quedan muy separados en el círculo de color,
 * y cada sostenido/bemol tiene su propio color entre los de sus notas vecinas.
 */
export const hue = (pc) => (mod12(pc) * 30 + 20) % 360;

// ---- Pasillos: cómo enlazar una canción con la siguiente ----

const C = (root, suffix = '') => ({ root: mod12(root), suffix, bass: null });
const same = (a, b) => a && b && a.root === b.root && quality(a) === quality(b);

/**
 * Sugerencias para pasar de una canción a otra (todo en el tono en que suenan).
 * from: { key, last } · to: { key, first }. Devuelve [{ title, chords, note }], hasta 3,
 * de la más sencilla a la más elaborada. chords son los acordes que se tocan entre medias.
 */
export function suggestTransitions(from, to) {
  const out = [];
  const target = to.first || C(to.key.pc, to.key.minor ? 'm' : '');
  const tMinor = quality(target) === 'min';
  const last = from.last;
  const dist = mod12(to.key.pc - from.key.pc);
  const sameKey = dist === 0 && from.key.minor === to.key.minor;
  const relative = (from.key.minor !== to.key.minor) && dist === (from.key.minor ? 3 : 9);
  const fifthApart = from.key.minor === to.key.minor && (dist === 5 || dist === 7);
  const v7 = C(target.root + 7, '7');

  if (sameKey || relative) {
    out.push({ title: 'Directo', chords: [], note: sameKey ? 'Misma tonalidad: entra sin más.' : 'Tonalidades relativas (mismas notas): entra sin más.' });
  } else if (last && (inKey(target, from.key) || fifthApart)) {
    out.push({ title: 'Directo', chords: [], note: 'Tonalidades vecinas: el primer acorde ya suena natural.' });
  }

  if (same(last, v7) || (last && last.root === v7.root && quality(last) === 'maj')) {
    if (!out.length) out.push({ title: 'Directo', chords: [], note: 'La canción ya acaba en la dominante de la siguiente.' });
  } else {
    out.push({ title: 'Dominante', chords: [v7], note: 'La dominante de la siguiente lleva a su primer acorde.' });
  }

  const ii = tMinor ? C(target.root + 2, 'm7b5') : C(target.root + 2, 'm7');
  const iiV = { title: tMinor ? 'iiø – V' : 'ii – V', chords: [ii, v7], note: 'Dos compases de preparación: el enlace de toda la vida.' };

  // Acorde pivote: suena bien en las dos tonalidades y prepara la siguiente.
  if (!sameKey && !relative) {
    const toDeg = degreesOf(to.key.minor);
    const options = [2, 5, 9, 4, 3, 8, 10, 0].filter((d) => toDeg[d]).map((d) => C(to.key.pc + d, toDeg[d][0] === 'min' ? 'm' : toDeg[d][0] === 'dim' ? 'dim' : ''));
    const pivot = options.find((c) => quality(c) !== 'dim' && inKey(c, from.key) && !same(c, target) && !same(c, last));
    if (pivot) out.push({ title: 'Pivote', chords: [pivot, v7], note: 'Un acorde común a las dos tonalidades y luego la dominante.' });
    else if (dist === 6) out.push({ title: 'Corte', chords: [], note: 'Tonalidades muy lejanas: mejor parar, contar y entrar.' });
  }
  out.push(iiV);
  if (!sameKey && (dist === 1 || dist === 2) && from.key.minor === to.key.minor) {
    const i = out.findIndex((t) => t.title === 'Dominante');
    if (i >= 0) out.splice(i, 1);
    out.unshift({ title: dist === 1 ? 'Subida de semitono' : 'Subida de tono', chords: [v7], note: 'El cambio clásico de final de canción: dominante y arriba.' });
  }
  const seen = new Set();
  return out.filter((t) => { const k = t.title; if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 3);
}
