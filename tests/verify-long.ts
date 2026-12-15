import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1850, height: 1060 } });
    const errors: string[] = [];
    p.on('pageerror', (e) => errors.push(e.message));
    await p.goto('http://127.0.0.1:18779');
    await p.waitForFunction(() =>
      document.querySelector<HTMLElement>('#state')!.textContent.includes('就绪'),
    );
    assert.equal(await p.locator('#otherClips').count(), 0);
    for (const key of ['zhStudio', 'hkStudio', 'enStudio']) {
      await p.click('#' + key);
      await p.waitForFunction(
        (k) =>
          document.getElementById(k)!.ariaPressed === 'true' &&
          document.querySelector<HTMLVideoElement>('#ref')!.readyState >= 2,
        key,
      );
      await p.click('#play');
      await p.waitForFunction(() => document.querySelector<HTMLVideoElement>('#ref')!.currentTime > 0.25);
      await p.click('#play');
      const oblique = key === 'hkStudio' && !process.argv.includes('--frontal-only');
      const report = await p.evaluate(async (oblique) => {
        const v = document.querySelector<HTMLVideoElement>('#ref')!;
        const app = document.querySelector<HTMLScriptElement>('script[type=module]')!.src;
        const { stabilizeCapture, bridgeOcclusions } = await import(app);
        const { captureShare, portraitContour, matchCornerLift } = await import(
          app.replace('app.js', 'render.js')
        );
        const data = await (await fetch(v.src.replace('clip.mp4', 'track.json'))).json();
        stabilizeCapture(data);
        const samples = await (await fetch('/data/ayang/profile.json')).json();
        let smiles = 0,
          inverted = 0,
          bridged = 0;
        bridgeOcclusions(data);
        for (const f of data.frames) {
          if (![...f.r, ...f.p.flat()].every(Number.isFinite)) throw Error('Invalid mesh input');
          if (f.occluded) {
            bridged++;
            continue;
          }
          const a = portraitContour(f.p, data.neutral, samples[0].p, samples, f.expression, f.stableShare);
          const b = matchCornerLift(a, f.p, f.expression);
          for (let i = 21; i < 30; i++)
            for (let k = 0; k < 3; k++) {
              if (Math.abs(a[60 - i][k] - a[i][k] - (b[60 - i][k] - b[i][k])) > 1e-7)
                throw Error('Smile changed aperture');
            }
          if (
            f.expression &&
            Math.min(f.expression[0], f.expression[1]) > 0.76 &&
            f.p[20][1] + f.p[30][1] < 2 * f.p[25][1]
          ) {
            smiles++;
            if (b[20][1] + b[30][1] > b[25][1] + b[35][1]) inverted++;
          }
        }
        let before = 0,
          after = 0,
          n = 0,
          changed = 0;
        const series = data.frames.map((f: import('../src/web/openlipsync.js').Frame) => {
          if (f.occluded || Math.abs(f.r[5]) > 0.24) return null;
          const yaw = Math.abs(f.r[2]);
          if (oblique ? yaw <= 0.24 || yaw > 0.45 : yaw > 0.24) return null;
          const raw = captureShare(f.p, data.neutral, f.expression).upper;
          const filtered = f.stableShare?.upper ?? raw;
          if (raw !== filtered) {
            changed++;
            const contour = (share?: typeof f.stableShare) =>
              portraitContour(f.p, data.neutral, data.neutral, [{ p: data.neutral }], f.expression, share);
            const old = contour(),
              next = contour(f.stableShare);
            for (let i = 21; i < 30; i++)
              for (let k = 0; k < 3; k++) {
                const delta = next[60 - i][k] - next[i][k] - (old[60 - i][k] - old[i][k]);
                if (!(Math.abs(delta) < 1e-7)) throw Error('Aperture changed');
              }
          }
          return [raw, filtered];
        });
        for (let i = 1; i < series.length - 1; i++) {
          const a = series[i - 1],
            b = series[i],
            c = series[i + 1];
          if (!a || !b || !c) continue;
          const reversal = (j: number) =>
            Math.max(0, Math.min(a[j], c[j]) - b[j], b[j] - Math.max(a[j], c[j]));
          before += reversal(0);
          after += reversal(1);
          n++;
        }
        return {
          seconds: v.duration,
          frames: series.length,
          coverage: data.coverage,
          smiles,
          inverted,
          bridged,
          n,
          changed,
          reduction: 1 - after / before,
        };
      }, oblique);
      console.log(key, oblique ? 'oblique' : 'frontal', report);
      assert.ok(report.n > 0 && report.reduction > 0);
      assert.equal(report.inverted, 0);
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
  }
})();
