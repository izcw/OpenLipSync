import { copyFile, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
const dest = process.argv[2];
if (!dest) throw Error('Specify the public output directory');
for (const file of [
  'logo.svg',
  'openlipsync.js',
  'openlipsync.d.ts',
  'profile.js',
  'speech.js',
  'render.js',
  'anatomy.js',
  'dental/tongue.glb',
  'dental/ATTRIBUTION.md',
  'materials/profile.json',
  'materials/ayang-front.png',
]) {
  const path = join(dest, file);
  await mkdir(dirname(path), { recursive: true });
  await copyFile(new URL('../dist/web/' + file, import.meta.url), path);
}
