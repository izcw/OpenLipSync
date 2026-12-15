// Shared lip-ring dimensions, curve evaluation and projections in head-local coordinates.
import type { Portrait } from './types.js';

type PoseView = Pick<Portrait, 'width' | 'height' | 'origin' | 'r' | 'scale'>;
// Two observed contours, with smooth interpolation between the measured anchors.
export const N = 288,
  LIP = 20,
  LAYERS = 44,
  BACK = 19;
export const totalRings = LAYERS + 1 + BACK;
export const mix = (a: number[], b: number[], t: number) => a.map((v, k) => v + (b[k] - v) * t);
export const diff = (a: number[], b: number[]) => a.map((v, k) => v - b[k]);
export const len = (a: number[]) => Math.hypot(...a);
export const smoothStep = (t: number) => t * t * (3 - 2 * t);
export const clip = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const width = (p: number[][]) => len(diff(p[10], p[0]));
export const mid = (p: number[][]) => mix(p[0], p[10], 0.5);
export const rotate = (p: number[], m: number[]) =>
  [0, 3, 6].map((i) => m[i] * p[0] + m[i + 1] * p[1] + m[i + 2] * p[2]);
// Catmull-Rom evaluation for the fixed 20-point contours. Avoid allocating
// neighbour lists and closures for every column of each projected surface.
function cubic(a: number, b: number, c: number, d: number, t: number) {
  return (
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
  );
}
export function curve(points: number[][], index: number, offset: number) {
  const f = (index * 20) / N,
    i = Math.floor(f),
    t = f - i;
  const a = points[offset + ((i + 19) % 20)],
    b = points[offset + (i % 20)],
    c = points[offset + ((i + 1) % 20)],
    d = points[offset + ((i + 2) % 20)];
  return [
    cubic(a[0], b[0], c[0], d[0], t),
    cubic(a[1], b[1], c[1], d[1], t),
    cubic(a[2], b[2], c[2], d[2], t),
  ];
}
export function uv(p: number[], s: PoseView) {
  const q = rotate(p, s.r);
  return [s.origin[0] + s.scale * q[0], s.origin[1] + ((s.scale * s.width) / s.height) * q[1]];
}
// Head rotation changes the number of source pixels across the mouth.
// Width and height are the decoded asset's dimensions, not the preview.
export function projectedMouthWidth(s: PoseView & { p: number[][] }) {
  const [x, y] = rotate(diff(s.p[10], s.p[0]), s.r);
  return Math.hypot(x, y) * s.scale * s.width;
}
