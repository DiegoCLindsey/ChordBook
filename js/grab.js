/**
 * Marcador «→ ChordBook»: un enlace que se arrastra a la barra de marcadores del navegador (en
 * el PC). En la página de una canción (Ultimate Guitar, La Cuerda, Cifra Club… o cualquier web,
 * con el texto seleccionado) se pulsa y abre ChordBook con la canción en el editor, para
 * revisarla y guardarla.
 *
 * El marcador lleva dentro el código de grabPage, encodeImport y sendTo (por eso no usan nada
 * de fuera): la canción viaja en la dirección, tras «#/import/», en base64url.
 */

/** Lo que hay en la página: { title, artist, text, url } (text vacío si no se encuentra). */
export function grabPage(doc, loc) {
  const host = String(loc.hostname || '').replace(/^www\./, '');
  const txt = (el) => (el ? String(el.innerText ?? el.textContent ?? '') : '');
  const one = (s) => txt(doc.querySelector(s)).replace(/\s+/g, ' ').trim();
  const tidy = (s) => String(s || '').replace(/\r\n?/g, '\n').replace(/ /g, ' ')
    .replace(/[ \t]+$/gm, '').replace(/^\s*\n/, '').replace(/\s+$/, '');
  // Títulos en mayúsculas (Ultimate Guitar): «LET IT BE» → «Let It Be».
  const caps = (s) => (s && s === s.toUpperCase() && /[A-Z]/.test(s)
    ? s.toLowerCase().replace(/(^|[\s(¿¡"'-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase()) : s);
  const words = /\s*(?:\b(?:acordes|letra|chords?|tabs?|tablatura|cifra|ver(?:sion|sión)?\s*\d+|para guitarra|y)\b\s*)+$/i;
  let title = '';
  let artist = '';
  let body = '';

  if (/ultimate-guitar\.com$/.test(host)) {
    try {
      const d = JSON.parse(doc.querySelector('.js-store').getAttribute('data-content')).store.page.data;
      body = d.tab_view.wiki_tab.content.replace(/\[\/?tab\]/g, '').replace(/\[ch\]([^[]*)\[\/ch\]/g, '$1');
      title = d.tab.song_name || '';
      artist = d.tab.artist_name || '';
    } catch (e) { /* página nueva: se lee lo que se ve */ }
    const m = /^(.+?)\s+(?:(?:official|ukulele|bass|power)\s+)?(?:chords|tabs?)\b.*?\bby\s+(.+?)\s+@/i.exec(doc.title || '');
    if (m) { title = title || m[1]; artist = artist || m[2]; }
  } else if (/cifraclub\.com(\.br)?$/.test(host)) {
    title = one('h1.t1') || one('h1');
    artist = one('h2.t3') || one('h2');
    body = txt(doc.querySelector('.cifra_cnt pre') || doc.querySelector('.cifra-mono pre'));
  } else if (/lacuerda\.net$/.test(host)) {
    title = one('#tH1 h1') || one('h1');
    artist = one('#tH1 h2') || one('h2');
    body = txt(doc.querySelector('#t_body pre') || doc.querySelector('#t_body'));
  }

  // Lo seleccionado manda: así vale en cualquier web (o para coger solo una parte).
  const sel = String(doc.getSelection ? doc.getSelection() : '');
  if (sel.trim().split('\n').length > 1) body = sel;
  // Si no: el bloque de texto preformateado más grande de la página.
  if (!body.trim()) {
    let best = '';
    doc.querySelectorAll('pre').forEach((p) => { const t = txt(p); if (t.length > best.length) best = t; });
    body = best;
  }
  if (!title) {
    const parts = String(doc.title || '').split(/\s+[-–—|]\s+/).map((s) => s.trim()).filter(Boolean);
    title = parts[0] || one('h1');
    if (!artist && parts.length > 2) artist = parts[1];
  }
  title = caps(String(title).replace(words, '').replace(/\s*\((?:ver\.?|version)\s*\d+\)\s*$/i, '').trim());
  artist = caps(String(artist).replace(/^(?:de|by|por)\s+/i, '').trim());
  return { title, artist, text: tidy(body), url: String(loc.href || '') };
}

/** Objeto → texto base64url (UTF-8), para la dirección. */
export function encodeImport(obj) {
  const bytes = new TextEncoder().encode(JSON.stringify(obj));
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** Lo contrario de encodeImport; null si no es una canción. */
export function decodeImport(code) {
  try {
    const b = atob(String(code).replace(/-/g, '+').replace(/_/g, '/'));
    const o = JSON.parse(new TextDecoder().decode(Uint8Array.from(b, (c) => c.charCodeAt(0))));
    if (!o || typeof o.text !== 'string' || !o.text.trim()) return null;
    const str = (v, n) => (typeof v === 'string' ? v.slice(0, n) : '');
    return { title: str(o.title, 200), artist: str(o.artist, 200), text: o.text.slice(0, 100000), url: str(o.url, 2000) };
  } catch {
    return null;
  }
}

/** Lo que hace el marcador al pulsarlo (en la página de la canción). */
export function sendTo(base, grab, enc) {
  const r = grab(document, location);
  if (!r.text) {
    alert('ChordBook: no encuentro la canción en esta página. Selecciona el texto (acordes y letra) y vuelve a pulsar.');
    return;
  }
  const w = window.open(base + '#/import/' + enc(r), '_blank');
  if (!w) alert('ChordBook: el navegador no ha dejado abrir la pestaña. Permite las ventanas emergentes de esta web y vuelve a pulsar.');
}

/** La dirección del marcador, para la app que está en base (sin «#…»). */
export function bookmarklet(base) {
  return 'javascript:' + encodeURIComponent(`(${sendTo})(${JSON.stringify(base)},${grabPage},${encodeImport});void 0`);
}
