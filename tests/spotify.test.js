import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseSpotify, spotifyUrl, spotifyUri } from '../js/spotify.js';

const ID = '4uLU6hMCjMI75M1A2tKUQC';

test('lee los enlaces de canciones de Spotify', () => {
  for (const s of [
    `https://open.spotify.com/track/${ID}`,
    `https://open.spotify.com/intl-es/track/${ID}?si=0a1b2c`,
    `open.spotify.com/embed/track/${ID}`,
    ` spotify:track:${ID} `,
    ID,
  ]) assert.equal(parseSpotify(s), ID, s);
});

test('rechaza lo que no es una canción', () => {
  for (const s of ['', null, 'hola', `https://open.spotify.com/album/${ID}`, `https://open.spotify.com/playlist/${ID}`, `https://example.com/track/${ID}`, 'spotify:track:corto'])
    assert.equal(parseSpotify(s), null, String(s));
});

test('enlace y URI a partir del id', () => {
  assert.equal(spotifyUrl(ID), `https://open.spotify.com/track/${ID}`);
  assert.equal(spotifyUri(ID), `spotify:track:${ID}`);
});

import { parseAudio, parseYouTube, audioOf, audioUrl } from '../js/audio.js';

test('YouTube: enlaces de vídeo', () => {
  const V = 'dQw4w9WgXcQ';
  for (const s of [`https://www.youtube.com/watch?v=${V}`, `https://youtube.com/watch?v=${V}&t=42s`, `https://m.youtube.com/watch?v=${V}`,
    `https://music.youtube.com/watch?v=${V}&list=x`, `https://youtu.be/${V}?si=abc`, `youtube.com/shorts/${V}`, `https://www.youtube.com/embed/${V}`])
    assert.equal(parseYouTube(s), V, s);
  for (const s of ['', 'https://www.youtube.com/', 'https://www.youtube.com/watch?v=corto', `https://example.com/watch?v=${V}`, 'hola mundo'])
    assert.equal(parseYouTube(s), null, s);
});

test('audio: Spotify o YouTube, y el formato de antes', () => {
  assert.equal(parseAudio(`https://open.spotify.com/track/${ID}`), `spotify:${ID}`);
  assert.equal(parseAudio('https://youtu.be/dQw4w9WgXcQ'), 'youtube:dQw4w9WgXcQ');
  assert.equal(parseAudio('youtube:dQw4w9WgXcQ'), 'youtube:dQw4w9WgXcQ');
  assert.equal(parseAudio('https://open.spotify.com/album/' + ID), null);
  assert.equal(audioOf({ spotify: ID }), `spotify:${ID}`);
  assert.equal(audioOf({ audio: 'youtube:dQw4w9WgXcQ', spotify: ID }), 'youtube:dQw4w9WgXcQ');
  assert.equal(audioOf({ audio: 'basura' }), null);
  assert.equal(audioUrl('youtube:dQw4w9WgXcQ'), 'https://www.youtube.com/watch?v=dQw4w9WgXcQ');
});
