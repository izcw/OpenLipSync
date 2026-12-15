// Named elements exposed by the workbench inside browser evaluations.
declare const ref: HTMLVideoElement;
declare const action: HTMLVideoElement;
declare const result: HTMLCanvasElement;
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { join } from 'node:path';
import { evidence, portraits } from '../scripts/workspace.mts';
const folder = join(evidence, process.argv[2] || 'quality');
fs.mkdirSync(folder, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1920, height: 1060 } });
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto('http://127.0.0.1:18779/');
    await p.waitForFunction(() =>
      document.querySelector<HTMLElement>('#state')!.textContent.includes('就绪'),
    );
    const plans = p.locator('#quality');
    assert.deepEqual(await plans.locator('option').allTextContents(), ['唇部形变', '素材融合', '精细渲染']);
    assert.equal(await plans.inputValue(), 'balanced');
    await plans.selectOption('basic');
    assert.equal(await p.evaluate(() => localStorage.getItem('rigQuality')), 'basic');
    await p.click('[popovertarget="quality-help"]:not([popovertargetaction])');
    await p.waitForFunction(() => document.querySelector('#portraitPixels')?.textContent?.includes('px'));
    const summary = await p.locator('#quality-help').innerText();
    for (const name of await plans.locator('option').allTextContents()) assert(summary.includes(name));
    const [w, h] = await p.evaluate(() => [result.width, result.height]);
    assert(summary.includes(w + ' × ' + h + ' px'));
    await p.keyboard.press('Escape');
    await plans.selectOption('balanced');
    const transition = await p.evaluate(async () => {
      const { sampleSpeech } = await import('./profile.js');
      const neutral: import('../src/web/openlipsync.js').Point[] = [[0, 0, 0]];
      const pose: import('../src/web/openlipsync.js').Frame = {
        p: neutral,
        r: [1, 0, 0, 0, 1, 0, 0, 0, 1],
        origin: [0.5, 0.5],
        scale: 1,
      };
      const active: typeof pose = { ...pose, p: [[0, 1, 0]], guideLips: [0.15, 1, 0, 0] };
      const track = {
        neutral,
        times: [0, 20, 40, 60, 80, 100, 120],
        frames: [pose, active, active, active, active, active, pose],
      };
      const envelope = track.times.map((t, i) => sampleSpeech(track, i, t)!.speechEnvelope);
      if ('speechEnvelope' in active) throw Error('Shared source frame mutated');
      return envelope;
    });
    assert.deepEqual(transition, [0, 1 / 3, 2 / 3, 1, 2 / 3, 1 / 3, 0]);
    const gestures = await p.evaluate(async () => {
      const { speechExposure } = await import('./render.js');
      const sample = (span: number, purse: number, contact: number, gap = 0.16) =>
        speechExposure({ p: [], guideLips: [0.08, span, purse, contact] }, [], gap);
      return {
        round: sample(0.78, 0.09, 0),
        spread: sample(1.11, 0, 0),
        bite: sample(1, 0, 1),
        plain: sample(1, 0, 0),
        wide: sample(1, 0, 0, 0.38),
      };
    });
    assert(gestures.round.upper < gestures.plain.upper);
    assert(gestures.spread.lower > gestures.plain.lower);
    assert(gestures.bite.lower < gestures.plain.lower);
    assert(gestures.bite.upper > gestures.plain.upper);
    assert(gestures.wide.upper / 0.38 < gestures.plain.upper / 0.16);
    const calibration = await p.evaluate(async () => {
      const { loadProfile } = await import('./profile.js');
      const { portraitMaterial } = await import('./render.js');
      const samples = await loadProfile('/data/ayang/profile.json');
      const fit = (photos: typeof samples) =>
        portraitMaterial(photos, photos[0].p, photos[0].p, 0, 'detail').dental;
      return { full: fit(samples), closed: fit(samples.slice(0, 1)) };
    });
    assert.deepEqual(calibration.closed, [null, null]);
    assert(calibration.full[0]?.color.every(Number.isFinite));
    assert(Number.isFinite(calibration.full[0]?.curve));
    console.log('Dental calibration', calibration);
    const compare = async () =>
      p.evaluate(async () => {
        const canvas = document.querySelector<HTMLCanvasElement>('#result')!,
          gl = canvas.getContext('webgl')!;
        const { width: w, height: h } = canvas;
        const read = async (value: string) => {
          const q = document.querySelector<HTMLSelectElement>('#quality')!;
          q.value = value;
          q.dispatchEvent(new Event('change'));
          await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
          const pixels = new Uint8Array(w * h * 4);
          gl.readPixels(0, 0, w, h, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          if (gl.getError()) throw Error('WebGL error');
          return pixels;
        };
        const a = await read('basic'),
          b = await read('balanced'),
          c = await read('detail');
        let changed = 0,
          refined = 0,
          outer = 0;
        for (let i = 0; i < a.length; i += 4) {
          const differs = (x: Uint8Array, y: Uint8Array) =>
            x[i] !== y[i] || x[i + 1] !== y[i + 1] || x[i + 2] !== y[i + 2] || x[i + 3] !== y[i + 3];
          const baseDiff = differs(a, b);
          const detailDiff = differs(b, c);
          if (baseDiff) changed++;
          if (detailDiff) refined++;
          if (baseDiff || detailDiff) {
            const x = ((i / 4) % w) / w,
              y = Math.floor(i / 4 / w) / h;
            if (x < 0.12 || x > 0.88 || y < 0.12 || y > 0.88) outer++;
          }
        }
        return { changed, refined, outer };
      });
    for (const [key, seconds] of Object.entries({
      enStudio: [2.34, 43.53],
      zhStudio: [1.5, 3.1],
      hkStudio: [2, 5],
    })) {
      await p.click('#' + key);
      await p.waitForFunction(
        (k) => document.getElementById(k)!.ariaPressed === 'true' && ref.readyState >= 2,
        key,
      );
      for (const t of seconds) {
        await p.evaluate((t) => {
          ref.currentTime = t;
        }, t);
        await p.waitForFunction(() => !ref.seeking && !action.seeking && action.readyState >= 2);
        await p.waitForTimeout(450);
        const diff = await compare();
        console.log('Mode pixel differences', key, t, diff);
        assert(diff.changed > 0 && diff.refined > 0 && diff.outer === 0);
        const img = await p.evaluate(() => {
          const canvas = document.createElement('canvas');
          canvas.width = 320;
          canvas.height = 210;
          const ctx = canvas.getContext('2d')!;
          ctx.drawImage(
            result,
            result.width * 0.25,
            result.height * 0.44,
            result.width * 0.5,
            result.height * 0.3,
            0,
            0,
            320,
            210,
          );
          return canvas.toDataURL().split(',')[1];
        });
        fs.writeFileSync(folder + '/' + key + t + '.png', Buffer.from(img, 'base64'));
      }
    }
    await p.setInputFiles('#photos', join(portraits, '01-自然闭口.png'));
    await p.waitForFunction(() => document.querySelector<HTMLElement>('#samples')!.textContent === '1 张');
    await p.waitForTimeout(300);
    assert.equal(await p.locator('#actorStatus').textContent(), '角色校准完成');
    const one = await compare();
    console.log('Single portrait', one);
    assert.equal(one.outer, 0);
    assert(one.refined > 0);
    await p.reload();
    await p.waitForFunction(() =>
      document.querySelector<HTMLElement>('#state')!.textContent.includes('就绪'),
    );
    assert.equal(await p.inputValue('#quality'), 'detail');
    assert.equal(await p.locator('#samples').textContent(), '1 张');
    // No API key or external speech request. Validate the PCM output clock
    // with a known silent stream and check for backward jumps.
    await p.route('**/api/speech-stream', (r) =>
      r.fulfill({
        body:
          [0, 1, 2, 3]
            .map((i) =>
              JSON.stringify({
                start: 1600 * i,
                pcm: Buffer.alloc(3200).toString('base64'),
                stepMs: 20,
                frames: [{}, {}, {}, {}, {}],
              }),
            )
            .join('\n') + '\n{"done":true}\n',
      }),
    );
    const timing = await p.evaluate(async () => {
      const { startStream } = await import('./stream.js');
      const stream = await startStream(
        'test',
        'demo',
        () => {},
        () => {},
      );
      const summary = await stream.read(),
        start = performance.now();
      let last = 0;
      while (!stream.clock.ended && performance.now() - start < 2000) {
        const t = stream.clock.currentTime;
        if (t + 0.001 < last) throw Error('Output clock moved backward');
        last = t;
        await new Promise(requestAnimationFrame);
      }
      const ended = stream.clock.ended;
      stream.clock.pause();
      return { ended, summary };
    });
    assert(timing.ended && timing.summary.poseCount === 20);
    console.log('Local PCM timing', timing);
    assert.deepEqual(errors, []);
    console.log('Six portrait captures passed', folder);
  } finally {
    await browser.close();
  }
})();
