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
export const HEAT_F = 128, HEAT_P = 96, HEAT_V = 4;
/** Capas del mapa, una detrás de otra: lo directo, el ambiente y los golpes (parte de lo otro). */
export const HEAT_L = 3;
/**
 * Los mapas de antes (versión → [franjas, posiciones]), de una sola capa (lo directo y, en los
 * extremos, el ambiente): se pasan a la rejilla de ahora, como lo directo, al leerlos.
 */
const HEAT_OLD = { 1: [40, 32], 2: [64, 48], 3: [128, 96] };
/**
 * Versión de lo que se cuentan la app y la ventana (y del formato de song.mix). Si no coinciden,
 * la ventana más vieja se recarga (o avisa, si la vieja es la app) y no se guarda nada entre medias:
 * una versión no entiende lo de la otra y lo borraría.
 */
export const MIX_V = 5;
export const FMIN = 30, FMAX = 16000, MAXCUTS = 6, MAXZONES = 24, MAXRECTS = 16, NAMELEN = 40;
export const GMIN = -18, GMAX = 12; // volumen de cada zona, en dB
/**
 * Lo que manda el motor cada poco (un «tramo», unos 85 ms) para buscar grupos que suenan a la vez:
 * la energía de cada celda, en las tres partes (directo sostenido, ambiente sostenido, golpes) por
 * las 16 columnas de la cuadrícula y 9 octavas (de Do en Do; la primera y la última, hasta los bordes).
 */
export const CELL_P = 16, CELL_B = 9, CELL_L = 3, CELLS = CELL_L * CELL_B * CELL_P;
export const CELL_F = [FMIN, ...Array.from({ length: CELL_B - 1 }, (_, i) => 440 * 2 ** (-45 / 12) * 2 ** (i + 1)), FMAX];
/** Tramos de motor por cada mensaje (de 512 muestras). */
export const TICK_HOPS = 8;
export const FSEP = 2 ** (1 / 3); // la rejilla de antes (fc, pc), que se sigue leyendo: dos cortes de frecuencia, a 1/3 de octava como poco
export const PSEP = 0.12; // y dos de posición, a esto
export const FLIM = [40, 14000], PLIM = 0.92;
export const RMIN_P = 0.04, RMIN_F = 2 ** (1 / 6); // tamaño mínimo de un rectángulo

export const newMix = () => ({ fc: [180, 5000], pc: [-0.3, 0.3], zones: [], sel: [], inv: false });

const cutsOk = (cuts, lo, hi, sep, ratio) => Array.isArray(cuts) && cuts.length <= MAXCUTS
  && cuts.every((v, i) => Number.isFinite(v) && v >= lo && v <= hi && (!i || (ratio ? v / cuts[i - 1] : v - cuts[i - 1]) >= sep - 1e-9));

/** Volumen en dB, entero y dentro de lo permitido (0 si no vale). */
/** Puerta de una zona (dB): lo que no llega se calla. null: sin puerta. */
export const GATE_MIN = -80, GATE_MAX = -10;
export const gateOf = (g) => (g === null || g === undefined || g === '' || !Number.isFinite(Number(g)) || Number(g) < GATE_MIN ? null : Math.min(GATE_MAX, Math.round(Number(g))));
/** Afinar una zona: 0 no, 1 a semitonos, 2 a la escala de la canción. */
export const TUNES = ['no', 'semitonos', 'escala'];
export const tuneOf = (t) => (t === 1 || t === 2 ? t : 0);
export const gainOf = (g) => (Number.isFinite(Number(g)) && g !== null && g !== '' ? Math.max(GMIN, Math.min(GMAX, Math.round(Number(g)))) : 0);

