// Service worker de ChordBook: guarda la app en el dispositivo para que abra sin conexión
// (un bolo con mala cobertura, modo avión…). Los datos ya viven en el navegador.
//
// VERSION es un resumen del contenido de FILES: si cambia cualquier archivo de la app,
// cambia la versión y el navegador instala la nueva en segundo plano. Se actualiza con
// `npm run sw` y una prueba falla si se olvida.

const VERSION = 'a30d3f8d6cc3';
const FILES = [
  './',
  'index.html',
  'mixer.html',
  'manifest.webmanifest',
  'icon.svg',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/maskable-192.png',
  'icons/maskable-512.png',
  'icons/apple-touch-icon.png',
  'css/app.css',
  'css/mixer.css',
  'js/app.js',
  'js/chordpro.js',
  'js/chords-ai.js',
  'js/chords-worker.js',
  'js/bass.js',
  'js/ai-extract.js',
  'js/remix.js',
  'js/remix-player.js',
  'js/car.js',
  'js/lyrics-ai.js',
  'js/lyrics-worker.js',
  'js/cloud-config.js',
  'js/cloud.js',
  'js/cloud/dropbox.js',
  'js/cloud/firebase.js',
  'js/cloud/gdrive.js',
  'js/cloud/parts.js',
  'js/diff.js',
  'js/fretboard.js',
  'js/grab.js',
  'js/spotify.js',
  'js/tint.js',
  'js/audio.js',
  'js/bigui.js',
  'js/calendar.js',
  'js/session.js',
  'js/vendor/opus-decoder.min.js',
  'js/vendor/qrcode.js',
  'js/vendor/opensheetmusicdisplay.min.js',
  'js/vendor/opensheetmusicdisplay.min.js.LICENSE.txt',
  'js/score.js',
  'js/eta.js',
  'js/karaoke.js',
  'js/karaoke-worker.js',
  'js/stems-keep.js',
  'js/icons.js',
  'js/stems.js',
  'js/stems-worker.js',
  'js/stem-player.js',
  'js/kv.js',
  'js/lens.js',
  'js/music.js',
  'js/roles.js',
  'js/pwa.js',
  'js/store.js',
  'js/sync.js',
  'js/tuner.js',
  'js/zip.js',
  'js/mixer.js',
  'js/remote.js',
  'js/mixer-page.js',
  'js/sep.js',
  'js/sep-worklet.js',
  'js/groups.js',
  'js/harmony.js',
];

const CACHE = `chordbook-${VERSION}`;
const scope = new URL(self.registration.scope);
const shell = new URL('./', scope).href;

self.addEventListener('install', (e) => {
  // cache: 'reload' salta la caché HTTP: se guarda exactamente lo publicado ahora.
  e.waitUntil(caches.open(CACHE).then((c) => c.addAll(FILES.map((f) => new Request(new URL(f, scope), { cache: 'reload' })))));
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('chordbook-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

// La página pide activar la versión nueva cuando el usuario pulsa «Actualizar».
self.addEventListener('message', (e) => {
  if (e.data === 'skipWaiting') self.skipWaiting();
  else if (e.data === 'version') e.source?.postMessage({ version: VERSION });
});

// La ventana del mezclador, aislada (Document-Isolation-Policy, Chrome y Edge): así el modelo de
// las pistas con IA puede usar varios núcleos (SharedArrayBuffer). GitHub Pages no deja poner
// cabeceras: las pone el service worker. Esta política, a diferencia de COOP y COEP, no corta la
// relación con la ventana de la app ni pide nada a lo que se carga de fuera.
function isolated(r) {
  if (!r || r.type === 'opaqueredirect' || r.status !== 200) return r;
  const h = new Headers(r.headers);
  h.set('Document-Isolation-Policy', 'isolate-and-credentialless');
  return new Response(r.body, { status: r.status, statusText: r.statusText, headers: h });
}

self.addEventListener('fetch', (e) => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  // Solo lo de la app; la nube (Google, Dropbox, Firebase) y otras webs van directas a la red.
  if (url.origin !== scope.origin || !url.pathname.startsWith(scope.pathname)) return;
  if (req.mode === 'navigate') {
    // Cualquier página de la app (también la vuelta de Dropbox con ?code=…) es index.html,
    // salvo las que tienen su propio archivo (la ventana del mezclador).
    const own = url.pathname.endsWith('.html') && url.pathname !== new URL(shell).pathname + 'index.html';
    const page = (own ? caches.match(req, { ignoreSearch: true }) : caches.match(shell)).then((r) => r || fetch(req));
    e.respondWith(url.pathname.endsWith('/mixer.html') ? page.then(isolated) : page);
    return;
  }
  e.respondWith(caches.match(req, { ignoreSearch: true }).then((r) => r || fetch(req)));
});
