/**
 * Acordes de lo que se oye, sin IA: del croma (cuánto suena cada una de las 12 notas) en el tiempo.
 *
 * El croma llega por casillas de tiempo de la canción (STEP s; se suman las escuchas). En cada
 * casilla se compara con las plantillas de los acordes (mayor, menor, séptima, menor séptima, de
 * las 12 notas) y, para que no salte de un acorde a otro por cualquier cosa, se elige el camino más
 * probable en el tiempo (Viterbi: quedarse en el mismo acorde sale gratis; cambiar cuesta). Lo no
 * escuchado corta los tramos. La tonalidad, con los perfiles de Krumhansl sobre el croma de todo.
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

/**
 * Acordes: { segs: [{ t0, t1, root, suffix }], key: { pc, minor } | null }.
 * sum: croma sumado por casilla (S × 12); w: cuántas veces se ha sumado cada casilla.
 */
export function detectChords(sum, w) {
  const S = w.length;
  // Cada casilla con sus vecinas (medio segundo): menos saltos por una nota de paso
  const raw = Array.from({ length: S }, (_, s) => frameVec(sum, w, s));
  const vecs = raw.map((v, s) => {
    if (!v) return null;
    const out = new Float64Array(12);
    for (let d = -2; d <= 2; d++) { const u = raw[s + d]; if (u) for (let i = 0; i < 12; i++) out[i] += u[i]; }
    const n = Math.hypot(...out);
    for (let i = 0; i < 12; i++) out[i] /= n;
    return out;
  });
  const N = STATES.length;
  const score = (v, j) => { const st = STATES[j]; let c = st.bias; for (let i = 0; i < 12; i++) c += v[i] * st.v[i]; return c; };
  // Viterbi (lo no escuchado no cuenta: todos igual)
  let prev = new Float64Array(N), cur = new Float64Array(N);
  const back = new Int16Array(S * N);
  for (let s = 0; s < S; s++) {
    let best = 0;
    for (let j = 1; j < N; j++) if (prev[j] > prev[best]) best = j;
    const v = vecs[s];
    for (let j = 0; j < N; j++) {
      let from = j, val = prev[j];
      if (prev[best] - SWITCH > val) { from = best; val = prev[best] - SWITCH; }
      cur[j] = val + (v ? BETA * score(v, j) : 0);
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
  // Tramos (cortados donde no se ha escuchado)
  const segs = [];
  for (let s = 0; s < S; s++) {
    if (!vecs[s]) continue;
    const st = STATES[path[s]], last = segs[segs.length - 1];
    if (last && last.end === s && last.root === st.root && last.suffix === st.suffix) last.end = s + 1;
    else segs.push({ start: s, end: s + 1, root: st.root, suffix: st.suffix });
  }
  return {
    segs: segs.filter((g) => g.end - g.start >= 3).map((g) => ({ t0: g.start * STEP, t1: g.end * STEP, root: g.root, suffix: g.suffix })),
    key: keyOf(raw),
  };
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
  detect() { return detectChords(this.sum, this.w); }
}

/** Tiempo como «1:05». */
export const clock = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
