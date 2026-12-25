// En el coche: los botones multimedia (volante, auriculares, pantalla bloqueada) y el «modo coche», una
// pantalla con lo justo y botones enormes. No sabe nada del reproductor: lo que suena y lo que se puede
// hacer le llega en api = { info(), act(acción, valor), setting(clave) } (ver app.js).
//
// Botones multimedia: el audio de Spotify o YouTube suena dentro de su marco, y el navegador manda los
// botones a ese marco (por eso «siguiente» hacía cosas raras en Spotify). Si la página misma tiene algo
// sonando, los manda a la página: aquí suena un silencio (en bucle, mientras suena la canción) y la
// página dice qué suena (título, artista, la lista) y qué hacer con cada botón.

/** Un WAV de silencio de s segundos (8 kHz, 8 bits). */
export function silentWav(s = 6) {
  const n = 8000 * s, b = new Uint8Array(44 + n), v = new DataView(b.buffer);
  const str = (o, t) => [...t].forEach((c, i) => { b[o + i] = c.charCodeAt(0); });
  str(0, 'RIFF'); v.setUint32(4, 36 + n, true); str(8, 'WAVE'); str(12, 'fmt ');
  v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, 8000, true); v.setUint32(28, 8000, true); v.setUint16(32, 1, true); v.setUint16(34, 8, true);
  str(36, 'data'); v.setUint32(40, n, true);
  b.fill(128, 44); // 8 bits sin signo: 128 es el cero
  return URL.createObjectURL(new Blob([b], { type: 'audio/wav' }));
}

/** Los botones multimedia. Devuelve { update() }: a llamar cada poco (dice qué suena y por dónde va). */
export function mediaKeys(api) {
  const ms = navigator.mediaSession;
  if (!ms || typeof MediaMetadata === 'undefined') return { update() {} };
  let keeper = null, last = '', pos = 0;
  const set = (a, fn) => { try { ms.setActionHandler(a, fn); } catch { /* el navegador no lo tiene */ } };
  set('play', () => api.act('play'));
  set('pause', () => api.act('pause'));
  set('stop', () => api.act('pause'));
  set('nexttrack', () => api.act('next'));
  set('previoustrack', () => api.act('prev'));
  set('seekbackward', (d) => api.act('seek', -(d?.seekOffset || 10)));
  set('seekforward', (d) => api.act('seek', d?.seekOffset || 10));
  set('seekto', (d) => { if (Number.isFinite(d?.seekTime)) api.act('seekTo', d.seekTime); });
  const art = ['192', '512'].map((s) => ({ src: new URL(`icons/icon-${s}.png`, location.href).href, sizes: `${s}x${s}`, type: 'image/png' }));
  return {
    update() {
      const i = api.info();
      if (!i.song) {
        if (keeper && !keeper.paused) keeper.pause();
        ms.playbackState = 'none';
        return;
      }
      if (i.playing) {
        keeper ||= Object.assign(new Audio(silentWav()), { loop: true, preload: 'auto' });
        if (keeper.paused) keeper.play().catch(() => {}); // sin un toque antes en la página, el navegador no deja: a la próxima
      } else if (keeper && !keeper.paused) keeper.pause();
      ms.playbackState = i.playing ? 'playing' : 'paused';
      const key = `${i.song}|${i.title}|${i.where}`;
      if (key !== last) {
        last = key;
        try { ms.metadata = new MediaMetadata({ title: i.title, artist: i.artist || '', album: i.where || 'ChordBook', artwork: art }); } catch { /* sin metadatos */ }
      }
      // Por dónde va (la barra de la pantalla bloqueada y del coche): solo si cambia de verdad
      if (i.dur > 0 && Math.abs(i.t - pos) > 0.9) {
        pos = i.t;
        try { ms.setPositionState({ duration: i.dur, position: Math.max(0, Math.min(i.t, i.dur)), playbackRate: 1 }); } catch { /* sin barra */ }
      }
    },
  };
}

