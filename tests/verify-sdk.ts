// Run against a static deployment or the full workbench, without a TTS key.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { verifyContextRestore } from './context-restore.ts';
import { verifyPortraitMatching } from './portrait-matching.ts';
import { checkProjection } from './projection.ts';
import { tongueClearance } from './tongue-clearance.ts';
(async () => {
  const server = process.argv[2]
    ? null
    : await preview({ configFile: 'scripts/preview.mts', preview: { port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (/\/(api|data)\//.test(new URL(r.url()).pathname)) errors.push(r.url());
    });
    const home = process.argv[2]
      ? new URL('embed.html', process.argv[2]).href
      : server!.resolvedUrls!.local[0];
    await page.goto(home);
    if (server) {
      assert.equal((await page.request.get(new URL('missing.json', home).href)).status(), 404);
      assert.equal(await page.locator('#status').count(), 1);
    }
    await page.waitForSelector('input:enabled');
    const result = await page.evaluate(async () => {
      const slider = document.querySelector<HTMLInputElement>('input')!;
      const image = () => document.querySelector<HTMLCanvasElement>('canvas')!.toDataURL();
      const rest = image();
      slider.value = '.2';
      slider.dispatchEvent(new Event('input'));
      const moved = image() !== rest;
      document.querySelector<HTMLButtonElement>('button')!.click();
      const { apiVersion, createOpenLipSync, qualities, locateMouth } = await import('./openlipsync.js');
      const canvas = document.createElement('canvas');
      const player = await createOpenLipSync({ canvas });
      // Probe the central wet line of the bundled 910x898 portrait.
      // A moving lip mask alone must not count as a working oral mesh.
      const { loadProfile } = await import('./profile.js');
      const { calibration, portrait } = await import('./default-avatar.js');
      const [frame] = await loadProfile(await fetch(calibration), portrait);
      const still = new Image();
      still.src = portrait.href;
      await still.decode();
      const actor = { image: still, frame };
      const mouth = locateMouth(actor);
      if (!mouth || Math.abs(mouth.x - 473) > 45 || Math.abs(mouth.y - 642) > 45 || mouth.width < 50) {
        throw Error('Invalid mouth region in native portrait coordinates');
      }
      if (player.draw({ actor: { ...actor, image: new Image() } }))
        throw Error('Rendered an unloaded portrait');
      if (!player.draw({ actor }) || !player.atRest || player.mouthOpen)
        throw Error('Rest must preserve the original portrait');
      if (!player.draw({ actor, pose: { gap: 0.26 } }) || player.atRest || !player.mouthOpen)
        throw Error('Expected an open, projected mouth on a still actor');
      const gl = canvas.getContext('webgl')!;
      const roi = new Uint8Array(72 * 64 * 4);
      function enamelPixels() {
        gl.readPixels(437, canvas.height - 674, 72, 64, gl.RGBA, gl.UNSIGNED_BYTE, roi);
        let light = 0;
        for (let i = 0; i < roi.length; i += 4) {
          const r = roi[i],
            g = roi[i + 1],
            b = roi[i + 2];
          if (r > 118 && b > 100 && r - g < 29 && r - b < 36) light++;
        }
        return light;
      }
      for (const quality of qualities) {
        player.setQuality(quality);
        player.draw();
        const closed = enamelPixels();
        player.draw({ pose: { gap: 0.26, teeth: 0.177 } });
        if (enamelPixels() < closed + 120) throw Error(quality + ': missing visible enamel');
        player.draw({ pose: { gap: 0.15, purse: 0.04 } });
      }
      const error = gl.getError();
      let rejected = false,
        closed = false;
      try {
        player.draw({ pose: { gap: NaN } });
      } catch (e) {
        rejected = e instanceof RangeError;
      }
      player.dispose();
      player.dispose();
      try {
        player.draw();
      } catch {
        closed = true;
      }
      return { apiVersion, moved, reset: image() === rest, error, rejected, closed };
    });
    assert.deepEqual(result, {
      apiVersion: 1,
      moved: true,
      reset: true,
      error: 0,
      rejected: true,
      closed: true,
    });
    console.log('Actor UV and jaw projection', await page.evaluate(checkProjection));
    console.log('Native portrait matching', await page.evaluate(verifyPortraitMatching));
    console.log('WebGL restoration', await page.evaluate(verifyContextRestore));
    const scan = await page.evaluate(tongueClearance);
    console.log('Tongue/teeth clearance', scan);
    assert.equal(scan.error, 0);
    assert(scan.advanced > 0 && scan.closest > 0.004);
    assert(scan.closed > 0.22 && scan.sibilant > 0.22);
    assert.deepEqual(errors, []);
    const retry = await browser.newPage();
    await retry.route('**/retry.html', (r) =>
      r.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Model retry</title>' }),
    );
    let requests = 0;
    await retry.route('**/dental/tongue.glb', (r) =>
      ++requests === 1 ? r.fulfill({ body: 'truncated' }) : r.continue(),
    );
    await retry.goto(new URL('retry.html', page.url()).href);
    const vertices = await retry.evaluate(async () => {
      const { createOpenLipSync } = await import('./openlipsync.js');
      const { topology } = await import('./render.js');
      const start = () => createOpenLipSync({ canvas: document.createElement('canvas') });
      const failed = await Promise.allSettled([start(), start()]);
      if (failed.some((r) => r.status === 'fulfilled') || topology.oralVertices !== 0)
        throw Error('A damaged model was accepted');
      const players = await Promise.all([start(), start()]);
      for (const player of players) {
        if (!player.draw({ pose: { gap: 0.15 } })) throw Error('Missing frame after retry');
        player.dispose();
      }
      return topology.oralVertices;
    });
    assert.equal(
      vertices,
      await page.evaluate(async () => (await import('./render.js')).topology.oralVertices),
    );
    assert(vertices > 0);
    assert.equal(requests, 2);
    await retry.close();
    console.log('OpenLipSync static SDK passed', result);
  } finally {
    await browser?.close();
    await server?.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
