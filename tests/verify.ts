import type { Frame, Track } from '../src/web/openlipsync.js';
// Exercise the lab at its normal browser entry point and retain the visual evidence.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';
import { root, evidence as out, portraits } from '../scripts/workspace.mts';
const media = path.join(root, 'experiments', '口型驱动对比', 'web');
const origin = 'http://127.0.0.1:18779';
import assert from 'node:assert/strict';
fs.mkdirSync(out, { recursive: true });
(async () => {
  const browser = await chromium.launch({
    channel: 'chrome',
    args: ['--autoplay-policy=no-user-gesture-required', '--enable-unsafe-swiftshader'],
  });
  try {
    const page = await browser.newPage({ viewport: { width: 1550, height: 930 } });
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await page.goto(origin);
    const state = () => page.locator('#state').innerText();
    async function ready(text: string, timeout = 120000) {
      await page.waitForFunction(
        (t) =>
          document.querySelector<HTMLElement>('#state')!.textContent.includes(t) ||
          document.querySelector('#state.error'),
        text,
        { timeout },
      );
      assert.ok((await state()).includes(text), await state());
    }
    await ready('已就绪');
    if (process.argv.includes('--layout')) {
      await page.locator('#phoneCards [data-phone="j"]').waitFor();
      await page.locator('#closeup').click();
      await page.waitForFunction(() =>
        ['#ref', '#result'].every((s) => {
          const el = document.querySelector<HTMLElement>(s)!;
          return new DOMMatrix(getComputedStyle(el).transform).a > 1;
        }),
      );
      await page.locator('#trace').check();
      await page.locator('#step').click();
      await page.waitForFunction(
        () => Number(document.querySelector<HTMLElement>('#clock')!.dataset.seconds) > 0,
      );
      await page.screenshot({ path: path.join(out, '工作台-同步嘴部特写.png') });
      await page.locator('#closeup').click();
      await page.locator('#trace').uncheck();
      for (const [width, height] of [
        [390, 844],
        [1550, 930],
      ]) {
        await page.setViewportSize({ width, height });
        await page.waitForFunction(() => document.documentElement.scrollWidth <= innerWidth);
        await page.screenshot({ path: path.join(out, '工作台-' + width + '.png') });
      }
      await page.reload();
      await ready('已就绪');
    }
    await page.locator('#wire').uncheck();
    await page.locator('#follow input[value="none"]').check();
    const contact = await page.evaluate(async () => {
      const { closedContour } = await import('./render.js');
      const track = await (await fetch('/data/demo/track.json')).json();
      const valid: Frame[] = track.frames.filter(Boolean);
      if (!['transcript', 'asr'].includes(track.tongueSource) || valid.some((f) => f.tongue?.length !== 4))
        throw Error('示例原声没有逐帧舌位');
      for (let k = 0; k < 3; k++) {
        const values = valid.map((f) => f.tongue![k]);
        if (Math.max(...values) - Math.min(...values) < 0.18) throw Error('说话时舌位变化不足');
      }
      return valid.every((f) => {
        const p = closedContour(f.p);
        return p.slice(21, 30).every((point, i) => point.every((v, k) => v === p[39 - i][k]));
      });
    });
    assert.ok(contact, 'Resting upper and lower inner contours should meet in 3-D');
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('#action')!.readyState >= 2);
    const idleMesh = page.locator('#mesh');
    const closed = await idleMesh.screenshot({ path: path.join(out, '静息-正面.png') });
    if (process.argv.includes('--nose')) {
      for (const [name, radians] of [
        ['正面', 0],
        ['四分之三面', Math.PI / 4],
        ['侧面', Math.PI / 2],
      ] as const) {
        await page.locator('#reset').click();
        await idleMesh.scrollIntoViewIfNeeded();
        const box = (await idleMesh.boundingBox())!,
          x = box.x + box.width / 2,
          y = box.y + box.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + radians / 0.012, y);
        await page.mouse.up();
        await idleMesh.screenshot({ path: path.join(out, '阿央鼻形-' + name + '.png') });
      }
      return;
    }
    await page.locator('#tongueGrid').uncheck();
    assert.ok(closed.equals(await idleMesh.screenshot()), '初始闭口时，舌体网格应被嘴唇完全遮住');
    await page.locator('#tongueGrid').check();
    await page.locator('#result').screenshot({ path: path.join(out, '静息-人物合成.png') });
    await page.locator('#step').click();
    await page.locator('#prevStep').click();
    await page.waitForFunction(
      () =>
        !document.querySelector<HTMLVideoElement>('#ref')!.seeking &&
        document.querySelector<HTMLVideoElement>('#ref')!.currentTime < 0.001,
    );
    assert.ok(!closed.equals(await idleMesh.screenshot()), '手动回到第零帧应还原参考视频的实际口形');
    for (const [seconds, label] of [
      [0.35, '350 ms'],
      [1, '1000 ms'],
      [1.25, '1.25 s'],
      [0, '0 ms'],
    ] as const) {
      await page.locator('#ref').evaluate((video: HTMLVideoElement, t) => {
        video.currentTime = t;
      }, seconds);
      await page.waitForFunction(
        (want) => document.querySelector<HTMLElement>('#clock')!.textContent.startsWith(want + ' / '),
        label,
      );
    }
    await page.locator('#play').click();
    await page.waitForFunction(
      () =>
        Number(document.querySelector<HTMLElement>('#rates')!.dataset.renderFps) > 0 &&
        Number(document.querySelector<HTMLElement>('#rates')!.dataset.inputFps) > 0 &&
        document.querySelector<HTMLElement>('#firstOpen')!.hasAttribute('data-ms'),
    );
    console.log('预览测量', await page.locator('#rates').innerText());
    await page.locator('#play').click();
    await page.locator('#step').click();
    const stamp = () => page.locator('#ref').evaluate((v: HTMLVideoElement) => v.currentTime);
    const second = await stamp();
    await page.locator('#prevStep').click();
    assert.ok((await stamp()) < second);
    await page.locator('#step').click();
    assert.ok(Math.abs((await stamp()) - second) < 0.001);
    async function phone(key: string) {
      const card = page.locator('#phoneCards button').filter({ has: page.locator('strong') });
      const locate = () =>
        card.evaluateAll((buttons, k) => buttons.findIndex((b) => b.dataset.phone === k), key);
      let index = await locate();
      if (index < 0) {
        const groups = page.locator('#phoneGroups button');
        for (let i = 0; i < (await groups.count()); i++) {
          await groups.nth(i).click();
          index = await locate();
          if (index >= 0) break;
        }
      }
      assert.ok(index >= 0, 'Missing example ' + key);
      await card.nth(index).click();
    }
    await page.locator('#enTab').click();
    await page.locator('#phoneGroups button').first().waitFor();
    await phone('θ');
    assert.match(await page.locator('#phoneGroups').innerText(), /Consonants/);
    assert.doesNotMatch(await page.locator('#phoneGroups').innerText(), /声母|韵母/);
    assert.equal(await page.locator('.view-card svg').count(), 5);
    assert.deepEqual(
      await page.locator('.view-card input').evaluateAll((inputs) => inputs.map((i) => i.id)),
      ['wire', 'skin', 'cutaway', 'sectioned', 'tongueGrid'],
    );
    assert.ok(
      (await page.locator('#sectioned').isVisible()) && (await page.locator('#sectioned').isDisabled()),
    );
    assert.ok(await page.locator('#tongueGrid').isEnabled());
    assert.equal(await page.locator('#hear').count(), 0);
    await page.waitForFunction(
      () => document.querySelector<HTMLAudioElement>('#demoVoice')!.currentTime > 0.01,
    );
    await page.locator('.practice').screenshot({ path: path.join(out, '美式英语-发音卡片.png') });
    await page.locator('#yueTab').click();
    await page.getByRole('button', { name: '六声对照' }).click();
    await page.locator('[data-phone="si2"]').click();
    await page.locator('#syllable').waitFor({ state: 'visible' });
    assert.match(await page.locator('#articulationHint').innerText(), /音高/);
    await page.locator('#zhTab').click();
    await page.locator('#phoneGroups button').first().waitFor();
    assert.ok(await page.locator('#demoVoice').evaluate((v: HTMLAudioElement) => v.paused));
    const tracking = await page.evaluate(async () => {
      const { retarget, expressionContour } = await import('./render.js');
      const track = await (await fetch('/data/demo/track.json')).json();
      const [person] = await (await fetch('/data/ayang/profile.json')).json();
      let frames = 0,
        maxCorner = 0,
        maxScoreChange = 0,
        last: number[] = [];
      for (const f of track.frames) {
        if (!f?.expression) continue;
        const lips = retarget(f.p, track.neutral, person.p, [person]),
          driven = expressionContour(lips, f, track.neutral, person.p);
        const w = Math.hypot(...person.p[10].map((n: number, i: number) => n - person.p[0][i]));
        maxCorner = Math.max(maxCorner, ...[0, 10].map((i) => Math.abs(driven[i][1] - lips[i][1]) / w));
        if (last.length)
          maxScoreChange = Math.max(
            maxScoreChange,
            ...f.expression.map((v: number, i: number) => Math.abs(v - last[i])),
          );
        last = f.expression;
        frames++;
      }
      return { frames, maxCorner, maxScoreChange };
    });
    assert.ok(tracking.frames > 10 && tracking.maxCorner > 0.001 && tracking.maxScoreChange > 0.001);
    console.log('参考视频表情', tracking);
    if (await page.locator('#zhStudio').isVisible()) {
      await page.locator('#zhStudio').click();
      await page.waitForFunction(
        () =>
          document.querySelector<HTMLButtonElement>('#zhStudio')!.ariaPressed === 'true' &&
          document.querySelector<HTMLElement>('#sourceLabel')!.textContent.includes('普通话'),
      );
      await page.locator('#demo').click();
      await page.waitForFunction(() =>
        document.querySelector<HTMLElement>('#sourceLabel')!.textContent.includes('阿央'),
      );
    }
    const skinPixels = await page.evaluate(async () => {
      const { stage } = await import('./render.js');
      const samples = await (await fetch('/data/ayang/profile.json')).json();
      const rest = samples[0];
      rest.image = new Image();
      rest.image.src = '/data/ayang/' + rest.file;
      await rest.image.decode();
      const track = await (await fetch('/data/demo/track.json')).json();
      const amplitude = (f: Frame) => Math.max(...f.tissue!.flat().map(Math.abs));
      const strongest = (track as Track).frames
        .filter((f): f is Frame => !!f?.tissue)
        .sort((a, b) => amplitude(b) - amplitude(a))[0];
      const canvases = [0, 1].map(() => {
        const c = document.createElement('canvas');
        c.style.cssText = 'position:fixed;left:-800px;top:0;width:400px;height:400px';
        document.body.append(c);
        return c;
      });
      try {
        const scene = stage(canvases[0], canvases[1], () => {}),
          c = canvases[1],
          gl = c.getContext('webgl')!;
        function pixels(tissue: number[][] | undefined) {
          scene.draw({
            frame: { ...rest, tissue },
            neutral: rest.p,
            samples: [rest],
            action: rest,
          });
          const data = new Uint8Array(c.width * c.height * 4);
          gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
          return data;
        }
        const before = pixels(undefined),
          after = pixels(strongest.tissue);
        let changed = 0;
        for (let i = 0; i < before.length; i += 4)
          if (
            Math.abs(after[i] - before[i]) +
              Math.abs(after[i + 1] - before[i + 1]) +
              Math.abs(after[i + 2] - before[i + 2]) >
            3
          )
            changed++;
        return changed;
      } finally {
        for (const c of canvases) {
          c.getContext('webgl')!.getExtension('WEBGL_lose_context')?.loseContext();
          c.remove();
        }
      }
    });
    assert.ok(skinPixels > 0, 'Measured skin movement must reach the final portrait with stationary lips');
    if (process.argv.includes('--placement')) {
      const result = await page.evaluate(async () => {
        const { retarget, referenceContour, portraitContour, expressionContour, stage } =
          await import('./render.js');
        const [action, source, samples] = await Promise.all(
          ['action/track.json', 'demo/track.json', 'ayang/profile.json'].map(async (path) =>
            (await fetch('/data/' + path)).json(),
          ),
        );
        const norm = (v: number[]) => Math.hypot(...v);
        const seam = (p: number[][]) => {
          const x = p[10].map((v, k) => v - p[0][k]),
            w = norm(x),
            xy = Math.hypot(x[0], x[1]);
          return p.slice(20).map((q) => (-(q[0] - p[0][0]) * x[1] + (q[1] - p[0][1]) * x[0]) / (xy * w));
        };
        let priorError = 0,
          referenceError = 0;
        let maxWidth = 0,
          maxCenter = 0,
          maxTilt = 0,
          maxApertureError = 0,
          maxThicknessError = 0;
        for (let i = 0; i < action.frames.length; i++) {
          const plate = action.frames[i],
            drive = source.frames[i];
          if (!plate || !drive) continue;
          const out = portraitContour(drive.p, source.neutral, plate.p, samples);
          const observed = seam(drive.p);
          // Inverted landmark pairs have no physical opening. Compare the
          // corrected mesh to their midpoint and independently reject overlap.
          const projected = seam(referenceContour(drive.p, source.neutral, plate.p, samples));
          for (let j = 1; j < 10; j++) {
            if (projected[j] > projected[20 - j] + 1e-7) throw Error('上下唇交叉 ' + i);
            if (observed[j] > observed[20 - j]) {
              const middle = (observed[j] + observed[20 - j]) / 2;
              if (Math.abs(projected[j] - projected[20 - j]) > 1e-7) throw Error('交叉点未合拢 ' + i);
              observed[j] = observed[20 - j] = middle;
            }
          }
          const error = (p: number[][]) => Math.max(...seam(p).map((y, k) => Math.abs(y - observed[k])));
          const prior = retarget(drive.p, source.neutral, plate.p, samples);
          priorError = Math.max(priorError, error(expressionContour(prior, drive, source.neutral, plate.p)));
          referenceError = Math.max(referenceError, ...projected.map((y, k) => Math.abs(y - observed[k])));
          const portrait = seam(out);
          const peak = Math.max(...observed.slice(1, 10).map((v, i) => observed[19 - i] - v));
          for (let j = 1; j < 10; j++) {
            const refGap = Math.max(0, observed[20 - j] - observed[j]);
            if (0.65 * peak + 0.35 * (observed[15] - observed[5]) >= 0.085)
              maxApertureError = Math.max(
                maxApertureError,
                Math.abs(portrait[20 - j] - portrait[j] - refGap),
              );
            else if (portrait[20 - j] - portrait[j] > peak + 0.012) throw Error('闭唇过渡出现过大开口');
            for (const k of [j, 20 - j])
              maxThicknessError = Math.max(
                maxThicknessError,
                norm(out[k].map((v, d) => v - out[k + 20][d] - (plate.p[k][d] - plate.p[k + 20][d]))),
              );
          }
          const project = (p: number[]) =>
            [0, 3].map((k) => plate.r[k] * p[0] + plate.r[k + 1] * p[1] + plate.r[k + 2] * p[2]);
          const endpoints = (p: number[][]) => [project(p[0]), project(p[10])];
          const span = ([a, b]: number[][]) => [b[0] - a[0], b[1] - a[1]];
          const a = endpoints(plate.p),
            b = endpoints(out),
            v = span(a),
            w = span(b);
          maxWidth = Math.max(maxWidth, norm(w) / norm(v));
          maxCenter = Math.max(
            maxCenter,
            norm([0, 1].map((k) => (a[0][k] + a[1][k] - b[0][k] - b[1][k]) * 0.5)) / norm(v),
          );
          maxTilt = Math.max(maxTilt, Math.abs(Math.atan2(w[1], w[0]) - Math.atan2(v[1], v[0])));
        }
        const cs = [0, 1].map(() => {
          const c = document.createElement('canvas');
          c.style.cssText = 'position:fixed;left:-1600px;width:320px;height:240px';
          document.body.append(c);
          return c;
        });
        const c = cs[0],
          gl = c.getContext('webgl', {
            alpha: false,
            antialias: true,
            stencil: true,
            depth: true,
            preserveDrawingBuffer: true,
          })!;
        let minMargin = 1,
          views = 0;
        try {
          const scene = stage(cs[0], cs[1], () => {}),
            sample = samples[0];
          sample.image = new Image();
          sample.image.src = '/data/ayang/' + sample.file;
          await sample.image.decode();
          for (const [w, h] of [
            [216, 242],
            [864, 968],
          ]) {
            const image = document.createElement('canvas');
            image.width = w;
            image.height = h;
            image.getContext('2d')!.drawImage(sample.image, 0, 0, w, h);
            const target = { ...sample, width: w, height: h, image };
            scene.draw({
              frame: source.frames[25],
              neutral: source.neutral,
              samples: [target],
              action: target,
              tongueGrid: false,
              referenceVideo: true,
            });
            const portraitGL = cs[1].getContext('webgl')!;
            if (cs[1].width !== w || cs[1].height !== h || portraitGL.getError() !== portraitGL.NO_ERROR)
              throw Error('人物合成原生像素检查失败 ' + w + '×' + h);
          }
          c.setPointerCapture = () => {};
          // A spread vowel may move both lips while the specimen stays fixed.
          const example = await (await fetch('/api/articulation/j?language=zh-CN')).json();
          const outline = () => {
            const px = new Uint8Array(c.width * c.height * 4);
            gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
            const mask = new Uint8Array(px.length / 4);
            for (let i = 0; i < mask.length; i++) mask[i] = Number(px[4 * i] > 60);
            return { mask, px };
          };
          // Head motion belongs to the actor. Changing only the reference
          // rotation must not move either the teeth or the specimen outline.
          const turned = [0.8, 0, 0.6, 0, 1, 0, -0.6, 0, 0.8];
          const poseView = (reference: number[], actor: number[]) => {
            scene.draw({
              frame: { ...source.frames[25], r: reference },
              neutral: source.neutral,
              samples: [sample],
              follow: actor,
              action: { ...sample, r: actor },
              tongueGrid: false,
              referenceVideo: true,
            });
            return outline().px;
          };
          const original = poseView(sample.r, sample.r);
          const refOnly = poseView(turned, sample.r),
            actorOnly = poseView(sample.r, turned);
          if (original.some((v, i) => v !== refOnly[i]) || !original.some((v, i) => v !== actorOnly[i]))
            throw Error('网格未跟随合成人物头姿');
          let initial: ReturnType<typeof outline> | undefined,
            changedInterior = false;
          for (const [i, lips] of example.lips.entries()) {
            scene.draw({
              frame: source.frames[0],
              neutral: source.neutral,
              samples: [sample],
              action: sample,
              inspectTongue: example.tongue[i],
              inspectLips: lips,
              tongueGrid: false,
            });
            const current = outline();
            if (!initial) {
              initial = current;
              continue;
            }
            for (let y = 0; y < c.height; y++) {
              const start = y * c.width,
                end = start + c.width;
              const first = initial.mask.subarray(start, end),
                now = current.mask.subarray(start, end);
              if (first.indexOf(1) !== now.indexOf(1) || first.lastIndexOf(1) !== now.lastIndexOf(1))
                throw Error('基：外框在第 ' + i + ' 帧变化');
            }
            if (current.px.some((v, k) => Math.abs(initial!.px[k] - v) > 18)) changedInterior = true;
          }
          if (!changedInterior) throw Error('基：模型边界固定时嘴唇也停止了运动');
          function orbitProjection(dx: number, dy: number) {
            scene.reset();
            c.onpointerdown!(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 }));
            c.onpointermove!(new PointerEvent('pointermove', { clientX: dx, clientY: dy }));
            c.onpointerup!(new PointerEvent('pointerup', {}));
            scene.draw({
              frame: source.frames[25],
              neutral: source.neutral,
              samples: [sample],
              action: sample,
              cutaway: true,
            });
            const program = gl.getParameter(gl.CURRENT_PROGRAM);
            return gl.getUniform(program, gl.getUniformLocation(program, 'projection')!);
          }
          // Read the actual oral mesh's projected depth axis after dragging.
          if (
            orbitProjection(30, 0)[8] >= 0 ||
            orbitProjection(0, -30)[9] >= 0 ||
            orbitProjection(0, 30)[9] <= 0
          )
            throw Error('左右或上下拖拽的旋转方向错误');
          // Inspect actual GPU draws through the mouth opening on both canvases.
          const oralDraws = cs.map((el) => {
            const ctx = el.getContext('webgl')!,
              draw = ctx.drawElements.bind(ctx);
            const count = { geometry: 0 };
            const apertureBuffers = new Set();
            ctx.drawElements = (...args) => {
              if (ctx.isEnabled(ctx.STENCIL_TEST)) {
                const program = ctx.getParameter(ctx.CURRENT_PROGRAM);
                const texture = ctx.getUniformLocation(program, 'textured');
                // The curved lip return also defines the aperture. Only
                // its previously observed index buffer may carry lip color.
                const indices = ctx.getParameter(ctx.ELEMENT_ARRAY_BUFFER_BINDING);
                if (ctx.getParameter(ctx.STENCIL_FUNC) === ctx.ALWAYS) apertureBuffers.add(indices);
                const lipReturn = el === c && apertureBuffers.has(indices) && args[1] === 11 * 288 * 6;
                if (texture && ctx.getUniform(program, texture) > 0.5 && !lipReturn)
                  throw Error('口腔出现纹理绘制');
                if (ctx.getUniformLocation(program, 'projection')) count.geometry++;
              }
              draw(...args);
            };
            return count;
          });
          for (const dx of [0, -112, 112]) {
            scene.reset();
            c.onpointerdown!(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 }));
            c.onpointermove!(new PointerEvent('pointermove', { clientX: dx, clientY: 0 }));
            c.onpointerup!(new PointerEvent('pointerup', {}));
            scene.draw({
              frame: source.frames[25],
              neutral: source.neutral,
              samples: [sample],
              action: sample,
              tongueGrid: false,
              referenceVideo: true,
            });
          }
          if (oralDraws.some((count) => !count.geometry)) throw Error('预览或人物合成缺少三维口腔');
          for (const [width, height] of [
            [320, 240],
            [240, 320],
          ]) {
            c.style.width = width + 'px';
            c.style.height = height + 'px';
            for (const anatomy of [false, true])
              for (const pitch of [-0.8, 0, 0.8])
                for (let side = 0; side < 8; side++) {
                  scene.reset();
                  c.onpointerdown!(new PointerEvent('pointerdown', { clientX: 0, clientY: 0, pointerId: 1 }));
                  c.onpointermove!(
                    new PointerEvent('pointermove', {
                      clientX: (side * Math.PI) / 4 / 0.012,
                      clientY: pitch / 0.012,
                    }),
                  );
                  c.onpointerup!(new PointerEvent('pointerup', {}));
                  scene.draw({
                    frame: source.frames[289],
                    neutral: source.neutral,
                    samples: [sample],
                    follow: sample.r,
                    action: sample,
                    cutaway: anatomy,
                    wire: true,
                  });
                  const px = new Uint8Array(c.width * c.height * 4);
                  gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, px);
                  let margin = Math.min(c.width, c.height),
                    count = 0;
                  for (let y = 0; y < c.height; y++)
                    for (let x = 0; x < c.width; x++) {
                      const k = (y * c.width + x) * 4;
                      if (Math.abs(px[k] - 10) + Math.abs(px[k + 1] - 22) + Math.abs(px[k + 2] - 26) < 18)
                        continue;
                      margin = Math.min(margin, x, c.width - 1 - x, y, c.height - 1 - y);
                      count++;
                    }
                  if (count < 200) throw Error('旋转检查缺少可见模型');
                  minMargin = Math.min(minMargin, margin / Math.min(c.width, c.height));
                  views++;
                }
          }
        } finally {
          for (const el of cs) {
            el.getContext('webgl')!.getExtension('WEBGL_lose_context')?.loseContext();
            el.remove();
          }
        }
        return {
          frames: action.frames.length,
          maxWidth,
          maxCenter,
          maxTilt,
          views,
          minMargin,
          priorError,
          referenceError,
          maxApertureError,
          maxThicknessError,
        };
      });
      console.log('投影与旋转留白', result);
      assert.ok(Math.abs(result.maxWidth - 1) < 1e-5 && result.maxCenter < 1e-5 && result.maxTilt < 1e-5);
      assert.ok(result.referenceError < 0.005 && result.referenceError < result.priorError);
      assert.ok(result.maxApertureError < 0.001 && result.maxThicknessError < 0.0001);
      assert.ok(result.minMargin > 0.05);
      // Capture the real reference player, mesh and composited canvas at the
      // same presentation timestamps, with the mouth centred in each crop.
      await page.locator('#time').dispatchEvent('input');
      await page.locator('#follow input[value="actor"]').check();
      await page.locator('#tongueGrid').uncheck();
      const sheet = await page.evaluate(async () => {
        const get = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
        const [source, action] = await Promise.all(
          ['demo', 'action'].map(async (id) => (await fetch('/data/' + id + '/track.json')).json()),
        );
        const ref = get<HTMLVideoElement>('ref'),
          mesh = get<HTMLCanvasElement>('mesh'),
          result = get<HTMLCanvasElement>('result'),
          video = get<HTMLVideoElement>('action');
        const indices = [89, 259, 25, 53, 289];
        const c = document.createElement('canvas');
        c.width = 820;
        c.height = 44 + 137 * indices.length;
        const ctx = c.getContext('2d')!;
        ctx.fillStyle = '#fff';
        ctx.fillRect(0, 0, c.width, c.height);
        ctx.fillStyle = '#243a36';
        ctx.font = '16px sans-serif';
        ['参考视频', '三维网格（隐藏驱动点）', '人物合成'].forEach((l, i) =>
          ctx.fillText(l, 84 + 242 * i, 24),
        );
        function crop(
          el: CanvasImageSource,
          f: Frame,
          w: number,
          h: number,
          scale: number,
          ox: number,
          oy: number,
          x: number,
          y: number,
        ) {
          const project = (p: number[]) =>
            [0, 1].map(
              (k) =>
                f.origin[k] * (k ? h : w) + w * f.scale * p.reduce((s, v, j) => s + v * f.r[3 * k + j], 0),
            );
          const a = project(f.p[0]),
            b = project(f.p[10]),
            width = Math.hypot(b[0] - a[0], b[1] - a[1]) * 1.58 * scale;
          ctx.drawImage(
            el,
            ox + (a[0] + b[0]) * 0.5 * scale - width / 2,
            oy + (a[1] + b[1]) * 0.5 * scale - width * 0.24,
            width,
            width * 0.48,
            x,
            y,
            228,
            109,
          );
        }
        ref.pause();
        for (const [row, i] of indices.entries()) {
          const time = source.times[i] / 1000 + 0.001;
          const presented = new Promise((resolve) => ref.requestVideoFrameCallback(resolve));
          ref.currentTime = time;
          await presented;
          await new Promise((r) => setTimeout(r, 180));
          const y = 38 + 137 * row;
          ctx.fillText('#' + i, 10, y + 54);
          crop(ref, source.frames[i], ref.videoWidth, ref.videoHeight, 1, 0, 0, 80, y);
          const size = Math.min(mesh.width, mesh.height) * 0.66;
          ctx.drawImage(
            mesh,
            (mesh.width - size) / 2,
            (mesh.height - size * 0.48) / 2,
            size,
            size * 0.48,
            322,
            y,
            228,
            109,
          );
          const j = action.times.findLastIndex((ms: number) => ms <= 1000 * video.currentTime + 0.5);
          const scale = Math.min(result.width / video.videoWidth, result.height / video.videoHeight);
          crop(
            result,
            action.frames[Math.max(0, j)],
            video.videoWidth,
            video.videoHeight,
            scale,
            (result.width - video.videoWidth * scale) / 2,
            (result.height - video.videoHeight * scale) / 2,
            564,
            y,
          );
        }
        return c.toDataURL('image/png').split(',')[1];
      });
      fs.writeFileSync(path.join(out, '参考视频-网格-合成同帧.png'), Buffer.from(sheet, 'base64'));
      await page.locator('#tongueGrid').check();
      await page.locator('#follow input[value="none"]').check();
      await page.locator('#ref').evaluate((v: HTMLVideoElement) => {
        v.currentTime = 0;
      });
    }
    await page.locator('#full').click();
    assert.ok(await page.evaluate(() => !!document.fullscreenElement));
    await page.locator('#full').click();
    const mesh = page.locator('#mesh'),
      before = await mesh.screenshot();
    const box = (await mesh.boundingBox())!;
    await page.mouse.move(box.x + 90, box.y + 80);
    await page.mouse.down();
    await page.mouse.move(box.x + 146, box.y + 95);
    await page.mouse.up();
    await page.waitForTimeout(160);
    assert.ok(!(await mesh.screenshot()).equals(before), 'Orbit should change wireframe');
    await page.locator('#reset').click();
    const inspect = async (name: string) => {
      await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
      await mesh.screenshot({ path: path.join(out, name + '.png') });
    };
    const orbit = async (pixels: number, vertical = 0) => {
      await mesh.scrollIntoViewIfNeeded();
      const box = (await mesh.boundingBox())!;
      await page.mouse.move(box.x + 24, box.y + box.height * 0.55);
      await page.mouse.down();
      await page.mouse.move(box.x + 24 + pixels, box.y + box.height * 0.55 + vertical);
      await page.mouse.up();
    };
    await page.locator('#follow input[value="none"]').check();
    await page.locator('#ref').evaluate(async (v: HTMLVideoElement) => {
      const shown = new Promise((r) => v.requestVideoFrameCallback(r));
      v.currentTime = 1.001;
      await shown;
    });
    await orbit(-116);
    await inspect('参考驱动-侧面口腔');
    await page.locator('#reset').click();
    await page.locator('#ref').evaluate((v: HTMLVideoElement) => {
      v.currentTime = 0;
    });
    const noseProjection = await page.evaluate(async () => {
      const [profile] = await (await fetch('/data/ayang/profile.json')).json();
      const n = profile.nasalSurface;
      const depth = (x: number, y: number) =>
        n.depth[
          Math.round((1 + y / n.top) * (n.rows - 1)) * n.cols + Math.round((1 + x) * 0.5 * (n.cols - 1))
        ];
      return { tip: depth(0, -0.48), base: depth(0, -0.28), wing: depth(0.31, -0.33) };
    });
    assert.ok(
      noseProjection.tip + 0.12 < noseProjection.base && noseProjection.tip + 0.12 < noseProjection.wing,
    );
    await orbit(77);
    await inspect('鼻部-四分之三面');
    await page.locator('#reset').click();
    await orbit(131);
    await inspect('外唇-侧面截层');
    await page.locator('#reset').click();
    await page.locator('#wire').check();
    await inspect('唇体-口周联动');
    // The first spoken frame is not neutral. Measure the static rim at rest.
    await page.reload();
    await ready('已就绪');
    await page.check('#follow input[value="none"]');
    await page.check('#wire');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const margins = await mesh.evaluate((c: HTMLCanvasElement) => {
      const gl = c.getContext('webgl')!,
        data = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, data);
      const lip = [Infinity, Infinity, -1, -1],
        face = [Infinity, Infinity, -1, -1];
      for (let i = 0; i < data.length; i += 4) {
        const x = (i / 4) % c.width,
          y = Math.floor(i / 4 / c.width);
        const [r, g, b] = data.subarray(i, i + 3);
        for (const rect of [
          r > 50 || g > 60 ? face : null,
          g > 100 && g > r + 27 && b > r + 22 ? lip : null,
        ]) {
          if (rect) {
            rect[0] = Math.min(rect[0], x);
            rect[1] = Math.min(rect[1], y);
            rect[2] = Math.max(rect[2], x);
            rect[3] = Math.max(rect[3], y);
          }
        }
      }
      return face.map((v, i) => Math.abs(v - lip[i]));
    });
    assert.ok(
      margins.every((v) => v > 10) && Math.max(...margins) - Math.min(...margins) <= 5,
      '正面口周四边像素留白 ' + margins,
    );
    console.log('正面留边（左、下、右、上，像素）', margins);
    await orbit(262);
    await inspect('普通视图-背面遮挡');
    const rearLeak = await mesh.evaluate((c: HTMLCanvasElement) => {
      const gl = c.getContext('webgl')!,
        pixels = new Uint8Array(c.width * c.height * 4);
      gl.readPixels(0, 0, c.width, c.height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let bright = 0;
      for (let i = 0; i < pixels.length; i += 4)
        if (Math.min(pixels[i], pixels[i + 1], pixels[i + 2]) > 145) bright++;
      return bright;
    });
    assert.equal(rearLeak, 0, 'Teeth and tongue control points must be hidden from behind');
    await page.locator('#reset').click();
    await page.locator('#skin').uncheck();
    await orbit(123);
    await inspect('唇体-侧面厚度');
    await page.locator('#reset').click();
    await page.locator('#skin').check();
    await page.locator('#wire').uncheck();
    await page.locator('#cutaway').check();
    const geometry = await page.evaluate(async () => {
      const { restingBite, upperLabialFace } = await import('./anatomy.js'),
        { retarget, oralAnchor, closedContour } = await import('./render.js');
      const [sample] = await (await fetch('/data/ayang/profile.json')).json();
      const p = closedContour(sample.p),
        axis = p[10].map((v, k) => v - p[0][k]),
        xy = Math.hypot(axis[0], axis[1]);
      const up = [-axis[1] / xy, axis[0] / xy, 0],
        width = Math.hypot(...axis);
      const moved = p.map((point, i) =>
        point.map((v, k) => v + Math.max(0, -Math.sin(((i % 20) * Math.PI) / 10)) * 0.21 * width * up[k]),
      );
      const result = retarget(moved, p, p, [sample]);
      const travel = (i: number) => result[i].reduce((sum, v, k) => sum + ((v - p[i][k]) * up[k]) / width, 0);
      const origin = oralAnchor(p),
        faceY = origin[1] + width * upperLabialFace[1];
      let nearest = Infinity,
        insideZ = NaN;
      for (let j = 0; j <= 200; j++) {
        const r = j / 200,
          t = r * r * (3 - 2 * r),
          y = p[25][1] + t * (p[5][1] - p[25][1]);
        if (Math.abs(y - faceY) >= nearest) continue;
        nearest = Math.abs(y - faceY);
        insideZ = p[25][2] + t * (p[5][2] - p[25][2]) + 0.127 * width * Math.sin(Math.PI * r);
      }
      const previousZ = (p[25][2] + p[35][2]) * 0.5;
      return {
        ...restingBite,
        upper: travel(25),
        lower: travel(35),
        oldClearance: (previousZ - insideZ) / width + upperLabialFace[2],
        clearance: (origin[2] - insideZ) / width + upperLabialFace[2],
      };
    });
    console.log('前牙及上下唇', geometry);
    assert.ok(
      geometry.clearance > 0 && geometry.clearance < geometry.oldClearance && geometry.clearance < 0.03,
    );
    assert.ok(
      geometry.overbite > 0.01 &&
        geometry.overbite < 0.05 &&
        geometry.overjet > 0.025 &&
        geometry.overjet < 0.085,
    );
    assert.ok(
      geometry.upper < -0.02 &&
        geometry.lower > -geometry.upper &&
        Math.abs(geometry.lower - geometry.upper - 0.21) < 1e-5,
    );
    await page.locator('#time').evaluate((e: HTMLInputElement) => {
      e.value = '0';
      e.dispatchEvent(new Event('input'));
    });
    await page.waitForFunction(() => document.querySelector<HTMLVideoElement>('#ref')!.currentTime < 0.001);
    await page.locator('#tongueGrid').uncheck();
    await orbit(98);
    await inspect('闭口-前牙覆盖');
    await page.locator('#tongueGrid').check();
    await page.locator('#reset').click();
    await page.locator('.view-options').screenshot({ path: path.join(out, '三维预览-控制卡片.png') });
    await page.check('#cutaway');
    await page.check('#sectioned');
    await orbit(131);
    await inspect('口腔-侧面');
    const muscleOnly = await mesh.screenshot();
    await page.locator('#sectioned').uncheck();
    await inspect('颊肌-神经示意');
    assert.ok(
      !muscleOnly.equals(await mesh.screenshot()),
      'Tissue control should reveal the buccal branches',
    );
    await page.locator('#cutaway').uncheck();
    await page.locator('#reset').click();
    await orbit(32);
    await inspect('牙弓-斜视');
    await page.locator('#wire').check();
    await inspect('解剖-唇及口周网格');
    await page.waitForFunction(async () => !!(await (await fetch('/api/tongue-poses')).json()).j);
    // Exercise the exact GPU deformation for every vertex, independent of
    // what a particular camera angle happens to reveal.
    const clearance = await page.evaluate(async () => {
      const { fitTongue, tongueMotionGLSL, tongueCeiling } = await import('./anatomy.js');
      const bytes = await (await fetch('./dental/tongue.glb')).arrayBuffer(),
        dv = new DataView(bytes);
      const jsonSize = dv.getUint32(12, true),
        model = JSON.parse(new TextDecoder().decode(new Uint8Array(bytes, 20, jsonSize)));
      const accessor = model.accessors[0],
        view = model.bufferViews[accessor.bufferView],
        count = accessor.count;
      const rest = new Float32Array(count * 3);
      for (let i = 0; i < count; i++) {
        const offset =
          28 + jsonSize + (view.byteOffset || 0) + (accessor.byteOffset || 0) + i * view.byteStride;
        rest.set(
          fitTongue(
            dv.getFloat32(offset, true),
            dv.getFloat32(offset + 4, true),
            dv.getFloat32(offset + 8, true),
          ),
          3 * i,
        );
      }
      const gl = document.createElement('canvas').getContext('webgl2')!,
        program = gl.createProgram();
      const vertex =
        '#version 300 es\nin vec3 rest;out vec3 moved;uniform float angle;uniform vec4 pose;' +
        tongueMotionGLSL +
        '\nvoid main(){moved=articulate(rest,angle,pose);gl_Position=vec4(0,0,0,1);}';
      for (const [type, src] of [
        [gl.VERTEX_SHADER, vertex],
        [gl.FRAGMENT_SHADER, '#version 300 es\nprecision highp float;out vec4 c;void main(){c=vec4(1);}'],
      ] as const) {
        const sh = gl.createShader(type)!;
        gl.shaderSource(sh, src);
        gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
          throw Error(gl.getShaderInfoLog(sh) ?? 'Shader compile failed');
        gl.attachShader(program, sh);
      }
      gl.transformFeedbackVaryings(program, ['moved'], gl.INTERLEAVED_ATTRIBS);
      gl.linkProgram(program);
      gl.useProgram(program);
      const loc = gl.getAttribLocation(program, 'rest');
      gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
      gl.bufferData(gl.ARRAY_BUFFER, rest, gl.STATIC_DRAW);
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, 3, gl.FLOAT, false, 0, 0);
      const out = gl.createBuffer(),
        pts = new Float32Array(rest.length);
      gl.bindBuffer(gl.TRANSFORM_FEEDBACK_BUFFER, out);
      gl.bufferData(gl.TRANSFORM_FEEDBACK_BUFFER, pts.byteLength, gl.DYNAMIC_READ);
      gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, out);
      gl.enable(gl.RASTERIZER_DISCARD);
      const poses: Record<string, number[]> = await (await fetch('/api/tongue-poses')).json();
      let failures = 0,
        states = 0,
        minExtent = Infinity;
      const worst = [0, 0, 0, 0, 0];
      for (const open of [0, 0.04, 0.14, 0.32, 0.61])
        for (const pose of Object.values(poses)) {
          const a = Math.atan(open / 0.68);
          gl.uniform1f(gl.getUniformLocation(program, 'angle'), a);
          gl.uniform4fv(gl.getUniformLocation(program, 'pose'), pose);
          gl.beginTransformFeedback(gl.POINTS);
          gl.drawArrays(gl.POINTS, 0, count);
          gl.endTransformFeedback();
          gl.getBufferSubData(gl.TRANSFORM_FEEDBACK_BUFFER, 0, pts);
          states++;
          let near = Infinity,
            far = -Infinity;
          for (let i = 0; i < pts.length; i += 3) {
            const x = pts[i],
              y = pts[i + 1],
              z = pts[i + 2];
            near = Math.min(near, z);
            far = Math.max(far, z);
            const ly = Math.cos(a) * (y + 0.05) + Math.sin(a) * (z - 0.78) - 0.05,
              lz = -Math.sin(a) * (y + 0.05) + Math.cos(a) * (z - 0.78) + 0.78;
            const hollow = (d: number) =>
              Math.max(0, 1 - (x / 0.43) ** 2) * Math.min(1, Math.max(0, (d - 0.18) / 0.19));
            const bend = 0.68 * (1 - Math.sqrt(Math.max(0.005, 1 - (x / 0.36) ** 2)));
            // Behind the last molar the floor extends towards a fixed
            // pharyngeal attachment. Compare against its posed surface.
            // Match the Hermite retromolar surface in anatomy.js.
            const start = 0.9,
              end = 1.28;
            let floorLeak = ly - (0.218 + 0.062 * hollow(lz));
            const h = 0.218 + 0.062 * hollow(start);
            const z0 = Math.sin(a) * (h + 0.05) + Math.cos(a) * (start - 0.78) + 0.78;
            if (z >= z0) {
              const y0 = Math.cos(a) * (h + 0.05) - Math.sin(a) * (start - 0.78) - 0.05;
              const v = (z - z0) / (end - z0);
              floorLeak =
                y -
                (y0 + (h + 0.038 - y0) * v * v * (3 - 2 * v) - (end - z0) * Math.tan(a) * v * (1 - v) ** 2);
            }
            const leaks = [
              tongueCeiling(x, z) - y,
              floorLeak,
              0.223 + bend - z,
              0.249 + bend - lz,
              z - (start + 0.3),
            ];
            leaks.forEach((leak, k) => (worst[k] = Math.max(worst[k], leak)));
            if (!Number.isFinite(x + y + z) || leaks.some((v) => v > 0.0001)) failures++;
          }
          minExtent = Math.min(minExtent, far - near);
        }
      gl.getExtension('WEBGL_lose_context')?.loseContext();
      const depths = rest.filter((_, i) => i % 3 === 2);
      return {
        vertices: count,
        states,
        failures,
        worst,
        minExtent,
        restExtent: Math.max(...depths) - Math.min(...depths),
      };
    });
    console.log('舌体边界', clearance);
    assert.equal(clearance.failures, 0);
    assert.ok(
      clearance.restExtent > 0.9 && clearance.minExtent > 0.65,
      'Tongue must retain its longitudinal span',
    );
    const vowelPeaks = [];
    await page.locator('#reset').click();
    for (const [key, label] of [
      ['a', '啊'],
      ['o', '喔'],
      ['i', '衣'],
    ]) {
      await phone(key);
      await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('#phase')!.value) > 4);
      const example = await page.evaluate(async (k) => {
        const { prepareDemo } = await import('./demo.js');
        return prepareDemo('zh-CN', k, await (await fetch('/api/articulation/' + k)).json());
      }, key);
      assert.ok(example.hint && example.tongue.length === example.lips.length);
      const peak = Math.max(...example.lips.map((p) => p[0]));
      vowelPeaks.push(peak);
      const mid = Math.round(
        (100 * example.lips.findIndex((p) => p[0] >= peak * 0.99)) / (example.lips.length - 1),
      );
      await page.locator('#phase').evaluate((el: HTMLInputElement, t) => {
        el.value = String(t);
        el.dispatchEvent(new Event('input'));
      }, mid);
      await inspect('普通话-' + label);
      await page.locator('#cutaway').uncheck();
      await page.locator('#wire').uncheck();
      await page.locator('#phase').evaluate((el: HTMLInputElement, t) => {
        el.value = String(t);
        el.dispatchEvent(new Event('input'));
      }, mid);
      await inspect('唇形-' + label);
      if (key === 'i') {
        await mesh.scrollIntoViewIfNeeded();
        const r = (await mesh.boundingBox())!,
          x = r.x + r.width / 2,
          y = r.y + r.height / 2;
        await page.mouse.move(x, y);
        await page.mouse.down();
        await page.mouse.move(x + 30, y + 27);
        await page.mouse.up();
        await inspect('微张-嘴角俯视');
        await page.locator('#reset').click();
      }
      if (key === 'a') {
        await mesh.scrollIntoViewIfNeeded();
        await page.locator('#tongueGrid').uncheck();
        await inspect('普通视图-关闭舌网格');
        const plain = await mesh.screenshot();
        await page.locator('#tongueGrid').check();
        await inspect('普通视图-开启舌网格');
        assert.ok(!plain.equals(await mesh.screenshot()), '唇部网格关闭时仍可独立显示舌体网格');
        await page.locator('#tongueGrid').uncheck();
        await orbit(Math.PI / 0.012);
        await inspect('张口-背面封闭');
        const centerRuns = () =>
          mesh.evaluate((c: HTMLCanvasElement) => {
            const gl = c.getContext('webgl')!,
              row = new Uint8Array(c.height * 4);
            gl.readPixels(Math.floor(c.width / 2), 0, 1, c.height, gl.RGBA, gl.UNSIGNED_BYTE, row);
            // The neutral grid floor extends to the canvas edge.
            const bg = (y: number) => row[4 * y] < 55 && row[4 * y] <= row[4 * y + 1] + 3;
            let runs = 0;
            for (let y = 1; y < c.height; y++) if (!bg(y) && bg(y - 1)) runs++;
            return runs;
          });
        assert.equal(await centerRuns(), 1, '张口时背面应完整封闭');
        await page.locator('#reset').click();
        await orbit(120);
        await inspect('张口-侧面');
        await page.locator('#reset').click();
        await page.uncheck('#wire');
        await page.uncheck('#tongueGrid');
        await orbit(-3, -89);
        await page.mouse.wheel(0, -420);
        await inspect('张口-内唇缘仰视');
        assert.equal(await centerRuns(), 1, '仰视时口腔前庭、下唇和截面应连续遮挡背景');
        await page.locator('#tongueGrid').check();
        await page.locator('#reset').click();
      }
      await page.locator('#cutaway').check();
      await page.locator('#wire').check();
    }
    assert.ok(vowelPeaks[0] > vowelPeaks[1] && vowelPeaks[1] > vowelPeaks[2]);
    await phone('f');
    await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('#phase')!.value) > 4);
    const fPhase = await page.evaluate(async () => {
      const { prepareDemo } = await import('./demo.js');
      const { lips } = await prepareDemo('zh-CN', 'f', await (await fetch('/api/articulation/f')).json());
      const peak = Math.max(...lips.map((p) => p[3]));
      if (peak < 0.8) throw Error('未检测到唇齿接触相位');
      return Math.round((100 * lips.findIndex((p) => p[3] === peak)) / (lips.length - 1));
    });
    await page.locator('#phase').evaluate((el: HTMLInputElement, t) => {
      el.value = String(t);
      el.dispatchEvent(new Event('input'));
    }, fPhase);
    await page.locator('#cutaway').uncheck();
    await page.locator('#wire').uncheck();
    await page.locator('#tongueGrid').uncheck();
    await orbit(42, -24);
    await inspect('发-唇齿接触');
    await page.locator('#reset').click();
    await page.locator('#cutaway').check();
    await page.locator('#tongueGrid').check();
    await page.locator('#wire').uncheck();
    await orbit(262);
    await inspect('解剖-后壁');
    await page.locator('#reset').click();
    await page.mouse.move(box.x + 110, box.y + 110);
    await page.mouse.down();
    await page.mouse.move(box.x + 110, box.y + 220);
    await page.mouse.up();
    await inspect('解剖-上腭');
    await page.locator('#reset').click();
    await page.check('#cutaway');
    await orbit(80);
    await page.locator('#sectioned').check();
    for (const [name, label] of [
      ['l', '勒'],
      ['j', '基'],
      ['sh', '诗'],
    ]) {
      await phone(name);
      await page.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('#phase')!.value) > 4);
      for (const [t, phase] of [
        [32, '持阻'],
        [77, '释放'],
      ]) {
        await page.locator('#phase').evaluate((el: HTMLInputElement, t) => {
          el.value = String(t);
          el.dispatchEvent(new Event('input'));
        }, t);
        await inspect(label + '-' + phase);
      }
      assert.ok(
        !fs
          .readFileSync(path.join(out, label + '-持阻.png'))
          .equals(fs.readFileSync(path.join(out, label + '-释放.png'))),
      );
    }
    await page.locator('#reset').click();
    await page.check('#cutaway');
    await page.check('#sectioned');
    await orbit(131);
    await phone('l');
    await page.locator('#phase').evaluate((el: HTMLInputElement) => {
      el.value = '32';
      el.dispatchEvent(new Event('input'));
    });
    await inspect('半剖-正侧面');
    await mesh.evaluate((c: HTMLCanvasElement) =>
      c.dispatchEvent(new WheelEvent('wheel', { deltaY: -790, cancelable: true })),
    );
    await inspect('半剖-舌体与软腭近景');
    await mesh.evaluate((c: HTMLCanvasElement) =>
      c.dispatchEvent(new WheelEvent('wheel', { deltaY: 790, cancelable: true })),
    );
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const withTongue = await mesh.screenshot();
    await page.locator('#tongueGrid').uncheck();
    await inspect('半剖-关闭舌网格');
    assert.ok(
      !withTongue.equals(await mesh.screenshot()),
      'Section tongue mesh should toggle independently of the lips',
    );
    await page.locator('#tongueGrid').check();
    await phone('s');
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    const frontTongue = await mesh.screenshot();
    await phone('sh');
    await page.locator('#phase').evaluate((el: HTMLInputElement) => {
      el.value = '32';
      el.dispatchEvent(new Event('input'));
    });
    await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
    assert.ok(!(await mesh.screenshot()).equals(frontTongue), 'Front and retroflex views should differ');
    await page.locator('#cutaway').uncheck();
    await page.locator('#follow input[value="actor"]').check();
    await page.locator('#reset').click();
    await page.locator('#wire').uncheck();
    assert.equal(await page.locator('#compare, #comparison').count(), 0);
    await page.screenshot({ path: path.join(out, '实验工作台.png') });
    const source = path.join(media, 'DH动作对照', '自然站立-wav.mp4');
    await page.locator('#upload').setInputFiles(source);
    await page.waitForFunction(
      () => document.querySelector<HTMLElement>('#sourceLabel')!.textContent.endsWith('自然站立-wav.mp4'),
      null,
      { timeout: 180000 },
    );
    const poses = portraits;
    await page.locator('#photos').setInputFiles(
      fs
        .readdirSync(poses)
        .sort()
        .slice(0, 4)
        .map((n) => path.join(poses, n)),
    );
    await page.waitForFunction(() =>
      document.querySelector<HTMLElement>('#actorStatus')!.textContent.includes('校准完成'),
    );
    assert.match(await page.locator('#samples').innerText(), /4 张/);
    if (process.argv.includes('--phonemes')) {
      page.once('dialog', (d) => d.accept());
      await page.locator('#personalActions .remove-clip').first().click();
      const file = path.join(root, 'tmp', '口型网格实验-舌位', '普通话舌位回归.mp4');
      await page.locator('#upload').setInputFiles(file);
      await page.waitForFunction(
        () => document.querySelector<HTMLElement>('#sourceLabel')!.textContent.endsWith('普通话舌位回归.mp4'),
        null,
        { timeout: 120000 },
      );
      assert.equal(await page.locator('#transcript,#alignTongue').count(), 0);
      const { poses }: { poses: number[][] } = await page.evaluate(async () => {
        const reference = new URL(document.querySelector<HTMLVideoElement>('#ref')!.src).pathname
          .split('/')
          .at(-2);
        const r = await fetch('/api/reference-tongue', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ reference, text: '勒，基，诗。', language: 'zh-CN' }),
        });
        return r.json();
      });
      assert.ok(
        poses.some((v) => v[0] > 0.8 && v[3] > 0.5) &&
          poses.some((v) => v[1] > 0.75) &&
          poses.some((v) => v[3] < -0.55),
        'Aligned original audio should contain lateral, palatal and retroflex gestures',
      );
      await page.reload();
      await ready('已就绪');
      await page.locator('#reset').click();
      // Inspect the persisted video drive itself without engaging a teaching card.
      await page.locator('#cutaway').check();
      await page.locator('#sectioned').check();
      await page.locator('#follow input[value="none"]').check();
      await orbit(119);
      const samples = await page.evaluate(async () => {
        const video = document.querySelector<HTMLVideoElement>('#ref')!,
          url = new URL('track.json', video.src);
        const motion: Track = await (await fetch(url)).json();
        const cues = await (await fetch('/api/tongue-poses')).json();
        if (motion.tongueSource !== 'transcript') throw Error('校对后的舌位没有保存');
        return ['l', 'j', 'sh'].map((phone) => {
          let best = Infinity,
            when = 0;
          motion.frames.forEach((f, i) => {
            if (!f?.tongue) return;
            const d = f.tongue.reduce((sum, v, k) => sum + (v - cues[phone][k]) ** 2, 0);
            if (d < best) {
              best = d;
              when = motion.times[i];
            }
          });
          return when;
        });
      });
      assert.equal(new Set(samples).size, 3);
      for (const [i, label] of ['勒', '基', '诗'].entries()) {
        await page.locator('#ref').evaluate(
          (v: HTMLVideoElement, ms) =>
            new Promise<void>((resolve) => {
              if (Math.abs(v.currentTime - ms / 1000) < 0.0001) return resolve();
              v.addEventListener('seeked', () => resolve(), { once: true });
              v.currentTime = ms / 1000;
            }),
          samples[i],
        );
        await inspect('原声舌位-' + label);
      }
      await page.locator('#cutaway').uncheck();
      await page.locator('#reset').click();
    }
    await page.locator('#ayang').click();
    await ready('已就绪');
    await page.locator('#demo').click();
    await ready('已就绪');
    let voice = '未调用';
    if (process.argv.includes('--speech')) {
      await page.locator('#audioTab').click();
      await page.locator('#text').fill('妈妈带我去博物馆。');
      await page.locator('#speak').click();
      await page.waitForFunction(
        () =>
          document.querySelector('#voiceStatus.error') ||
          document.querySelector('#voiceStatus')?.textContent?.includes('已就绪'),
        null,
        { timeout: 100000 },
      );
      voice = await page.locator('#voiceStatus').innerText();
      assert.ok(voice.includes('已就绪'), voice);
      if (voice.includes('已就绪')) {
        await page.waitForFunction(
          () => document.querySelector<HTMLAudioElement>('#audio')!.currentTime > 0.15,
        );
        await page.locator('#videoTab').click();
        await ready('已就绪');
      }
    }
    assert.deepEqual(errors, []);
    console.log(
      JSON.stringify({ videoUpload: true, photoFit: true, orbit: true, fullscreen: true, tts: voice }),
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.stack);
  process.exitCode = 1;
});
