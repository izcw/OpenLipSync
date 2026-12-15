import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PortraitLight, lightIntervals } from '../../src/web/portrait-light.ts';

const columns = 288;
function aperture(w: number, h: number, degrees: number, span: number) {
  const radians = (Math.PI * degrees) / 180;
  const c = Math.cos(radians),
    s = Math.sin(radians);
  const out = new Float32Array(7 * columns);
  for (let i = 0; i < columns; i++) {
    const t = (2 * Math.PI * i) / columns;
    // Unequal column spacing, slanted upper lip and asymmetric lower lip.
    const u = 0.5 - 0.5 * Math.cos(t);
    const v = u * (1 - u) * (i < columns / 2 ? -0.38 : 0.46 + u * 0.36);
    out[7 * i] = 0.13 + (2 * (c * (u - 0.5) * span - s * v * 100)) / w;
    out[7 * i + 1] = -0.27 - (2 * (s * (u - 0.5) * span + c * v * 100)) / h;
  }
  return out;
}

test('projected lip light follows asymmetric rims across roll, image aspect and pucker', () => {
  const light = new PortraitLight();
  for (const [w, h, roll, span] of [
    [640, 480, 0, 90],
    [540, 960, -31, 46],
    [1920, 1080, 63, 122],
  ]) {
    const ring = aperture(w, h, roll, span);
    light.update(ring, columns, w, h, 100);
    for (let i = 0; i <= lightIntervals; i++) {
      const u = i / lightIntervals;
      const t = u * (1 - u);
      assert(Math.abs(light.arc[2 * i] + 0.38 * t) < 0.0001);
      assert(Math.abs(light.arc[2 * i + 1] - (0.46 + u * 0.36) * t) < 0.0001);
    }
  }
});

test('a subpixel mouth disables lighting without retaining the last frame', () => {
  const light = new PortraitLight();
  light.update(aperture(640, 480, 22, 100), columns, 640, 480, 100);
  assert(light.arc.some(Boolean));
  light.update(aperture(640, 480, 22, 0.25), columns, 640, 480, 100);
  assert(light.axis.every((v) => v === 0));
  assert(light.arc.every((v) => v === 0));
});
