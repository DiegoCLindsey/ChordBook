/**
 * Partitura de una pista (tracks.js): el pulso, los compases (4/4, en semicorcheas), el
 * pentagrama del bajo con su tablatura debajo o el cuadro de compases de los acordes (SVG), y la
 * exportación a MusicXML (MuseScore, Guitar Pro…) y a MIDI. Todo en el tono en que se toca (off).
 * Sin DOM: devuelve texto y bytes.
 */
const mod12 = (n) => ((n % 12) + 12) % 12;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
export const BAR = 16; // semicorcheas por compás (4/4)

// ---------- Pulso ----------
/**
 * El pulso que mejor encaja con los comienzos de la pista: { bpm, beat } (beat: un tiempo fuerte,
 * en segundos; el del primer suceso). Los cambios suelen caer en tiempo; entre los que encajan
 * igual (60 y 120), el más cercano a 115.
 */
export function guessTempo(ev) {
  const ts = ev.map((e) => e[0]);
  if (ts.length < 2) return { bpm: 120, beat: ts[0] || 0 };
  let best = { score: -1, bpm: 120, ph: 0 };
  for (let bpm = 60; bpm <= 180; bpm += 0.5) {
    const P = 60 / bpm;
    let re = 0, im = 0;
    for (const t of ts) { const a = 2 * Math.PI * t / P; re += Math.cos(a); im += Math.sin(a); }
    const fit = Math.hypot(re, im) / ts.length, prior = Math.exp(-((Math.log2(bpm / 115) / 0.6) ** 2) / 2);
    const score = fit * (0.6 + 0.4 * prior);
    if (score > best.score) best = { score, bpm, ph: Math.atan2(im, re) / (2 * Math.PI) * P };
  }
  const P = 60 / best.bpm;
  return { bpm: best.bpm, beat: Math.round((best.ph + P * Math.round((ts[0] - best.ph) / P)) * 1000) / 1000 };
}

// ---------- Compases ----------
/**
 * Los sucesos en la rejilla de semicorcheas desde beat: [{ s, l, e }] (s: semicorchea de comienzo,
 * l: cuántas; sin solaparse: cada uno acaba como mucho donde empieza el siguiente).
 */
export function quantize(ev, { bpm, beat }) {
  const q = 60 / bpm / 4, out = [];
  for (const e of ev) {
    const s = Math.round((e[0] - beat) / q);
    if (s < 0) continue;
    const l = Math.max(1, Math.round(e[1] / q));
    const prev = out.at(-1);
    if (prev && prev.s === s) continue;
    if (prev && prev.s + prev.l > s) prev.l = s - prev.s;
    out.push({ s, l, e });
  }
  return out;
}
const VALUES = [16, 12, 8, 6, 4, 3, 2, 1];
/** Lo que dura algo, en figuras que se pueden escribir (sin pasar de compás): [semicorcheas…]. */
function pieces(s, l) {
  const out = [];
  while (l > 0) {
    const room = BAR - (s % BAR);
    let v = VALUES.find((x) => x <= Math.min(l, room) && (s % x === 0 || x === 3 || x === 6 || x === 12 || x <= 2)) || 1;
    if (v > room) v = room;
    out.push({ s, v });
    s += v; l -= v;
  }
  return out;
}
/** Compases: [[{ s, v, ev | null (silencio), tie (sigue la anterior) }…]…]. */
export function measures(q) {
  const items = [];
  let cur = 0;
  for (const x of q) {
    if (x.s > cur) for (const p of pieces(cur, x.s - cur)) items.push({ ...p, ev: null });
    pieces(x.s, x.l).forEach((p, i) => items.push({ ...p, ev: x.e, tie: i > 0 }));
    cur = x.s + x.l;
  }
  const end = Math.ceil(cur / BAR) * BAR;
  if (end > cur) for (const p of pieces(cur, end - cur)) items.push({ ...p, ev: null });
  const bars = [];
  for (const it of items) (bars[Math.floor(it.s / BAR)] ||= []).push(it);
  return Array.from({ length: bars.length }, (_, i) => bars[i] || [{ s: i * BAR, v: BAR, ev: null }]);
}

