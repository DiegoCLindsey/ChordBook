/**
 * Audio de las canciones: un enlace de Spotify o, si la canción no está, de YouTube.
 * Se guarda como 'spotify:<id>' o 'youtube:<id>' (song.audio). Las canciones de antes
 * tenían song.spotify (solo el id): audioOf lo sigue leyendo.
 */
import { parseSpotify, spotifyUrl } from './spotify.js';

export const SOURCES = { spotify: 'Spotify', youtube: 'YouTube' };
const KEY = /^(?:spotify:[A-Za-z0-9]{22}|youtube:[A-Za-z0-9_-]{11})$/;
const YT_ID = /^[A-Za-z0-9_-]{11}$/;

/** Id del vídeo a partir de un enlace de YouTube (watch, youtu.be, shorts, embed, live, music). */
export function parseYouTube(text) {
  const s = String(text || '').trim();
  if (!s || /\s/.test(s)) return null;
  let u;
  try { u = new URL(/^https?:\/\//i.test(s) ? s : `https://${s}`); } catch { return null; }
  const host = u.hostname.toLowerCase().replace(/^(?:www|m|music)\./, '');
  let id = null;
  if (host === 'youtu.be') id = u.pathname.split('/')[1];
  else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
    if (u.pathname === '/watch') id = u.searchParams.get('v');
    else id = u.pathname.match(/^\/(?:embed|shorts|live|v)\/([^/]+)/)?.[1];
  }
  return id && YT_ID.test(id) ? id : null;
}

/** 'spotify:<id>' o 'youtube:<id>' a partir de lo que se pegue; null si no es de ninguna. */
export function parseAudio(text) {
  const s = String(text || '').trim();
  if (KEY.test(s)) return s;
  const sp = parseSpotify(s);
  if (sp) return `spotify:${sp}`;
  const yt = parseYouTube(s);
  return yt ? `youtube:${yt}` : null;
}

export const audioSrc = (a) => (a ? a.slice(0, a.indexOf(':')) : null);
export const audioId = (a) => (a ? a.slice(a.indexOf(':') + 1) : null);
export const audioUrl = (a) => (!a ? '' : audioSrc(a) === 'spotify' ? spotifyUrl(audioId(a)) : `https://www.youtube.com/watch?v=${audioId(a)}`);

/** El audio de una canción (también el song.spotify de antes), o null. */
export function audioOf(song) {
  if (typeof song?.audio === 'string' && KEY.test(song.audio)) return song.audio;
  const sp = parseSpotify(song?.spotify);
  return sp ? `spotify:${sp}` : null;
}

let yt = null;
/** Carga la IFrame Player API de YouTube una sola vez. */
export function loadYouTubeApi() {
  yt ||= new Promise((resolve, reject) => {
    if (window.YT?.Player) return resolve(window.YT);
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    s.async = true;
    s.onerror = () => { yt = null; reject(new Error('No se pudo cargar YouTube')); };
    document.head.append(s);
  });
  return yt;
}
