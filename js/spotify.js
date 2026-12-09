/**
 * Spotify: enlaces de canciones y el reproductor incrustado (iFrame API de Spotify).
 * Sin conectar la app con la cuenta: el reproductor usa la sesión de Spotify del navegador
 * (sin ella, Spotify solo deja oír unos 30 s de cada canción).
 */

const ID = /^[A-Za-z0-9]{22}$/;

/**
 * Id de la canción (22 caracteres) a partir de lo que se pegue: el enlace de «Compartir»
 * (open.spotify.com/track/…, también con intl-xx o embed), el URI spotify:track:… o el id.
 * Devuelve null si no es una canción de Spotify.
 */
export function parseSpotify(text) {
  const s = String(text || '').trim();
  if (ID.test(s)) return s;
  const m = s.match(/^(?:https?:\/\/)?open\.spotify\.com\/(?:intl-[a-z]{2}(?:-[a-z]{2})?\/)?(?:embed\/)?track\/([A-Za-z0-9]{22})(?:[/?#].*)?$/i)
    || s.match(/^spotify:track:([A-Za-z0-9]{22})$/);
  return m ? m[1] : null;
}

export const spotifyUrl = (id) => `https://open.spotify.com/track/${id}`;
export const spotifyUri = (id) => `spotify:track:${id}`;
export const SPOTIFY_LOGIN = 'https://accounts.spotify.com/login?continue=https%3A%2F%2Fopen.spotify.com%2F';

let api = null;
/** Carga la iFrame API de Spotify una sola vez. */
export function loadSpotifyApi() {
  api ||= new Promise((resolve, reject) => {
    window.onSpotifyIframeApiReady = (IFrameAPI) => resolve(IFrameAPI);
    const s = document.createElement('script');
    s.src = 'https://open.spotify.com/embed/iframe-api/v1';
    s.async = true;
    s.onerror = () => { api = null; reject(new Error('No se pudo cargar Spotify')); };
    document.head.append(s);
  });
  return api;
}
