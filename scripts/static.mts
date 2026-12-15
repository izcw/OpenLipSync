import { cp, access } from 'node:fs/promises';
const root = new URL('../', import.meta.url);
const published = new URL('dist/web/', root);
await cp(new URL('web/', root), published, {
  recursive: true,
  filter: (path) => !/\.(?:js|ts)$/.test(path),
});
for (const file of [
  'index.html',
  'embed.html',
  'style.css',
  'app.js',
  'embed.js',
  'openlipsync.d.ts',
  'openlipsync.js',
  'dental/tongue.glb',
  'materials/profile.json',
]) {
  await access(new URL(file, published));
}