/** Un rectángulo bien puesto (ordenado, dentro del plano, redondeado), o null si es demasiado pequeño. */
export function normRect(r) {
  if (!Array.isArray(r) || r.length !== 4 || !r.every(Number.isFinite)) return null;
  const p0 = Math.max(-1, Math.min(r[0], r[1])), p1 = Math.min(1, Math.max(r[0], r[1]));
  const f0 = Math.max(FMIN, Math.min(r[2], r[3])), f1 = Math.min(FMAX, Math.max(r[2], r[3]));
  if (p1 - p0 < RMIN_P - 1e-9 || f1 / f0 < RMIN_F - 1e-9) return null;
  return [Math.round(p0 * 1000) / 1000, Math.round(p1 * 1000) / 1000, Math.round(f0), Math.round(f1)];
}

/** Lo guardado, validado: { fc, pc, zones, heat? }, o null si no vale. Lee también las etiquetas de casillas de antes. */
export function parseSaved(x) {
  if (!x || !cutsOk(x.fc, FLIM[0], FLIM[1], FSEP, true) || !cutsOk(x.pc, -PLIM, PLIM, PSEP, false)) return null;
  const zones = (Array.isArray(x.zones) ? x.zones : tagsToZones(x)).flatMap((z) => {
    const name = String(z?.name ?? '').trim().slice(0, NAMELEN);
    const rects = (Array.isArray(z?.rects) ? z.rects : []).map(normRect).filter(Boolean).slice(0, MAXRECTS);
    const gain = gainOf(z?.gain), layer = LAYERS.includes(z?.layer) && z.layer !== 'dir' ? z.layer : null, gate = gateOf(z?.gate), tune = tuneOf(z?.tune);
    return name && rects.length ? [{ name, rects, ...(gain ? { gain } : {}), ...(layer ? { layer } : {}), ...(gate !== null ? { gate } : {}), ...(tune ? { tune } : {}) }] : [];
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
 * las versiones 1 y 2 (rejillas más gruesas) se pasan a la de ahora.
 */
export function parseHeat(h) {
  if (!h || (h.v !== HEAT_V && !HEAT_OLD[h.v]) || !(Number(h.secs) > 0) || typeof h.data !== 'string') return null;
  let q;
  try { q = unb64(h.data); } catch { return null; }
  const secs = Math.round(Number(h.secs));
  const old = HEAT_OLD[h.v];
  if (old) {
    if (q.length !== old[0] * old[1]) return null;
    const all = new Float64Array(HEAT_L * HEAT_F * HEAT_P);
    all.set(resample(Float64Array.from(q, (b) => (b / 255) ** 2), old[0], old[1]));
    return packHeat(all, secs);
  }
  if (q.length !== HEAT_L * HEAT_F * HEAT_P) return null;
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
/** Valores del mapa, las tres capas (lo directo y el ambiente suman 1), o null. */
export function heatValues(h) {
  if (!h) return null;
  const q = unb64(h.data), out = new Float64Array(q.length), n = 2 * HEAT_F * HEAT_P;
  let sum = 0;
  for (let i = 0; i < q.length; i++) { out[i] = (q[i] / 255) ** 2; if (i < n) sum += out[i]; }
  if (!(sum > 0)) return null;
  for (let i = 0; i < out.length; i++) out[i] /= sum;
  return out;
}
/** Lo que se pinta de cada vista del mapa ('all': lo directo y el ambiente; 'dir', 'amb', 'perc'): una capa (F × P). */
export function heatLayer(vals, view) {
  const n = HEAT_F * HEAT_P;
  if (!vals) return null;
  if (view === 'all') { const out = new Float64Array(n); for (let i = 0; i < n; i++) out[i] = vals[i] + vals[n + i]; return out; }
  const k = { dir: 0, amb: 1, perc: 2 }[view] ?? 0;
  return vals.subarray(k * n, (k + 1) * n);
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
  if (raw) for (let i = 0; i < 2 * HEAT_F * HEAT_P; i++) sum += raw[i];
  if (!raw || !(sum > 0) || !(secs > 0)) return saved;
  const old = heatValues(saved), a = saved ? saved.secs : 0, out = new Float64Array(raw.length);
  for (let i = 0; i < raw.length; i++) out[i] = ((old ? old[i] * a : 0) + (raw[i] / sum) * secs) / (a + secs);
  return packHeat(out, a + secs);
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
  return { fc: [...m.fc], pc: [...m.pc], zones: m.zones.map((z) => ({ name: z.name, rects: z.rects.map((r) => [...r]), ...(z.gain ? { gain: z.gain } : {}), ...(z.layer ? { layer: z.layer } : {}), ...(z.gate !== undefined ? { gate: z.gate } : {}), ...(z.tune ? { tune: z.tune } : {}) })), ...(m.heat ? { heat: { ...m.heat } } : {}) };
}

/** Con «Realzar», lo no elegido suena a esto (unos -14 dB); con «Aislar», nada. */
export const SOFT = 0.2;
/**
 * Para el motor: las zonas elegidas (sus rectángulos y su volumen, en veces), si es al revés y cuánto
 * suena lo demás. Sin nada elegido, suena todo. Al revés, los volúmenes no cuentan.
 */
export function engineParams(m, soft = false) {
  const zones = m.zones.flatMap((z, k) => {
    const st = stateOf(m, k);
    return st ? [{ rects: z.rects, g: 10 ** ((z.gain || 0) / 20), layer: z.layer || 'dir', ...(st < 0 ? { neg: true } : {}), ...(st > 0 && z.gate !== undefined ? { gate: z.gate } : {}), ...(st > 0 && z.tune ? { tune: z.tune } : {}) }] : [];
  });
  return { zones, inv: !!m.inv && zones.some((z) => !z.neg), floor: soft ? SOFT : 0 };
}

// ---------- Cuadrícula ----------
// Los recuadros se ciñen a una cuadrícula fija. A lo ancho, 16 columnas (de 0,125): de dos en dos,
// los rumbos de una brújula con el centro al norte (en el radar, la posición es el ángulo y los
// extremos se juntan detrás, al sur). Hacia arriba, las notas: una línea cada 3 semitonos desde el
// Do1 (Do, Mi♭, Fa♯, La), más gruesa en cada Do. Lo de antes (fc, pc) sigue en los datos, sin usar.
export const STEP_P = 0.125;
export const GRID_P = Array.from({ length: 17 }, (_, i) => -1 + i * STEP_P);
export const C1 = 440 * 2 ** (-45 / 12); // 32,7 Hz
const NOTE_LA = ['Do', 'Mi♭', 'Fa♯', 'La'], NOTE_EN = ['C', 'E♭', 'F♯', 'A'];
/** Las líneas de frecuencia: { f, oct (es un Do), name }; entre los bordes del plano (sin la del Do1, que está pegada al borde de abajo). */
export function gridF(latin = false) {
  const out = [{ f: FMIN, oct: false, name: '' }];
  for (let k = 0; ; k++) {
    const f = C1 * 2 ** (k / 4);
    if (f >= FMAX / RMIN_F) break;
    if (f / FMIN < RMIN_F) continue;
    const oct = k % 4 === 0, n = 1 + Math.floor(k / 4);
    out.push({ f, oct, name: `${(latin ? NOTE_LA : NOTE_EN)[k % 4]}${n}` });
  }
  out.push({ f: FMAX, oct: false, name: '' });
  return out;
}
/** Frecuencias de las líneas (de abajo arriba). */
export const LINES_F = gridF().map((l) => l.f);
/** Nombre de la nota de una frecuencia de la cuadrícula ('' en los bordes). */
export const noteOf = (f, latin = false) => gridF(latin).find((l) => Math.abs(Math.log(l.f / f)) < 0.01)?.name || '';
/** Índice de la línea de frecuencia más cerca (en escala logarítmica). */
export function nearF(f) {
  let best = 0;
  LINES_F.forEach((l, i) => { if (Math.abs(Math.log(l / f)) < Math.abs(Math.log(LINES_F[best] / f))) best = i; });
  return best;
}
/** Índices de la línea de debajo y la de encima de una frecuencia (iguales si cae justo en una). */
export function cellF(f) {
  const i = nearF(f);
  if (Math.abs(Math.log(LINES_F[i] / f)) < 0.004) return [i, i];
  return LINES_F[i] < f ? [i, Math.min(i + 1, LINES_F.length - 1)] : [Math.max(0, i - 1), i];
}
/** Posición pegada a la columna (la cuadrícula se repite fuera de −1…1: en el radar se da la vuelta). */
export const snapP = (p) => Math.round(p / STEP_P) * STEP_P;
/**
 * El recuadro que cubre las casillas de dos puntos (de cuadrícula en cuadrícula, una casilla como
 * poco): [p0, p1, f0, f1]. La posición puede salirse de −1…1 (en el radar, por detrás): ver wrapRect.
 */
export function cellsRect(pa, fa, pb, fb) {
  const lo = Math.min(pa, pb), hi = Math.max(pa, pb);
  let p0 = Math.floor(lo / STEP_P + 1e-9) * STEP_P, p1 = Math.ceil(hi / STEP_P - 1e-9) * STEP_P;
  if (p1 - p0 < STEP_P - 1e-9) p1 = p0 + STEP_P;
  const [ia] = cellF(Math.min(fa, fb)), [, jb] = cellF(Math.max(fa, fb));
  let i0 = ia, i1 = jb;
  if (i1 <= i0) { if (i0 < LINES_F.length - 1) i1 = i0 + 1; else i0 = i1 - 1; }
  return [p0, p1, LINES_F[i0], LINES_F[i1]];
}
/** Un sector que da la vuelta por detrás (posición fuera de −1…1): en dos recuadros, uno a cada lado. */
export function wrapRect([p0, p1, f0, f1]) {
  if (p1 - p0 >= 2 - 1e-9) return [[-1, 1, f0, f1]];
  if (p0 < -1) return [[p0 + 2, 1, f0, f1], [-1, p1, f0, f1]].filter(([a, b]) => b - a > 0.02);
  if (p1 > 1) return [[p0, 1, f0, f1], [-1, p1 - 2, f0, f1]].filter(([a, b]) => b - a > 0.02);
  return [[p0, p1, f0, f1]];
}

// ---------- Presets: rumbos y bandas ----------
/** Rumbos de la brújula: centro de cada uno (el norte, el centro; el este, la derecha; el sur, los extremos). */
export const DIRS = { N: 0, NE: 0.25, E: 0.5, SE: 0.75, S: 1, SO: -0.75, O: -0.5, NO: -0.25 };
/** Bandas: graves hasta el Do4, medios hasta el Do8, agudos hasta arriba. */
export const BANDS = [['bajos', FMIN, C1 * 8], ['medios', C1 * 8, C1 * 128], ['altos', C1 * 128, FMAX]];
/**
 * Los recuadros de un rumbo (o de toda la vuelta, con null) en las bandas elegidas ([bajos, medios,
 * altos]): las bandas seguidas van en un recuadro; el sur, partido a los dos lados.
 */
export function presetRects(dir, bands = [true, true, true]) {
  const ps = dir == null ? [[-1, 1]] : dir in DIRS ? wrapRect([DIRS[dir] - STEP_P, DIRS[dir] + STEP_P, 0, 0]).map(([a, b]) => [a, b]) : [];
  const fs = [];
  BANDS.forEach(([, lo, hi], i) => {
    if (!bands[i]) return;
    if (fs.length && bands[i - 1]) fs[fs.length - 1][1] = hi; else fs.push([lo, hi]);
  });
  return ps.flatMap(([a, b]) => fs.map(([lo, hi]) => normRect([a, b, lo, hi]))).filter(Boolean);
}
/** Nombre de un preset: «NE», «NE · medios», «Bajos y altos», «Todo». */
export function presetName(dir, bands = [true, true, true]) {
  const names = BANDS.flatMap(([n], i) => (bands[i] ? [n] : []));
  const b = names.length === BANDS.length ? '' : names.length > 1 ? `${names.slice(0, -1).join(', ')} y ${names.at(-1)}` : names[0] || '';
  if (dir == null) return b ? b[0].toUpperCase() + b.slice(1) : 'Todo';
  return b ? `${dir} · ${b}` : dir;
}

// ---------- Capas ----------
/**
 * De qué parte del sonido es cada zona: 'dir' lo directo (de entrada; no se guarda), 'amb' el
 * ambiente (ecos, reverberación, lo abierto), 'all' las dos, 'perc' los golpes (batería…) y 'harm'
 * todo menos los golpes. LAYER_PARTS: qué partes deja cada una, en el orden del motor (directo
 * sostenido, directo golpes, ambiente sostenido, ambiente golpes).
 */
export const LAYERS = ['dir', 'all', 'amb', 'perc', 'harm'];
export const LAYER_PARTS = { dir: [1, 1, 0, 0], all: [1, 1, 1, 1], amb: [0, 0, 1, 1], perc: [0, 1, 0, 1], harm: [1, 0, 1, 0] };
/** Cambia la capa de una zona. */
export function setLayer(m, k, layer) {
  const z = m.zones[k];
  if (!z || !LAYERS.includes(layer) || (z.layer || 'dir') === layer) return m;
  const { layer: _old, ...rest } = z;
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...rest, ...(layer !== 'dir' ? { layer } : {}) } : x)) };
}
/** Si una zona se ve con el mapa de una capa ('dir', 'amb', 'perc' o 'all'): con el de todo, todas;
 *  si no, las de esa capa y las que la cogen entera (todo; y sin golpes, en lo directo y el ambiente). */
