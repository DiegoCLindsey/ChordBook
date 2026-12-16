/**
 * Mezclador: las zonas de cada canción, lo que se oye y si el navegador puede capturar una pestaña.
 * Sin DOM: lo usan la ventana del mezclador (mixer-page.js), el motor (sep.js), la app y las pruebas.
 *
 * El plano: en horizontal, la posición en el estéreo (-1 izquierda … 1 derecha); en vertical, la
 * frecuencia (de FMIN a FMAX Hz, en escala logarítmica).
 *
 * Se guarda con la canción (song.mix):
 * - zones: las zonas que recuadra el usuario, { name, rects, gain? }, cada una con uno o varios
 *   rectángulos [p0, p1, f0, f1] (de la posición p0 a la p1 y de f0 a f1 Hz) y, si no es 0,
 *   su volumen en dB (de GMIN a GMAX: subir lo que está detrás, bajar un poco otra cosa).
 * - fc y pc: los cortes de la rejilla de ayuda, en Hz y en posición. No separan nada: sirven
 *   para que los bordes de las zonas encajen.
 * - heat: el mapa de calor (ver más abajo).
 *
 * Mezcla (en la ventana): lo guardado más sel (qué zonas están elegidas) e inv (oír todo menos
 * lo elegido). Sin ninguna elegida suena todo.
 *
 * Mapa de calor (heat): por dónde ha pasado el sonido de la canción mientras se escuchaba con el
 * mezclador, en una rejilla fina de HEAT_F franjas por HEAT_P posiciones. Se guarda como
 * { v, secs, data }: la versión del cálculo (si cambia, se rehace solo), los segundos escuchados
 * y los valores en base64 (un byte cada uno, raíz cuadrada de lo relativo al máximo).
 * Se guarda solo en el navegador (lo guarda la app aparte, por enlace de audio; no va con la
 * canción a la nube): solo se hace en el ordenador y no hace falta en ningún otro sitio.
 */
export const HEAT_F = 64, HEAT_P = 48, HEAT_V = 2;
/** La rejilla de la versión 1 (40 × 32): se pasa a la de ahora al leerla. */
const HEAT1_F = 40, HEAT1_P = 32;
/**
 * Versión de lo que se cuentan la app y la ventana (y del formato de song.mix). Si no coinciden,
 * la ventana más vieja se recarga (o avisa, si la vieja es la app) y no se guarda nada entre medias:
 * una versión no entiende lo de la otra y lo borraría.
 */
export const MIX_V = 4;
export const FMIN = 30, FMAX = 16000, MAXCUTS = 6, MAXZONES = 24, MAXRECTS = 16, NAMELEN = 40;
export const GMIN = -18, GMAX = 12; // volumen de cada zona, en dB
export const FSEP = 2 ** (1 / 3); // dos cortes de frecuencia, a 1/3 de octava como poco
export const PSEP = 0.12; // y dos de posición, a esto
export const FLIM = [40, 14000], PLIM = 0.92;
export const RMIN_P = 0.04, RMIN_F = 2 ** (1 / 6); // tamaño mínimo de un rectángulo

export const newMix = () => ({ fc: [180, 5000], pc: [-0.3, 0.3], zones: [], sel: [], inv: false });

const cutsOk = (cuts, lo, hi, sep, ratio) => Array.isArray(cuts) && cuts.length <= MAXCUTS
  && cuts.every((v, i) => Number.isFinite(v) && v >= lo && v <= hi && (!i || (ratio ? v / cuts[i - 1] : v - cuts[i - 1]) >= sep - 1e-9));

/** Volumen en dB, entero y dentro de lo permitido (0 si no vale). */
export const gainOf = (g) => (Number.isFinite(Number(g)) && g !== null && g !== '' ? Math.max(GMIN, Math.min(GMAX, Math.round(Number(g)))) : 0);

