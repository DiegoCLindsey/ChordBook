// Afinador: detección de tono por el micrófono (algoritmo YIN) y su ventana.
// La parte de cálculo no toca el navegador, para poder probarla con señales generadas.

/**
 * Frecuencia fundamental de un trozo de señal, o null si no hay una nota clara.
 * Devuelve { freq, clarity } (clarity 0-1). Admite desde el Si grave del bajo de 5 cuerdas.
 */
export function detectPitch(buf, sampleRate, { minFreq = 27, maxFreq = 1400, threshold = 0.15 } = {}) {
  let rms = 0;
  for (let i = 0; i < buf.length; i++) rms += buf[i] * buf[i];
  rms = Math.sqrt(rms / buf.length);
  if (rms < 0.006) return null; // silencio o ruido de fondo

  // A media frecuencia de muestreo basta (las notas de cuerda no pasan de ~1,3 kHz) y va 4 veces más rápido.
  let x = buf;
  let sr = sampleRate;
  if (sr >= 32000) {
    x = new Float32Array(buf.length >> 1);
    for (let i = 0; i < x.length; i++) x[i] = (buf[2 * i] + buf[2 * i + 1]) / 2;
    sr /= 2;
  }
  const tauMax = Math.min(Math.floor(sr / minFreq), Math.floor(x.length / 2));
  const tauMin = Math.max(2, Math.floor(sr / maxFreq));
  const w = x.length - tauMax;
  const d = new Float32Array(tauMax + 1);
  for (let tau = 1; tau <= tauMax; tau++) {
    let sum = 0;
    for (let j = 0; j < w; j++) {
      const diff = x[j] - x[j + tau];
      sum += diff * diff;
    }
    d[tau] = sum;
  }
  // Diferencia normalizada acumulada.
  d[0] = 1;
  let running = 0;
  for (let tau = 1; tau <= tauMax; tau++) {
    running += d[tau];
    d[tau] = running ? (d[tau] * tau) / running : 1;
  }
  let tau = -1;
  for (let t = tauMin; t <= tauMax; t++) {
    if (d[t] < threshold) {
      while (t + 1 <= tauMax && d[t + 1] < d[t]) t++;
      tau = t;
      break;
    }
  }
  if (tau < 0) {
    let best = tauMin;
    for (let t = tauMin; t <= tauMax; t++) if (d[t] < d[best]) best = t;
    if (d[best] > 0.35) return null;
    tau = best;
  }
  // Interpolación parabólica para afinar por debajo de una muestra.
  let exact = tau;
  if (tau > 1 && tau < tauMax) {
    const a = d[tau - 1], b = d[tau], c = d[tau + 1];
    const den = a - 2 * b + c;
    if (den) exact = tau + (a - c) / (2 * den);
  }
  return { freq: sr / exact, clarity: Math.max(0, 1 - d[tau]) };
}

export const midiFreq = (midi, a4 = 440) => a4 * 2 ** ((midi - 69) / 12);

/** Nota más cercana: { midi, pc, octave, cents } (cents de −50 a +50). */
export function noteOf(freq, a4 = 440) {
  const m = 69 + 12 * Math.log2(freq / a4);
  const midi = Math.round(m);
  return { midi, pc: ((midi % 12) + 12) % 12, octave: Math.floor(midi / 12) - 1, cents: (m - midi) * 100 };
}

/** Cents de una frecuencia respecto a una nota MIDI (negativo: está baja). */
export const centsFrom = (freq, midi, a4 = 440) => 1200 * Math.log2(freq / midiFreq(midi, a4));

/** Afinaciones: cuerdas en MIDI, de la más grave a la más aguda. */
export const TUNINGS = [
  { id: 'guitar', group: 'Guitarra', name: 'Estándar', strings: [40, 45, 50, 55, 59, 64] },
  { id: 'guitar-dropd', group: 'Guitarra', name: 'Drop D', strings: [38, 45, 50, 55, 59, 64] },
  { id: 'guitar-half', group: 'Guitarra', name: 'Medio tono abajo', strings: [39, 44, 49, 54, 58, 63] },
  { id: 'guitar-openg', group: 'Guitarra', name: 'Open G', strings: [38, 43, 50, 55, 59, 62] },
  { id: 'guitar-dadgad', group: 'Guitarra', name: 'DADGAD', strings: [38, 45, 50, 55, 57, 62] },
  { id: 'bass4', group: 'Bajo', name: '4 cuerdas', strings: [28, 33, 38, 43] },
  { id: 'bass5', group: 'Bajo', name: '5 cuerdas', strings: [23, 28, 33, 38, 43] },
  { id: 'bass-dropd', group: 'Bajo', name: 'Drop D', strings: [26, 33, 38, 43] },
  { id: 'ukulele', group: 'Ukelele', name: 'Estándar (GCEA)', strings: [67, 60, 64, 69] },
  { id: 'chromatic', group: 'Cromático', name: 'Cualquier nota', strings: [] },
];

