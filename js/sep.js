/**
 * Motor del mezclador: separa el sonido por posición estéreo y frecuencia, sin IA.
 *
 * Trocea el audio en 1025 frecuencias, 86 veces por segundo (STFT de 2048 muestras, salto de 512,
 * ventanas raíz de Hann). En cada frecuencia mira de dónde viene (la posición, por el volumen de
 * cada lado) y lo parte en cuatro:
 * - directo o ambiente: lo que suena igual (en fase) en los dos canales es directo; lo abierto
 *   (ecos, reverberación, sonidos anchos), ambiente. Los dos, en su posición.
 * - golpes o sostenido: con la mediana de cada frecuencia en el tiempo (lo que dura) y la de cada
 *   momento a lo largo de las frecuencias (lo que es un golpe: suena en muchas a la vez), cuánto de
 *   cada cosa hay (separación armónico-percusiva). Para mirar un poco hacia delante, todo va D
 *   tramos (unos 70 ms) más tarde.
 * Lo que suena sale de cuatro máscaras de frecuencia por posición (PB posiciones de -1 a 1), una
 * por parte, hechas con los rectángulos de las zonas elegidas según su capa (LAYER_PARTS), con bordes
 * suaves y el volumen de cada zona. Sin zonas elegidas sale el audio tal cual (con unos 120 ms de retardo).
 *
 * De paso, va sumando el mapa de calor (heat): cuánta energía pasa por cada sitio y franja, en una
 * rejilla fina de HEAT_F frecuencias (de FMIN a FMAX, en escala logarítmica) por HEAT_P posiciones,
 * en tres capas (HEAT_L): lo directo, el ambiente y los golpes (que son parte de lo otro). Solo
 * cuenta lo que suena (no los silencios).
 *
 * Y, por tramos (tick), la energía de cada celda gruesa (CELLS: para buscar grupos que suenan a la
 * vez) y el croma de lo que sale (las 12 notas, para sacar los acordes de lo elegido). La nota de
 * cada frecuencia sale de cómo gira su fase de un tramo al siguiente (frecuencia instantánea): así
 * vale también en los graves, donde cada frecuencia de la FFT abarca más de un semitono.
 *
 * Lo usan el AudioWorklet (sep-worklet.js) y las pruebas.
 */
import { HEAT_F, HEAT_P, HEAT_L, FMIN, FMAX, LAYER_PARTS, CELL_P, CELL_B, CELL_F, CELLS } from './mixer.js';

export const PB = 64; // posiciones de la máscara, de -1 a 1 (los extremos incluidos)
const LIM = 0.95; // techo del limitador (con zonas subidas)
const EF = 1 / 6, EP = 0.06; // bordes suaves: 1/6 de octava y esto de posición, a cada lado
const ss = (x) => { const t = Math.min(1, Math.max(0, (x + 1) / 2)); return t * t * (3 - 2 * t); };