/** Un rectángulo bien puesto (ordenado, dentro del plano, redondeado), o null si es demasiado pequeño. */
export function normRect(r) {
  if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) return null;
  const p0 = Math.max(-1, Math.min(r[0], r[1])), p1 = Math.min(1, Math.max(r[0], r[1]));
  const f0 = Math.max(FMIN, Math.min(r[2], r[3])), f1 = Math.min(FMAX, Math.max(r[2], r[3]));
  if (p1 - p0 < RMIN_P - 1e-9 || f1 / f0 < RMIN_F - 1e-9) return null;
  return [Math.round(p0 * 100) / 100, Math.round(p1 * 100) / 100, Math.round(f0), Math.round(f1)];
}

/** Lo guardado, validado: { fc, pc, zones, heat? }, o null si no vale. Lee también las etiquetas de casillas de antes. */
export function parseSaved(x) {
  if (!x || !cutsOk(x.fc, FLIM[0], FLIM[1], FSEP, true) || !cutsOk(x.pc, -PLIM, PLIM, PSEP, false)) return null;
  const zones = (Array.isArray(x.zones) ? x.zones : tagsToZones(x)).flatMap((z) => {
    const name = String(z?.name ?? '').trim().slice(0, NAMELEN);
    const rects = (Array.isArray(z?.rects) ? z.rects : []).map(normRect).filter(Boolean).slice(0, MAXRECTS);
    const gain = gainOf(z?.gain);
    return name && rects.length ? [{ name, rects, ...(gain ? { gain } : {}) }] : [];
  }).slice(0, MAXZONES);
  const heat = parseHeat(x.heat);
  return { fc: [...x.fc], pc: [...x.pc], zones, ...(heat ? { heat } : {}) };
}

/** Las etiquetas de casillas (versión anterior) como zonas: cada casilla, un rectángulo (las de una columna seguidas, juntas). */
function tagsToZones(x) {
  if (!Array.isArray(x.tags)) return [];
  const C = x.pc.length + 1, n = (x.fc.length + 1) * C;
  const row = (r) => [r ? x.fc[r - 1] : FMIN, r < x.fc.length ? x.fc[r] : FMAX];
  const col = (c) => [c ? x.pc[c - 1] : -1, c < x.pc.length ? x.pc[c] : 1];
  return x.tags.map((t) => {
    const cells = new Set((Array.isArray(t?.cells) ? t.cells : []).filter((i) => Number.isInteger(i) && i >= 0 && i < n));
    const rects = [];
    for (let c = 0; c < C; c++) {
      for (let r = 0; r <= x.fc.length; r++) {
        if (!cells.has(r * C + c)) continue;
        let top = r;
        while (cells.has((top + 1) * C + c)) top++;
        rects.push([...col(c), row(r)[0], row(top)[1]]);
        r = top;
      }
    }
    return { name: t?.name, rects };
  });
}

// ---------- Mapa de calor ----------
const b64 = (bytes) => { let t = ''; for (const b of bytes) t += String.fromCharCode(b); return btoa(t); };
const unb64 = (str) => Uint8Array.from(atob(str), (c) => c.charCodeAt(0));

/**
 * El mapa guardado, si es de esta versión y está bien; si no, null (se rehace al escuchar). Los de
 * la versión 1 (rejilla más gruesa) se pasan a la de ahora.
 */
