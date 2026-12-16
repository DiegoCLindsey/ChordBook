/**
 * Zonas automáticas: grupos de sonido que suben y bajan a la vez.
 *
 * El motor manda, cada tramo (unos 85 ms), la energía de cada celda gruesa: 3 partes (directo
 * sostenido, ambiente sostenido, golpes) × 9 octavas × 16 columnas (CELLS, en mixer.js). Con lo
 * escuchado de una canción (celdas × tiempo) se hace una factorización no negativa (NMF, divergencia
 * de Kullback-Leibler): cada componente es una huella (qué celdas, cuánto) que se enciende a la vez
 * en el tiempo. Un instrumento sale como una huella aunque sus notas cambien (las celdas son de una
 * octava) y aunque esté repartido (dos guitarras abiertas a los lados, la batería por todas partes).
 * Se busca en cada capa por separado (lo directo, el ambiente, los golpes), y los componentes que
 * suben y bajan casi igual (trozos de lo mismo) se juntan. Cada uno se convierte en una zona de su
 * capa, con los recuadros de las celdas en las que es lo principal, ceñidos a la cuadrícula.
 *
 * Todo puro, sin DOM: lo usan la ventana del mezclador y las pruebas.
 */
import { CELL_P, CELL_B, CELLS, CELL_F, MAXRECTS, normRect } from './mixer.js';

/** Lo mínimo escuchado (tramos) para proponer: unos 20 s. */
export const MIN_TICKS = 240;
const MAX_T = 900; // columnas de tiempo para la factorización (se juntan tramos si hay más)
const PICK_ITERS = 60, PICK_TRIES = 2; // vueltas y puntos de partida para ver cuántos grupos hay
const GAIN = 0.12; // lo que tiene que mejorar el encaje un grupo más para que cuente
const STILL = 0.4; // lo que se mueve menos que esto en el tiempo (desviación / media) es fondo

const rng = (seed) => { let x = seed; return () => (x = (x * 16807) % 2147483647) / 2147483647; };

/**
 * NMF (KL) con actualizaciones multiplicativas: V (R × T, por filas) ≈ W (R × K) · H (K × T).
 * Devuelve { W, H, div } (las columnas de W suman 1; div: lo que se aleja de V, la divergencia).
 * `step(i)` se llama en cada vuelta (para ceder).
 */
export async function nmf(V, R, T, K, iters = 120, step = null, seed = 7) {
  const rand = rng(seed), W = new Float64Array(R * K), H = new Float64Array(K * T), WH = new Float64Array(R * T), Q = new Float64Array(R * T);
  let mean = 0;
  for (let i = 0; i < V.length; i++) mean += V[i];
  mean /= V.length || 1;
  for (let i = 0; i < W.length; i++) W[i] = 0.5 + rand();
  for (let i = 0; i < H.length; i++) H[i] = (0.5 + rand()) * mean;
  const prod = () => {
    WH.fill(0);
    for (let r = 0; r < R; r++) for (let k = 0; k < K; k++) {
      const w = W[r * K + k];
      if (!w) continue;
      for (let t = 0, o = r * T, h = k * T; t < T; t++) WH[o + t] += w * H[h + t];
    }
    for (let i = 0; i < Q.length; i++) Q[i] = V[i] / (WH[i] + 1e-12);
  };
  for (let it = 0; it < iters; it++) {
    prod();
    // H ← H · (Wᵀ Q) / (Wᵀ 1)
    for (let k = 0; k < K; k++) {
      let ws = 0;
      for (let r = 0; r < R; r++) ws += W[r * K + k];
      const num = new Float64Array(T);
      for (let r = 0; r < R; r++) { const w = W[r * K + k]; if (w) for (let t = 0, o = r * T; t < T; t++) num[t] += w * Q[o + t]; }
      for (let t = 0; t < T; t++) H[k * T + t] *= num[t] / (ws + 1e-12);
    }
    prod();
    // W ← W · (Q Hᵀ) / (1 Hᵀ)
    for (let k = 0; k < K; k++) {
      let hs = 0;
      for (let t = 0; t < T; t++) hs += H[k * T + t];
      for (let r = 0; r < R; r++) {
        let num = 0;
        for (let t = 0, o = r * T, h = k * T; t < T; t++) num += Q[o + t] * H[h + t];
        W[r * K + k] *= num / (hs + 1e-12);
      }
    }
    // Columnas de W que suman 1 (la escala pasa a H)
    for (let k = 0; k < K; k++) {
      let s = 0;
      for (let r = 0; r < R; r++) s += W[r * K + k];
      if (s > 0) { for (let r = 0; r < R; r++) W[r * K + k] /= s; for (let t = 0; t < T; t++) H[k * T + t] *= s; }
    }
    if (step) await step(it);
  }
  prod();
  let div = 0;
  for (let i = 0; i < V.length; i++) div += (V[i] > 0 ? V[i] * Math.log(V[i] / (WH[i] + 1e-12)) : 0) - V[i] + WH[i];
  return { W, H, div };
}

