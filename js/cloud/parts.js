// Troceo estable de la biblioteca para Firestore (documentos de < 1 MiB).
//
// Cada canción, cancionero, bolo o grupo va siempre al mismo trozo (según su id), así que
// cambiar una canción solo cambia un trozo: se sube y se baja ese, no la biblioteca entera.
// El número de trozos es una potencia de dos según el tamaño; solo cambia si crece mucho.

const TARGET = 200_000; // caracteres por trozo (con acentos, < 1 MiB)

/** FNV-1a de 32 bits, en hexadecimal: para saber si un trozo cambió. */
export function hashText(s) {
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

const bucketOf = (id, n) => parseInt(hashText(String(id)), 16) % n;

/**
 * Biblioteca (texto JSON de serializeLibrary) → { parts: [texto], hashes: [hash] }.
 * El trozo 0 lleva la cabecera y los borrados; los demás, los elementos. (Antes el trozo 0 llevaba
 * también elementos: joinLibrary lee los dos formatos, y las versiones anteriores, este.)
 */
export function splitLibrary(text) {
  const lib = JSON.parse(text);
  // savedAt cambia en cada subida: fuera, para que el trozo 0 no se reescriba siempre.
  const { deleted = {}, savedAt, ...rest } = lib;
  const head = {};
  const items = [];
  for (const [k, v] of Object.entries(rest)) {
    if (Array.isArray(v)) for (const x of v) items.push([k, x]);
    else head[k] = v;
  }
  const collections = Object.keys(rest).filter((k) => Array.isArray(rest[k]));
  let n = 1;
  while (n < 256 && text.length / n > TARGET) n *= 2;
  const buckets = Array.from({ length: n }, () => []);
  for (const [c, x] of items) buckets[bucketOf(x?.id ?? JSON.stringify(x).slice(0, 50), n)].push([c, x]);
  // El trozo 0 lleva solo la cabecera (con el estado del reproductor, que cambia a menudo) y los
  // borrados: así una pausa reescribe un trozo pequeño y no uno lleno de canciones.
  const parts = [JSON.stringify({ head, collections, deleted, items: [] }), ...buckets.map((b) => JSON.stringify({ items: b }))];
  return { parts, hashes: parts.map(hashText) };
}

/** Trozos → texto JSON de la biblioteca (el que espera parseLibrary). */
export function joinLibrary(parts) {
  const first = JSON.parse(parts[0]);
  const lib = { ...first.head, deleted: first.deleted || {} };
  for (const c of first.collections || []) lib[c] = [];
  for (const p of parts) {
    for (const [c, x] of (p === parts[0] ? first : JSON.parse(p)).items || []) (lib[c] ||= []).push(x);
  }
  return JSON.stringify(lib);
}