export function parseHeat(h) {
  if (!h || (h.v !== HEAT_V && h.v !== 1) || !(Number(h.secs) > 0) || typeof h.data !== 'string') return null;
  let q;
  try { q = unb64(h.data); } catch { return null; }
  const secs = Math.round(Number(h.secs));
  if (h.v === 1) return q.length === HEAT1_F * HEAT1_P ? packHeat(resample(Float64Array.from(q, (b) => (b / 255) ** 2), HEAT1_F, HEAT1_P), secs) : null;
  if (q.length !== HEAT_F * HEAT_P) return null;
  return { v: HEAT_V, secs, data: h.data };
}
/** Valores de una rejilla F × P en la de ahora (interpolando entre los centros de las casillas). */
function resample(v, F, P) {
  const out = new Float64Array(HEAT_F * HEAT_P);
  const at = (i, n, m) => Math.min(m - 1, Math.max(0, ((i + 0.5) * m) / n - 0.5));
  for (let f = 0; f < HEAT_F; f++) {
    const y = at(f, HEAT_F, F), y0 = Math.floor(y), y1 = Math.min(F - 1, y0 + 1), ty = y - y0;
    for (let p = 0; p < HEAT_P; p++) {
      const x = at(p, HEAT_P, P), x0 = Math.floor(x), x1 = Math.min(P - 1, x0 + 1), tx = x - x0;
      const a = v[y0 * P + x0] * (1 - tx) + v[y0 * P + x1] * tx, b = v[y1 * P + x0] * (1 - tx) + v[y1 * P + x1] * tx;
      out[f * HEAT_P + p] = a * (1 - ty) + b * ty;
    }
  }
  return out;
}
/** Valores del mapa (suman 1), o null. */
export function heatValues(h) {
  if (!h) return null;
  const q = unb64(h.data), out = new Float64Array(q.length);
  let sum = 0;
  for (let i = 0; i < q.length; i++) sum += (out[i] = (q[i] / 255) ** 2);
  if (!(sum > 0)) return null;
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}
/** Mapa para guardar a partir de valores (cualquier escala) y segundos. */
export function packHeat(vals, secs) {
  let max = 0;
  for (const v of vals) if (v > max) max = v;
  if (!(max > 0) || !(secs > 0)) return null;
  return { v: HEAT_V, secs: Math.round(secs), data: b64(Uint8Array.from(vals, (v) => Math.round(Math.sqrt(Math.max(0, v) / max) * 255))) };
}
/** Junta lo guardado con lo escuchado ahora (sumas en bruto del motor), según los segundos de cada uno. */
export function mergeHeat(saved, raw, secs) {
  let sum = 0;
  if (raw) for (const v of raw) sum += v;
  if (!raw || !(sum > 0) || !(secs > 0)) return saved;
  const old = heatValues(saved), a = saved ? saved.secs : 0, out = new Float64Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = ((old ? old[i] * a : 0) + (raw[i] / sum) * secs) / (a + secs);
  return packHeat(out, a + secs);
}

/**
 * Cortes que se ajustan al mapa: { fc, pc }, o null si no hay mapa.
 * Posición: los grupos de sonido a lo ancho (picos del reparto, contando todas las franjas por
 * igual, que el bajo no lo tape todo); cortes en los valles entre ellos. Frecuencia: donde más
 * cambia el reparto entre esas columnas al subir (p. ej., donde los lados empiezan a sonar).
 */
