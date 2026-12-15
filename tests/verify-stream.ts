import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import type { Track } from '../src/web/openlipsync.js';

// Exercise the real workbench and Web Audio clock, never contact the provider.
const browser = await chromium.launch({
  channel: 'chrome',
  args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
});
try {
  const page = await browser.newPage({ viewport: { width: 1590, height: 1000 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const requests: { language: string; reference: string }[] = [];
  let mode: 'paused' | 'gap' | 'complete' = 'paused';
  const root = 'http://127.0.0.1:18779';
  const track: Track = await (await page.request.get(root + '/data/demo/track.json')).json();
  const frame = track.frames.find((f) => f !== null)!;
  await page.route('**/api/speech-stream', async (route) => {
    requests.push(route.request().postDataJSON());
    const events: object[] = [{ neutral: track.neutral }];
    if (mode === 'paused') {
      await route.fulfill({
        body:
          JSON.stringify(events[0]) +
          '\n' +
          JSON.stringify({
            start: 0,
            pcm: Buffer.alloc(64000).toString('base64'),
            stepMs: 20,
            frames: Array(100).fill(frame),
          }) +
          '\n{"done":true}',
      });
      return;
    }
    for (let i = 0; i < 5; i++) {
      events.push({
        start: i * 1600 + (mode === 'gap' && i === 1 ? 320 : 0),
        stepMs: 20,
        pcm: Buffer.alloc(3200).toString('base64'),
        frames: Array(5).fill(frame),
      });
    }
    events.push({ done: true });
    await route.fulfill({ body: events.map((o) => JSON.stringify(o)).join('\n') });
  });
  await page.goto(root);
  await page.waitForFunction(() => document.querySelector('#state')?.textContent?.includes('就绪'));
  const live = page.locator('#live');
  const voice = page.locator('#voiceLanguage');
  await live.click();
  await page.locator('#live[data-measurement]').waitFor();
  await live.click();
  assert.equal(await live.textContent(), '实时试读');
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#play')?.disabled);

  await voice.selectOption('yue-HK');
  assert.equal(await page.getAttribute('#yueTab', 'aria-selected'), 'true');
  assert.match(await page.inputValue('#text'), /嚟/);
  await page.locator('#text').fill('自訂試讀內容');
  mode = 'gap';
  await live.click();
  await page.locator('#voiceStatus.error').waitFor();
  assert.match(await page.innerText('#voiceStatus'), /不连续/);
  assert.equal(await live.textContent(), '实时试读');

  await page.locator('#enTab').click();
  assert.equal(await voice.inputValue(), 'en-US');
  assert.equal(await page.inputValue('#text'), '自訂試讀內容');
  mode = 'complete';
  await live.click();
  await page.locator('#live[data-measurement]').waitFor();
  await page.locator('#live[aria-pressed=false]').waitFor();
  const timing = JSON.parse((await live.getAttribute('data-measurement'))!);
  assert.equal(timing.blocks, 5);
  assert.equal(timing.poseCount, 25);
  assert.equal(timing.duration, 0.5);
  assert.equal(timing.underruns, 0);
  assert.deepEqual(
    requests.map((r) => r.language),
    ['zh-CN', 'yue-HK', 'en-US'],
  );
  assert.equal(new Set(requests.map((r) => r.reference)).size, 3);
  mode = 'paused';
  await live.click();
  await page.locator('#live[data-measurement]').waitFor();
  await page.locator('#phoneCards button').first().click();
  await page.locator('#live[aria-pressed=false]').waitFor();
  await page.locator('#phoneCards [aria-pressed=true]').waitFor();
  assert.deepEqual(errors, []);
  console.log('PCM clock, three locales, cancellation, gap recovery and demo takeover passed', timing);
} finally {
  await browser.close();
}