export class Sep {
  constructor(sr, N = 2048) {
    const H = N / 4, K = N / 2 + 1;
    Object.assign(this, { N, H, K, sr, w: 0, hop: 0, q: 0, settling: false, boost: false, lg: 1 });
    this.rel = 1 - Math.exp(-1 / (0.15 * sr)); // el limitador se suelta en unos 150 ms
    this.win = new Float64Array(N);
    for (let i = 0; i < N; i++) this.win[i] = Math.sqrt(0.5 - 0.5 * Math.cos(2 * Math.PI * i / N));
    this.bL = new Float32Array(N); this.bR = new Float32Array(N);
    this.oL = new Float32Array(N); this.oR = new Float32Array(N);
    this.qL = new Float32Array(H); this.qR = new Float32Array(H);
    this.re = new Float64Array(N); this.im = new Float64Array(N);
    // Máscaras: directo sostenido, directo golpes, ambiente sostenido, ambiente golpes.
    this.masks = Array.from({ length: 4 }, () => new Float32Array(K * PB).fill(1));
    this.targets = Array.from({ length: 4 }, () => new Float32Array(K * PB).fill(1));
    // Golpes o sostenido: los últimos 2D+1 tramos (magnitudes) y los espectros de los D+1 últimos.
    const D = 6;
    Object.assign(this, { D, KF: 8, t: 0, delay: N + D * H });
    this.mags = new Float32Array((2 * D + 1) * K);
    this.spec = Array.from({ length: D + 1 }, () => new Float64Array(2 * N));
    this.tmp = new Float32Array(32);
    // Celda (octava) y si cuenta para el croma de cada frecuencia de la FFT; fase anterior (mono).
    this.cellBand = new Int8Array(K).fill(-1);
    for (let k = 1; k < K; k++) {
      const f = k * sr / N;
      if (f >= FMIN && f < FMAX) { let b = 0; while (b < CELL_B - 1 && f >= CELL_F[b + 1]) b++; this.cellBand[k] = b; }
    }
    this.kc0 = 1; this.kc1 = Math.floor(2200 * N / sr);
    // Nivel de referencia (0 dB): un seno de amplitud 1 en los dos canales
    { let sw = 0; for (let i = 0; i < N; i++) sw += this.win[i]; this.ref = 10 * Math.log10(2 * (sw / 2) ** 2); }
    this.prevPh = new Float32Array(K);
    this.cells = new Float32Array(CELLS); this.chroma = new Float32Array(12); this.tickHops = 0;
    // Golpes de toda la canción (antes de las zonas), por salto: lo que sube cada frecuencia (para el pulso)
    // Afinar (zonas con tune): lo tonal de la zona, a la nota más cercana; lo demás de la zona, fuera
    this.tuning = false; this.tmasks = Array.from({ length: 4 }, () => new Float32Array(K * PB));
    this.tl = Array.from({ length: 4 }, () => new Float64Array(K)); // L re, L im, R re, R im de lo que se afina
    this.to = Array.from({ length: 4 }, () => new Float64Array(K)); // y lo afinado
    this.tph = new Float64Array(K); this.tphPrev = new Float64Array(K); this.tmag = new Float64Array(K);
    this.oph = new Float64Array(K); this.ophNew = new Float64Array(K); this.ohas = new Uint8Array(K); this.ohasNew = new Uint8Array(K);
    this.rx = 1; this.ry = 0; // afinación de la canción (vector de la desviación media; 0: La 440)
    this.flux = new Float32Array(64); this.prevL = new Float32Array(K); this.kf1 = Math.min(K - 1, Math.floor(8000 * N / sr)); this.amp = 1 / (N / 4);
    // Cada octava pesa lo mismo (si no, los platos, con muchas más frecuencias, mandarían sobre el bombo)
    this.fw = Float32Array.from({ length: K }, (_, k) => (k ? 1 / k : 0));
    this.gs = new Float32Array(K).fill(1); // ganancia de cada frecuencia, suavizada en el tiempo
    this.rev = new Uint32Array(N);
    for (let i = 0, j = 0; i < N; i++) { this.rev[i] = j; let bit = N >> 1; for (; j & bit; bit >>= 1) j ^= bit; j ^= bit; }
    this.cos = new Float64Array(N / 2); this.sin = new Float64Array(N / 2);
    for (let i = 0; i < N / 2; i++) { this.cos[i] = Math.cos(2 * Math.PI * i / N); this.sin[i] = Math.sin(2 * Math.PI * i / N); }
    this.heat = new Float64Array(HEAT_L * HEAT_F * HEAT_P);
    this.heatFrames = 0;
    // Filas del mapa de cada frecuencia (de hrow a hrow + hn - 1; hn 0: fuera). En los graves una
    // frecuencia de la FFT abarca varias filas: se reparte entre ellas (si no, quedarían filas vacías).
    this.hrow = new Int16Array(K);
    this.hn = new Uint8Array(K);
    const rowOf = (f) => Math.log(f / FMIN) / Math.log(FMAX / FMIN) * HEAT_F;
    for (let k = 1; k < K; k++) {
      const df = sr / N, lo = Math.max(FMIN, (k - 0.5) * df), hi = Math.min(FMAX, (k + 0.5) * df);
      if (hi <= lo) continue;
      const r0 = Math.max(0, Math.floor(rowOf(lo))), r1 = Math.min(HEAT_F - 1, Math.max(r0, Math.ceil(rowOf(hi)) - 1));
      this.hrow[k] = r0;
      this.hn[k] = r1 - r0 + 1;
    }
  }