/**
 * Recuadros (de cuadrícula) de un conjunto de celdas { b, p } con su peso, como mucho MAXRECTS (los
 * que más pesan). Cada mancha (celdas vecinas) que llena al menos la mitad de lo que ocupa, un solo
 * recuadro; si no (una escalera, una L), por columnas, juntando las vecinas iguales. Los que pesan
 * menos de una quinta parte que el principal (restos sueltos) se quedan fuera.
 */
export function cellRects(cells) {
  const on = new Map(cells.map((c) => [c.b * CELL_P + c.p, c.w]));
  const seen = new Set(), out = [];
  for (const start of on.keys()) {
    if (seen.has(start)) continue;
    // La mancha de esta celda
    const blob = [], todo = [start];
    seen.add(start);
    while (todo.length) {
      const i = todo.pop(), b = Math.floor(i / CELL_P), p = i % CELL_P;
      blob.push(i);
      for (const [db, dp] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const nb = b + db, np = p + dp, j = nb * CELL_P + np;
        if (nb >= 0 && nb < CELL_B && np >= 0 && np < CELL_P && on.has(j) && !seen.has(j)) { seen.add(j); todo.push(j); }
      }
    }
    const bs = blob.map((i) => Math.floor(i / CELL_P)), ps = blob.map((i) => i % CELL_P);
    const b0 = Math.min(...bs), b1 = Math.max(...bs), p0 = Math.min(...ps), p1 = Math.max(...ps);
    const w = blob.reduce((t, i) => t + on.get(i), 0);
    if (blob.length >= 0.5 * (b1 - b0 + 1) * (p1 - p0 + 1)) { out.push({ p0, p1, b0, b1, w }); continue; }
    // Por columnas: tramos seguidos de octavas; las columnas vecinas con el mismo tramo, juntas
    const mine = new Set(blob), runs = [];
    for (let p = p0; p <= p1; p++) {
      for (let b = b0; b <= b1; b++) {
        if (!mine.has(b * CELL_P + p)) continue;
        let e = b, rw = 0;
        while (e + 1 <= b1 && mine.has((e + 1) * CELL_P + p)) e++;
        for (let x = b; x <= e; x++) rw += on.get(x * CELL_P + p);
        const prev = runs.find((o) => o.p1 === p - 1 && o.b0 === b && o.b1 === e);
        if (prev) { prev.p1 = p; prev.w += rw; } else runs.push({ p0: p, p1: p, b0: b, b1: e, w: rw });
        b = e;
      }
    }
    out.push(...runs);
  }
  // Los recuadros que pesan muy poco al lado del principal (restos sueltos), fuera
  out.sort((a, b) => b.w - a.w);
  return out.filter((r) => r.w >= out[0].w * 0.2).slice(0, MAXRECTS)
    .map((r) => normRect([-1 + r.p0 * 2 / CELL_P, -1 + (r.p1 + 1) * 2 / CELL_P, CELL_F[r.b0], CELL_F[r.b1 + 1]]))
    .filter(Boolean);
}