const fmt = (t) => `${Math.floor(t / 60)}:${String(Math.floor(t % 60)).padStart(2, '0')}`;
const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const SVG = {
  prev: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 5h2v14H6zM20 5v14L9 12z"/></svg>',
  next: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 5h2v14h-2zM4 5v14l11-7z"/></svg>',
  back: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 6v12l-8-6zM21 6v12l-8-6z"/></svg>',
  fwd: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6v12l8-6zM13 6v12l8-6z"/></svg>',
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5l12 7-12 7z"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h4v14H7zM13 5h4v14h-4z"/></svg>',
};

/**
 * El modo coche: pantalla completa, oscura, con lo que suena y cinco botones enormes. Devuelve
 * { open(por), close(), on }. por: 'manual' | 'cargador' | 'velocidad' (lo dice al abrir).
 */
export function carMode(api) {
  let el = null, timer = 0, lock = null, was = '';
  const wake = async () => {
    try { if (el && document.visibilityState === 'visible' && !lock) { lock = await navigator.wakeLock?.request('screen'); lock?.addEventListener('release', () => { lock = null; }); } } catch { lock = null; }
  };
  const onVis = () => { if (document.visibilityState === 'visible') { wake(); draw(); } };
  function draw() {
    if (!el) return;
    const i = api.info();
    const html = `${i.song ? 1 : 0}|${i.title}|${i.artist}|${i.where}|${i.sec}|${i.nextTitle}|${i.playing}|${i.voice?.can}|${i.voice?.on}|${i.auto}|${i.canPrev}|${i.canNext}`;
    if (html !== was) {
      was = html;
      el.querySelector('.car-where').textContent = i.where || 'ChordBook';
      el.querySelector('.car-title').textContent = i.song ? i.title : 'Nada sonando';
      el.querySelector('.car-artist').textContent = i.song ? i.artist : 'Abre una canción, un cancionero o un bolo y dale a ▶';
      const sec = el.querySelector('.car-sec');
      sec.textContent = i.sec || '';
      sec.hidden = !i.sec;
      const nx = el.querySelector('.car-after');
      nx.textContent = i.nextTitle ? `Después: ${i.nextTitle}` : '';
      nx.hidden = !i.nextTitle;
      const pb = el.querySelector('[data-car=toggle]');
      pb.innerHTML = i.playing ? SVG.pause : SVG.play;
      pb.setAttribute('aria-label', i.playing ? 'Pausa' : 'Reproducir');
      pb.disabled = !i.song;
      el.querySelector('[data-car=prev]').disabled = !i.song;
      el.querySelector('[data-car=next]').disabled = !i.canNext;
      for (const k of ['back', 'fwd']) el.querySelector(`[data-car=${k}]`).disabled = !i.song;
      const v = el.querySelector('[data-car=voice]');
      v.hidden = !i.voice?.can;
      v.setAttribute('aria-pressed', String(!i.voice?.on));
      const a = el.querySelector('[data-car=auto]');
      a.setAttribute('aria-pressed', String(!!i.auto));
    }
    const d = i.dur || 0, t = Math.min(i.t || 0, d || Infinity);
    el.querySelector('.car-t').textContent = i.song ? fmt(t) : '';
    el.querySelector('.car-d').textContent = d ? fmt(d) : '';
    el.querySelector('.car-track i').style.transform = `scaleX(${d ? Math.min(1, t / d) : 0})`;
  }
  function open(by = 'manual') {
    if (el) return;
    api.act('ready'); // el reproductor abierto (con lo de la pantalla o lo último que sonaba)
    el = document.createElement('div');
    el.className = 'car';
    el.id = 'car';
    el.setAttribute('role', 'dialog');
    el.setAttribute('aria-modal', 'true');
    el.setAttribute('aria-label', 'Modo coche');
    el.innerHTML = `
      <div class="car-top"><span class="car-ico" aria-hidden="true">🚗</span><span class="car-where"></span><button class="car-exit" data-car="exit">Salir</button></div>
      <div class="car-now">
        <div class="car-title"></div>
        <div class="car-artist"></div>
        <div class="car-meta"><span class="car-sec" hidden></span><span class="car-after" hidden></span></div>
      </div>
      <div class="car-bar"><span class="car-t"></span><div class="car-track"><i></i></div><span class="car-d"></span></div>
      <div class="car-side">
        <div class="car-keys">
          <button class="car-k car-prev" data-car="prev" aria-label="Canción anterior (o al principio)">${SVG.prev}<span>Anterior</span></button>
          <button class="car-k car-back" data-car="back" aria-label="10 segundos atrás">${SVG.back}<span>10 s</span></button>
          <button class="car-k car-play" data-car="toggle" aria-label="Reproducir">${SVG.play}</button>
          <button class="car-k car-fwd" data-car="fwd" aria-label="10 segundos adelante">${SVG.fwd}<span>10 s</span></button>
          <button class="car-k car-next" data-car="next" aria-label="Canción siguiente">${SVG.next}<span>Siguiente</span></button>
        </div>
        <div class="car-opt">
          <button class="car-chip" data-car="voice" aria-pressed="false" hidden>🎤 Quitar la voz</button>
          <button class="car-chip" data-car="auto" aria-pressed="true">↪ Seguir con la siguiente</button>
        </div>
      </div>`;
    el.addEventListener('click', (e) => {
      const b = e.target.closest('[data-car]');
      if (!b || b.disabled) return;
      const a = b.dataset.car;
      navigator.vibrate?.(12);
      if (a === 'exit') return close();
      if (a === 'back') api.act('seek', -10);
      else if (a === 'fwd') api.act('seek', 10);
      else api.act(a);
      setTimeout(draw, 60);
      setTimeout(draw, 400);
    });
    document.body.append(el);
    document.body.classList.add('car-on');
    if (by === 'manual') document.documentElement.requestFullscreen?.({ navigationUI: 'hide' }).catch(() => {});
    else api.toast?.(by === 'cargador' ? 'Modo coche: al enchufar el cargador' : 'Modo coche: vas en coche');
    was = '';
    draw();
    timer = setInterval(draw, 250);
    wake();
    document.addEventListener('visibilitychange', onVis);
    el.querySelector('[data-car=toggle]').focus({ preventScroll: true });
  }
  function close() {
    if (!el) return;
    clearInterval(timer);
    document.removeEventListener('visibilitychange', onVis);
    lock?.release().catch(() => {});
    lock = null;
    el.remove();
    el = null;
    document.body.classList.remove('car-on');
    if (document.fullscreenElement) document.exitFullscreen?.().catch(() => {});
    api.closed?.();
  }
  window.addEventListener('keydown', (e) => { if (el && e.key === 'Escape') close(); });
  return { open, close, get on() { return !!el; } };
}

