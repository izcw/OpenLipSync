// Named elements exposed by the workbench inside browser evaluations.
// Capture every presented frame of the bundled reference through the workbench.
declare global {
  interface Window {
    captureFrame: (index: number) => Promise<string>;
  }
}
import path from 'node:path';
import fs from 'node:fs';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { chromium } from 'playwright-core';
const root = path.resolve(process.cwd(), '../..');
const output = path.join(root, 'output/口型网格实验/验收');

const dialogue = process.argv.includes('--dialogue');
const fixture = path.join(output, '星云金融', 'round3');
async function capture() {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  let encoder;
  try {
    const page = await browser.newPage({ viewport: { width: 1720, height: 940 } });
    if (dialogue) {
      await page.route('**/data/demo/track.json', (r) =>
        r.fulfill({ path: fixture + '.json', contentType: 'application/json' }),
      );
      const bytes = fs.readFileSync(fixture + '.mp4');
      await page.route('**/data/demo/clip.mp4', (r) => {
        const range = r.request().headers().range;
        if (!range) return r.fulfill({ body: bytes, contentType: 'video/mp4' });
        const [start, end] = range.slice(6).split('-');
        const last = Math.min(Number(end || bytes.length - 1), bytes.length - 1);
        return r.fulfill({
          status: 206,
          contentType: 'video/mp4',
          body: bytes.subarray(+start, last + 1),
          headers: {
            'accept-ranges': 'bytes',
            'content-range': 'bytes ' + start + '-' + last + '/' + bytes.length,
          },
        });
      });
    }
    await page.goto('http://127.0.0.1:18779');
    await page.waitForFunction(
      () =>
        document.querySelector<HTMLElement>('#state')!.textContent.includes('已就绪') &&
        ['ref', 'action'].every((id) => (document.getElementById(id) as HTMLVideoElement).readyState >= 2),
    );
    for (const id of ['wire', 'tongueGrid', 'trace']) await page.locator('#' + id).uncheck();
    await page.locator('#follow input[value="actor"]').check();
    const times = await page.evaluate(async () => {
      const source: import('../src/web/openlipsync.js').Track = await (
        await fetch('/data/demo/track.json')
      ).json();
      const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
      const ref = get<HTMLVideoElement>('ref'),
        action = get<HTMLVideoElement>('action'),
        result = get<HTMLCanvasElement>('result'),
        mesh = get<HTMLCanvasElement>('mesh');
      const panels = [ref, mesh, action, result],
        labels = ['参考视频', '三维嘴', '阿央原始动作', '阿央合成'];
      const w = ref.videoWidth,
        h = ref.videoHeight,
        header = 36;
      const sheet = document.createElement('canvas');
      sheet.width = 4 * w;
      sheet.height = h + header;
      const ctx = sheet.getContext('2d')!;
      const stamps = new Map([
        [ref, 0],
        [action, 0],
      ]);
      for (const v of [ref, action]) {
        const mark: VideoFrameRequestCallback = (_, meta) => {
          stamps.set(v, meta.mediaTime);
          v.requestVideoFrameCallback(mark);
        };
        v.requestVideoFrameCallback(mark);
      }
      window.captureFrame = async (i) => {
        const t = source.times[i] / 1000,
          slider = get<HTMLInputElement>('time');
        if (i === 0) {
          slider.value = '0';
          slider.dispatchEvent(new Event('input'));
        }
        ref.currentTime = t + 0.001;
        const start = performance.now();
        do {
          await new Promise(requestAnimationFrame);
          if (performance.now() - start > 6000) throw Error('未取得同帧 ' + i + ' ' + [...stamps.values()]);
        } while ([ref, action].some((v) => v.seeking || Math.abs(stamps.get(v)! - t) > 0.002));
        await new Promise(requestAnimationFrame);
        ctx.fillStyle = '#132422';
        ctx.fillRect(0, 0, sheet.width, sheet.height);
        ctx.font = '17px sans-serif';
        ctx.fillStyle = 'white';
        panels.forEach((el, j) => {
          const ew = el instanceof HTMLVideoElement ? el.videoWidth : el.width,
            eh = el instanceof HTMLVideoElement ? el.videoHeight : el.height;
          const scale = j === 3 ? Math.max(w / ew, h / eh) : Math.min(w / ew, h / eh);
          ctx.save();
          ctx.beginPath();
          ctx.rect(j * w, header, w, h);
          ctx.clip();
          ctx.drawImage(
            el,
            j * w + (w - ew * scale) / 2,
            header + (h - eh * scale) / 2,
            ew * scale,
            eh * scale,
          );
          ctx.restore();
          ctx.fillText(labels[j] + '   #' + i, j * w + 12, 24);
        });
        return sheet.toDataURL('image/png').split(',')[1];
      };
      return source.times;
    });
    if (times.some((t, i) => t !== 40 * i)) throw Error('此验收样片应为 25 FPS');
    fs.mkdirSync(output, { recursive: true });
    encoder = spawn(
      path.join(root, 'tools/ffmpeg/ffmpeg.exe'),
      [
        '-v',
        'error',
        '-y',
        '-f',
        'image2pipe',
        '-framerate',
        '25',
        '-i',
        'pipe:0',
        '-i',
        dialogue ? fixture + '.mp4' : path.join(output, '../demo/clip.mp4'),
        '-map',
        '0:v',
        '-map',
        '1:a?',
        '-c:v',
        'libx264',
        '-crf',
        '14',
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
        dialogue ? fixture + '-compare.mp4' : path.join(output, '阿央逐帧四路对照.mp4'),
      ],
      { stdio: ['pipe', 'inherit', 'inherit'] },
    );
    const finished = once(encoder, 'close');
    for (let i = 0; i < times.length; i++) {
      const data = await page.evaluate((index) => window.captureFrame(index), i);
      if (!encoder.stdin.write(Buffer.from(data, 'base64'))) await once(encoder.stdin, 'drain');
    }
    encoder.stdin.end();
    if ((await finished)[0] !== 0) throw Error('对照视频编码失败');
    console.log('已采集同时间戳的画面', times.length);
  } finally {
    encoder?.kill();
    await browser.close();
  }
}
capture().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
