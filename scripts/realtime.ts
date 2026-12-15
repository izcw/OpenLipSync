import { evidence } from './workspace.mts';
import { chromium } from 'playwright-core';
import path from 'node:path';
import fs from 'node:fs';
import assert from 'node:assert/strict';

declare global {
  interface Window {
    recording?: { bus: MediaStreamAudioDestinationNode; recorder: MediaRecorder; result: Promise<string> };
  }
}
const locale = process.argv.find((value) => value.startsWith('--lang='))?.slice(7) ?? 'zh-CN';
const scripts: Record<string, string> = {
  'zh-CN': '请仔细欣赏，这是展厅里的瓷器。',
  'yue-HK': '歡迎嚟到展廳，睇吓呢件展品。',
  'en-US': 'Welcome to the gallery.',
};
if (!Object.hasOwn(scripts, locale)) throw Error('Unsupported language');
const out = path.join(evidence, 'realtime', locale);
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--enable-unsafe-swiftshader', '--autoplay-policy=no-user-gesture-required'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1550, height: 930 } });
    if (process.argv.includes('--capture')) {
      // Record the same PCM routed to the speakers and the canvas that the user sees.
      await page.addInitScript(() => {
        const connect = AudioNode.prototype.connect;
        AudioNode.prototype.connect = new Proxy(connect, {
          apply(target, node: AudioNode, args: unknown[]) {
            const [destination] = args;
            if (
              node instanceof AudioBufferSourceNode &&
              node.context instanceof AudioContext &&
              destination === node.context.destination
            ) {
              if (!window.recording) {
                const bus = node.context.createMediaStreamDestination();
                const stream = document.querySelector<HTMLCanvasElement>('#result')!.captureStream(60);
                stream.addTrack(bus.stream.getAudioTracks()[0]);
                const recorder = new MediaRecorder(stream, {
                  mimeType: 'video/webm;codecs=vp9,opus',
                  videoBitsPerSecond: 4000000,
                });
                const chunks: Blob[] = [];
                const result = new Promise<string>((resolve) => {
                  recorder.ondataavailable = (e) => chunks.push(e.data);
                  recorder.onstop = async () => {
                    stream.getTracks().forEach((t) => t.stop());
                    const reader = new FileReader();
                    reader.onload = () => resolve(String(reader.result).split(',')[1]);
                    reader.readAsDataURL(new Blob(chunks));
                  };
                });
                window.recording = { bus, recorder, result };
                recorder.start();
              }
              Reflect.apply(target, node, [window.recording.bus]);
            }
            return Reflect.apply(target, node, args);
          },
        });
      });
    }
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto('http://127.0.0.1:18779');
    await page.waitForFunction(() =>
      document.querySelector<HTMLElement>('#state')!.textContent.includes('已就绪'),
    );
    const renderer = await page.evaluate(() => {
      const gl = document.querySelector<HTMLCanvasElement>('#result')!.getContext('webgl')!,
        ext = gl.getExtension('WEBGL_debug_renderer_info');
      return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER);
    });
    await page.locator('#play').click();
    const readings = await page.evaluate(
      () =>
        new Promise<number[][]>((resolve) => {
          const data: number[][] = [],
            node = document.querySelector<HTMLElement>('#rates')!;
          const watch = new MutationObserver(() =>
            data.push([Number(node.dataset.renderFps), Number(node.dataset.inputFps)]),
          );
          watch.observe(node, { attributes: true, attributeFilter: ['data-render-fps'] });
          setTimeout(() => {
            watch.disconnect();
            resolve(data);
          }, 8500);
        }),
    );
    await page.locator('#play').click();
    assert.ok(readings.length >= 4);
    await page.locator('#cutaway').check();
    await page.locator('#mesh').screenshot({ path: path.join(out, '口腔解剖.png') });
    await page.locator('#cutaway').uncheck();
    let voice;
    if (process.argv.includes('--speech')) {
      await page.locator('#audioTab').click();
      await page.locator('#voiceLanguage').selectOption(locale);
      await page.locator('#text').fill(scripts[locale]);
      await page.locator('#live').click();
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('#live')!.dataset.measurement ||
          document.querySelector('#voiceStatus.error'),
        null,
        { timeout: 100000 },
      );
      const measured = await page.locator('#live').getAttribute('data-measurement');
      assert.ok(measured, await page.locator('#voiceStatus').innerText());
      voice = JSON.parse(measured);
      assert.ok(voice.blocks > 1);
      await page.waitForFunction(
        () => Number(document.querySelector<HTMLElement>('#clock')!.dataset.seconds) > 0.5,
      );
      await page.waitForFunction(() =>
        document.querySelector<HTMLElement>('#firstOpen')!.hasAttribute('data-ms'),
      );
      voice.firstVisibleOpeningMs = Number(await page.locator('#firstOpen').getAttribute('data-ms'));
      if (process.argv.includes('--capture')) {
        await page.waitForFunction(
          (end) =>
            document.querySelector('#live[aria-pressed=false]') !== null ||
            Number(document.querySelector<HTMLElement>('#clock')!.dataset.seconds) >= end - 0.01,
          voice.duration,
        );
        const video = await page.evaluate(() => {
          window.recording!.recorder.stop();
          return window.recording!.result;
        });
        fs.writeFileSync(path.join(out, '阿央-实时语音驱动.webm'), Buffer.from(video, 'base64'));
      }
      await page.locator('#live[aria-pressed=false]').waitFor();
      await page.locator('#videoTab').click();
      await page.waitForFunction(() =>
        document.querySelector<HTMLElement>('#sourceLabel')!.textContent.includes('有声参考样片'),
      );
    }
    assert.deepEqual(errors, []);
    const result = { locale, viewport: [1550, 930], renderer, readings, voice };
    fs.writeFileSync(path.join(out, '实时播放测量.json'), JSON.stringify(result, null, 2));
    console.log(JSON.stringify(result));
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
