/**
 * Acordes de lo que se oye, sin IA: del croma (cuánto suena cada una de las 12 notas) en el tiempo.
 *
 * El croma llega por casillas de tiempo de la canción (STEP s; se suman las escuchas). En cada
 * casilla se compara con las plantillas de los acordes (mayor, menor, séptima, menor séptima, de
 * las 12 notas) y, para que no salte de un acorde a otro por cualquier cosa, se elige el camino más
 * probable en el tiempo (Viterbi: quedarse en el mismo acorde sale gratis; cambiar cuesta). Lo no
 * escuchado corta los tramos. La tonalidad, con los perfiles de Krumhansl sobre el croma de todo.
 *
 * Con el pulso de la canción (Pulse: los golpes de lo que suena, su periodo por autocorrelación y
 * los tiempos uno a uno por programación dinámica), los acordes pueden ir por intervalos de N
 * tiempos: un acorde por intervalo como mucho, el que mejor encaja con todo lo que suena en él.
 *
 * Todo puro, sin DOM: lo usan la ventana del mezclador y las pruebas.
 */
export const STEP = 0.1; // segundos por casilla
/** Tipos de acorde: sufijo (como en las hojas) y notas desde la raíz (con su peso). */
export const TYPES = [
  ['', [[0, 1], [4, 1], [7, 1]]],
  ['m', [[0, 1], [3, 1], [7, 1]]],
  ['7', [[0, 1], [4, 1], [7, 1], [10, 0.8]]],
  ['m7', [[0, 1], [3, 1], [7, 1], [10, 0.8]]],
];
const BIAS = { '': 0, m: 0, 7: -0.04, m7: -0.04 }; // sin más pruebas, mejor la tríada
const BETA = 14; // lo que pesa lo que suena frente a lo que cuesta cambiar
const SWITCH = 3.2; // lo que cuesta cambiar de acorde (en las mismas unidades)
const SWITCH_GRID = 0.8; // y por intervalos (cada uno ya junta mucho)

const STATES = TYPES.flatMap(([suffix, notes]) => Array.from({ length: 12 }, (_, root) => {
  const v = new Float64Array(12);
  for (const [i, w] of notes) v[(root + i) % 12] = w;
  const n = Math.hypot(...v);
  for (let i = 0; i < 12; i++) v[i] /= n;
  return { root, suffix, v, bias: BIAS[suffix] };
}));

/** Croma de una casilla, comprimido y de largo 1 (o null si no hay nada). */
function frameVec(sum, w, s) {
  if (!(w[s] > 0)) return null;
  const v = new Float64Array(12);
  let n = 0;
  for (let i = 0; i < 12; i++) { v[i] = Math.sqrt(Math.max(0, sum[s * 12 + i] / w[s])); n += v[i] * v[i]; }
  n = Math.sqrt(n);
  if (!(n > 0)) return null;
  for (let i = 0; i < 12; i++) v[i] /= n;
  return v;
}

const N_ST = STATES.length;
const stScore = (v, j) => { const st = STATES[j]; let c = st.bias; for (let i = 0; i < 12; i++) c += v[i] * st.v[i]; return c; };
/** El camino de acordes más probable (índices de STATES) por una serie de cromas (null: sin oír). */
function viterbi(vecs, sw, beta = BETA) {
  const S = vecs.length, N = N_ST;
  let prev = new Float64Array(N), cur = new Float64Array(N);
  const back = new Int16Array(S * N);
  for (let s = 0; s < S; s++) {
    let best = 0;
    for (let j = 1; j < N; j++) if (prev[j] > prev[best]) best = j;
    const v = vecs[s];
    for (let j = 0; j < N; j++) {
      let from = j, val = prev[j];
      if (prev[best] - sw > val) { from = best; val = prev[best] - sw; }
      cur[j] = val + (v ? beta * stScore(v, j) : 0);
      back[s * N + j] = from;
    }
    // Que no crezca sin fin
    let top = -Infinity;
    for (let j = 0; j < N; j++) if (cur[j] > top) top = cur[j];
    for (let j = 0; j < N; j++) cur[j] -= top;
    [prev, cur] = [cur, prev];
  }
  const path = new Int16Array(S);
  let j = 0;
  for (let k = 1; k < N; k++) if (prev[k] > prev[j]) j = k;
  for (let s = S - 1; s >= 0; s--) { path[s] = j; j = back[s * N + j]; }
  return path;
}
const unit = (v) => { const n = Math.hypot(...v); if (!(n > 0)) return null; for (let i = 0; i < 12; i++) v[i] /= n; return v; };

