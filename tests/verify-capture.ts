import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { longClips } from '../src/web/references.ts';

const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--mute-audio'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors: string[] = [],
    meshes: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.on('request', (r) => {
    if (r.url().endsWith('/face-mesh.bin')) meshes.push(r.url());
  });
  const ready = () =>
    page.waitForFunction(
      () =>
        document.querySelector('#state')?.textContent?.includes('就绪') &&
        document.querySelector<HTMLVideoElement>('#ref')!.readyState >= 2,
    );
  const seek = async (index: number) => {
    // This studio clip is sampled at 25 Hz. Wait for the presented frame.
    await page.locator('#ref').evaluate((video: HTMLVideoElement, i) => {
      video.currentTime = (i + 0.12) / 25;
    }, index);
    await page.waitForFunction(
      (i) =>
        !document.querySelector<HTMLVideoElement>('#ref')!.seeking &&
        Number(document.querySelector('#currentFrame')!.textContent!.split('/')[0]) === i + 1,
      index,
    );
  };
  const layers = ['#traceFace', '#trace', '#traceTeeth'];
  const checked = () => Promise.all(layers.map((key) => page.isChecked(key)));
  // Count the actual visible pixels, including after cropping and a seek.
  const coverage = () =>
    page.locator('#traceCanvas').evaluate(async (el: HTMLCanvasElement) => {
      await new Promise(requestAnimationFrame);
      const data = el.getContext('2d')!.getImageData(0, 0, el.width, el.height).data;
      let face = 0,
        lips = 0,
        teeth = 0,
        x = 0,
        y = 0;
      const rows = new Set<number>();
      for (let k = 0; k < data.length; k += 4) {
        if (data[k + 3] < 14) continue;
        if (data[k] > 200) {
          teeth++;
          x += (k / 4) % el.width;
          y += Math.floor(k / 4 / el.width);
          rows.add(Math.floor(k / 4 / el.width));
        } else if (data[k] < 75) lips++;
        else if (data[k + 2] > 225) face++;
      }
      let arches = 0,
        last = -5;
      for (const row of rows) {
        if (row - last > 2) arches++;
        last = row;
      }
      return {
        face,
        lips,
        teeth,
        arches,
        x: x / Math.max(1, teeth) / el.width,
        y: y / Math.max(1, teeth) / el.height,
      };
    });
  await page.goto('http://127.0.0.1:18779/');
  await ready();
  await page.click('#zhStudio');
  await page.waitForFunction(
    (id) => document.querySelector<HTMLVideoElement>('#ref')!.currentSrc.includes(id),
    longClips.zhStudio[0],
  );
  await ready();
  await seek(1589);
  assert.deepEqual(await checked(), [false, true, false]);
  const onlyLips = await coverage();
  assert(onlyLips.lips && !onlyLips.face && !onlyLips.teeth);
  assert.equal(meshes.length, 0);
  await page.check('#traceTeeth');
  // The other layers remain usable during a failed mesh request. The
  // mingled cyan and gold pixels cannot count as the blue face layer.
  await page.route('**/face-mesh.bin', (r) => r.fulfill({ status: 503 }), { times: 1 });
  await page.check('#traceFace');
  await page.locator('#traceMessage').filter({ hasText: '重新勾选' }).waitFor();
  const unavailable = await coverage();
  assert(!unavailable.face && unavailable.teeth && unavailable.lips);
  await page.uncheck('#traceFace');
  assert(await page.isHidden('#traceMessage'));
  const response = page.waitForResponse('**/face-mesh.bin', { timeout: 120000 });
  await page.check('#traceFace');
  assert.equal((await response).status(), 200);
  await (await response).finished();
  await page.waitForFunction(() => {
    const c = document.querySelector<HTMLCanvasElement>('#traceCanvas')!;
    return c
      .getContext('2d')!
      .getImageData(0, 0, c.width, c.height)
      .data.some((v, i, data) => i % 4 === 0 && v > 100 && v < 200 && data[i + 2] > 225 && data[i + 3] > 20);
  });
  const combined = await coverage();
  assert(combined.face > 500 && combined.lips > 20 && combined.teeth > 10);
  await page.click('#closeup');
  await page.uncheck('#traceFace');
  await page.uncheck('#trace');
  const teeth = await coverage();
  assert(!teeth.face && !teeth.lips && teeth.teeth > combined.teeth);
  assert(Math.abs(teeth.x - 0.5) < 0.1 && Math.abs(teeth.y - 0.5) < 0.1);
  await seek(1035); // lips sealed
  assert.equal((await coverage()).teeth, 0);
  await seek(1047); // one arch and a small reflection at the lower lip
  assert.equal((await coverage()).arches, 1);
  await seek(1395); // two separated visible bands
  assert.equal((await coverage()).arches, 2);
  await page.uncheck('#traceTeeth');
  assert.deepEqual(await coverage(), { face: 0, lips: 0, teeth: 0, arches: 0, x: 0, y: 0 });
  await page.check('#traceFace');
  assert((await coverage()).face > 500);
  assert.equal(meshes.length, 2);
  await page.click('#audioTab');
  assert(await page.isHidden('#traceOption'));
  await page.click('#videoTab');
  assert(await page.isVisible('#traceOption'));
  await page.reload();
  await ready();
  assert.deepEqual(await checked(), [true, false, false]);
  for (const width of [320, 390, 1366, 1440, 1920]) {
    await page.setViewportSize({ width, height: 900 });
    const fits = await page.locator('.driver-head').evaluate((head) => {
      const rect = head.getBoundingClientRect();
      const controls = [...head.querySelectorAll('label,button')].map((c) => c.getBoundingClientRect());
      return controls.every(
        (a, i) =>
          a.left >= rect.left &&
          a.right <= rect.right &&
          a.top >= rect.top &&
          a.bottom <= rect.bottom &&
          !controls.some(
            (b, j) => i !== j && a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top,
          ),
      );
    });
    assert(fits, 'Layer controls overlap at width ' + width);
  }
  // Deliberately remove one pose and then a longer run from the actor.
  // The first gap can be interpolated. The second must keep the correct
  // decoded video, including its crop, without rendering a guessed mouth.
  await page.route('**/data/action/track.json', async (route) => {
    const response = await route.fetch();
    const track = await response.json();
    track.frames[5] = null;
    track.frames.fill(null, 10, 19);
    await route.fulfill({ response, json: track });
  });
  await page.reload();
  await ready();
  await page.click('#closeup');
  const actorAt = async (i: number, lost: boolean) => {
    await seek(i);
    await page.waitForFunction(
      ({ i, lost }) => {
        const actor = document.querySelector<HTMLVideoElement>('#action')!;
        const status = document.querySelector('#portraitYaw')!.textContent!;
        return (
          !actor.seeking &&
          actor.readyState >= 2 &&
          Math.floor(actor.currentTime * 25 + 0.01) === i &&
          (lost ? status === '跟踪丢失' : status.endsWith('°'))
        );
      },
      { i, lost },
    );
    return page.evaluate(async () => {
      await new Promise(requestAnimationFrame);
      const video = document.querySelector<HTMLVideoElement>('#action')!;
      const result = document.querySelector<HTMLCanvasElement>('#result')!;
      if (result.width !== video.videoWidth || result.height !== video.videoHeight)
        throw Error('Static portrait substituted for a moving actor');
      const { width, height } = result;
      const probe = Object.assign(document.createElement('canvas'), { width, height });
      const ctx = probe.getContext('2d', { willReadFrequently: true })!;
      const pixels = (s: CanvasImageSource) => {
        ctx.drawImage(s, 0, 0);
        return ctx.getImageData(0, 0, width, height).data;
      };
      const a = pixels(video),
        b = pixels(result);
      let changed = 0;
      for (let k = 0; k < a.length; k++) if (Math.abs(a[k] - b[k]) > 3) changed++;
      return { changed, crop: result.parentElement!.style.getPropertyValue('--crop') };
    });
  };
  const single = await actorAt(5, false);
  assert(single.crop);
  const lost = await actorAt(14, true);
  assert.equal(lost.changed, 0);
  assert.equal(lost.crop, single.crop);
  await actorAt(24, false);
  assert.deepEqual(errors, []);
  console.log('Video capture layers passed', { combined, teeth });
} finally {
  await browser.close();
}