  heatReset() { this.heat.fill(0); this.heatFrames = 0; }
  /** Lo del último tramo (celdas y croma) y a empezar otro. */
  takeTick() {
    const t = { cells: this.cells.slice(), chroma: this.chroma.slice(), flux: this.flux.slice(0, this.tickHops), hops: this.tickHops };
    this.cells.fill(0); this.chroma.fill(0); this.tickHops = 0;
    return t;
  }

  /**
   * { zones: [{ rects: [[p0, p1, f0, f1], …], g: volumen (veces), layer: capa ('dir' si no) }] de lo
   * que se oye, inv: oír todo menos eso, floor: cuánto suena lo demás (0…1) }. Sin zonas suena todo.
   * Dentro de una zona, los bordes suaves de dos recuadros que se tocan suman 1: sin agujero entre
   * ellos. Donde se pisan dos zonas, cuenta la media de sus volúmenes. Cada zona cuenta en las
   * máscaras de las partes de su capa; en las otras, es como si no estuviera. Las zonas con
   * neg restan: lo suyo (en su capa) se quita de lo que suena; si solo hay de esas, de todo.
   */
  set(d) {
    const { K, N, sr, targets } = this, zones = (d.zones || []).filter((z) => z.rects?.length), floor = Math.min(1, Math.max(0, d.floor || 0));
    // Con alguna zona subida, limitador a la salida (sin subidas no toca nada: sale tal cual).
    this.boost = !d.inv && zones.some((z) => !z.neg && Number(z.g) > 1.001);
    this.floor = floor;
    const gate = this.gate ||= new Float32Array(K * PB);
    gate.fill(0); this.gated = false;
    const tm = this.tmasks;
    for (const t of tm) t.fill(0);
    this.tuning = false; this.tuneMode = 0; this.scale = Array.isArray(d.scale) && d.scale.length === 12 && d.scale.some(Boolean) ? d.scale.map(Boolean) : null;
    if (!zones.length) { for (const t of targets) t.fill(1); this.settling = true; return; }
    const pos = zones.some((z) => !z.neg);
    const n = K * PB, cov = this.cov ||= new Float32Array(n);
    const sums = this.sums ||= targets.map(() => new Float32Array(n)), gsums = this.gsums ||= targets.map(() => new Float32Array(n));
    const negs = this.negs ||= targets.map(() => new Float32Array(n));
    for (let m = 0; m < 4; m++) { sums[m].fill(0); gsums[m].fill(0); negs[m].fill(0); }
    const sp = new Float32Array(PB);
    for (const z of zones) {
      const g = d.inv ? 1 : Math.max(0, Number(z.g) || 0), parts = LAYER_PARTS[z.layer] || LAYER_PARTS.dir;
      cov.fill(0);
      for (const [p0, p1, f0, f1] of z.rects) {
        for (let b = 0; b < PB; b++) {
          const p = -1 + (2 * b) / (PB - 1);
          sp[b] = (p0 <= -1 ? 1 : ss((p - p0) / EP)) * (p1 >= 1 ? 1 : 1 - ss((p - p1) / EP));
        }
        for (let k = 0; k < K; k++) {
          const f = Math.max(1, k * sr / N);
          const a = (f0 <= FMIN ? 1 : ss(Math.log2(f / f0) / EF)) * (f1 >= FMAX ? 1 : 1 - ss(Math.log2(f / f1) / EF));
          if (a <= 0) continue;
          for (let b = 0, i = k * PB; b < PB; b++, i++) cov[i] = Math.min(1, cov[i] + a * sp[b]);
        }
      }
      // Puerta: donde cubre la zona, lo que no llega a su nivel se calla (vale la más exigente)
      if (!z.neg && Number.isFinite(z.gate)) {
        const thr = 10 ** ((z.gate + this.ref) / 10);
        for (let i = 0; i < n; i++) if (cov[i] > 0.5 && thr > gate[i]) gate[i] = thr;
        this.gated = true;
      }
      // Afinar: lo suyo (en su capa) va por el afinador
      if (!z.neg && z.tune > 0 && !d.inv) {
        this.tuning = true; this.tuneMode = Math.max(this.tuneMode || 0, z.tune);
        for (let m = 0; m < 4; m++) if (parts[m]) { const t = tm[m]; for (let i = 0; i < n; i++) if (cov[i] > t[i]) t[i] = cov[i]; }
      }
      for (let m = 0; m < 4; m++) {
        if (!parts[m]) continue;
        if (z.neg) { const ng = negs[m]; for (let i = 0; i < n; i++) ng[i] = Math.min(1, ng[i] + cov[i]); continue; }
        const sum = sums[m], gsum = gsums[m];
        for (let i = 0; i < n; i++) { sum[i] += cov[i]; gsum[i] += cov[i] * g; }
      }
    }
    for (let m = 0; m < 4; m++) {
      const target = targets[m], sum = sums[m], gsum = gsums[m], ng = negs[m];
      for (let i = 0; i < n; i++) {
        const s = pos ? Math.min(1, sum[i]) : 1, g = sum[i] > 0 ? gsum[i] / sum[i] : 1;
        // Lo que se oye (con «invertir», lo de fuera), menos lo que resta.
        const keep = (d.inv && pos ? 1 - s : s) * (1 - ng[i]);
        target[i] = d.inv && pos ? floor + (1 - floor) * keep : keep * g + (1 - keep) * floor;
      }
    }
    this.settling = true;
  }

