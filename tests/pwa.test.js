import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { swInfo } from '../scripts/sw-version.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const walk = (dir) => readdirSync(join(root, dir)).flatMap((f) => {
  const p = join(dir, f);
  return statSync(join(root, p)).isDirectory() ? walk(p) : [p];
});

test('el service worker guarda todos los archivos de la app (y solo esos)', () => {
  const { files } = swInfo();
  const app = ['index.html', 'mixer.html', 'manifest.webmanifest', 'icon.svg', ...walk('icons'), ...walk('css'), ...walk('js')]
    .map((f) => relative('.', f).split('\\').join('/')).sort();
  assert.deepEqual(files.filter((f) => f !== './').sort(), app);
  assert.ok(files.includes('./'), 'la página de inicio');
});

test('la versión del service worker está al día (si falla: npm run sw)', () => {
  const { version, expected } = swInfo();
  assert.equal(version, expected);
});

test('manifiesto instalable', () => {
  const m = JSON.parse(readFileSync(join(root, 'manifest.webmanifest'), 'utf8'));
  for (const k of ['name', 'short_name', 'start_url', 'scope', 'display', 'icons']) assert.ok(m[k], k);
  const png = (src) => {
    const d = readFileSync(join(root, src));
    return `${d.readUInt32BE(16)}x${d.readUInt32BE(20)}`;
  };
  for (const icon of m.icons) {
    assert.ok(existsSync(join(root, icon.src)), icon.src);
    if (icon.type === 'image/png') assert.equal(png(icon.src), icon.sizes, `${icon.src} mide lo que dice`);
  }
  const has = (size, purpose) => m.icons.some((i) => i.sizes === size && i.purpose === purpose && i.type === 'image/png');
  assert.ok(has('192x192', 'any') && has('512x512', 'any') && has('512x512', 'maskable'));
  const html = readFileSync(join(root, 'index.html'), 'utf8');
  assert.match(html, /rel="manifest" href="manifest.webmanifest"/);
  assert.match(html, /rel="apple-touch-icon" href="icons\/apple-touch-icon.png"/);
  assert.equal(png('icons/apple-touch-icon.png'), '180x180');
});
