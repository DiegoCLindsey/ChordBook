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