/**
 * Acordes: { segs: [{ t0, t1, root, suffix }], key: { pc, minor } | null }.
 * sum: croma sumado por casilla (S × 12); w: cuántas veces se ha sumado cada casilla.
 * grid: { beats: [s…] (los tiempos de la canción), every: tiempos por intervalo }: como mucho un
 * acorde por intervalo (sin grid, libre: puede cambiar en cualquier casilla).
 */
export function detectChords(sum, w, grid = null) {
  const S = w.length;
  // Cada casilla con sus vecinas (medio segundo): menos saltos por una nota de paso
  const raw = Array.from({ length: S }, (_, s) => frameVec(sum, w, s));
  const vecs = raw.map((v, s) => {
    if (!v) return null;
    const out = new Float64Array(12);
    for (let d = -2; d <= 2; d++) { const u = raw[s + d]; if (u) for (let i = 0; i < 12; i++) out[i] += u[i]; }
    return unit(out);
  });
  const path = viterbi(vecs, SWITCH);
  // Tramos (cortados donde no se ha escuchado)
  const segs = [];
  for (let s = 0; s < S; s++) {
    if (!vecs[s]) continue;
    const st = STATES[path[s]], last = segs[segs.length - 1];
    if (last && last.end === s && last.root === st.root && last.suffix === st.suffix) last.end = s + 1;
    else segs.push({ start: s, end: s + 1, root: st.root, suffix: st.suffix });
  }
  // Sin los tramos muy cortos; dos iguales que quedan a menos de medio segundo, uno solo
  const free = [];
  for (const g of segs.filter((x) => x.end - x.start >= 3)) {
    const last = free.at(-1);
    if (last && g.start * STEP - last.t1 < 0.5 + 1e-9 && last.root === g.root && last.suffix === g.suffix) last.t1 = g.end * STEP;
    else free.push({ t0: g.start * STEP, t1: g.end * STEP, root: g.root, suffix: g.suffix });
  }
  const key = keyOf(raw);
  if (!grid || !(grid.every >= 1) || !grid.beats || grid.beats.length < grid.every + 2) return { segs: free, key };
  return { segs: gridChords(raw, grid), key };
}

/**
 * Con el pulso: los intervalos de every tiempos y un acorde en cada uno. Dónde empiezan (qué tiempo
 * es el primero): donde cada intervalo encaja mejor con un solo acorde (no parte acordes por medio).
 */