/** Correlación (Pearson) de dos activaciones de H. */
function corr(H, T, i, j) {
  let a = 0, b = 0;
  for (let t = 0; t < T; t++) { a += H[i * T + t]; b += H[j * T + t]; }
  a /= T; b /= T;
  let ab = 0, aa = 0, bb = 0;
  for (let t = 0; t < T; t++) { const x = H[i * T + t] - a, y = H[j * T + t] - b; ab += x * y; aa += x * x; bb += y * y; }
  return aa > 0 && bb > 0 ? ab / Math.sqrt(aa * bb) : 0;
}
/** Componentes que suben y bajan casi igual son trozos de lo mismo: juntos (listas de índices). */
function joinTwins(H, T, K, min = 0.85) {
  const up = Array.from({ length: K }, (_, k) => k);
  const root = (k) => (up[k] === k ? k : (up[k] = root(up[k])));
  for (let i = 0; i < K; i++) for (let j = i + 1; j < K; j++) if (corr(H, T, i, j) >= min) up[root(j)] = root(i);
  const sets = new Map();
  for (let k = 0; k < K; k++) { const r = root(k); if (!sets.has(r)) sets.set(r, []); sets.get(r).push(k); }
  return [...sets.values()];
}

/** Las capas en las que se busca (partes de las celdas del motor) y cuántos grupos como mucho en cada una. */
const SEARCH = [
  { part: 0, layer: 'dir', base: 'Grupo', K: 6 },
  { part: 1, layer: 'amb', base: 'Ambiente', K: 3 },
  { part: 2, layer: 'perc', base: 'Golpes', K: 3 },
];

/**
 * Grupos de lo escuchado: [{ name, layer, rects, share }] (de más a menos peso), o null si hay
 * poco. frames: tramos del motor (cada uno, CELLS energías). Se busca en cada capa por separado
 * (lo directo, el ambiente y los golpes): cada grupo es de una capa y sus recuadros, de lo que
 * suena en ella (la voz en lo directo y su eco en el ambiente salen aparte; la batería, en golpes,
 * y si el bombo y los platos van a su aire, cada uno). K: cuántos buscar en lo directo como mucho.
 */
