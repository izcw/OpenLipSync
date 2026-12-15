// Deterministic replay of the actual WebGL final preview at the reference PTS.
import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
const root = path.resolve(process.cwd(), '../..');
const out = path.join(root, 'output', '口型网格实验', '验收');
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  let writer;
  try {
    const page = await browser.newPage({ viewport: { width: 1600, height: 960 } });
    await page.goto('http://127.0.0.1:18779');
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('#state')!.textContent.includes('已就绪') &&
        document.querySelector<HTMLVideoElement>('#action')!.readyState >= 2,
    );
    await page.addStyleTag({ content: '.portrait{width:432px;height:484px}' });
    const star = process.argv.includes('--xingyun');
    if (star) {
      await page.locator('#star').click();
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLElement>('#sourceLabel')!.textContent.includes('星云') &&
          document.querySelector<HTMLVideoElement>('#ref')!.readyState >= 2,
      );
    }
    const id = star ? 'xingyun' : 'demo';
    const frames = await page.evaluate(
      async (id) => (await (await fetch('/data/' + id + '/track.json')).json()).times,
      id,
    );
    const name = path.join(out, star ? '星云驱动阿央-同帧实录.mp4' : '阿央-网格驱动-同声实录.mp4');
    writer = spawn(
      path.join(root, 'tools', 'ffmpeg', 'ffmpeg.exe'),
      [
        '-y',
        '-loglevel',
        'error',
        '-f',
        'image2pipe',
        '-framerate',
        star ? '24' : '25',
        '-i',
        'pipe:0',
        '-i',
        path.join(root, 'output', '口型网格实验', id, 'clip.mp4'),
        '-map',
        '0:v:0',
        '-map',
        '1:a:0?',
        '-c:v',
        'libx264',
        '-crf',
        '15',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
        name,
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    const completed = once(writer, 'close');
    for (const ms of frames) {
      const png = await page.evaluate(async (ms) => {
        const v = document.querySelector<HTMLVideoElement>('#ref')!,
          a = document.querySelector<HTMLVideoElement>('#action')!,
          c = document.querySelector<HTMLCanvasElement>('#result')!;
        const t = ms / 1000 + 0.001;
        const seek = (el: HTMLVideoElement) =>
          new Promise<void>((resolve) => {
            if (!el.seeking && Math.abs(el.currentTime - t) < 0.001) return resolve();
            el.addEventListener('seeked', () => resolve(), { once: true });
            el.currentTime = t;
          });
        await Promise.all([seek(v), seek(a)]);
        await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
        return c.toDataURL('image/png').split(',')[1];
      }, ms);
      if (!writer.stdin.write(Buffer.from(png, 'base64'))) await once(writer.stdin, 'drain');
    }
    writer.stdin.end();
    const [code] = await completed;
    if (code !== 0) throw Error('视频导出失败');
    console.log(JSON.stringify({ frames: frames.length, path: name }));
  } finally {
    if (writer?.exitCode === null) writer.kill();
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
