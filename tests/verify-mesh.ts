// Independently measure the visible aperture left by the actual WebGL stencil.
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright-core';

(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    await page.goto('http://127.0.0.1:18779/');
    const rows = await page.evaluate(async () => {
      const { stage, topology } = await import('./render.js');
      const { loadProfile } = await import('./profile.js');
      const { loadTrack } = await import('./openlipsync.js');
      const [track, profile] = await Promise.all([
        loadTrack('/data/demo/track.json'),
        loadProfile('/data/ayang/profile.json'),
      ]);
      const sample = profile[0];
      const [mesh, portrait] = [0, 1].map(() => {
        const c = document.createElement('canvas');
        c.style.cssText = 'position:fixed;left:-4000px;width:640px;height:480px';
        document.body.append(c);
        return c;
      });
      const rig = stage(mesh, portrait, () => {}),
        gl = mesh.getContext('webgl')!;
      const program = gl.createProgram();
      for (const [type, source] of [
        [gl.VERTEX_SHADER, 'attribute vec2 point;void main(){gl_Position=vec4(point,0.,1.);}'],
        [gl.FRAGMENT_SHADER, 'precision mediump float;void main(){gl_FragColor=vec4(0.,1.,0.,1.);}'],
      ] as const) {
        const shader = gl.createShader(type)!;
        gl.shaderSource(shader, source);
        gl.compileShader(shader);
        gl.attachShader(program, shader);
      }
      gl.linkProgram(program);
      if (!gl.getProgramParameter(program, gl.LINK_STATUS))
        throw Error(gl.getProgramInfoLog(program) ?? 'Shader link failed');
      const tri = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, tri);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 3, -1, -1, 3]), gl.STATIC_DRAW);
      const attr = gl.getAttribLocation(program, 'point');
      let uploaded: Float32Array = new Float32Array(0),
        ends: number[][] | null;
      const draw = gl.drawElements.bind(gl);
      gl.bufferData = new Proxy(gl.bufferData, {
        apply(method, ctx, args: unknown[]) {
          const [target, array] = args;
          if (target === gl.ARRAY_BUFFER && array instanceof Float32Array) uploaded = array;
          return Reflect.apply(method, ctx, args);
        },
      });
      gl.drawElements = (mode, count, type, offset) => {
        if (
          gl.isEnabled(gl.STENCIL_TEST) &&
          gl.getParameter(gl.STENCIL_FUNC) === gl.ALWAYS &&
          uploaded.length === topology.vertices * 7
        ) {
          // Each six-index strip spans one pair of matching upper/lower segments.
          ends = [0, count / 6].map((i) => [
            ((1 + uploaded[7 * i]) * mesh.width) / 2,
            ((1 + uploaded[7 * i + 1]) * mesh.height) / 2,
          ]);
        }
        draw(mode, count, type, offset);
      };
      const rows = [];
      for (const [i, frame] of track.frames.entries()) {
        if (!frame) continue;
        ends = null;
        rig.draw(
          frame,
          track.neutral,
          profile,
          false,
          sample,
          false,
          false,
          null,
          true,
          false,
          null,
          false,
          false,
          false,
          true,
        );
        if (!ends) throw Error('未读取到真实口裂遮罩 ' + i);
        const [a, b] = ends as number[][],
          dx = b[0] - a[0],
          dy = b[1] - a[1],
          span = Math.hypot(dx, dy);
        const cx = (a[0] + b[0]) / 2,
          cy = (a[1] + b[1]) / 2,
          half = Math.ceil(span * 0.45);
        const ox = Math.floor(cx) - half,
          oy = Math.floor(cy) - half,
          side = 2 * half + 1;
        gl.useProgram(program);
        gl.bindBuffer(gl.ARRAY_BUFFER, tri);
        gl.enableVertexAttribArray(attr);
        gl.vertexAttribPointer(attr, 2, gl.FLOAT, false, 0, 0);
        gl.disable(gl.DEPTH_TEST);
        gl.disable(gl.BLEND);
        gl.enable(gl.STENCIL_TEST);
        gl.stencilFunc(gl.EQUAL, 1, 255);
        gl.stencilOp(gl.KEEP, gl.KEEP, gl.KEEP);
        gl.drawArrays(gl.TRIANGLES, 0, 3);
        gl.disable(gl.STENCIL_TEST);
        gl.disableVertexAttribArray(attr);
        const pixels = new Uint8Array(side * side * 4);
        gl.readPixels(ox, oy, side, side, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
        let height = 0;
        for (let t = -half; t <= half; t++) {
          const x = Math.floor(cx - (t * dy) / span) - ox,
            y = Math.floor(cy + (t * dx) / span) - oy,
            k = 4 * (x + y * side);
          if (pixels[k + 1] > 190 && pixels[k] < 65) height++;
        }
        const p = frame.p,
          x = p[10][0] - p[0][0],
          y = p[10][1] - p[0][1];
        const ref = ((p[35][1] - p[25][1]) * x - (p[35][0] - p[25][0]) * y) / (x * x + y * y);
        rows.push([i, track.times[i], Math.max(0, ref), height / span]);
      }
      return rows;
    });
    if (rows.length !== 324) throw Error('参考样片帧数不符');
    const out = path.resolve(process.cwd(), '../../output/口型网格实验/验收/三维口裂逐帧.csv');
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, 'frame,ms,ref_gap,mesh_gap\n' + rows.map((r) => r.join(',')).join('\n') + '\n');
    const mae = rows.reduce((sum, r) => sum + Math.abs(r[2] - r[3]), 0) / rows.length;
    console.log({ frames: rows.length, meanApertureError: mae });
    if (mae > 0.05 || !Number.isFinite(mae)) throw Error('模型正面可见口裂与参考轨迹偏差过大');
  } finally {
    await browser.close();
  }
})().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
