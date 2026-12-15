import type { Frame, Track, Point } from './openlipsync.js';
import { interpolate } from './profile.js';
import { closedContour, captureShare } from './render.js';
// Presentation only. A wipe or cut can hide the face for several frames.
// Relax each side independently instead of carrying one speaker into another.
export function bridgeOcclusions({ frames, times, neutral }: Track) {
  const closed = closedContour(neutral) as Point[];
  const ease = (x: number) => x * x * (3 - 2 * x);
  const unit = (a: number[]) => {
    const n = Math.hypot(...a);
    return a.map((x) => x / n);
  };
  const cross = (a: number[], b: number[]) => [
    a[1] * b[2] - a[2] * b[1],
    a[2] * b[0] - a[0] * b[2],
    a[0] * b[1] - a[1] * b[0],
  ];
  for (let start = 0; start < frames.length;) {
    if (frames[start]) {
      start++;
      continue;
    }
    let end = start;
    while (end < frames.length && !frames[end]) end++;
    const left = frames[start - 1],
      right = frames[end];
    const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
    for (let i = start; i < end; i++) {
      const before = left ? times[i] - times[start - 1] : Infinity;
      const after = right ? times[end] - times[i] : Infinity;
      const anchor = before <= after ? left : right;
      const fade = ease(Math.min(1, Math.min(before, after) / 120));
      const rest: Frame = { p: closed, r: identity, origin: [0.5, 0.5], scale: 1 };
      const mix = anchor
        ? (interpolate(
            anchor,
            {
              ...anchor,
              p: closed,
              expression: anchor.expression?.map(() => 0),
              tissue: anchor.tissue?.map((row) => row.map(() => 0)),
              tongue: [0.08, 0.12, 0.13, 0.1],
            },
            fade,
          ) ?? rest)
        : rest;
      // Re-orthogonalise the view so the head cannot shrink during a turn.
      const t = left && right ? ease(before / (before + after)) : fade;
      const a = left && right ? left.r : anchor?.r || identity,
        b = left && right ? right.r : identity;
      const m = a.map((v, k) => v + (b[k] - v) * t);
      const x = unit(m.slice(0, 3)),
        z = unit(cross(x, m.slice(3, 6)));
      const rotation = [...x, ...cross(z, x), ...z];
      frames[i] = {
        ...mix,
        r: rotation.every(Number.isFinite) ? rotation : identity,
        stableShare: undefined,
        occluded: true,
        atRest: fade === 1,
      };
    }
    start = end;
  }
}
// A target video must keep its own pixels across an occlusion. Recover
// only a single missed sample when both camera poses agree. Never bridge
// a shot change or extrapolate through a hand covering the mouth.
export function recoverActorPoses({ frames, times }: Track) {
  for (let i = 1; i + 1 < frames.length; i++) {
    if (frames[i]) continue;
    const a = frames[i - 1],
      b = frames[i + 1];
    const dt = times[i + 1] - times[i - 1];
    if (!a || !b || a.occluded || b.occluded || !(dt > 0 && dt <= 100)) continue;
    const distance = Math.hypot(a.origin[0] - b.origin[0], a.origin[1] - b.origin[1]);
    if (
      distance > 0.025 ||
      Math.abs(a.scale / b.scale - 1) > 0.065 ||
      a.r.some((v, k) => Math.abs(v - b.r[k]) > 0.1)
    )
      continue;
    frames[i] = interpolate(a, b, (times[i] - times[i - 1]) / dt);
  }
}

export function stabilizeCapture(data: Track) {
  // Only bridge a single missed detection with closely spaced neighbours.
  // Filter isolated reversals in muscle signals without delaying the lips.
  const { frames, times } = data;
  data.frames = frames.map((frame, i) => {
    const a = frames[i - 1],
      b = frames[i + 1];
    if (!a || !b || times[i + 1] <= times[i - 1] || times[i + 1] - times[i - 1] > 100) return frame;
    const t = (times[i] - times[i - 1]) / (times[i + 1] - times[i - 1]);
    if (!frame) {
      if (Math.abs(a.r[2] - b.r[2]) > 0.12 || Math.abs(a.scale / b.scale - 1) > 0.1) return frame;
      return interpolate(a, b, t);
    }
    const damp = (v: number, x: number, y: number) =>
      v + 0.55 * (Math.max(Math.min(x, y), Math.min(Math.max(x, y), v)) - v);
    const result = { ...frame };
    if (a.expression && b.expression && frame.expression)
      result.expression = frame.expression.map((v, k) => damp(v, a.expression![k], b.expression![k]));
    if (a.tissue && b.tissue && frame.tissue)
      result.tissue = frame.tissue.map((p, j) => p.map((v, k) => damp(v, a.tissue![j][k], b.tissue![j][k])));
    return result;
  });
  // Only correct one-frame reversals in the split, never the aperture or timing.
  const shares = data.frames.map((f) => f && captureShare(f.p, data.neutral, f.expression));
  shares.forEach((s, i) => {
    const a = shares[i - 1],
      b = shares[i + 1];
    if (
      !s ||
      !a ||
      !b ||
      times[i + 1] - times[i - 1] > 100 ||
      Math.min(a.confidence, s.confidence, b.confidence) < 0.35
    )
      return;
    const f = data.frames[i]!;
    if (
      [i - 1, i + 1].some(
        (j) =>
          Math.abs(data.frames[j]!.r[2] - f.r[2]) > 0.1 ||
          Math.abs(data.frames[j]!.scale / f.scale - 1) > 0.08,
      )
    )
      return;
    const nearest = Math.max(Math.min(a.upper, b.upper), Math.min(Math.max(a.upper, b.upper), s.upper));
    f.stableShare = { ...s, upper: s.upper + Math.max(-0.065, Math.min(0.065, 0.55 * (nearest - s.upper))) };
  });
}
