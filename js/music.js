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

/** Tonalidad aproximada: el primer acorde de la canción. */
export function detectKey(lines) {
  for (const l of lines) {
    if (l.type !== 'chords') continue;
    for (const it of l.items) if (it.chord) return { pc: it.chord.root, minor: isMinor(it.chord) };
  }
  return null;
}

/**
 * Contexto de presentación: desplazamiento de transposición, notación
 * ('american' | 'latin'), símbolos tipográficos y ortografía según la tonalidad resultante
 * (o forzada a sostenidos/bemoles con accidentals, ver spellingFor).
 */
export function makeCtx(lines, offset = 0, notation = 'american', pretty = false, accidentals = 'auto') {
  const k = detectKey(lines);
  const pc = mod12((k ? k.pc : 0) + offset);
  const minor = k ? k.minor : false;
  return { offset, notation, pretty, spelling: spellingFor(pc, minor, accidentals), key: { pc, minor }, hasKey: !!k };
}

export const keyLabel = (ctx) => noteName(ctx.key.pc, ctx) + (ctx.key.minor ? 'm' : '');

/**
 * Un color (tono OKLCH) por cada una de las 12 notas, en orden cromático. Así los acordes
 * que suelen ir juntos (a distancia de quinta) quedan muy separados en el círculo de color,
 * y cada sostenido/bemol tiene su propio color entre los de sus notas vecinas.
 */
export const hue = (pc) => (mod12(pc) * 30 + 20) % 360;