function gridChords(raw, { beats, every }) {
  const S = raw.length;
  const slotsAt = (o) => {
    const bounds = [];
    for (let k = o; k < beats.length; k += every) bounds.push(beats[k]);
    if (bounds.length > 1 && bounds[0] > 0) {
      // Antes del primer borde, intervalos del mismo largo hacia atrás
      const L = bounds[1] - bounds[0];
      for (let t = bounds[0] - L; t > -L; t -= L) bounds.unshift(Math.max(0, t));
    }
    const slots = [];
    for (let k = 0; k + 1 < bounds.length; k++) {
      const a = bounds[k], b = bounds[k + 1], s0 = Math.max(0, Math.round(a / STEP)), s1 = Math.min(S, Math.round(b / STEP));
      if (s1 <= s0) continue;
      const v = new Float64Array(12);
      let heard = 0;
      for (let s = s0; s < s1; s++) if (raw[s]) { heard++; for (let i = 0; i < 12; i++) v[i] += raw[s][i]; }
      slots.push({ t0: a, t1: b, sum: v, ok: heard >= Math.max(1, 0.4 * (s1 - s0)) });
    }
    return slots;
  };
  let slots = null, best = -Infinity;
  for (let o = 0; o < every; o++) {
    const sl = slotsAt(o);
    let fit = 0;
    for (const x of sl) { let m = 0; for (let j = 0; j < N_ST; j++) { let c = 0; for (let i = 0; i < 12; i++) c += x.sum[i] * STATES[j].v[i]; if (c > m) m = c; } fit += m; }
    if (fit > best) { best = fit; slots = sl; }
  }
  for (const x of slots) x.v = x.ok ? unit(Float64Array.from(x.sum)) : null;
  const path = viterbi(slots.map((x) => x.v), SWITCH_GRID);
  const out = [];
  slots.forEach((x, k) => {
    if (!x.v) return;
    // El mismo acorde que el anterior, seguido o con un intervalo a medio oír entre los dos: uno solo
    const st = STATES[path[k]], last = out.at(-1);
    if (last && x.t0 - last.t1 < 1.5 * (x.t1 - x.t0) + 1e-6 && last.root === st.root && last.suffix === st.suffix) last.t1 = x.t1;
    else out.push({ t0: x.t0, t1: x.t1, root: st.root, suffix: st.suffix });
  });
  return out.map((g) => ({ ...g, t0: Math.round(g.t0 * 100) / 100, t1: Math.round(g.t1 * 100) / 100 }));
}

// Perfiles de Krumhansl-Kessler (mayor y menor, desde la tónica)
const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const corr = (a, b) => {
  const ma = a.reduce((x, y) => x + y, 0) / 12, mb = b.reduce((x, y) => x + y, 0) / 12;
  let n = 0, da = 0, db = 0;
  for (let i = 0; i < 12; i++) { n += (a[i] - ma) * (b[i] - mb); da += (a[i] - ma) ** 2; db += (b[i] - mb) ** 2; }
  return da && db ? n / Math.sqrt(da * db) : 0;
};
/** Tonalidad del croma de todo: { pc, minor } o null. */
export function keyOf(vecs) {
  const tot = new Array(12).fill(0);
  let any = false;
  for (const v of vecs) if (v) { any = true; for (let i = 0; i < 12; i++) tot[i] += v[i]; }
  if (!any) return null;
  let best = null;
  for (let pc = 0; pc < 12; pc++) {
    for (const [minor, prof] of [[false, MAJOR], [true, MINOR]]) {
      const c = corr(tot, Array.from({ length: 12 }, (_, i) => prof[(i - pc + 12) % 12]));
      if (!best || c > best.c) best = { pc, minor, c };
    }
  }
  return { pc: best.pc, minor: best.minor };
}

/**
 * Croma por casillas de tiempo de la canción, que se va sumando (varias escuchas, en orden o no).
 * add(t, chroma): en el segundo t de la canción. secs(): segundos con algo.
 */
export class Chromagram {
  constructor() { this.sum = new Float64Array(0); this.w = new Float64Array(0); }
  add(t, chroma) {
    const s = Math.round(t / STEP);
    if (s < 0 || s > 36000) return; // fuera de la canción (o más de una hora)
    if (s >= this.w.length) {
      const n = Math.max(s + 1, this.w.length * 2, 600), sum = new Float64Array(n * 12), w = new Float64Array(n);
      sum.set(this.sum); w.set(this.w);
      this.sum = sum; this.w = w;
    }
    let e = 0;
    for (let i = 0; i < 12; i++) e += chroma[i];
    if (!(e > 0)) return;
    // Cada tramo, normalizado: una escucha más fuerte no pesa más que otra
    for (let i = 0; i < 12; i++) this.sum[s * 12 + i] += chroma[i] / e;
    this.w[s] += 1;
  }
  secs() { let n = 0; for (const x of this.w) if (x > 0) n++; return n * STEP; }
  detect(grid = null) { return detectChords(this.sum, this.w, grid); }
}

/** Tiempo como «1:05». */
export const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;

// ---------- Pulso ----------
export const PSTEP = 0.02; // segundos por casilla de los golpes
const BPM0 = 60, BPM1 = 180;
/**
 * Los golpes de una canción por casillas de PSTEP (las escuchas se suman), y de ahí su pulso.
 * add(t, v): golpe de fuerza v en el segundo t. beats(): { bpm, beats: [s…] } o null (poco oído).
 */