export function proposeCuts(heat) {
  const h = heatValues(heat);
  if (!h) return null;
  const F = HEAT_F, P = HEAT_P;
  const rowSum = Array.from({ length: F }, (_, f) => { let t = 0; for (let p = 0; p < P; p++) t += h[f * P + p]; return t; });
  const share = (f, p) => (rowSum[f] > 0 ? h[f * P + p] / rowSum[f] : 0);
  const live = rowSum.map((t) => (t > 1e-4 ? 1 : 0)); // franjas con algo de sonido
  // Reparto a lo ancho
  const prof = Array.from({ length: P }, (_, p) => rowSum.reduce((t, _r, f) => t + share(f, p) * live[f], 0));
  const sm = prof.map((v, p) => (prof[p - 1] ?? v) + 2 * v + (prof[p + 1] ?? v));
  const top = Math.max(...sm);
  let peaks = sm.flatMap((v, p) => (v >= 0.2 * top && v >= (sm[p - 1] ?? -1) && v > (sm[p + 1] ?? -1) ? [p] : []));
  // Dos picos sin un valle claro entre ellos (lo de en medio, por encima del 60 % del menor) son un solo grupo: el más alto.
  for (let merged = true; merged && peaks.length > 1;) {
    merged = false;
    for (let k = 1; k < peaks.length; k++) {
      const a = peaks[k - 1], b = peaks[k], low = Math.min(...sm.slice(a, b + 1));
      if (low > 0.6 * Math.min(sm[a], sm[b])) { peaks.splice(sm[a] >= sm[b] ? k : k - 1, 1); merged = true; break; }
    }
  }
  peaks = peaks.sort((a, b) => sm[b] - sm[a]).slice(0, MAXCUTS - 1).sort((a, b) => a - b);
  const edge = (i) => (i / P) * 2 - 1; // posición del borde izquierdo de la columna i
  let pc = [];
  for (let k = 1; k < peaks.length; k++) {
    // En medio del valle: lo que queda cerca del fondo (no el punto más bajo, que en un valle ancho cae a un lado).
    const a = peaks[k - 1], b = peaks[k];
    let lo = a + 1;
    for (let p = lo; p < b; p++) if (sm[p] < sm[lo]) lo = p;
    const floor = sm[lo] + 0.25 * (Math.min(sm[a], sm[b]) - sm[lo]);
    let l = lo, r = lo;
    while (l - 1 > a && sm[l - 1] <= floor) l--;
    while (r + 1 < b && sm[r + 1] <= floor) r++;
    const cut = Math.max(-PLIM, Math.min(PLIM, edge((l + r) / 2 + 0.5)));
    if (!pc.length || cut - pc[pc.length - 1] >= PSEP) pc.push(Math.round(cut * 100) / 100);
  }
  if (!pc.length) pc = [-0.3, 0.3]; // todo en un sitio: al menos centro y lados
  // Columnas de esos cortes, en el mapa
  const colOf = (p) => { const x = edge(p + 0.5); let c = 0; while (c < pc.length && x > pc[c]) c++; return c; };
  const C = pc.length + 1;
  const vec = Array.from({ length: F }, (_, f) => { const v = new Array(C).fill(0); for (let p = 0; p < P; p++) v[colOf(p)] += share(f, p); return v; });
  // Cambio del reparto entre lo de abajo y lo de arriba de cada franja (con un poco de margen)
  const W = 3, rowHz = (f) => FMIN * (FMAX / FMIN) ** (f / F);
  const avg = (a, b) => { const v = new Array(C).fill(0); let n = 0; for (let f = Math.max(0, a); f < Math.min(F, b); f++) if (live[f]) { n++; for (let c = 0; c < C; c++) v[c] += vec[f][c]; } return n ? v.map((x) => x / n) : null; };
  const score = Array.from({ length: F }, (_, f) => {
    const lo = avg(f - W, f), hi = avg(f, f + W);
    return lo && hi ? lo.reduce((t, x, c) => t + Math.abs(x - hi[c]), 0) : 0;
  });
  const cand = score.flatMap((v, f) => (v >= 0.35 && v >= (score[f - 1] ?? 0) && v >= (score[f + 1] ?? 0) ? [f] : [])).sort((a, b) => score[b] - score[a]);
  const fc = [];
  for (const f of cand) {
    const hz = Math.round(rowHz(f));
    if (fc.length < 3 && hz > FLIM[0] && hz < FLIM[1] && fc.every((x) => Math.max(x, hz) / Math.min(x, hz) >= 2)) fc.push(hz);
  }
  fc.sort((a, b) => a - b);
  return { fc: fc.length ? fc : [180, 5000], pc };
}

/** Mezcla a partir de lo guardado (o la de entrada), sin nada elegido. */
export function mixFrom(saved) {
  const g = parseSaved(saved);
  return g ? { ...g, sel: g.zones.map(() => false), inv: false } : newMix();
}
/** Lo que se guarda con la canción; null si es lo de entrada (no hace falta guardar nada). */
export function savedOf(m) {
  const d = newMix();
  if (!m.zones.length && !m.heat && String(m.fc) === String(d.fc) && String(m.pc) === String(d.pc)) return null;
  return { fc: [...m.fc], pc: [...m.pc], zones: m.zones.map((z) => ({ name: z.name, rects: z.rects.map((r) => [...r]), ...(z.gain ? { gain: z.gain } : {}) })), ...(m.heat ? { heat: { ...m.heat } } : {}) };
}

