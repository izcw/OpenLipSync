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
  // Keep synthesis local: only the transport needs testing here. Use a real
  // MP3 from the demo and a held response to simulate leaving mid-request.
  let holdSentence = true;
  let release!: () => void;
  const delayed = new Promise<void>((resolve) => (release = resolve));
  await page.route('**/api/speech', async (route) => {
    if (holdSentence) await delayed;
    await route.fulfill({ json: { id: 'offline' } });
  });
  await page.route('**/data/offline/track.json', (route) => route.fulfill({ json: track }));
  await page.route('**/data/offline/speech.mp3', (route) =>
    route.continue({ url: root + '/voices/xi1.mp3' }),
  );
  await page.goto(root);
  await page.waitForFunction(() => document.querySelector('#state')?.textContent?.includes('就绪'));
  const videoTab = page.getByRole('tab', { name: '视频参考' });
  const audioTab = page.getByRole('tab', { name: '音频驱动' });
  assert.equal(await videoTab.getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('#voicePanel').isVisible(), false);
  assert.equal(await page.getByRole('tablist', { name: '驱动方式' }).getByRole('tab').count(), 2);
  const play = page.locator('#play');
  const reference = page.locator('#ref');
  const videoTime = () => reference.evaluate((v: HTMLVideoElement) => v.currentTime);
  const label = await page.textContent('#sourceLabel');
  await play.click();
  await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('#ref')!.currentTime > 0.1);
  await videoTab.press('ArrowRight');
  assert.ok(await reference.evaluate((v: HTMLVideoElement) => v.paused));
  const pausedAt = await videoTime();
  assert.equal(await page.locator('#videoPanel').isVisible(), false);
  assert.equal(await page.locator('#trace').isVisible(), false);
  assert.ok(await page.locator('#voicePanel').isVisible());
  assert.equal(await page.locator('aside #text').count(), 0);
  const speak = page.locator('#speak');
  const audio = page.locator('#audio');
  const sentenceRequest = page.waitForRequest('**/api/speech');
  await speak.click();
  await sentenceRequest;
  await videoTab.click();
  holdSentence = false;
  release();
  await page.waitForFunction(() => !document.querySelector<HTMLButtonElement>('#play')!.disabled);
  assert.equal(await page.textContent('#sourceLabel'), label);
  assert.equal(await videoTime(), pausedAt);
  assert.equal(await audio.getAttribute('src'), null);

  await audioTab.click();
  await speak.click();
  await page.waitForFunction(() => document.querySelector<HTMLAudioElement>('#audio')!.currentTime > 0.05);
  await videoTab.click();
  assert.ok(await audio.evaluate((el: HTMLAudioElement) => el.paused));
  const audioTime = await audio.evaluate((el: HTMLAudioElement) => el.currentTime);
  assert.equal(await videoTime(), pausedAt);
  await audioTab.click();
  assert.equal(await audio.evaluate((el: HTMLAudioElement) => el.currentTime), audioTime);
  await page.locator('#prevStep').click();
  await page.waitForFunction(
    (stamp) => document.querySelector<HTMLAudioElement>('#audio')!.currentTime < stamp,
    audioTime,
  );
  assert.equal(await videoTime(), pausedAt);
  await page.locator('#text').fill('   ');
  await speak.click();
  assert.match(await page.innerText('#voiceStatus'), /输入/);
  assert.equal(await audio.getAttribute('src'), null);
  await page.locator('#text').evaluate((input: HTMLTextAreaElement) => {
    input.value = input.defaultValue;
    input.dispatchEvent(new Event('input'));
  });
  const live = page.locator('#live');
  const voice = page.locator('#voiceLanguage');
  await live.click();
  await page.locator('#live[data-measurement]').waitFor();
  await live.click();
  assert.equal(await live.textContent(), '实时试读');
  await page.waitForFunction(() => document.querySelector<HTMLButtonElement>('#play')?.disabled);
  assert.equal(await audioTab.getAttribute('aria-selected'), 'true');
  // Pressing Space immediately after returning to video must not depend on
  // whether requestAnimationFrame happened between the two input events.
  const playableOnSwitch = await videoTab.evaluate((tab) => {
    (tab as HTMLButtonElement).click();
    return !document.querySelector<HTMLButtonElement>('#play')!.disabled;
  });
  assert.equal(playableOnSwitch, true, 'video should be playable in the same task as the tab switch');
  await audioTab.click();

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
  // Stop a new stream by changing driver, then ensure no hidden speech can
  // take focus back or make the shared play key restart the wrong source.
  await live.click();
  await page.locator('#live[data-measurement]').waitFor();
  await audioTab.press('Home');
  assert.equal(await live.getAttribute('aria-pressed'), 'false');
  assert.equal(await videoTab.getAttribute('aria-selected'), 'true');
  assert.equal(await page.textContent('#sourceLabel'), label);
  await page.keyboard.press('Space');
  await page.waitForFunction(() => !document.querySelector<HTMLVideoElement>('#ref')!.paused);
  await play.click();
  await videoTab.press('End');
  assert.equal(await page.inputValue('#text'), '自訂試讀內容');
  await page.reload();
  await page.waitForFunction(() => document.querySelector('#state')?.textContent?.includes('就绪'));
  assert.equal(await videoTab.getAttribute('aria-selected'), 'true');
  assert.deepEqual(errors, []);
  console.log(
    'Driver tabs, sentence playback, PCM clock, three locales, cancellation, gap recovery and demo takeover passed',
    timing,
  );
} finally {
  await browser.close();
}