export class Pulse {
  constructor() { this.sum = new Float32Array(0); this.n = new Float32Array(0); }
  add(t, v) {
    const s = Math.round(t / PSTEP);
    if (s < 0 || s > 180000 || !(v >= 0)) return;
    if (s >= this.n.length) {
      const len = Math.max(s + 1, this.n.length * 2, 3000), sum = new Float32Array(len), n = new Float32Array(len);
      sum.set(this.sum); n.set(this.n); this.sum = sum; this.n = n;
    }
    this.sum[s] += v; this.n[s]++;
  }
  secs() { let c = 0; for (const x of this.n) if (x) c++; return c * PSTEP; }
  beats() { return beatTrack(this.sum, this.n); }
}

/**
 * El pulso de unos golpes: el periodo, el que mejor se repite (autocorrelación sumando sus múltiplos,
 * con preferencia por los tempos normales), y los tiempos uno a uno siguiendo los golpes sin
 * apartarse mucho de ese periodo (programación dinámica). { bpm, beats } o null.
 */
export function beatTrack(sum, n, minSecs = 8) {
  let S = n.length;
  while (S > 0 && !n[S - 1]) S--;
  let heard = 0;
  const raw = new Float32Array(S);
  for (let s = 0; s < S; s++) if (n[s]) { raw[s] = sum[s] / n[s]; heard++; }
  if (heard * PSTEP < minSecs) return null;
  // Lo que sobresale de lo de alrededor (±0,3 s), y en unidades de su desviación
  const R = Math.round(0.3 / PSTEP), env = new Float32Array(S);
  {
    let acc = 0, cnt = 0;
    for (let s = 0; s < Math.min(S, R); s++) if (n[s]) { acc += raw[s]; cnt++; }
    for (let s = 0; s < S; s++) {
      const add = s + R, rem = s - R - 1;
      if (add < S && n[add]) { acc += raw[add]; cnt++; }
      if (rem >= 0 && n[rem]) { acc -= raw[rem]; cnt--; }
      if (n[s] && cnt) env[s] = Math.max(0, raw[s] - acc / cnt);
    }
    let m2 = 0;
    for (let s = 0; s < S; s++) m2 += env[s] * env[s];
    const sd = Math.sqrt(m2 / heard) || 1;
    for (let s = 0; s < S; s++) env[s] /= sd;
  }
  // Autocorrelación (por pares oídos) hasta 8 periodos del más lento
  const L0 = 60 / BPM1 / PSTEP, L1 = 60 / BPM0 / PSTEP, LM = Math.ceil(8 * L1) + 2;
  const acf = new Float64Array(LM + 1);
  for (let l = 1; l <= LM; l++) {
    let a = 0, c = 0;
    for (let s = 0; s + l < S; s++) if (n[s] && n[s + l]) { a += env[s] * env[s + l]; c++; }
    acf[l] = c > 20 ? a / c : 0;
  }
  const at = (x) => { const i = Math.floor(x), u = x - i; return i + 1 <= LM ? acf[i] * (1 - u) + acf[i + 1] * u : 0; };
  const comb = (tau, K) => { let c = 0; for (let k = 1; k <= K; k++) c += at(k * tau); return c / K; };
  const prior = (tau) => Math.exp(-0.5 * (Math.log2(60 / (tau * PSTEP) / 110) / 0.9) ** 2);
  let tau = L0, best = -Infinity;
  for (let t = L0; t <= L1; t += 0.1) { const c = comb(t, 4) * prior(t); if (c > best) { best = c; tau = t; } }
  // Afinado con más múltiplos (una canción entera da para mucha precisión)
  let fine = tau, bf = -Infinity;
  for (let t = tau * 0.97; t <= tau * 1.03; t += 0.005) { const c = comb(t, 8); if (c > bf) { bf = c; fine = t; } }
  tau = fine;
  // Los tiempos: cada uno, un golpe (si lo hay) a cerca de un periodo del anterior
  const sc = new Float32Array(S), back = new Int32Array(S).fill(-1), lo = Math.round(tau / 2), hi = Math.round(tau * 2), A = 6;
  const pen = Float32Array.from({ length: hi + 1 }, (_, d) => (d ? A * Math.log(d / tau) ** 2 : 0));
  for (let s = 0; s < S; s++) {
    let bv = 0, bp = -1;
    for (let p = Math.max(0, s - hi); p <= s - lo; p++) {
      const v = sc[p] - pen[s - p];
      if (bp < 0 || v > bv) { bv = v; bp = p; }
    }
    sc[s] = env[s] + (bp >= 0 ? bv : 0);
    back[s] = bp;
  }
  let end = Math.max(0, S - Math.round(tau));
  for (let s = end; s < S; s++) if (sc[s] > sc[end]) end = s;
  const beats = [];
  for (let s = end; s >= 0; s = back[s]) beats.push(s * PSTEP);
  beats.reverse();
  return { bpm: Math.round(600 / (tau * PSTEP)) / 10, beats };
}

