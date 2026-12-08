// Calcula la versión del service worker a partir del contenido de los archivos de la app
// y la escribe en sw.js. Uso: npm run sw   (con --check solo comprueba, sin escribir).
import { readFileSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const swPath = join(root, 'sw.js');

export function swInfo() {
  const sw = readFileSync(swPath, 'utf8');
  const files = JSON.parse(sw.match(/const FILES = (\[[\s\S]*?\]);/)[1].replace(/'/g, '"').replace(/,\s*\]/, ']'));
  const version = sw.match(/const VERSION = '([^']*)';/)[1];
  const h = createHash('sha256');
  // sw.js también cuenta (sin su propia línea de versión): cambiar su lógica también actualiza.
  h.update(sw.replace(/const VERSION = '[^']*';/, ''));
  for (const f of files) if (f !== './') h.update(f).update(readFileSync(join(root, f)));
  return { sw, files, version, expected: h.digest('hex').slice(0, 12) };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { sw, version, expected } = swInfo();
  if (process.argv.includes('--check')) {
    if (version !== expected) { console.error(`sw.js desactualizado: ${version} ≠ ${expected}. Ejecuta npm run sw`); process.exit(1); }
    console.log(`sw.js al día (${version})`);
  } else if (version === expected) console.log(`sw.js ya estaba al día (${version})`);
  else {
    writeFileSync(swPath, sw.replace(/const VERSION = '[^']*';/, `const VERSION = '${expected}';`));
    console.log(`sw.js: ${version} → ${expected}`);
  }
}