/** Cuerda más cercana a una frecuencia (índice), por distancia en cents. */
export function nearestString(freq, strings, a4 = 440) {
  let best = -1;
  let bestDist = Infinity;
  strings.forEach((m, i) => {
    const dist = Math.abs(centsFrom(freq, m, a4));
    if (dist < bestDist) { bestDist = dist; best = i; }
  });
  return best;
}

// ---------- Ventana del afinador ----------

const IN_TUNE = 5; // cents

/**
 * Abre el afinador sobre lo que se esté viendo.
 * opts: { name(pc) → nombre de la nota, prefs: { tuning, a4 }, savePrefs(prefs), esc }
 */
export function openTuner({ name, prefs = {}, savePrefs = () => {}, esc = (s) => s }) {
  let tuning = TUNINGS.find((t) => t.id === prefs.tuning) || TUNINGS[0];
  let a4 = Math.min(450, Math.max(430, Number(prefs.a4) || 440));
  let locked = -1; // cuerda elegida a mano; −1 = automática
  const dlg = document.createElement('dialog');
  dlg.className = 'tuner-dlg';
  const groups = [...new Set(TUNINGS.map((t) => t.group))];
  dlg.innerHTML = `
    <div class="tuner">
      <header class="tuner-bar">
        <h2>Afinador</h2>
        <button class="icon-btn" data-act="close" aria-label="Cerrar">✕</button>
      </header>
      <label class="tuner-sel"><span class="sr-only">Afinación</span>
        <select id="tn-tuning">${groups.map((g) => `<optgroup label="${esc(g)}">${TUNINGS.filter((t) => t.group === g).map((t) => `<option value="${t.id}">${esc(g === 'Cromático' ? 'Cromático' : `${g} · ${t.name}`)}</option>`).join('')}</optgroup>`).join('')}</select>
      </label>
      <div class="tuner-face" id="tn-face" data-state="idle">
        <div class="gauge" aria-hidden="true">
          <div class="ticks">${Array.from({ length: 11 }, (_, i) => `<i style="--a:${(i - 5) * 9}deg"></i>`).join('')}</div>
          <div class="needle" id="tn-needle"></div>
        </div>
        <div class="tuner-note"><span id="tn-note">—</span><sub id="tn-oct"></sub></div>
        <div class="tuner-cents" id="tn-cents" aria-live="polite">Toca una cuerda</div>
        <div class="tuner-hz" id="tn-hz"></div>
      </div>
      <div class="tuner-strings" id="tn-strings"></div>
      <div class="tuner-foot">
        <div class="stepper" role="group" aria-label="Frecuencia de referencia">
          <button class="icon-btn" data-act="a4down" aria-label="Bajar La de referencia">−</button>
          <span class="stepper-val"><span id="tn-a4"></span><small>La (Hz)</small></span>
          <button class="icon-btn" data-act="a4up" aria-label="Subir La de referencia">+</button>
        </div>
        <button class="btn" data-act="tone" id="tn-tone">Tono de referencia</button>
      </div>
      <p class="tuner-msg" id="tn-msg" hidden></p>
    </div>`;
  document.body.append(dlg);
  const $ = (s) => dlg.querySelector(s);
  $('#tn-tuning').value = tuning.id;

  const label = (midi) => `${esc(name(((midi % 12) + 12) % 12))}<sub>${Math.floor(midi / 12) - 1}</sub>`;
  const drawStrings = () => {
    $('#tn-strings').innerHTML = tuning.strings.length
      ? tuning.strings.map((m, i) => `<button class="tn-string${locked === i ? ' locked' : ''}" data-i="${i}" aria-pressed="${locked === i}">${label(m)}</button>`).join('')
        + `<button class="tn-string auto${locked < 0 ? ' locked' : ''}" data-i="-1" aria-pressed="${locked < 0}">Auto</button>`
      : '';
    $('#tn-a4').textContent = a4;
    $('#tn-tone').hidden = !tuning.strings.length;
  };
  drawStrings();
  const persist = () => savePrefs({ tuning: tuning.id, a4 });

  // --- Audio ---
  let ctx = null;
  let stream = null;
  let analyser = null;
  let buf = null;
  let raf = 0;
  let recent = [];
  let shown = null; // cents suavizados
  let lastHeard = 0;
  let current = -1; // cuerda que se está afinando
  let osc = null;

  const face = $('#tn-face');
  const setIdle = () => {
    face.dataset.state = 'idle';
    $('#tn-cents').textContent = tuning.strings.length ? 'Toca una cuerda' : 'Toca una nota';
    $('#tn-needle').style.setProperty('--a', '0deg');
    shown = null;
    if (locked < 0) { current = -1; dlg.querySelectorAll('.tn-string').forEach((b) => b.classList.remove('active')); }
  };

  const show = (freq) => {
    let target;
    if (tuning.strings.length) {
      current = locked >= 0 ? locked : nearestString(freq, tuning.strings, a4);
      target = tuning.strings[current];
    } else target = noteOf(freq, a4).midi;
    let cents = centsFrom(freq, target, a4);
    shown = shown == null || Math.abs(cents - shown) > 40 ? cents : shown + 0.35 * (cents - shown);
    cents = shown;
    $('#tn-note').textContent = name(((target % 12) + 12) % 12);
    $('#tn-oct').textContent = Math.floor(target / 12) - 1;
    const c = Math.round(cents);
    const ok = Math.abs(cents) <= IN_TUNE;
    face.dataset.state = ok ? 'ok' : cents < 0 ? 'low' : 'high';
    $('#tn-cents').textContent = ok ? 'Afinada' : Math.abs(cents) > 60
      ? (cents < 0 ? 'Muy baja: aprieta' : 'Muy alta: afloja')
      : `${c > 0 ? '+' : '−'}${Math.abs(c)} cents · ${cents < 0 ? 'aprieta ▲' : 'afloja ▼'}`;
    $('#tn-hz').textContent = `${freq.toFixed(1)} Hz`;
    $('#tn-needle').style.setProperty('--a', `${Math.max(-50, Math.min(50, cents)) * 0.9}deg`);
    dlg.querySelectorAll('.tn-string').forEach((b) => b.classList.toggle('active', Number(b.dataset.i) === current));
  };

  const loop = () => {
    analyser.getFloatTimeDomainData(buf);
    const p = osc ? null : detectPitch(buf, ctx.sampleRate);
    const now = performance.now();
    if (p && p.clarity > 0.8) {
      recent.push(p.freq);
      if (recent.length > 5) recent.shift();
      // Mediana de las últimas lecturas: quita saltos de octava sueltos.
      const sorted = [...recent].sort((a, b) => a - b);
      show(sorted[sorted.length >> 1]);
      lastHeard = now;
    } else if (now - lastHeard > 700 && face.dataset.state !== 'idle') {
      recent = [];
      setIdle();
    }
    raf = requestAnimationFrame(loop);
  };

  const message = (txt) => { const m = $('#tn-msg'); m.textContent = txt; m.hidden = !txt; };

  const start = async () => {
    if (!navigator.mediaDevices?.getUserMedia) return message('Este navegador no deja usar el micrófono.');
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
    } catch (e) {
      return message(e?.name === 'NotAllowedError'
        ? 'Sin permiso para el micrófono. Actívalo en los ajustes del navegador para esta web y vuelve a abrir el afinador.'
        : 'No se pudo abrir el micrófono.');
    }
    if (!dlg.open) { stream.getTracks().forEach((t) => t.stop()); return; }
    ctx = new (window.AudioContext || window.webkitAudioContext)();
    await ctx.resume?.();
    analyser = ctx.createAnalyser();
    analyser.fftSize = 8192; // ~170 ms a 48 kHz: suficiente para el Si grave del bajo
    buf = new Float32Array(analyser.fftSize);
    ctx.createMediaStreamSource(stream).connect(analyser);
    raf = requestAnimationFrame(loop);
  };

  const playTone = () => {
    if (!ctx) return;
    const i = current >= 0 ? current : locked >= 0 ? locked : 0;
    const midi = tuning.strings[i];
    osc?.stop();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = 'triangle';
    // Las cuerdas graves se oyen mal por el altavoz del móvil: se toca una octava más arriba.
    o.frequency.value = midiFreq(midi < 40 ? midi + 24 : midi < 48 ? midi + 12 : midi, a4);
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.3, ctx.currentTime + 0.03);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 1.8);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 1.9);
    osc = o;
    o.onended = () => { if (osc === o) osc = null; recent = []; };
  };

  const close = () => dlg.close();
  dlg.addEventListener('close', () => {
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
    ctx?.close?.();
    dlg.remove();
  });
  dlg.addEventListener('click', (e) => {
    if (e.target === dlg) return close();
    const s = e.target.closest('.tn-string');
    if (s) { locked = Number(s.dataset.i); shown = null; recent = []; drawStrings(); return; }
    const b = e.target.closest('[data-act]');
    if (!b) return;
    if (b.dataset.act === 'close') close();
    else if (b.dataset.act === 'a4up' || b.dataset.act === 'a4down') {
      a4 = Math.min(450, Math.max(430, a4 + (b.dataset.act === 'a4up' ? 1 : -1)));
      drawStrings();
      persist();
    } else if (b.dataset.act === 'tone') playTone();
  });
  $('#tn-tuning').addEventListener('change', (e) => {
    tuning = TUNINGS.find((t) => t.id === e.target.value) || TUNINGS[0];
    locked = -1;
    drawStrings();
    setIdle();
    persist();
  });
  dlg.showModal();
  setIdle();
  start();
  return dlg;
}
