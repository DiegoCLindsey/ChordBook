/**
 * La línea de bajo, nota a nota, de la pista de bajo separada: la frecuencia de cada tramo con YIN
 * (de Cheveigné y Kawahara, 2002), en notas con su afinación (la de la canción) y troceadas por
 * donde se vuelve a pulsar (el volumen sube de golpe), para las notas repetidas.
 */
import { resample } from './stems.js';

export const BASS_SR = 4000; // el bajo no pasa de unos 400 Hz: sobra
const HOP = 40; // 10 ms
const WIN = 200; // 50 ms
const F_LO = 35, F_HI = 420; // del Do#1 al Sol#4 (con armónicos de sobra)
const T_MIN = Math.floor(BASS_SR / F_HI), T_MAX = Math.ceil(BASS_SR / F_LO);
export const BASS_FRAME = HOP / BASS_SR;

/**
 * Cada tramo: { f (Hz, 0 si no suena a nota), ap (lo aperiódico, 0–1), db (volumen) }.
 * `y` ya a BASS_SR. Va por trozos (onProgress(hecho, total) y cede el hilo entre trozo y trozo).
 */
export async function bassFrames(y, { onProgress } = {}) {
  const n = Math.max(0, Math.floor((y.length - WIN - T_MAX) / HOP) + 1);
  const f = new Float32Array(n), ap = new Float32Array(n), db = new Float32Array(n);
  const d = new Float64Array(T_MAX + 1);
  for (let i = 0; i < n; i++) {
    const o = i * HOP;
    let e = 0;
    for (let j = 0; j < WIN; j++) e += y[o + j] * y[o + j];
    db[i] = 10 * Math.log10(e / WIN + 1e-12);
    // Diferencia y su versión normalizada (CMND)
    let sum = 0, best = -1;
    d[0] = 1;
    for (let tau = 1; tau <= T_MAX; tau++) {
      let s = 0;
      for (let j = 0; j < WIN; j++) { const v = y[o + j] - y[o + j + tau]; s += v * v; }
      sum += s;
      d[tau] = sum > 0 ? (s * tau) / sum : 1;
    }
    // El primer valle por debajo del umbral (el periodo más corto: no la octava de abajo)
    for (let tau = T_MIN; tau <= T_MAX; tau++) {
      if (d[tau] < 0.15) {
        while (tau + 1 <= T_MAX && d[tau + 1] < d[tau]) tau++;
        best = tau;
        break;
      }
    }
    if (best < 0) { best = T_MIN; for (let tau = T_MIN; tau <= T_MAX; tau++) if (d[tau] < d[best]) best = tau; }
    ap[i] = d[best];
    // Parábola por los tres puntos, para afinar
    let t = best;
    if (best > 1 && best < T_MAX) {
      const a = d[best - 1], b = d[best], c = d[best + 1], den = a - 2 * b + c;
      if (den > 0) t = best + (0.5 * (a - c)) / den;
    }
    f[i] = BASS_SR / t;
    if (i % 2000 === 1999) { onProgress?.(i, n); await new Promise((r) => setTimeout(r, 0)); }
  }
  onProgress?.(n, n);
  return { f, ap, db, n };
}

const midiOf = (hz) => 69 + 12 * Math.log2(hz / 440);

/**
 * De los tramos a notas: [{ t, d, midi }] (t y d en segundos), y la afinación (en semitonos, la que
 * se ha quitado). Suena a nota si es periódico y no está muy por debajo de lo más fuerte.
 */