// ---------- Notas escritas ----------
const SPELL = [[0, 0], [0, 1], [1, 0], [2, -1], [2, 0], [3, 0], [3, 1], [4, 0], [5, -1], [5, 0], [6, -1], [6, 0]]; // [letra, alteración]
const LETTERS = 'CDEFGAB';
/** { step (diatónico), letter, alter, oct } de una nota MIDI. */
function spell(m) {
  const [l, alter] = SPELL[mod12(m)], oct = Math.floor(m / 12) - 1;
  return { step: oct * 7 + l, letter: LETTERS[l], alter, oct };
}
const TUNING = [28, 33, 38, 43];
/** Cuerda y traste de cada nota del bajo (la mano, cerca de donde estaba). */
export function frets(ms) {
  let pos = 3;
  return ms.map((m) => {
    let best = null;
    TUNING.forEach((open, st) => {
      const f = m - open;
      if (f < 0 || f > 22) return;
      const cost = Math.abs(f - pos) + 0.3 * f;
      if (!best || cost < best.cost) best = { st, f, cost };
    });
    if (best?.f) pos = best.f;
    return best;
  });
}

// ---------- Dibujo ----------
const NAMES_EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const NAMES_LA = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
/**
 * Partitura en SVG: el bajo en clave de fa (escrito una octava por encima de como suena, como se
 * escribe el bajo) con su tablatura debajo; los acordes, cuadro de compases con su nombre.
 */
