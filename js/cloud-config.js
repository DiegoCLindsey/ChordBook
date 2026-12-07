// Identificadores públicos de las apps registradas en Dropbox y Google.
// No son secretos: viajan al navegador de todos modos. Cómo obtenerlos: README.md,
// sección «Copia en la nube». Si uno está vacío, esa opción aparece desactivada.

export const CLOUD_CONFIG = {
  // Dropbox → App Console → tu app → Settings → «App key»
  dropboxAppKey: '',
  // Google Cloud → APIs y servicios → Credenciales → ID de cliente OAuth (aplicación web)
  googleClientId: '',
  // Opcional: config web de Firebase. Si se deja vacía se usa la que publica FinanceApp
  // en este mismo dominio (/financeapp/firebase/firebase-config.js).
  firebase: null,
};
