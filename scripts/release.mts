import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

// Operator-facing releases use decimal carry. This is independent of the
// compatibility version used by tracks and the host-worker protocol.
export function nextVersion(version: string) {
  if (!/^(0|[1-9]\d*)\.\d\.\d$/.test(version))
    throw Error('Expected major.minor.patch with a single-digit minor and patch');
  const [major, minor, patch] = version.split('.').map(Number);
  const count = 100 * major + 10 * minor + patch + 1;
  return [Math.floor(count / 100), Math.floor(count / 10) % 10, count % 10].join('.');
}

const root = new URL('../', import.meta.url);
const read = (file: string) => readFileSync(new URL(file, root), 'utf8');

export function release(bump = false) {
  const current: string = JSON.parse(read('package.json')).version;
  const next = nextVersion(current);
  const edits = new Map<string, string>();
  function replace(file: string, match: RegExp, expected: number) {
    const text = read(file);
    const values = text.match(match);
    if (values?.length !== expected || values.some((v) => v !== current))
      throw Error(file + ' is out of sync with package.json (' + current + ')');
    edits.set(file, text.replace(match, next));
  }
  replace('package.json', /(?<="version": ")\d+\.\d+\.\d+(?=")/g, 1);
  const lock = JSON.parse(read('package-lock.json'));
  if (lock.version !== current || lock.packages[''].version !== current)
    throw Error('package-lock.json version mismatch');
  lock.version = lock.packages[''].version = next;
  edits.set('package-lock.json', JSON.stringify(lock, null, 2) + '\n');
  replace('src/web/openlipsync.ts', /(?<=export const version = ')\d+\.\d+\.\d+(?=')/g, 1);
  replace('examples/index.html', /(?<=OpenLipSync )\d+\.\d+\.\d+/g, 2);
  replace('README.md', /(?<=^# OpenLipSync |openlipsync-browser-)\d+\.\d+\.\d+/g, 3);
  replace('docs/frameworks.md', /(?<=openlipsync-browser-)\d+\.\d+\.\d+/g, 1);
  // Validate all targets before writing any of them. Published media retain
  // the filenames of the release that introduced them.
  if (bump) {
    for (const [file, text] of edits) writeFileSync(new URL(file, root), text);
    console.log('OpenLipSync ' + current + ' → ' + next);
  }
  return current;
}
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) release(true);