export function inMap(z, view) {
  const l = z?.layer || 'dir';
  return view === 'all' || l === view || l === 'all' || (l === 'harm' && (view === 'dir' || view === 'amb'));
}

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
/** Estado de una zona en la ventana: 1 suena, 0 no cuenta, -1 resta (lo suyo se quita de lo demás). */
export const stateOf = (m, k) => (m.sel[k] === -1 ? -1 : m.sel[k] ? 1 : 0);
/** Pulsar una zona: suena o deja de contar (si restaba, deja de restar). */
export function toggleZone(m, k) {
  if (!m.zones[k]) return m;
  return { ...m, sel: m.sel.map((s, i) => (i === k ? stateOf(m, k) === 0 : s)) };
}
/** Restar una zona (o dejar de restarla). */
export function subtractZone(m, k) {
  if (!m.zones[k]) return m;
  return { ...m, sel: m.sel.map((s, i) => (i === k ? (stateOf(m, k) === -1 ? false : -1) : s)) };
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
/** Pone (o quita, con null o por debajo de GATE_MIN) la puerta de una zona (dB). */
export function setGate(m, k, db) {
  const z = m.zones[k];
  if (!z) return m;
  const gate = gateOf(db);
  if (gate === (z.gate ?? null)) return m;
  const { gate: _old, ...rest } = z;
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...rest, ...(gate !== null ? { gate } : {}) } : x)) };
}
/** Afina (1 a semitonos, 2 a la escala) o deja de afinar (0) una zona. */
export function setTune(m, k, t) {
  const z = m.zones[k];
  if (!z) return m;
  const tune = tuneOf(t);
  if (tune === (z.tune || 0)) return m;
  const { tune: _old, ...rest } = z;
  return { ...m, zones: m.zones.map((x, i) => (i === k ? { ...rest, ...(tune ? { tune } : {}) } : x)) };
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
export const chosen = (m) => m.sel.flatMap((s, k) => (stateOf(m, k) === 1 && m.zones[k] ? [k] : []));
/** Zonas que restan. */
export const subtracted = (m) => m.sel.flatMap((s, k) => (stateOf(m, k) === -1 && m.zones[k] ? [k] : []));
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
