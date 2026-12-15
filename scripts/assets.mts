#!/usr/bin/env node
import { copyFile, mkdir, readFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';

// Both scripts/assets.mts in a checkout and dist/assets.mjs in a tarball
// resolve the same package root. Do not require TS loading inside node_modules.
const root = new URL('../', import.meta.url);
const dest = process.argv[2];
if (!dest) throw Error('Specify the public output directory');
const { files }: { files: string[] } = JSON.parse(await readFile(new URL('package.json', root), 'utf8'));
const prefix = 'dist/web/';
for (const file of files) {
  if (!file.startsWith(prefix)) continue;
  const path = join(dest, file.slice(prefix.length));
  await mkdir(dirname(path), { recursive: true });
  await copyFile(new URL(file, root), path);
}