/** Con «Realzar», lo no elegido suena a esto (unos -14 dB); con «Aislar», nada. */
export const SOFT = 0.2;
/**
 * Para el motor: las zonas elegidas (sus rectángulos y su volumen, en veces), si es al revés y cuánto
 * suena lo demás. Sin nada elegido, suena todo. Al revés, los volúmenes no cuentan.
 */
export function engineParams(m, soft = false) {
  const zones = m.zones.flatMap((z, k) => (m.sel[k] ? [{ rects: z.rects, g: 10 ** ((z.gain || 0) / 20) }] : []));
  return { zones, inv: !!m.inv && zones.length > 0, floor: soft ? SOFT : 0 };
}

// ---------- Rejilla de ayuda ----------
export const canAddF = (m, f) => m.fc.length < MAXCUTS && f > FLIM[0] && f < FLIM[1] && m.fc.every((x) => Math.max(f, x) / Math.min(f, x) >= FSEP);
export const canAddP = (m, p) => m.pc.length < MAXCUTS && Math.abs(p) < PLIM && m.pc.every((x) => Math.abs(p - x) >= PSEP);
export const addF = (m, f) => (canAddF(m, f) ? { ...m, fc: [...m.fc, Math.round(f)].sort((a, b) => a - b) } : m);
export const addP = (m, p) => (canAddP(m, p) ? { ...m, pc: [...m.pc, Math.round(p * 100) / 100].sort((a, b) => a - b) } : m);
export const removeF = (m, i) => ({ ...m, fc: m.fc.filter((_, j) => j !== i) });
export const removeP = (m, i) => ({ ...m, pc: m.pc.filter((_, j) => j !== i) });
export const setCuts = (m, fc, pc) => ({ ...m, fc, pc });

/** Mueve un corte sin pasar de sus vecinos. */
export function moveF(m, i, f) {
  const lo = i ? m.fc[i - 1] * FSEP : FLIM[0], hi = i < m.fc.length - 1 ? m.fc[i + 1] / FSEP : FLIM[1];
  const fc = [...m.fc];
  fc[i] = Math.min(hi, Math.max(lo, f));
  return { ...m, fc };
}
export function moveP(m, i, p) {
  const lo = i ? m.pc[i - 1] + PSEP : -PLIM, hi = i < m.pc.length - 1 ? m.pc[i + 1] - PSEP : PLIM;
  const pc = [...m.pc];
  pc[i] = Math.min(hi, Math.max(lo, p));
  return { ...m, pc };
}
/** Líneas a las que se pegan los bordes: los cortes y los bordes del plano. */
export const snapLines = (m) => ({ p: [-1, ...m.pc, 1], f: [FMIN, ...m.fc, FMAX] });