  /**
   * Afina lo de las zonas con tune: cada pico del espectro (lo tonal), con las frecuencias de
   * alrededor, se lleva a la nota más cercana (o de la escala, con tuneMode 2 y scale), con la fase
   * seguida de un tramo al siguiente; lo que no es pico (ruido, soplidos, golpes) no pasa. Lo
   * afinado se suma al espectro de salida (re, im: L y R empaquetados).
   */
  tune(cx, cy, rest) {
    const { N, H, K, sr, re, im, tmag: mag, tph, tphPrev } = this, [Lr, Li, Rr, Ri] = this.tl, [OLr, OLi, ORr, ORi] = this.to;
    // La afinación de la canción: se mueve despacio (unos 3 s) hacia la de lo que no se afina
    if (rest > 0 && (cx || cy)) { const c = Math.hypot(cx, cy); this.rx = this.rx * 0.996 + 0.004 * cx / c; this.ry = this.ry * 0.996 + 0.004 * cy / c; }
    const ref = Math.atan2(this.ry, this.rx) / (2 * Math.PI); // en semitonos (−0,5 … 0,5)
    for (const o of this.to) o.fill(0);
    this.ohasNew.fill(0);
    let mx = 0;
    for (let k = 2; k < K - 2; k++) if (mag[k] > mx) mx = mag[k];
    const thr = Math.max(mx * 0.006, 1e-9), peaks = [];
    for (let k = 2; k < K - 3; k++) {
      const v = mag[k];
      if (v > thr && v >= mag[k - 1] && v > mag[k + 1] && v >= mag[k - 2] && v > mag[k + 2]) peaks.push(k);
    }
    const scale = this.tuneMode === 2 ? this.scale : null, TAU = 2 * Math.PI;
    peaks.forEach((p, i) => {
      let dp = tph[p] - tphPrev[p] - TAU * p * H / N;
      dp -= TAU * Math.round(dp / TAU);
      const f = (p + dp * N / (TAU * H)) * sr / N;
      if (!(f > 30)) return;
      const m = 12 * Math.log2(f / 440) + 69 - ref;
      let n = Math.round(m);
      if (scale && !scale[((n % 12) + 12) % 12]) {
        // La nota de la escala más cercana
        for (let d = 1; d < 6; d++) {
          const up = scale[(((n + d) % 12) + 12) % 12], dn = scale[(((n - d) % 12) + 12) % 12];
          if (up || dn) { n = up && dn ? (m > n ? n + d : n - d) : up ? n + d : n - d; break; }
        }
      }
      const ft = 440 * 2 ** ((n + ref - 69) / 12), sh = Math.round((ft - f) * N / sr);
      const lo = Math.max(1, i ? Math.floor((peaks[i - 1] + p) / 2) + 1 : p - 3, p - 3);
      const hi = Math.min(K - 2, i + 1 < peaks.length ? Math.floor((p + peaks[i + 1]) / 2) : p + 3, p + 3);
      // Fase de la nota afinada: la de antes en su sitio, más lo que gira en un salto
      const q = p + sh;
      if (q < 1 || q > K - 2) return;
      const out = this.ohas[q] ? this.oph[q] + TAU * ft * H / sr : tph[p];
      const z = out - tph[p], c = Math.cos(z), s = Math.sin(z);
      for (let j = lo; j <= hi; j++) {
        const j2 = j + sh;
        if (j2 < 1 || j2 > K - 2) continue;
        OLr[j2] += Lr[j] * c - Li[j] * s; OLi[j2] += Lr[j] * s + Li[j] * c;
        ORr[j2] += Rr[j] * c - Ri[j] * s; ORi[j2] += Rr[j] * s + Ri[j] * c;
        this.ophNew[j2] = out - TAU * Math.round(out / TAU); this.ohasNew[j2] = 1;
      }
    });
    [this.oph, this.ophNew] = [this.ophNew, this.oph]; [this.ohas, this.ohasNew] = [this.ohasNew, this.ohas];
    this.tphPrev.set(tph);
    // A la salida: L + iR empaquetados (y sus simétricos)
    for (let k = 1; k < N / 2; k++) {
      re[k] += OLr[k] - ORi[k]; im[k] += OLi[k] + ORr[k];
      const k2 = N - k;
      re[k2] += OLr[k] + ORi[k]; im[k2] += ORr[k] - OLi[k];
    }
  }

