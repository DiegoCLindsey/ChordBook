// Identificadores públicos de las apps registradas en Dropbox y Google.
// No son secretos: viajan al navegador de todos modos. Cómo obtenerlos: README.md,
// sección «Copia en la nube». Si uno está vacío, esa opción aparece desactivada.

export const CLOUD_CONFIG = {
  // Dropbox → App Console → tu app → Settings → «App key»
  dropboxAppKey: '',
  // Google Cloud → APIs y servicios → Credenciales → ID de cliente OAuth (aplicación web)
  googleClientId: '',
  // Config web del proyecto de Firebase de ChordBook (chordbook-4b905). No es secreta: la
  // recibe cualquier navegador que abra la app. Lo que protege los datos son las reglas de
  // Firestore (firebase/firestore.rules), el inicio de sesión con Google y la lista blanca.
  firebase: {
    apiKey: 'AIzaSyCCZhOvJHiiP78n0qxYTMPTRw6YjHc8H3E',
    authDomain: 'chordbook-4b905.firebaseapp.com',
    projectId: 'chordbook-4b905',
    storageBucket: 'chordbook-4b905.firebasestorage.app',
    messagingSenderId: '733666301860',
    appId: '1:733666301860:web:31a7947e1ee3113a119331',
  },
};