export async function proposeGroups(frames, { K = 6, iters = 120, step = null, tries = 3 } = {}) {
  const live = frames.filter((f) => f.some((v) => v > 0));
  if (live.length < MIN_TICKS) return null;
  // Tramos juntados (si hay muchos) y en magnitud
  const pool = Math.max(1, Math.ceil(live.length / MAX_T)), T = Math.floor(live.length / pool);
  const full = new Float64Array(CELLS * T);
  for (let t = 0; t < T; t++) for (let j = 0; j < pool; j++) { const f = live[t * pool + j]; for (let c = 0; c < CELLS; c++) full[c * T + t] += f[c]; }
  for (let i = 0; i < full.length; i++) full[i] = Math.sqrt(full[i]);
  const means = Array.from({ length: CELLS }, (_, c) => { let s = 0; for (let t = 0; t < T; t++) s += full[c * T + t]; return s / T; });
  // Todo lo escuchado, en la escala de lo que aporta cada componente (sumado en el tiempo)
  const all = means.reduce((a, b) => a + b, 0) * T;
  if (!(all > 0)) return null;
  const CL = CELL_B * CELL_P;
  const groups = [];
  for (const { part, layer, K: KL } of SEARCH) {
    const k0 = part * CL, lmeans = means.slice(k0, k0 + CL), lsum = lmeans.reduce((a, b) => a + b, 0) * T;
    if (lsum < all * 0.03) continue; // en esta capa, casi nada
    // Solo las celdas con algo; cada una, medio normalizada (que lo flojo también cuente, sin que el ruido mande)
    const top = Math.max(...lmeans);
    const rows = lmeans.flatMap((m, c) => (m > top * 1e-3 ? [k0 + c] : []));
    const R = rows.length, V = new Float64Array(R * T), scale = rows.map((c) => Math.sqrt(means[c]));
    rows.forEach((c, r) => { for (let t = 0; t < T; t++) V[r * T + t] = full[c * T + t] / scale[r]; });
    // Cuántos grupos hay en esta capa: se añade otro mientras encaje bastante mejor (si apenas
    // mejora, el de más sería un trozo de otro o ruido)
    const Kmax = Math.min(layer === 'dir' ? K : KL, R);
    const fit = async (k) => { let d = Infinity; for (let i = 0; i < PICK_TRIES; i++) d = Math.min(d, (await nmf(V, R, T, k, PICK_ITERS, step, 7 + i * 1013)).div); return { div: d }; };
    let Kc = 1, prev = await fit(1);
    for (let k = 2; k <= Kmax; k++) {
      const r = await fit(k);
      if (1 - r.div / prev.div < GAIN) break;
      prev = r; Kc = k;
    }
    // Desde varios puntos de partida: el que mejor encaja (una sola vuelta puede quedarse a medias)
    let best = null;
    for (let i = 0; i < tries; i++) {
      const r = await nmf(V, R, T, Kc, iters, step, 7 + i * 1013);
      if (!best || r.div < best.div) best = r;
    }
    const { W, H } = best;
    // Cuánto aporta cada componente a cada celda de la capa (en la escala de antes)
    const hs = Array.from({ length: Kc }, (_, k) => { let s = 0; for (let t = 0; t < T; t++) s += H[k * T + t]; return s; });
    const contrib = new Float64Array(CL * Kc);
    rows.forEach((c, r) => { for (let k = 0; k < Kc; k++) contrib[(c - k0) * Kc + k] = W[r * Kc + k] * hs[k] * scale[r]; });
    const cellTot = Array.from({ length: CL }, (_, c) => { let s = 0; for (let k = 0; k < Kc; k++) s += contrib[c * Kc + k]; return s; });
    // Los trozos de lo mismo (suben y bajan a la vez), juntos
    for (const set of joinTwins(H, T, Kc)) {
      const mine = (c) => set.reduce((t, k) => t + contrib[c * Kc + k], 0);
      let tot = 0;
      for (let c = 0; c < CL; c++) tot += mine(c);
      if (tot < all * 0.03) continue; // casi nada
      // Cuánto se mueve en el tiempo (lo que no se mueve es el fondo: ruido, no un instrumento)
      let m1 = 0, m2 = 0;
      for (let t = 0; t < T; t++) { let h = 0; for (const k of set) h += H[k * T + t]; m1 += h; m2 += h * h; }
      m1 /= T;
      if (Math.sqrt(Math.max(0, m2 / T - m1 * m1)) / (m1 || 1) < STILL) continue;
      // Celdas en las que es lo principal (y pesa algo dentro de su huella)
      const cand = [];
      for (let c = 0; c < CL; c++) if (cellTot[c] > 0) cand.push({ b: Math.floor(c / CELL_P), p: c % CELL_P, w: mine(c), share: mine(c) / cellTot[c] });
      const big = Math.max(...cand.map((c) => c.w));
      const rects = cellRects(cand.filter((c) => c.share >= 0.4 && c.w >= big * 0.08));
      if (rects.length) groups.push({ layer, rects, share: tot / all });
    }
  }
  // Iguales (mismas celdas y capa): una
  const seen = new Set();
  const out = groups.sort((a, b) => b.share - a.share).filter((g) => { const key = g.layer + JSON.stringify(g.rects); return !seen.has(key) && seen.add(key); });
  const count = {};
  return out.map((g) => {
    const base = SEARCH.find((x) => x.layer === g.layer).base;
    count[base] = (count[base] || 0) + 1;
    return { name: `${base} ${count[base]}`, ...g };
  });
}
/** ¿Es el nombre de una zona propuesta (sin cambiar)? */
export const isGroupName = (name) => /^(Grupo|Golpes|Ambiente) \d+$/.test(name);
