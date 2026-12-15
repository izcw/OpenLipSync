import { build } from 'vite';
import { fileURLToPath } from 'node:url';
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
  'default-avatar.js',
  'materials/ayang-front.png',
  'dental/tongue.glb',
  'materials/profile.json',
]) {
  await access(new URL(file, published));
}

// A package consumer may prebundle dependencies into a new directory and
// rename assets. Build the same ESM entry with its three default resources
// inlined for bare imports. The static SDK remains separately cacheable.
await build({
  root: fileURLToPath(published),
  configFile: false,
  envFile: false,
  publicDir: false,
  build: {
    lib: {
      entry: fileURLToPath(new URL('openlipsync.js', published)),
      formats: ['es'],
      fileName: () => 'openlipsync.js',
    },
    rollupOptions: { output: { chunkFileNames: '[name].js' } },
    target: 'es2022',
    outDir: fileURLToPath(new URL('dist/sdk/', root)),
    emptyOutDir: false,
    reportCompressedSize: false,
  },
});