export function bassNotes({ f, ap, db, n }, { minDur = 0.07, reattack = 5 } = {}) {
  let peak = -Infinity;
  for (let i = 0; i < n; i++) if (db[i] > peak) peak = db[i];
  const floor = Math.max(-55, peak - 35);
  const voiced = (i) => ap[i] < 0.3 && db[i] > floor && f[i] >= F_LO && f[i] <= F_HI;
  // La afinación: la mediana de lo que se desvía cada tramo bien claro
  const dev = [];
  for (let i = 0; i < n; i++) if (voiced(i) && ap[i] < 0.12) { const m = midiOf(f[i]); dev.push(m - Math.round(m)); }
  dev.sort((a, b) => a - b);
  const tuning = dev.length ? dev[dev.length >> 1] : 0;
  const raw = new Int16Array(n).fill(-1);
  for (let i = 0; i < n; i++) if (voiced(i)) raw[i] = Math.round(midiOf(f[i]) - tuning);
  // Mediana de 5 (quita saltos sueltos, de octava incluidos)
  const note = new Int16Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (raw[i] < 0) continue;
    const w = [];
    for (let k = i - 2; k <= i + 2; k++) if (k >= 0 && k < n && raw[k] >= 0) w.push(raw[k]);
    w.sort((a, b) => a - b);
    note[i] = w[w.length >> 1];
  }
  // Tramos seguidos con la misma nota; se parten donde se vuelve a pulsar
  const out = [];
  let s = -1;
  const close = (e) => {
    if (s < 0) return;
    const t = s * BASS_FRAME, d = (e - s) * BASS_FRAME;
    if (d >= minDur - 1e-9) out.push({ t: +(t + WIN / 2 / BASS_SR).toFixed(2), d: +d.toFixed(2), midi: note[s] });
    s = -1;
  };
  let lastSplit = -Infinity;
  for (let i = 0; i < n; i++) {
    if (note[i] < 0) { close(i); continue; }
    if (s < 0) { s = i; lastSplit = i; continue; }
    const attack = i >= 3 && db[i] - Math.min(db[i - 1], db[i - 2], db[i - 3]) >= reattack && i - lastSplit >= 6;
    if (note[i] !== note[s] || attack) { close(i); s = i; lastSplit = i; }
  }
  close(n);
  return { notes: out, tuning };
}

/** Todo junto: del audio (mono, a sr) a { notes, tuning }. */
export async function bassLine(x, sr, opts = {}) {
  const [y] = sr === BASS_SR ? [x] : resample([x], sr, BASS_SR);
  return bassNotes(await bassFrames(y, opts), opts);
}

/** Nombre con octava (científica: La1 = 55 Hz). */
export const octaveOf = (midi) => Math.floor(midi / 12) - 1;

/**
 * Ajusta cada cambio de acorde ([t, d, raíz, sufijo, bajo?]) al ataque de una nota del bajo
 * ([t, …, nota]): la más cercana a menos de `win` s que sea su bajo (o su raíz) o, si no hay, la
 * más cercana a menos de `near` s. Sin pisar el anterior ni el siguiente; las duraciones, hasta el
 * siguiente (el último acaba donde acababa).
 */
export function snapChords(ev, bass, { win = 0.25, near = 0.1 } = {}) {
  const out = ev.map((e) => [...e]).sort((a, b) => a[0] - b[0]);
  if (!bass?.length || !out.length) return out;
  const end = out.at(-1)[0] + out.at(-1)[1];
  for (let i = 0; i < out.length; i++) {
    const e = out[i], want = Number.isInteger(e[4]) ? e[4] : e[2];
    const lo = i ? out[i - 1][0] + 0.05 : -Infinity, hi = i + 1 < out.length ? out[i + 1][0] - 0.05 : Infinity;
    let best = null, bd = Infinity, any = null, ad = Infinity;
    for (const b of bass) {
      const d = Math.abs(b[0] - e[0]);
      if (d > win || b[0] <= lo || b[0] >= hi) continue;
      if (((b[2] % 12) + 12) % 12 === want && d < bd) { best = b[0]; bd = d; }
      if (d <= near && d < ad) { any = b[0]; ad = d; }
    }
    const t = best ?? any;
    if (t != null) e[0] = Math.round(t * 100) / 100;
  }
  for (let i = 0; i < out.length; i++) {
    const next = i + 1 < out.length ? out[i + 1][0] : end;
    out[i][1] = Math.round(Math.max(0.05, next - out[i][0]) * 100) / 100;
  }
  return out;
}
