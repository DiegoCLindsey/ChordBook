// Ayuda de mástil: notas de cada acorde, posiciones en la guitarra (con variantes), notas del
// bajo y escalas, con sus dibujos SVG. Todo trabaja con clases de altura (0-11) ya transpuestas.

import { mod12 } from './music.js';

// ---------- Notas de un acorde ----------

/**
 * Intervalos de un acorde a partir de su sufijo (normalizado por parseChord):
 * { root, bass, tones: Set(intervalos), need: Set(intervalos imprescindibles) }.
 * La quinta justa nunca es imprescindible; la tercera, la séptima y los colores sí.
 */
export function chordTones(chord) {
  const s = chord.suffix || '';
  const tones = new Set([0]);
  const need = new Set([0]);
  const add = (i, required = true) => { tones.add(i); if (required) need.add(i); };
  const has = (re) => re.test(s);
  const minor = /^m(?!aj)/.test(s);
  const dim = has(/^(dim|°)/);
  const half = has(/^(ø|m7b5|m7-5)/);
  const aug = has(/^(aug|\+)/) || has(/#5|\+5/);
  const power = s === '5';
  // Tercera (o suspensión)
  if (has(/sus2/)) add(2);
  else if (has(/sus4?/)) add(5);
  else if (!power) add(minor || dim || half ? 3 : 4);
  // Quinta
  if (dim || half || has(/b5|-5/)) add(6);
  else if (aug) add(8);
  else add(7, power);
  // Séptima
  const ext = (s.match(/(?:maj|M)?(7|9|11|13)/) || [])[1];
  const majSeventh = has(/maj(7|9|11|13)|M(7|9|11|13)|Δ/);
  if (has(/^(dim7|°7)/)) add(9);
  else if (ext && !has(/add/) && !has(/^6/) && !has(/^m6/)) add(majSeventh ? 11 : 10);
  else if (half) add(10);
  // Sexta, novena, oncena, trecena
  if (has(/(^|m)6/)) add(9);
  if (ext === '9' || ext === '11' || ext === '13' || has(/add9|add2|6\/9|69/)) add(2, ext === '9' || has(/add9|add2|69|6\/9/));
  if (ext === '11' || has(/add11|add4/)) add(5, true);
  if (ext === '13') add(9, true);
  // Alteraciones
  if (has(/b9/)) add(1);
  if (has(/#9/)) add(3);
  if (has(/#11/)) add(6);
  if (has(/b13/)) add(8);
  // En los de oncena, la tercera estorba: se deja como opcional.
  if (ext === '11') { need.delete(3); need.delete(4); }
  return { root: chord.root, bass: chord.bass ?? null, tones, need };
}

/** Clases de altura del acorde: { pcs: Set, need: Set, low: pc del bajo }. */
export function chordPcs(chord) {
  const t = chordTones(chord);
  const pcs = new Set([...t.tones].map((i) => mod12(t.root + i)));
  const need = new Set([...t.need].map((i) => mod12(t.root + i)));
  const low = t.bass ?? t.root;
  pcs.add(low);
  return { pcs, need, low, root: t.root };
}

// ---------- Guitarra ----------

export const GUITAR = [40, 45, 50, 55, 59, 64]; // Mi La Re Sol Si Mi (de grave a agudo)
export const BASS = [28, 33, 38, 43]; // Mi La Re Sol

/** ¿Se puede pisar así? Dedos que hacen falta (con cejilla en el traste más bajo) o Infinity. */
function fingersFor(frets) {
  const pressed = frets.map((f, i) => [f, i]).filter(([f]) => f > 0);
  if (!pressed.length) return 0;
  const min = Math.min(...pressed.map(([f]) => f));
  const atMin = pressed.filter(([f]) => f === min).map(([, i]) => i);
  let n = pressed.length;
  if (atMin.length >= 2) {
    // Cejilla: entre la primera y la última cuerda del traste más bajo no puede haber al aire ni apagadas.
    const a = atMin[0];
    const b = atMin.at(-1);
    const ok = frets.slice(a, b + 1).every((f) => f >= min);
    if (ok) n = pressed.length - atMin.length + 1;
  }
  return n;
}

const memo = new Map();

/**
 * Posiciones del acorde en la guitarra, de la más cómoda a la menos (máx. `max`):
 * [{ frets: [6 × (-1 apagada | 0 al aire | traste)], base: primer traste dibujado }].
 * El bajo del acorde (o el de la barra) va en la cuerda más grave que suena, no hay cuerdas
 * apagadas entre las que suenan, suenan al menos cuatro y se pisa con cuatro dedos como mucho.
 */
export function guitarVoicings(chord, max = 8) {
  const key = `${chord.root}|${chord.suffix}|${chord.bass}|${max}`;
  if (memo.has(key)) return memo.get(key);
  const { pcs, need, low } = chordPcs(chord);
  const found = new Map();
  for (let lo = 1; lo <= 12; lo++) {
    const options = GUITAR.map((open) => {
      const o = [];
      if (pcs.has(mod12(open))) o.push(0);
      for (let f = lo; f < lo + 4; f++) if (pcs.has(mod12(open + f))) o.push(f);
      return o;
    });
    const frets = [];
    const walk = (i, started) => {
      if (i === 6) return check(frets.slice());
      if (!started) { frets.push(-1); walk(i + 1, false); frets.pop(); }
      for (const f of options[i]) {
        if (!started && mod12(GUITAR[i] + f) !== low) continue; // la más grave que suena, el bajo
        frets.push(f); walk(i + 1, true); frets.pop();
      }
    };
    const check = (fr) => {
      const sounding = fr.filter((f) => f >= 0).length;
      if (sounding < 4) return;
      const pressed = fr.filter((f) => f > 0);
      if (pressed.length && Math.max(...pressed) - Math.min(...pressed) > 3) return;
      const got = new Set(fr.map((f, i) => (f >= 0 ? mod12(GUITAR[i] + f) : -1)));
      for (const p of need) if (!got.has(p)) return;
      const fingers = fingersFor(fr);
      if (fingers > 4) return;
      const id = fr.join(',');
      if (found.has(id)) return;
      const minF = pressed.length ? Math.min(...pressed) : 0;
      const opens = fr.filter((f) => f === 0).length;
      const mutes = fr.filter((f) => f < 0).length;
      const missing = [...pcs].filter((p) => !got.has(p)).length;
      const span = pressed.length ? Math.max(...pressed) - minF : 0;
      const score = minF * 0.6 + mutes * 0.6 - (minF <= 3 ? opens * 0.8 : 0) + fingers * 0.7 + missing * 0.7 + Math.max(0, span - 2) * 1.0;
      found.set(id, { frets: fr, score, minF });
    };
    walk(0, false);
  }
  const all = [...found.values()].sort((a, b) => a.score - b.score);
  // Variedad: primero la mejor de cada zona del mástil, luego el resto.
  const out = [];
  const zones = new Set();
  for (const v of all) {
    const z = Math.floor(v.minF / 3);
    if (zones.has(z)) continue;
    zones.add(z);
    out.push(v);
  }
  for (const v of all) if (out.length < max && !out.includes(v)) out.push(v);
  const res = out.slice(0, max).sort((a, b) => a.score - b.score).map(({ frets }) => {
    const pressed = frets.filter((f) => f > 0);
    const top = pressed.length ? Math.max(...pressed) : 0;
    return { frets, base: top <= 4 ? 1 : Math.min(...pressed) };
  });
  memo.set(key, res);
  return res;
}

// ---------- Escalas ----------

export const SCALES = {
  pentMinor: { name: 'Pentatónica menor', steps: [0, 3, 5, 7, 10] },
  pentMajor: { name: 'Pentatónica mayor', steps: [0, 2, 4, 7, 9] },
  blues: { name: 'Blues', steps: [0, 3, 5, 6, 7, 10] },
  major: { name: 'Mayor (jónica)', steps: [0, 2, 4, 5, 7, 9, 11] },
  minor: { name: 'Menor natural (eólica)', steps: [0, 2, 3, 5, 7, 8, 10] },
  harmonicMinor: { name: 'Menor armónica', steps: [0, 2, 3, 5, 7, 8, 11] },
  dorian: { name: 'Dórica', steps: [0, 2, 3, 5, 7, 9, 10] },
  mixolydian: { name: 'Mixolidia', steps: [0, 2, 4, 5, 7, 9, 10] },
};

/**
 * Escala de una canción ya transpuesta: { root, type }. La guardada (song.scale = { type, root? },
 * root en el tono original de la canción) o, por defecto, la pentatónica de su tonalidad.
 */
export function songScale(saved, key, offset = 0) {
  const type = SCALES[saved?.type] ? saved.type : key.minor ? 'pentMinor' : 'pentMajor';
  const root = Number.isInteger(saved?.root) ? mod12(saved.root + offset) : key.pc;
  return { root, type };
}

// ---------- Dibujos ----------

// Brillo de cristal de las notas: un degradado (el mismo en todos los dibujos) sobre cada una;
// con la interfaz sin cristal no se ve (lo esconde el CSS).
const GLOSS = '<defs><linearGradient id="cb-gloss" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#fff" stop-opacity=".85"/><stop offset=".5" stop-color="#fff" stop-opacity=".08"/><stop offset=".78" stop-color="#fff" stop-opacity="0"/><stop offset="1" stop-color="#fff" stop-opacity=".35"/></linearGradient></defs>';
const gloss = (x, y, r) => `<circle cx="${x}" cy="${y}" r="${r}" class="gl"/>`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

/** Diagrama de acorde de guitarra (cuerdas en vertical, de grave a agudo). */
export function chordSvg(v, { color = 'currentColor' } = {}) {
  const W = 104;
  const H = 122;
  const x0 = 18;
  const y0 = 22;
  const dx = 14;
  const dy = 20;
  const rows = 5;
  const parts = [];
  // Cejuela o traste de inicio
  if (v.base === 1) parts.push(`<rect x="${x0 - 1}" y="${y0 - 3}" width="${dx * 5 + 2}" height="4" rx="1" class="nut"/>`);
  else parts.push(`<text x="${x0 + dx * 5 + 6}" y="${y0 + dy * 0.7}" class="fr-num">${v.base}</text>`);
  for (let r = 0; r <= rows; r++) parts.push(`<line x1="${x0}" y1="${y0 + r * dy}" x2="${x0 + dx * 5}" y2="${y0 + r * dy}" class="fret"/>`);
  for (let s = 0; s < 6; s++) parts.push(`<line x1="${x0 + s * dx}" y1="${y0}" x2="${x0 + s * dx}" y2="${y0 + rows * dy}" class="string"/>`);
  // Cejilla
  const pressed = v.frets.map((f, i) => [f, i]).filter(([f]) => f > 0);
  if (pressed.length) {
    const min = Math.min(...pressed.map(([f]) => f));
    const at = pressed.filter(([f]) => f === min).map(([, i]) => i);
    if (at.length >= 2 && v.frets.slice(at[0], at.at(-1) + 1).every((f) => f >= min)) {
      const y = y0 + (min - v.base + 0.5) * dy;
      parts.push(`<rect x="${x0 + at[0] * dx - 5}" y="${y - 5}" width="${(at.at(-1) - at[0]) * dx + 10}" height="10" rx="5" fill="${color}" class="barre"/>`);
    }
  }
  v.frets.forEach((f, s) => {
    const x = x0 + s * dx;
    if (f < 0) parts.push(`<text x="${x}" y="${y0 - 8}" class="mark">×</text>`);
    else if (f === 0) parts.push(`<circle cx="${x}" cy="${y0 - 12}" r="3.6" class="open"/>`);
    else {
      const y = y0 + (f - v.base + 0.5) * dy;
      parts.push(`<circle cx="${x}" cy="${y}" r="5.6" fill="${color}" class="dot"/>${gloss(x, y, 5.6)}`);
    }
  });
  return `<svg class="chord-svg" viewBox="0 0 ${W} ${H}" role="img">${GLOSS}${parts.join('')}</svg>`;
}

/**
 * Mástil con notas marcadas. En horizontal (cuerda aguda arriba) o, con vertical, como un
 * diagrama de acorde largo (cuerda grave a la izquierda, trastes hacia abajo).
 * notes: Map(pc → 'root' | 'tone'); frets: último traste; names(pc) → texto o ''.
 */
export function neckSvg(tuning, notes, { frets = 12, names = () => '', vertical = false, hue = null } = {}) {
  const n = tuning.length;
  const a0 = 22; // a lo largo del mástil (trastes)
  const da = vertical ? 30 : 30;
  const b0 = vertical ? 14 : 12; // a lo ancho (cuerdas)
  const db = vertical ? 30 : 22;
  const L = a0 + da * frets + 10;
  const A = b0 + db * (n - 1) + (vertical ? 30 : 22);
  const [W, H] = vertical ? [A, L] : [L, A];
  const xy = (a, b) => (vertical ? [b, a] : [a, b]);
  const line = (a1, b1, a2, b2, cls) => { const [x1, y1] = xy(a1, b1); const [x2, y2] = xy(a2, b2); return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}" class="${cls}"/>`; };
  const parts = [];
  { const [x, y] = xy(a0 - 3, b0 - 2); const [w, h] = vertical ? [db * (n - 1) + 4, 4] : [4, db * (n - 1) + 4]; parts.push(`<rect x="${x}" y="${y}" width="${w}" height="${h}" class="nut"/>`); }
  for (let f = 1; f <= frets; f++) parts.push(line(a0 + f * da, b0, a0 + f * da, b0 + db * (n - 1), 'fret'));
  for (let s = 0; s < n; s++) parts.push(line(a0, b0 + s * db, a0 + frets * da, b0 + s * db, 'string'));
  // Número de cada traste (en vertical, a la derecha; en horizontal, debajo). Los de las marcas, resaltados.
  const marks = new Set([3, 5, 7, 9, 12, 15, 17]);
  for (let f = 1; f <= frets; f++) {
    const a = a0 + (f - 0.5) * da;
    parts.push(vertical
      ? `<text x="${W - 2}" y="${a + 3.5}" class="fr-num end${marks.has(f) ? ' mk' : ''}">${f}</text>`
      : `<text x="${a}" y="${A - 4}" class="fr-num mid${marks.has(f) ? ' mk' : ''}">${f}</text>`);
  }
  for (let s = 0; s < n; s++) {
    // En horizontal, arriba la más aguda; en vertical, a la izquierda la más grave.
    const open = vertical ? tuning[s] : tuning[n - 1 - s];
    for (let f = 0; f <= frets; f++) {
      const pc = mod12(open + f);
      const kind = notes.get(pc);
      if (!kind) continue;
      const [x, y] = xy(f === 0 ? a0 - 12 : a0 + (f - 0.5) * da, b0 + s * db);
      const h = hue ? ` hued" style="--h:${hue(pc)}` : '';
      const r = vertical ? 11 : 9;
      parts.push(`<g class="nt ${kind}${h}"><circle cx="${x}" cy="${y}" r="${r}"/>${gloss(x, y, r)}${names(pc) ? `<text x="${x}" y="${y + (vertical ? 3.8 : 3.4)}">${esc(names(pc))}</text>` : ''}</g>`);
    }
  }
  return `<svg class="neck-svg${vertical ? ' vertical' : ''}" viewBox="0 0 ${W} ${H}" role="img">${GLOSS}${parts.join('')}</svg>`;
}

/** Variantes del bajo para un acorde: 0 su nota, 1 nota y quinta, 2 arpegio. */
export const BASS_VARIANTS = ['Nota', 'Nota y quinta', 'Arpegio'];
export function bassNotes(chord, variant = 0) {
  const { pcs, low, root } = chordPcs(chord);
  const notes = new Map();
  if (variant === 2) for (const p of pcs) notes.set(p, 'tone');
  if (variant === 1) notes.set(mod12(root + (chordTones(chord).tones.has(6) ? 6 : chordTones(chord).tones.has(8) ? 8 : 7)), 'tone');
  notes.set(low, 'root');
  return notes;
}

/** Notas de una escala para neckSvg. */
export function scaleNotes(root, type) {
  const notes = new Map();
  for (const st of SCALES[type].steps) notes.set(mod12(root + st), st === 0 ? 'root' : 'tone');
  return notes;
}