// ---------- Texto (lo que se ve y se corrige) ----------
const EN = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const LA = ['Do', 'Do#', 'Re', 'Mib', 'Mi', 'Fa', 'Fa#', 'Sol', 'Lab', 'La', 'Sib', 'Si'];
const BASE = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11, do: 0, re: 2, mi: 4, fa: 5, sol: 7, la: 9, si: 11 };
const mod12 = (n) => ((n % 12) + 12) % 12;
const r2 = (x) => Math.round(x * 100) / 100;
/** Nombre de una clase de nota. */
export const pcText = (pc, latin = false) => (latin ? LA : EN)[mod12(pc)];
const clockText = (t) => `${Math.floor(t / 60)}:${(t % 60).toFixed(1).padStart(4, '0')}`;
/**
 * Acordes ([t, d, raíz, sufijo, bajo?], en el tono original) en texto, en el tono en que se toca (off):
 * una línea por acorde, «minuto  acorde  duración» («0:01.5  Am  2»).
 */
export function chordsText(ev, { latin = false, off = 0 } = {}) {
  return ev.map((e) => `${clockText(e[0]).padEnd(7)} ${`${pcText(e[2] + off, latin)}${e[3]}${Number.isInteger(e[4]) ? `/${pcText(e[4] + off, latin)}` : ''}`.padEnd(6)} ${e[1]}`).join('\n');
}
/** Lee ese texto: { ev, errors: [número de línea…] } (en el tono original). Vacías y # no cuentan. */
export function parseChords(text, { off = 0 } = {}) {
  const ev = [], errors = [];
  String(text || '').split('\n').forEach((line, i) => {
    const l = line.trim();
    if (!l || l.startsWith('#')) return;
    const m = /^(?:(\d+):)?(\d+(?:[.,]\d+)?)\s+(\S+)\s+(\d+(?:[.,]\d+)?)$/.exec(l);
    const t = m ? Number(m[1] || 0) * 60 + Number(m[2].replace(',', '.')) : NaN, d = m ? Number(m[4].replace(',', '.')) : NaN;
    const r = m && /^(do|re|mi|fa|sol|la|si|[a-g])([#b♯♭]?)(.*?)(?:\/(do|re|mi|fa|sol|la|si|[a-g])([#b♯♭]?))?$/i.exec(m[3]);
    if (!m || !(d > 0) || !r || r[3].length > 10) { errors.push(i + 1); return; }
    const pcOf = (n, a) => BASE[n.toLowerCase()] + (a === '#' || a === '♯' ? 1 : a === 'b' || a === '♭' ? -1 : 0);
    const e = [r2(t), r2(d), mod12(pcOf(r[1], r[2]) - off), r[3]];
    if (r[4]) e.push(mod12(pcOf(r[4], r[5]) - off)); // el bajo («C/E»)
    ev.push(e);
  });
  return { ev: ev.sort((a, b) => a[0] - b[0]), errors };
}

// ---------- Oírlos ----------
const IV = (suffix) => {
  const sfx = String(suffix || ''), minor = /^m(?!aj)/.test(sfx);
  const iv = [0, minor ? 3 : 4, 7];
  if (/maj7|7M|Δ/.test(sfx)) iv.push(11); else if (/7/.test(sfx)) iv.push(10);
  return iv;
};
/**
 * Las notas (MIDI) con que suena un acorde en un instrumento: en guitarra, como en el mástil
 * (el bajo entre Mi2 y Re#3, quinta, octava y el resto encima; hasta 6 cuerdas); en piano, el bajo
 * en la mano izquierda y el acorde cerrado en la derecha, alrededor del Do central.
 */
export function voicing(root, suffix, voice = 'piano') {
  const iv = IV(suffix), r = mod12(root);
  if (voice === 'guitar') {
    const b = 40 + mod12(r - 4), up = iv.slice(1).filter((x) => x !== 7);
    return [b, b + 7, b + 12, ...up.map((x) => b + 12 + x), b + 19].slice(0, 6).sort((a, c) => a - c);
  }
  const lo = 36 + mod12(r), hi = iv.map((x) => 57 + mod12(r + x - 9)).sort((a, c) => a - c);
  return [lo, lo + 12, ...hi];
}
/**
 * Las notas de un acorde (o de una nota del bajo) e = [t, d, raíz, sufijo, bajo?, midi?] en out,
 * desde at (del AudioContext) durante d segundos, en el tono off. Con `bass`, solo la nota del bajo
 * (en su octava, e[5], si se sabe); voice: con qué suena ('guitar' rasgueada, 'piano' o, si no, un
 * órgano suave con su bajo).
 */
export function chordNotes(ctx, out, e, at, d, { off = 0, bass = false, voice = null } = {}) {
  const hz = (m) => 440 * 2 ** ((m - 69) / 12);
  // fall: hasta dónde baja tras el ataque (y en cuánto); bright: un filtro que se va cerrando (cuerda)
  const note = (m, a, dd, type, g, { fall = 0.5, decay = 0.4, bright = 0 } = {}) => {
    const o = ctx.createOscillator(), env = ctx.createGain();
    o.type = type; o.frequency.value = hz(m);
    env.gain.setValueAtTime(0, a); env.gain.linearRampToValueAtTime(g, a + 0.012);
    env.gain.exponentialRampToValueAtTime(g * fall, a + Math.max(0.02, Math.min(dd, decay)));
    env.gain.setValueAtTime(g * fall, a + Math.max(0.02, dd - 0.06));
    env.gain.linearRampToValueAtTime(0, a + dd);
    let src = o;
    if (bright && ctx.createBiquadFilter) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass'; f.Q.value = 0.7;
      f.frequency.setValueAtTime(bright, a); f.frequency.exponentialRampToValueAtTime(Math.max(300, bright / 5), a + Math.max(0.05, Math.min(dd, 1.2)));
      src = o.connect(f);
    }
    src.connect(env).connect(out); o.start(a); o.stop(a + dd + 0.05);
  };
  const root = mod12(e[2] + off);
  if (bass) {
    // Solo el bajo: la nota (en su octava, si se sabe) y su octava de arriba, para oírla en altavoces pequeños
    const m = Number.isFinite(e[5]) ? e[5] + off : 28 + mod12(root - 4);
    note(m, at, d, 'triangle', 0.7);
    note(m + 12, at, d, 'sine', 0.3);
  } else if (voice === 'guitar' || voice === 'piano') {
    // Rasgueado (de grave a agudo) o a la vez, y cada nota se apaga como en el instrumento
    const ms = voicing(root, e[3], voice), gtr = voice === 'guitar';
    ms.forEach((m, k) => {
      const a = at + (gtr ? k * 0.022 : 0), dd = Math.max(0.05, d - (a - at));
      if (gtr) note(m, a, dd, 'sawtooth', 0.16, { fall: 0.12, decay: 1.6, bright: 3200 });
      else { note(m, a, dd, 'triangle', 0.24, { fall: 0.18, decay: 1.4 }); note(m + 12, a, dd, 'sine', 0.06, { fall: 0.1, decay: 0.8 }); }
    });
  } else {
    for (const x of IV(e[3])) note(57 + mod12(root + x - 9), at, d, 'triangle', 0.25);
    note(36 + root, at, d, 'sine', 0.5);
  }
}
/**
 * Toca unos acordes sintetizados en un AudioContext (en el tono off), desde el primero o desde el
 * segundo `from` de la canción (el que suena entonces, por lo que le queda). bass y voice:
 * como en chordNotes.
 * Devuelve { stop, dur }; onAt(i) avisa del que empieza a sonar (y -1 al acabar).
 */
export function synthChords(ctx, ev, { off = 0, onAt = null, gain = 0.16, from = null, bass = false, voice = null } = {}) {
  const out = ctx.createGain(), timers = [];
  out.gain.value = gain; out.connect(ctx.destination);
  const t0 = Number.isFinite(from) ? from : ev[0]?.[0] || 0, start = ctx.currentTime + 0.1;
  let end = 0;
  ev.forEach((e, i) => {
    if (e[0] + e[1] <= t0 + 0.05) return; // ya pasó
    const at = start + Math.max(0, e[0] - t0), d = e[1] - Math.max(0, t0 - e[0]);
    chordNotes(ctx, out, e, at, d, { off, bass, voice });
    if (onAt) timers.push(setTimeout(() => onAt(i), (at - ctx.currentTime) * 1000));
    end = Math.max(end, at - start + d);
  });
  if (onAt) timers.push(setTimeout(() => onAt(-1), (start - ctx.currentTime + end) * 1000 + 50));
  return { dur: end, stop: () => { timers.forEach(clearTimeout); out.disconnect(); } };
}

/**
 * Varias pistas sintetizadas a la vez, siguiendo a un reproductor: sync(t) con el segundo de la
 * canción (o null, parado) cada poco; va programando lo que toca en el próximo segundo y medio y,
 * si la canción salta (o el reloj se va más de 0,3 s), corta y vuelve a empezar desde ahí.
 * tracks: [{ ev, voice, bass, gain }].
 */
export class ChordSynth {
  constructor(ctx, dest = ctx.destination) {
    this.ctx = ctx; this.dest = dest; this.tracks = []; this.off = 0; this.bus = null; this.ahead = 1.5;
  }
  set(tracks, off = 0) {
    this.tracks = tracks.filter((x) => x.ev?.length).map((x) => ({ ...x, k: 0, out: null }));
    this.off = off;
    this.reset();
  }
  reset() {
    const b = this.bus;
    this.bus = null;
    if (!b) return;
    try { b.gain.setTargetAtTime(0, this.ctx.currentTime, 0.015); } catch { /* da igual */ }
    setTimeout(() => b.disconnect(), 120);
  }
  get playing() { return !!this.bus; }
  sync(t) {
    if (!Number.isFinite(t) || !this.tracks.length) return this.reset();
    const ctx = this.ctx, now = ctx.currentTime;
    if (this.bus && Math.abs(this.base + (now - this.ctx0) - t) > 0.3) this.reset();
    if (!this.bus) {
      this.bus = ctx.createGain(); this.bus.gain.value = 1; this.bus.connect(this.dest);
      this.base = t; this.ctx0 = now + 0.03;
      for (const x of this.tracks) {
        x.out = ctx.createGain(); x.out.gain.value = x.gain ?? 0.16; x.out.connect(this.bus);
        x.k = x.ev.findIndex((e) => e[0] + e[1] > t + 0.05);
        if (x.k < 0) x.k = x.ev.length;
      }
    }
    const until = this.base + (now - this.ctx0) + this.ahead;
    for (const x of this.tracks) {
      while (x.k < x.ev.length && x.ev[x.k][0] < until) {
        const e = x.ev[x.k++], s0 = Math.max(e[0], this.base), d = e[0] + e[1] - s0;
        if (d > 0.05) chordNotes(ctx, x.out, e, this.ctx0 + (s0 - this.base), d, { off: this.off, bass: x.bass, voice: x.voice });
      }
    }
  }
}
