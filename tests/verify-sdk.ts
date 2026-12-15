// Run against a static deployment or the full workbench, without a TTS key.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { preview } from 'vite';
import { tongueClearance } from './tongue-clearance.ts';
(async () => {
  const server = process.argv[2]
    ? null
    : await preview({ build: { outDir: 'dist/web' }, preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('request', (r) => {
      if (/\/(api|data)\//.test(new URL(r.url()).pathname)) errors.push(r.url());
    });
    await page.goto(new URL('embed.html', process.argv[2] || server!.resolvedUrls!.local[0]).href);
    await page.waitForSelector('input:enabled');
    const result = await page.evaluate(async () => {
      const slider = document.querySelector<HTMLInputElement>('input')!;
      const image = () => document.querySelector<HTMLCanvasElement>('canvas')!.toDataURL();
      const rest = image();
      slider.value = '.2';
      slider.dispatchEvent(new Event('input'));
      const moved = image() !== rest;
      document.querySelector<HTMLButtonElement>('button')!.click();
      const { apiVersion, createOpenLipSync, qualities } = await import('./openlipsync.js');
      const canvas = document.createElement('canvas');
      const player = await createOpenLipSync({ canvas });
      for (const quality of qualities) {
        player.setQuality(quality);
        player.draw({ pose: { gap: 0.15, purse: 0.04 } });
      }
      const error = canvas.getContext('webgl')!.getError();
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
    const scan = await page.evaluate(tongueClearance);
    console.log('Tongue/teeth clearance', scan);
    assert.equal(scan.error, 0);
    assert(scan.advanced > 0 && scan.closest > 0.004);
    assert(scan.closed > 0.22 && scan.sibilant > 0.22);
    assert.deepEqual(errors, []);
    console.log('OpenLipSync static SDK passed', result);
  } finally {
    await browser?.close();
    await server?.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