/**
 * Abrir el modo coche solo: al enchufar el cargador o al ir a más de 20 km/h (con la ubicación, solo con
 * la app delante). Lo que se active está en api.setting('carCharge') y api.setting('carSpeed'). Si se sale
 * a mano, no vuelve a abrirse solo hasta el próximo enchufe o, por la velocidad, en media hora.
 */
export function carTriggers(api, car) {
  let quietUntil = 0, watch = null, fast = 0;
  // Cargador
  navigator.getBattery?.().then((bat) => {
    let was = bat.charging;
    bat.addEventListener('chargingchange', () => {
      if (bat.charging && !was && api.setting('carCharge') && !car.on) car.open('cargador');
      was = bat.charging;
    });
  }).catch(() => {});
  // Velocidad
  const stop = () => { if (watch != null) navigator.geolocation.clearWatch(watch); watch = null; fast = 0; };
  const start = () => {
    if (watch != null || !navigator.geolocation || !api.setting('carSpeed') || document.visibilityState !== 'visible') return;
    watch = navigator.geolocation.watchPosition((p) => {
      const v = p.coords.speed; // m/s (null si no se sabe)
      fast = Number.isFinite(v) && v > 5.6 ? fast + 1 : 0; // > 20 km/h dos veces seguidas
      if (fast >= 2 && !car.on && Date.now() > quietUntil) car.open('velocidad');
    }, () => stop(), { enableHighAccuracy: true, maximumAge: 5000, timeout: 30000 });
  };
  document.addEventListener('visibilitychange', () => (document.visibilityState === 'visible' ? start() : stop()));
  start();
  return {
    /** Tras cambiar los ajustes. */
    refresh() { stop(); start(); },
    /** Se ha salido del modo coche a mano: un rato sin abrirse solo. */
    quiet() { quietUntil = Date.now() + 30 * 60 * 1000; fast = 0; },
  };
}
