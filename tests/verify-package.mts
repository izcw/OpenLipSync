// Install the actual tarball in an empty host project. Parent node_modules
// supplies the optional peer frameworks, never the SDK under test.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, createServer, preview } from 'vite';
import { chromium } from 'playwright-core';

const npm = process.env.npm_execpath;
assert(npm, 'Use npm run test:package');
const dist = resolve('dist');
const host = await mkdtemp(join(dist, 'consumer-'));
const node = (args: string[], cwd = host) => execFileSync(process.execPath, args, { cwd, encoding: 'utf8' });
try {
  const [pack]: { filename: string; version: string; files: { path: string }[] }[] = JSON.parse(
    node([npm, 'pack', '--ignore-scripts', '--json', '--pack-destination', host], process.cwd()),
  );
  const content = pack.files.map((f) => f.path);
  assert(!content.some((f) => /voices|\.env|\.dpapi|^web\/|^src\//i.test(f)));
  assert(content.includes('dist/web/dental/ATTRIBUTION.md'));
  assert(content.includes('dist/web/default-avatar.js'));
  assert(content.includes('dist/sdk/default-avatar.js'));
  const sdk = await readFile('dist/sdk/openlipsync.js', 'utf8');
  assert(!sdk.includes('data:image/png;base64,'), 'Default portrait leaked into initial SDK');
  assert(sdk.includes('data:model/') || sdk.includes('base64,'), 'Missing bundled oral model');
  await writeFile(
    join(host, 'package.json'),
    JSON.stringify({ name: 'consumer', private: true, type: 'module' }),
  );
  node([
    npm,
    'install',
    '--ignore-scripts',
    '--offline',
    '--no-audit',
    '--no-fund',
    '--package-lock=false',
    './' + pack.filename,
  ]);
  const pkg = join(host, 'node_modules', 'openlipsync-browser');
  assert.equal(
    node([
      '--input-type=module',
      '-e',
      "import {version} from 'openlipsync-browser';process.stdout.write(version)",
    ]),
    pack.version,
  );
  const meta = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
  node([join(pkg, meta.bin['openlipsync-assets']), 'site/sdk']);
  const readme = await readFile('README.md', 'utf8');
  const tutorial = readme.match(/```ts\r?\n(import type [\s\S]*?)```/);
  assert(tutorial, 'Missing getting started example');
  await writeFile(join(host, 'site/sdk/tutorial.ts'), tutorial[1]);
  await writeFile(
    join(host, 'app.ts'),
    `
    import {createOpenLipSync, type Player, type Input} from 'openlipsync-browser';
    import {OpenLipSync as ReactAvatar} from 'openlipsync-browser/react';
    import {OpenLipSync as VueAvatar} from 'openlipsync-browser/vue';
    import {createElement} from 'react';
    import {h} from 'vue';
    const input:Input={pose:{gap:0.13}};
    const ready = (player:Player)=>player.draw(input);
    createElement(ReactAvatar,{input,onReady:ready});
    h(VueAvatar,{input,onReady:ready});
    createOpenLipSync({canvas:document.createElement('canvas')}).then(ready);
    // @ts-expect-error only supported quality levels are valid
    createOpenLipSync({canvas:document.createElement('canvas'),quality:'max'});
  `,
  );
  const tsc = fileURLToPath(import.meta.resolve('typescript/bin/tsc'));
  node([
    tsc,
    '--strict',
    '--noEmit',
    '--target',
    'ES2022',
    '--module',
    'ESNext',
    '--moduleResolution',
    'Bundler',
    'app.ts',
    'site/sdk/tutorial.ts',
  ]);
  await writeFile(join(host, 'site/index.html'), '<meta charset="utf-8"><title>SDK</title>');
  const server = await preview({
    root: host,
    configFile: false,
    build: { outDir: 'site' },
    preview: { host: '127.0.0.1', port: 0 },
  });
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    await page.goto(server.resolvedUrls!.local[0]);
    const version = await page.evaluate(async () => {
      const module = './sdk/openlipsync.js';
      const sdk: typeof import('../src/web/openlipsync.js') = await import(module);
      const canvas = document.createElement('canvas');
      const player = await sdk.createOpenLipSync({ canvas, quality: 'detail' });
      if (
        !player.draw({ pose: { gap: 0.17 } }) ||
        canvas.width < 400 ||
        canvas.getContext('webgl')!.getError()
      )
        throw Error('Incomplete package');
      player.dispose();
      return sdk.version;
    });
    assert.equal(version, pack.version);

    // Use a real bare import without copying the public folder or running a
    // workbench. Check URL rewriting in both dependency prebundling and Rollup.
    await writeFile(
      join(host, 'index.html'),
      '<meta charset="utf-8"><link rel="icon" href="data:,"><script type="module" src="./main.ts"></script>',
    );
    await writeFile(
      join(host, 'main.ts'),
      `
      import {createOpenLipSync} from 'openlipsync-browser';
      async function run() {
        const canvas = document.createElement('canvas');
        const player = await createOpenLipSync({canvas,quality:'detail'});
        const rest = canvas.toDataURL();
        if (!player.draw({pose:{gap:0.15}}) || canvas.width < 400 || rest === canvas.toDataURL()
          || canvas.getContext('webgl')!.getError()) throw Error('No visible speech');
        player.dispose();
        document.title = 'rendered';
      }
      run().catch(e=>{ document.title = 'failed '+e.message });
    `,
    );
    const config = {
      root: host,
      configFile: false,
      publicDir: false,
      logLevel: 'silent',
      base: '/avatar/',
    } as const;
    await build({ ...config, build: { outDir: 'client' } });
    for (const mode of ['development', 'production'] as const) {
      const options = { host: '127.0.0.1', port: 0 };
      const site =
        mode === 'development'
          ? await (await createServer({ ...config, server: options })).listen()
          : await preview({ ...config, build: { outDir: 'client' }, preview: options });
      try {
        const client = await browser.newPage();
        const errors: string[] = [];
        client.on('pageerror', (e) => errors.push(e.message.slice(0, 200)));
        client.on('response', (r) => {
          if (r.status() >= 400) errors.push(r.status() + ' ' + r.url().slice(0, 160));
        });
        await client.goto(site.resolvedUrls!.local[0]);
        await client.waitForFunction(() => !!document.title, null, { timeout: 15000 }).catch(() => {});
        assert.deepEqual(errors, [], mode + ' app error: ' + errors.join(', '));
        assert.equal(
          await client.title(),
          'rendered',
          mode + ' app failed: ' + (await client.title()).slice(0, 160),
        );
        await client.close();
      } finally {
        await site.close();
      }
    }
    console.log(
      'Offline install, Node import, asset CLI, SDK, tutorial, framework types and Vite dev/build passed',
      version,
      content.length,
    );
  } finally {
    await browser?.close();
    await server.close();
  }
} finally {
  if (dirname(host) === dist && /^consumer-[a-zA-Z0-9]+$/.test(basename(host)))
    await rm(host, { recursive: true, force: true, maxRetries: 3 });
}