export function scoreSvg(t, { off = 0, bpm, beat, perLine = 4, latin = false } = {}) {
  const bars = measures(quantize(t.ev, { bpm, beat })), bass = t.kind === 'bass';
  const U = 13, BW = BAR * U + 18, LS = 8, X0 = 34, MAXW = perLine * BW;
  const fr = bass ? frets(t.ev.map((e) => e[2] + off)) : [];
  const evIdx = new Map(t.ev.map((e, i) => [e, i]));
  // Cada compás: dónde va cada figura (proporcional a lo que dura, pero sin que se pisen) y su ancho
  const lay = bars.map((bar) => {
    const accs = new Map();
    let shift = 0, prevEnd = 0;
    const xs = bar.map((it) => {
      const w = it.ev && bass ? spell(it.ev[2] + off + 12) : null, key = w && `${w.letter}${w.oct}`;
      const acc = w && !it.tie && (accs.get(key) ?? 0) !== w.alter;
      if (acc) accs.set(key, w.alter);
      let x = 10 + (it.s % BAR) * U + shift;
      const need = prevEnd + (acc ? 12 : 0);
      if (x < need) { shift += need - x; x = need; }
      prevEnd = x + 16;
      return { x, w, acc };
    });
    return { xs, w: Math.max(BW, prevEnd + 6) };
  });
  // Los compases en líneas
  const rows = [];
  lay.forEach((l, i) => {
    const row = rows.at(-1);
    if (row && row.w + l.w <= MAXW + 1) { row.bars.push(i); row.w += l.w; } else rows.push({ bars: [i], w: l.w });
  });
  const sysH = bass ? 170 : 64, W = X0 + Math.max(MAXW, ...rows.map((r) => r.w)) + 4, H = rows.length * sysH + 22;
  let o = `<svg class="score" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Partitura">`;
  o += `<text x="${X0}" y="14" class="sc-t">♩ = ${Math.round(bpm)}</text>`;
  let last = null; // la nota anterior, para ligarla
  rows.forEach((row, line) => {
    const top = 22 + line * sysH, mid = top + 34; // línea del medio del pentagrama (Re3 en clave de fa)
    const tabTop = mid + 64;
    o += `<text x="2" y="${top + (bass ? 32 : 30)}" class="sc-n">${row.bars[0] + 1}</text>`;
    if (bass) {
      o += `<text x="${X0 - 24}" y="${mid + 6}" class="sc-clef">𝄢</text>`;
      for (let r = 0; r < 4; r++) o += `<text x="${X0 - 22}" y="${tabTop + r * LS + 3}" class="sc-tabk">${'GDAE'[r]}</text>`;
      o += `<line x1="${X0}" x2="${X0}" y1="${mid - 2 * LS}" y2="${mid + 2 * LS}" class="sc-l"/><line x1="${X0}" x2="${X0}" y1="${tabTop}" y2="${tabTop + 3 * LS}" class="sc-tl"/>`;
    }
    let x0 = X0;
    for (const bi of row.bars) {
      const bar = bars[bi], { xs, w: bw } = lay[bi];
      if (!bass) {
        // Cuadro de compases: el compás, sus cuatro tiempos (/) y cada acorde donde empieza
        o += `<rect x="${x0}" y="${top + 6}" width="${bw}" height="40" class="sc-box"/>`;
        for (let b = 0; b < 4; b++) o += `<text x="${x0 + 9 + b * 4 * U}" y="${top + 40}" class="sc-sl">/</text>`;
        bar.forEach((it, k) => { if (it.ev && !it.tie) o += `<text x="${x0 + xs[k].x - 4}" y="${top + 24}" class="sc-ch">${esc((latin ? NAMES_LA : NAMES_EN)[mod12(it.ev[2] + off)] + it.ev[3])}</text>`; });
        x0 += bw;
        continue;
      }
      for (let r = -2; r <= 2; r++) o += `<line x1="${x0}" x2="${x0 + bw}" y1="${mid + r * LS}" y2="${mid + r * LS}" class="sc-l"/>`;
      o += `<line x1="${x0 + bw}" x2="${x0 + bw}" y1="${mid - 2 * LS}" y2="${mid + 2 * LS}" class="sc-l"/>`;
      for (let r = 0; r < 4; r++) o += `<line x1="${x0}" x2="${x0 + bw}" y1="${tabTop + r * LS}" y2="${tabTop + r * LS}" class="sc-tl"/>`;
      o += `<line x1="${x0 + bw}" x2="${x0 + bw}" y1="${tabTop}" y2="${tabTop + 3 * LS}" class="sc-tl"/>`;
      bar.forEach((it, k) => {
        const x = x0 + xs[k].x, v = it.v, dot = v === 12 || v === 6 || v === 3, base = dot ? v / 1.5 : v;
        if (!it.ev) { o += rest(x, mid, base, dot, LS); last = null; return; }
        const w = xs[k].w, y = mid - (w.step - 22) * LS / 2;
        // Líneas adicionales
        for (let st = 28; st <= w.step; st += 2) o += `<line x1="${x - 7}" x2="${x + 7}" y1="${mid - (st - 22) * LS / 2}" y2="${mid - (st - 22) * LS / 2}" class="sc-l"/>`;
        for (let st = 16; st >= w.step; st -= 2) o += `<line x1="${x - 7}" x2="${x + 7}" y1="${mid - (st - 22) * LS / 2}" y2="${mid - (st - 22) * LS / 2}" class="sc-l"/>`;
        if (xs[k].acc) o += `<text x="${x - 16}" y="${y + 4}" class="sc-acc">${w.alter > 0 ? '♯' : w.alter < 0 ? '♭' : '♮'}</text>`;
        const hollow = base >= 8, up = w.step < 22;
        o += `<ellipse cx="${x}" cy="${y}" rx="5" ry="3.6" transform="rotate(-20 ${x} ${y})" class="${hollow ? 'sc-ho' : 'sc-hd'}"/>`;
        if (dot) o += `<circle cx="${x + 9}" cy="${y - (w.step % 2 ? 0 : 3)}" r="1.5" class="sc-hd"/>`;
        if (base < 16) {
          const sx = up ? x + 4.6 : x - 4.6, sy = up ? y - 26 : y + 26;
          o += `<line x1="${sx}" x2="${sx}" y1="${y}" y2="${sy}" class="sc-st"/>`;
          const flags = base === 2 ? 1 : base === 1 ? 2 : 0;
          for (let f = 0; f < flags; f++) {
            const fy = sy + (up ? 1 : -1) * f * 7;
            o += `<path d="M${sx} ${fy} q 7 ${up ? 6 : -6} 5 ${up ? 13 : -13}" class="sc-fl"/>`;
          }
        }
        // Ligadura con la anterior (o, si quedó en la línea de antes, desde el comienzo de esta)
        if (it.tie && last) {
          const fx = last.line === line ? last.x + 6 : x - 20, dy = up ? 7 : -7;
          o += `<path d="M${fx} ${y + dy} Q ${(fx + x - 6) / 2} ${y + dy * 2.2} ${x - 6} ${y + dy}" class="sc-fl"/>`;
        }
        last = { x, line };
        const f = fr[evIdx.get(it.ev)];
        if (!it.tie) o += `<text x="${x}" y="${f ? tabTop + (3 - f.st) * LS + 3.5 : tabTop + 3 * LS + 3.5}" class="sc-fr">${f ? f.f : '?'}</text>`;
      });
      x0 += bw;
    }
  });
  return `${o}</svg>`;
}
function rest(x, mid, base, dot, LS) {
  let o = '';
  if (base === 16) o = `<rect x="${x - 5}" y="${mid - LS}" width="10" height="4" class="sc-hd"/>`;
  else if (base === 8) o = `<rect x="${x - 5}" y="${mid - 4}" width="10" height="4" class="sc-hd"/>`;
  else if (base === 4) o = `<path d="M${x - 2} ${mid - 10} l 5 6 l -4 4 l 5 6 q -6 -2 -4 4" class="sc-fl"/>`;
  else o = `<circle cx="${x - 2}" cy="${mid - 3}" r="2" class="sc-hd"/><path d="M${x - 1} ${mid - 2} q 3 0 5 -3 l -4 11" class="sc-fl"/>${base === 1 ? `<circle cx="${x - 3}" cy="${mid + 2}" r="2" class="sc-hd"/>` : ''}`;
  return o + (dot ? `<circle cx="${x + 8}" cy="${mid - 3}" r="1.5" class="sc-hd"/>` : '');
}