  /** Mediana de los n primeros de tmp (los ordena). */
  median(n) {
    const a = this.tmp;
    for (let i = 1; i < n; i++) { const v = a[i]; let j = i - 1; while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; } a[j + 1] = v; }
    return a[n >> 1];
  }

  fft(re, im, inv) {
    const N = this.N, rev = this.rev;
    for (let i = 0; i < N; i++) { const j = rev[i]; if (i < j) { let t = re[i]; re[i] = re[j]; re[j] = t; t = im[i]; im[i] = im[j]; im[j] = t; } }
    for (let len = 2; len <= N; len <<= 1) {
      const half = len >> 1, step = N / len;
      for (let i = 0; i < N; i += len) {
        for (let k = 0; k < half; k++) {
          const wr = this.cos[k * step], wi = inv ? this.sin[k * step] : -this.sin[k * step];
          const a = i + k, b = a + half;
          const xr = re[b] * wr - im[b] * wi, xi = re[b] * wi + im[b] * wr;
          re[b] = re[a] - xr; im[b] = im[a] - xi; re[a] += xr; im[a] += xi;
        }
      }
    }
  }

  /** Procesa un bloque: entra estéreo, sale estéreo (con N muestras de retardo). */
  run(inL, inR, outL, outR) {
    const M = this.N - 1;
    for (let i = 0; i < inL.length; i++) {
      this.bL[this.w] = inL[i]; this.bR[this.w] = inR[i]; this.w = (this.w + 1) & M;
      let l = this.qL[this.q], r = this.qR[this.q]; this.q++;
      if (this.boost || this.lg < 1) {
        // Limitador de picos: baja al momento lo que pasaría de LIM y vuelve poco a poco.
        const peak = Math.max(Math.abs(l), Math.abs(r)), want = peak * this.lg > LIM ? LIM / peak : 1;
        this.lg = want < this.lg ? want : Math.min(1, this.lg + (1 - this.lg) * this.rel);
        if (!this.boost && this.lg > 0.9999) this.lg = 1;
        l *= this.lg; r *= this.lg;
      }
      outL[i] = l; outR[i] = r;
      if (++this.hop === this.H) { this.hop = 0; this.frame(); this.q = 0; }
    }
  }

  frame() {
    const { N, H, K, D, KF, re, im, win, masks, targets, gs, mags, tmp } = this, M = N - 1, T = 2 * D + 1;
    // Los dos canales en una sola FFT compleja: L en la parte real, R en la imaginaria.
    for (let i = 0; i < N; i++) { const j = (this.w + i) & M; re[i] = this.bL[j] * win[i]; im[i] = this.bR[j] * win[i]; }
    this.fft(re, im, false);
    // Se guarda (espectro y magnitudes) y se trabaja con el de hace D tramos, que ya tiene delante
    // los D siguientes para saber si lo suyo dura o es un golpe.
    const t = this.t++, slot = this.spec[t % (D + 1)], row = (t % T) * K;
    slot.set(re); slot.set(im, N);
    for (let k = 0; k < K; k++) {
      const k2 = (N - k) & M, lr = re[k] + re[k2], li = im[k] - im[k2], rr = im[k] + im[k2], ri = re[k2] - re[k];
      mags[row + k] = Math.sqrt((lr * lr + li * li + rr * rr + ri * ri) / 4);
    }
    const old = this.spec[(t + 1) % (D + 1)], crow = (((t - D) % T) + T) % T * K;
    re.set(old.subarray(0, N)); im.set(old.subarray(N));
    if (this.settling) { // hacia las máscaras nuevas, sin chasquidos
      let d = 0;
      for (let m = 0; m < 4; m++) {
        const mask = masks[m], target = targets[m];
        for (let i = 0; i < mask.length; i++) { const x = target[i] - mask[i]; mask[i] += x * 0.5; if (Math.abs(x) > d) d = Math.abs(x); }
      }
      if (d < 1e-4) { for (let m = 0; m < 4; m++) masks[m].set(targets[m]); this.settling = false; }
    }
    const [m0, m1, m2, m3] = masks, heat = this.heat, FP = HEAT_F * HEAT_P, cells = this.cells, chroma = this.chroma;
    let energy = 0, flux = 0, cx = 0, cy = 0, rest = 0;
    const tuning = this.tuning;
    for (let k = 0; k <= N / 2; k++) {
      const k2 = (N - k) & M;
      const lr = (re[k] + re[k2]) / 2, li = (im[k] - im[k2]) / 2;
      const rr = (im[k] + im[k2]) / 2, ri = (re[k2] - re[k]) / 2;
      const pl = lr * lr + li * li, pr = rr * rr + ri * ri, tot = pl + pr;
      let coh = 1, p = 0, q = 0;
      if (tot > 1e-18) {
        p = (pr - pl) / tot;
        const m = Math.sqrt(pl * pr);
        if (m > 1e-4 * tot) { coh = Math.max(0, (lr * rr + li * ri) / m); coh *= coh; }
        // Golpe o sostenido: lo que dura sale en la mediana en el tiempo; un golpe, en la de las frecuencias.
        for (let r = 0; r < T; r++) tmp[r] = mags[r * K + k];
        const h = this.median(T);
        const lo = Math.max(0, k - KF), hi = Math.min(K - 1, k + KF);
        for (let j = lo; j <= hi; j++) tmp[j - lo] = mags[crow + j];
        const pc = this.median(hi - lo + 1);
        q = pc * pc / (pc * pc + h * h + 1e-30);
      }
      if (k >= 2 && k <= this.kf1) {
        // Golpe: lo que sube (en escala comprimida) cada frecuencia de un salto al siguiente
        const L = Math.log1p(1000 * Math.sqrt(tot) * this.amp);
        if (L > this.prevL[k]) flux += (L - this.prevL[k]) * this.fw[k];
        this.prevL[k] = L;
      }
      const hn = this.hn[k];
      if (hn && tot > 1e-18) {
        const col = Math.min(HEAT_P - 1, Math.floor((p + 1) / 2 * HEAT_P)), e = tot / hn;
        for (let r = this.hrow[k], end = r + hn; r < end; r++) {
          const i = r * HEAT_P + col;
          heat[i] += coh * e;
          heat[FP + i] += (1 - coh) * e;
          heat[2 * FP + i] += q * e;
        }
        energy += tot;
      }
      const o = k * PB, x = (p + 1) / 2 * (PB - 1), b = Math.min(PB - 2, Math.floor(x)), u = x - b, i0 = o + b, i1 = i0 + 1;
      const at = (m) => m[i0] * (1 - u) + m[i1] * u;
      let g = coh * ((1 - q) * at(m0) + q * at(m1)) + (1 - coh) * ((1 - q) * at(m2) + q * at(m3));
      if (this.gated) {
        const thr = Math.max(this.gate[i0], this.gate[i1]);
        // Rodilla de 6 dB: del todo por encima del umbral, nada 6 dB por debajo
        if (thr > 0 && tot < thr) { const f = Math.max(0, 1 + Math.log10((tot + 1e-30) / thr) / 0.6); g = this.floor + (g - this.floor) * f; }
      }
      const gk = gs[k] = gs[k] * 0.4 + g * 0.6;
      let keep = gk;
      if (tuning && tot > 1e-18) {
        // De lo de la zona: lo sostenido se afina; los golpes y el resto de la zona, fuera
        const [t0, t1, t2, t3] = this.tmasks, zs = (1 - q) * (coh * at(t0) + (1 - coh) * at(t2)), za = zs + q * (coh * at(t1) + (1 - coh) * at(t3));
        const fz = gk * zs, [a, b, c, e] = this.tl;
        a[k] = lr * fz; b[k] = li * fz; c[k] = rr * fz; e[k] = ri * fz;
        this.tmag[k] = Math.sqrt(tot) * fz;
        this.tph[k] = Math.atan2(li + ri, lr + rr);
        keep = gk * Math.max(0, 1 - za);
        // La afinación de la canción, de lo que no se afina
        rest += tot * (1 - za);
      } else if (tuning) { this.tl[0][k] = this.tl[1][k] = this.tl[2][k] = this.tl[3][k] = 0; this.tmag[k] = 0; this.tph[k] = 0; }
      const cb = this.cellBand[k];
      if (cb >= 0 && tot > 1e-18) {
        const i = cb * CELL_P + Math.min(CELL_P - 1, Math.floor((p + 1) / 2 * CELL_P)), CL = CELL_B * CELL_P;
        cells[i] += coh * (1 - q) * tot; cells[CL + i] += (1 - coh) * (1 - q) * tot; cells[2 * CL + i] += q * tot;
      }
      if (k >= this.kc0 && k <= this.kc1) {
        // Croma de lo que sale: la nota, por la frecuencia instantánea (lo que gira la fase de un tramo a otro).
        const ph = Math.atan2(li + ri, lr + rr);
        let dp = ph - this.prevPh[k] - Math.PI * 2 * k * H / N;
        this.prevPh[k] = ph;
        dp -= 2 * Math.PI * Math.round(dp / (2 * Math.PI));
        const f = (k + dp * N / (2 * Math.PI * H)) * this.sr / N, e = gk * gk * tot;
        if (f > 45 && e > 1e-14) {
          const m = 12 * Math.log2(f / 440) + 69, n = Math.round(m), w = 1 - Math.min(1, Math.abs(m - n) * 2); // lejos de una nota, cuenta menos
          chroma[((n % 12) + 12) % 12] += e * w;
          if (tuning) { const wt = tot * (keep / (gk || 1)); cx += wt * Math.cos(2 * Math.PI * (m - n)); cy += wt * Math.sin(2 * Math.PI * (m - n)); }
        }
      }
      // La misma ganancia real en k y en N-k: L y R siguen siendo reales al volver.
      re[k] *= keep; im[k] *= keep;
      if (k > 0 && k < N / 2) { re[k2] *= keep; im[k2] *= keep; }
    }
    if (tuning) this.tune(cx, cy, rest);
    if (energy > 1e-6) this.heatFrames++; // con sonido (lo de antes de esto también suma, pero casi nada)
    if (this.tickHops < this.flux.length) this.flux[this.tickHops] = flux;
    this.tickHops++;
    this.fft(re, im, true);
    const s = 0.5 / N; // Hann con salto N/4 suma 2
    for (let i = 0; i < N; i++) { this.oL[i] += re[i] * win[i] * s; this.oR[i] += im[i] * win[i] * s; }
    this.qL.set(this.oL.subarray(0, H)); this.qR.set(this.oR.subarray(0, H));
    this.oL.copyWithin(0, H); this.oR.copyWithin(0, H); this.oL.fill(0, N - H); this.oR.fill(0, N - H);
  }
}
