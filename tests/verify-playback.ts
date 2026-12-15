// Reproducible renderer probe on the local workbench. The video stays on
// one decoded frame to keep seeks, network and the decoder out of timings.
import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import type { Quality } from '../src/web/openlipsync.ts';

const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage();
  const remote = await page.context().newCDPSession(page);
  await page.goto('http://127.0.0.1:18779/embed.html');
  // Retain the track and the renderer across garbage collections. A WeakMap
  // keyed by each frame's contour would otherwise appear to release memory.
  const fixture = await page.evaluateHandle(async () => {
    const { createOpenLipSync, loadTrack } = await import('./openlipsync.js');
    const canvas = document.createElement('canvas');
    const video = document.createElement('video');
    video.muted = true;
    const [player, track] = await Promise.all([
      createOpenLipSync({ canvas, profile: '/data/ayang/profile.json' }),
      loadTrack('/data/demo/track.json'),
      new Promise<void>((resolve, reject) => {
        video.onloadeddata = () => resolve();
        video.onerror = () => reject(Error('Missing demo video'));
        video.src = '/data/demo/clip.mp4';
      }),
    ]);
    const gl = canvas.getContext('webgl')!,
      pixel = new Uint8Array(4);
    const extension = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer: string = extension ? gl.getParameter(extension.UNMASKED_RENDERER_WEBGL) : 'unknown';
    function run({ quality, start, count }: { quality: Quality; start: number; count: number }) {
      player.setQuality(quality);
      const timings: number[][] = [];
      for (let i = start; i < start + count; i++) {
        if (!track.frames[i]) continue;
        const timeMs = track.times[i],
          before = performance.now();
        if (
          !player.draw({
            pose: { gap: 0.15 + 0.07 * Math.sin(i * 0.32), purse: 0.02 },
            actor: { video, track, timeMs },
          })
        )
          throw Error('No actor at ' + timeMs);
        const submitted = performance.now();
        // A synchronous readback serializes the GPU. This measures latency,
        // including the stall, and must never be reported as playback FPS.
        gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
        timings.push([submitted - before, performance.now() - before]);
      }
      if (gl.getError() !== gl.NO_ERROR) throw Error('WebGL drawing failed');
      return timings;
    }
    return {
      run,
      renderer,
      canvas,
      video,
      player,
      track,
      size: [video.videoWidth, video.videoHeight],
      dispose: () => player.dispose(),
    };
  });
  async function storage() {
    await remote.send('HeapProfiler.collectGarbage');
    const result = await remote.send('Runtime.getHeapUsage');
    return result.backingStorageSize;
  }
  console.log(await fixture.evaluate(({ renderer, size }) => ({ renderer, size })));
  let start = 0;
  for (const quality of ['basic', 'balanced', 'detail'] as const) {
    await fixture.evaluate(({ run }, params) => run(params), { quality, start, count: 8 });
    const initial = await storage();
    const samples = await fixture.evaluate(({ run }, params) => run(params), {
      quality,
      start: start + 8,
      count: 100,
    });
    const final = await storage();
    const p = (column: number, q: number) =>
      samples.map((sample) => sample[column]).sort((a, b) => a - b)[Math.floor(q * samples.length)];
    assert(samples.length >= 95);
    const retained =
      typeof initial === 'number' && typeof final === 'number' ? (final - initial) / 1048576 : null;
    console.log(quality, {
      frames: samples.length,
      submitMs: [p(0, 0.5), p(0, 0.95)],
      withReadbackMs: [p(1, 0.5), p(1, 0.95)],
      retainedMiB: retained,
    });
    // Allow browser noise, but catch keeping even one fourth of each UV grid.
    if (retained !== null) assert(retained < 3, 'Renderer storage grew with track length');
    start += 108;
  }
  // A resumed GPU must never replay a pose against a newer video frame.
  const replay = await fixture.evaluate(async ({ canvas, video, player, track }) => {
    const gl = canvas.getContext('webgl')!;
    const draw = () =>
      player.draw({ pose: { gap: 0.17 }, actor: { video, track, timeMs: video.currentTime * 1000 } });
    const listen = (el: EventTarget, kind: string) =>
      new Promise<void>((resolve, reject) => {
        const timer = setTimeout(() => reject(Error('No ' + kind)), 7000);
        el.addEventListener(
          kind,
          () => {
            clearTimeout(timer);
            resolve();
          },
          { once: true },
        );
      });
    if (!draw()) throw Error('Missing opening frame');
    const original = canvas.toDataURL();
    async function cycle(seek: boolean) {
      const ext = gl.getExtension('WEBGL_lose_context')!;
      const lost = listen(canvas, 'webglcontextlost');
      ext.loseContext();
      await lost;
      await new Promise(requestAnimationFrame);
      if (seek) {
        const jumped = listen(video, 'seeked');
        video.currentTime = 1.5;
        await jumped;
      }
      const resume = listen(canvas, 'webglcontextrestored');
      ext.restoreContext();
      await resume;
    }
    await cycle(false);
    const sameFrame = canvas.toDataURL() === original;
    await cycle(true);
    // A fresh transparent framebuffer should still be clear until the host
    // supplies the pose timestamp corresponding to the new decoded image.
    const pixel = new Uint8Array(4);
    gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    const skipped = pixel[3] === 0;
    const ready = draw();
    gl.readPixels(canvas.width >> 1, canvas.height >> 1, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    return { sameFrame, skipped, ready: ready && pixel[3] === 255 && canvas.toDataURL() !== original };
  });
  console.log('Video context recovery', replay);
  assert.deepEqual(replay, { sameFrame: true, skipped: true, ready: true });
  await fixture.evaluate(({ dispose }) => dispose());
  await fixture.dispose();
} finally {
  await browser.close();
}