// ---------- MusicXML ----------
const TYPE = { 16: 'whole', 8: 'half', 4: 'quarter', 2: 'eighth', 1: '16th' };
const KIND = (sfx) => (sfx === '' ? 'major' : sfx === 'm' ? 'minor' : sfx === '7' ? 'dominant' : sfx === 'm7' ? 'minor-seventh' : /maj7/.test(sfx) ? 'major-seventh' : /^m/.test(sfx) ? 'minor' : 'major');
/** La pista en MusicXML (partwise, 4/4, divisiones de semicorchea), en el tono en que se toca. */
export function musicXml(t, { off = 0, bpm, beat, title = '' } = {}) {
  const bars = measures(quantize(t.ev, { bpm, beat })), bass = t.kind === 'bass';
  const note = (it) => {
    const dot = it.v === 12 || it.v === 6 || it.v === 3, base = dot ? it.v / 1.5 : it.v;
    let x = '<note>';
    if (!it.ev || !bass) x += '<rest/>';
    else { const w = spell(it.ev[2] + off); x += `<pitch><step>${w.letter}</step>${w.alter ? `<alter>${w.alter}</alter>` : ''}<octave>${w.oct}</octave></pitch>`; }
    x += `<duration>${it.v}</duration>`;
    const tieNext = bass && it.ev && it.next;
    if (bass && it.ev && it.tie) x += '<tie type="stop"/>';
    if (tieNext) x += '<tie type="start"/>';
    x += `<type>${TYPE[base]}</type>${dot ? '<dot/>' : ''}`;
    if (bass && it.ev && (it.tie || tieNext)) x += `<notations>${it.tie ? '<tied type="stop"/>' : ''}${tieNext ? '<tied type="start"/>' : ''}</notations>`;
    return `${x}</note>`;
  };
  const all = bars.flat();
  all.forEach((it, i) => { it.next = all[i + 1]?.tie && all[i + 1].ev === it.ev; });
  const ms = bars.map((bar, i) => {
    let x = `<measure number="${i + 1}">`;
    if (!i) {
      x += `<attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time>`;
      x += bass ? '<clef><sign>F</sign><line>4</line><clef-octave-change>-1</clef-octave-change></clef>' : '<clef><sign>G</sign><line>2</line></clef>';
      x += `</attributes><direction placement="above"><direction-type><metronome><beat-unit>quarter</beat-unit><per-minute>${Math.round(bpm)}</per-minute></metronome></direction-type><sound tempo="${Math.round(bpm)}"/></direction>`;
    }
    for (const it of bar) {
      if (!bass && it.ev && !it.tie) {
        const [l, alter] = SPELL[mod12(it.ev[2] + off)];
        x += `<harmony><root><root-step>${LETTERS[l]}</root-step>${alter ? `<root-alter>${alter}</root-alter>` : ''}</root><kind text="${esc(it.ev[3])}">${KIND(it.ev[3])}</kind></harmony>`;
      }
      x += note(it);
    }
    return `${x}</measure>`;
  }).join('');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 4.0 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd">
<score-partwise version="4.0"><work><work-title>${esc(title ? `${title} · ${t.name}` : t.name)}</work-title></work><part-list><score-part id="P1"><part-name>${esc(t.name)}</part-name><score-instrument id="P1-I1"><instrument-name>${bass ? 'Bajo' : 'Acordes'}</instrument-name></score-instrument><midi-instrument id="P1-I1"><midi-program>${bass ? 34 : 1}</midi-program></midi-instrument></score-part></part-list><part id="P1">${ms}</part></score-partwise>
`;
}

// ---------- MIDI ----------
/** La pista en MIDI (formato 0, 480 por negra), en la rejilla de la partitura. */
export function midiBytes(t, { off = 0, bpm, beat } = {}) {
  const q = quantize(t.ev, { bpm, beat }), PQ = 480, T16 = PQ / 4, evs = [];
  const IV = (sfx) => [0, /^m(?!aj)/.test(sfx) ? 3 : 4, 7, ...(/maj7/.test(sfx) ? [11] : /7/.test(sfx) ? [10] : [])];
  for (const x of q) {
    const on = x.s * T16, offT = (x.s + x.l) * T16 - 1;
    const ns = t.kind === 'bass' ? [x.e[2] + off] : [36 + mod12(x.e[2] + off), ...IV(x.e[3]).map((i) => 57 + mod12(x.e[2] + off + i - 9))];
    for (const n of ns) { evs.push([on, 0x90, n, 90]); evs.push([offT, 0x80, n, 0]); }
  }
  evs.sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  const body = [], vlq = (n) => { const b = [n & 0x7f]; while ((n >>= 7)) b.unshift((n & 0x7f) | 0x80); return b; };
  const us = Math.round(60e6 / bpm);
  body.push(0, 0xff, 0x51, 3, (us >> 16) & 255, (us >> 8) & 255, us & 255);
  body.push(0, 0xc0, t.kind === 'bass' ? 33 : 0);
  let last = 0;
  for (const [tk, st, n, v] of evs) { body.push(...vlq(tk - last), st, n, v); last = tk; }
  body.push(0, 0xff, 0x2f, 0);
  const len = body.length;
  return new Uint8Array([0x4d, 0x54, 0x68, 0x64, 0, 0, 0, 6, 0, 0, 0, 1, (PQ >> 8) & 255, PQ & 255,
    0x4d, 0x54, 0x72, 0x6b, (len >>> 24) & 255, (len >> 16) & 255, (len >> 8) & 255, len & 255, ...body]);
}
