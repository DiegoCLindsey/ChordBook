// App instalable: registro del service worker, aviso de versión nueva e instalación.

const standaloneQuery = matchMedia('(display-mode: standalone)');
export const isStandalone = () => standaloneQuery.matches || navigator.standalone === true;

// iPhone/iPad con Safari: no hay botón de instalar, solo «Compartir → Añadir a pantalla de inicio».
// (Los iPad modernos se presentan como Mac, pero con pantalla táctil.)
export const isIOS = () =>
  /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

let deferredPrompt = null;
const listeners = new Set();
const notify = () => listeners.forEach((fn) => fn());

/** ¿Qué instalación se puede ofrecer? 'prompt' (Android, escritorio), 'ios' (instrucciones) o null. */
export function installOption() {
  if (isStandalone()) return null;
  if (deferredPrompt) return 'prompt';
  if (isIOS()) return 'ios';
  return null;
}
export const onInstallChange = (fn) => listeners.add(fn);

export async function install() {
  if (!deferredPrompt) return false;
  const p = deferredPrompt;
  deferredPrompt = null;
  await p.prompt();
  const { outcome } = await p.userChoice;
  notify();
  return outcome === 'accepted';
}

/**
 * Registra el service worker. ui: { toast(msg), updateReady(apply) }.
 * updateReady se llama cuando hay una versión nueva esperando; apply() la activa y recarga.
 */
export function initPwa(ui) {
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault(); // se ofrece desde el menú, no con el aviso del navegador
    deferredPrompt = e;
    notify();
  });
  addEventListener('appinstalled', () => {
    deferredPrompt = null;
    notify();
    ui.toast('ChordBook instalada');
  });
  standaloneQuery.addEventListener?.('change', notify);

  // Que el navegador no borre los datos si anda justo de espacio (la app guarda todo aquí).
  if (isStandalone()) navigator.storage?.persist?.().catch(() => {});

  if (!('serviceWorker' in navigator)) return;
  let reloading = false;
  let wantReload = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    // La primera instalación también cambia de controlador: solo se recarga si se pidió.
    if (wantReload && !reloading) { reloading = true; location.reload(); }
  });

  navigator.serviceWorker.register('sw.js').then((reg) => {
    const offer = (worker) => {
      if (!worker || !navigator.serviceWorker.controller) return; // primera vez: nada que actualizar
      ui.updateReady(() => { wantReload = true; worker.postMessage('skipWaiting'); });
    };
    if (reg.waiting) offer(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed') offer(w); });
    });
    // Una app instalada puede pasar días abierta: se busca versión nueva al volver a ella.
    let lastCheck = Date.now();
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && Date.now() - lastCheck > 30 * 60e3) {
        lastCheck = Date.now();
        reg.update().catch(() => {});
      }
    });
  }).catch(() => { /* sin service worker la app funciona igual, solo que no sin conexión */ });
}