// ---------- Zonas ----------
/** Zona y rectángulo bajo un punto (la última dibujada, encima): { k, j } o null. */
export function zoneAt(m, p, f) {
  for (let k = m.zones.length - 1; k >= 0; k--) {
    const j = m.zones[k].rects.findIndex(([p0, p1, f0, f1]) => p >= p0 && p <= p1 && f >= f0 && f <= f1);
    if (j >= 0) return { k, j };
  }
  return null;
}
/** Zona nueva con un rectángulo (elegida). */
export function addZone(m, rect, name) {
  const r = normRect(rect);
  if (!r || m.zones.length >= MAXZONES) return m;
  let n = m.zones.length + 1;
  while (m.zones.some((z) => z.name === `Zona ${n}`)) n++;
  const nm = String(name ?? '').trim().slice(0, NAMELEN) || `Zona ${n}`;
  return { ...m, zones: [...m.zones, { name: nm, rects: [r] }], sel: [...m.sel, true] };
}
/** Otro rectángulo para una zona que ya existe. */
export function addRect(m, k, rect) {
  const r = normRect(rect), z = m.zones[k];
  if (!r || !z || z.rects.length >= MAXRECTS) return m;
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...x, rects: [...x.rects, r] } : x)) };
}
/** Cambia un rectángulo (moverlo o estirarlo); si queda demasiado pequeño, se deja como estaba. */
export function setRect(m, k, j, rect) {
  const r = normRect(rect);
  if (!r || !m.zones[k]?.rects[j]) return m;
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...x, rects: x.rects.map((y, q) => (q === j ? r : y)) } : x)) };
}
/** Quita un rectángulo; si era el último de su zona, quita la zona. */
export function removeRect(m, k, j) {
  const z = m.zones[k];
  if (!z) return m;
  if (z.rects.length <= 1) return removeZone(m, k);
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...x, rects: x.rects.filter((_, q) => q !== j) } : x)) };
}
export const removeZone = (m, k) => ({ ...m, zones: m.zones.filter((_, i) => i !== k), sel: m.sel.filter((_, i) => i !== k) });
export function renameZone(m, k, name) {
  const n = String(name ?? '').trim().slice(0, NAMELEN);
  if (!n || !m.zones[k]) return m;
  return { ...m, zones: m.zones.map((z, i) => (i === k ? { ...z, name: n } : z)) };
}
export function toggleZone(m, k) {
  if (!m.zones[k]) return m;
  return { ...m, sel: m.sel.map((s, i) => (i === k ? !s : s)) };
}
/** Cambia el volumen de una zona (dB). */
export function setGain(m, k, db) {
  const z = m.zones[k];
  if (!z) return m;
  const gain = gainOf(db);
  if (gain === (z.gain || 0)) return m;
  const { gain: _old, ...rest } = z;
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...rest, ...(gain ? { gain } : {}) } : x)) };
}
/** Junta varias zonas en la primera (su nombre y su volumen; los recuadros de todas). Queda elegida. */
export function mergeZones(m, ks) {
  const list = [...new Set(ks)].filter((k) => m.zones[k]).sort((a, b) => a - b);
  if (list.length < 2) return m;
  const [first, ...rest] = list, seen = new Set();
  const rects = list.flatMap((k) => m.zones[k].rects).filter((r) => !seen.has(String(r)) && seen.add(String(r))).slice(0, MAXRECTS);
  const zones = [], sel = [];
  m.zones.forEach((z, k) => {
    if (rest.includes(k)) return;
    zones.push(k === first ? { ...z, rects } : z);
    sel.push(k === first ? true : m.sel[k]);
  });
  return { ...m, zones, sel };
}
/** Zonas elegidas (sus posiciones). */
export const chosen = (m) => m.sel.flatMap((s, k) => (s && m.zones[k] ? [k] : []));
export const invert = (m) => ({ ...m, inv: !m.inv });
export const clearSel = (m) => ({ ...m, sel: m.sel.map(() => false), inv: false });

export const hz = (f) => (f >= 1000 ? `${(f / 1000).toFixed(f >= 10000 ? 0 : 1).replace('.', ',').replace(/,0$/, '')} kHz` : `${Math.round(f)} Hz`);

/**
 * ¿Se puede capturar el audio de una pestaña? Solo en Chrome, Edge y demás Chromium de ordenador:
 * Firefox y Safari no comparten el audio de las pestañas, y en móviles y tabletas no hay captura.
 */
export function mixerSupport(nav = globalThis.navigator) {
  const ua = nav?.userAgentData;
  const chromium = !!ua?.brands?.some((b) => /Chromium/i.test(b.brand));
  const mobile = !!ua?.mobile || /Android|iPhone|iPad|Mobile/i.test(nav?.userAgent || '');
  const capture = typeof nav?.mediaDevices?.getDisplayMedia === 'function';
  return { ok: chromium && !mobile && capture, mobile };
}
