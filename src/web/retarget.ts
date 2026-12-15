// Convert observed contours and muscle weights to the target's resting lip shape.
// These operations do not depend on a canvas, material or GPU context.
import type { Frame } from './openlipsync.js';
import type { RigFrame, MaterialSample } from './types.js';
import { openingShare } from './speech.js';
import { width, mix, diff, len, mid, clip, smoothStep } from './geometry.js';

type Axes = NonNullable<ReturnType<typeof lipAxes>>;
export function frameShare(p: number[][], neutral: number[][], frame: Partial<RigFrame> = {}) {
  const span = Math.max(0.001, width(neutral));
  const gap = Math.max(0, (p[35][1] - p[25][1]) / span);
  const guide = frame.dentalGuide ?? frame.guideLips;
  return openingShare(
    [
      Number.isFinite(frame.guideGap) ? 0.55 * gap + 0.45 * (guide?.[0] ?? frame.guideGap!) : gap,
      guide?.[1] ?? width(p) / span,
      guide?.[2] ?? 0,
      guide?.[3] ?? 0,
    ],
    frame.expression || [],
    frame.tongue || [],
  );
}
export function apertureProfile(p: number[][]) {
  const scale = width(p);
  return [2, 3, 4, 5, 6, 7, 8].map((i) => (p[40 - i][1] - p[20 + i][1]) / scale);
}
// Put corresponding points on a common 3-D contact line. Carry the outer
// border with its own lip so contact preserves the original lip thickness.
export function closedContour(points: number[][]) {
  const result = points.map((p) => p.slice());
  for (let i = 1; i < 10; i++) {
    const upper = 20 + i,
      lower = 40 - i,
      seam = mix(points[upper], points[lower], 0.32);
    for (const row of [upper, lower]) {
      result[row] = seam.slice();
      result[row - 20] = points[row - 20].map((v, k) => v + seam[k] - points[row][k]);
    }
  }
  return result;
}
export function lipAxes(points: number[][]) {
  const span = diff(points[10], points[0]),
    size = len(span);
  if (size < 1e-5) return null;
  const x = span.map((v) => v / size),
    flat = Math.hypot(x[0], x[1]);
  if (flat < 1e-4) return null;
  const y = [-x[1] / flat, x[0] / flat, 0];
  const z = [-x[2] * y[1], x[2] * y[0], flat];
  return { axis: [x, y, z], center: mid(points), size };
}
export const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
// Transport expression in the current actor's lip axes. Source head motion,
// absolute size and commissure tilt are already present in the target video.
export function retarget(
  frame: number[][],
  neutral: number[][],
  actor: number[][],
  samples: MaterialSample[],
  anchorWidth = false,
  lowerShare = 1 - frameShare(frame, neutral),
) {
  const rest = lipAxes(neutral),
    source = lipAxes(frame),
    target = lipAxes(actor);
  if (!rest || !source || !target) return actor;
  const relative = source.size / rest.size - 1;
  const identity = samples[0].p,
    neutralWidth = Math.max(0.001, width(identity));
  const widths = samples.map((s) => width(s.p) / neutralWidth);
  const limit =
    relative > 0 ? clip(Math.max(...widths) - 1, 0.05, 0.14) : clip(1 - Math.min(...widths), 0.1, 0.29);
  const stretch = anchorWidth ? 0 : limit * Math.tanh(relative / limit);
  const driven = actor.map((p, i) => {
    const from = diff(neutral[i], rest.center),
      to = diff(frame[i], source.center);
    const x = dot(diff(p, target.center), target.axis[0]);
    const lateral = dot(to, source.axis[0]) / source.size - dot(from, rest.axis[0]) / rest.size;
    const delta = [
      x * stretch + target.size * clip(lateral, -0.06, 0.06),
      target.size * clip((dot(to, source.axis[1]) - dot(from, rest.axis[1])) / rest.size, -0.4, 0.4),
      target.size * 0.4 * clip((dot(to, source.axis[2]) - dot(from, rest.axis[2])) / rest.size, -0.09, 0.09),
    ];
    return p.map((v, k) => v + delta.reduce((sum, d, j) => sum + d * target.axis[j][k], 0));
  });
  // Centre the extra aperture on each character's resting lip seam.
  // Translate both borders with their inner lip to retain its thickness.
  const vertical = target.axis[1];
  for (let i = 1; i < 10; i++) {
    const upper = 20 + i,
      lower = 40 - i;
    const up = dot(diff(driven[upper], actor[upper]), vertical);
    const down = dot(diff(driven[lower], actor[lower]), vertical);
    const gain = smoothStep(clip((down - up) / (target.size * 0.022), 0, 1));
    const common = (up + (1 - lowerShare) * (down - up)) * gain;
    for (const index of [upper, lower, i, 20 - i])
      for (let k = 0; k < 3; k++) driven[index][k] -= vertical[k] * common;
  }
  return driven;
}
// The speech retargeter centres each frame on its commissures. Recover the
// lost corner elevation, asymmetry and depth from the head-stabilised track.
export function expressionContour(
  driven: number[][],
  frame: RigFrame,
  neutral: number[][],
  base: number[][],
) {
  const span = width(neutral),
    target = width(base),
    scores = frame.expression;
  if (span < 0.001) return driven;
  const offsets = [0, 10].map((index, side) => {
    const observed = diff(frame.p[index], neutral[index]).map((v) => v / span);
    const transferred = diff(driven[index], base[index]).map((v) => v / target);
    const smile = scores?.[side] || 0,
      frown = scores?.[side + 2] || 0,
      dimple = scores?.[side + 4] || 0;
    // Use measured displacement as the main signal. Local blendshapes
    // support small dimples and lip rolls that the contour alone misses.
    return [
      clip(observed[1] - transferred[1], -0.105, 0.105) - 0.014 * smile + 0.014 * frown,
      clip(observed[2] - transferred[2], -0.07, 0.07) + 0.018 * dimple,
    ];
  });
  return driven.map((p, i) => {
    const phase = (Math.PI * (i % 20)) / 10,
      c = Math.cos(phase),
      side = c >= 0 ? 0 : 1;
    const corner = Math.abs(c) ** 2,
      press = scores?.[6 + side] || 0;
    return [
      p[0],
      p[1] + target * (offsets[side][0] * corner + (i < 20 ? 0.012 * press * Math.sin(phase) : 0)),
      p[2] + target * (offsets[side][1] * corner - 0.027 * (scores?.[8] || 0) * (1 - corner)),
    ];
  });
}
// The reference video supplies an absolute aperture and seam curvature.
// Carry the target's outer lip together with each corrected inner landmark.
export function referenceContour(
  frame: number[][],
  neutral: number[][],
  base: number[][],
  samples: MaterialSample[],
) {
  const driven = retarget(frame, neutral, base, samples);
  const source = lipAxes(frame),
    rest = lipAxes(neutral),
    target = lipAxes(driven);
  if (!source || !rest || !target) return driven;
  // A unilateral smile tilts the commissures even after head roll is
  // removed. Rotate the complete contour once instead of lifting its ends.
  const angle = (a: Axes) => Math.atan2(a.axis[0][1], a.axis[0][0]);
  const roll = angle(source) - angle(rest),
    cos = Math.cos(roll),
    sin = Math.sin(roll);
  const contour = driven.map((p, i) => {
    const inner = 20 + (i % 20),
      offset = diff(frame[inner], source.center);
    const coords = source.axis.map((axis) => (dot(offset, axis) * target.size) / source.size);
    const q =
      i === 0 || i === 10
        ? p
        : p.map(
            (v, k) =>
              v -
              driven[inner][k] +
              target.center[k] +
              coords.reduce((sum, d, j) => sum + d * target.axis[j][k], 0),
          );
    const [x, y] = diff(q, target.center);
    return [target.center[0] + cos * x - sin * y, target.center[1] + sin * x + cos * y, q[2]];
  });
  // Occlusion can reverse a detected lip pair. Collapse only these pairs,
  // carrying their outer landmarks with them to preserve lip thickness.
  for (let j = 1; j < 10; j++) {
    const u = 20 + j,
      l = 40 - j;
    if (dot(diff(frame[l], frame[u]), source.axis[1]) >= 0) continue;
    const seam = mix(contour[u], contour[l], 0.5);
    for (const k of [u, l]) {
      contour[k - 20] = contour[k - 20].map((v, d) => v + seam[d] - contour[k][d]);
      contour[k] = seam.slice();
    }
  }
  return contour;
}
// Follow the observed lip contact and aperture in the target's lip axes.
// Preserve the plate's seam shape, depth and vermilion thickness.
export function captureShare(frame: number[][], neutral: number[][], expression?: number[]) {
  const rest = lipAxes(neutral);
  const prior = frameShare(frame, neutral, { expression });
  if (!rest) return { upper: prior, confidence: 0 };
  const lift = dot(diff(neutral[25], frame[25]), rest.axis[1]) / rest.size;
  const drop = dot(diff(frame[35], neutral[35]), rest.axis[1]) / rest.size;
  const confidence = 0.85 * smoothStep(clip((lift + drop - 0.018) / 0.085, 0, 1));
  return {
    upper: prior + confidence * (clip(lift / Math.max(0.01, lift + drop), 0.06, 0.62) - prior),
    confidence,
  };
}
// Recover expression after the enamel adjustment. The source landmarks
// are head-local. Measure lift against the upper rim, not the dropping jaw.
export function matchCornerLift(points: number[][], source: number[][], scores?: number[]) {
  const axes = lipAxes(points),
    ref = lipAxes(source);
  if (!axes || !ref) return points;
  const lift = [0, 1].map((side) => {
    const corner = side ? 30 : 20;
    const rise = (source[25][1] - source[corner][1]) / ref.size;
    const smile = (scores?.[side] ?? 0) - (scores?.[side + 2] ?? 0);
    const weight = smoothStep(clip((smile - 0.1) / 0.66, 0, 1));
    const current = dot(diff(points[25], points[corner]), axes.axis[1]) / axes.size;
    const desired = clip(rise, -0.09, 0.085);
    return weight * clip(desired - current, -0.05, 0.14);
  });
  if (!lift[0] && !lift[1]) return points;
  return points.map((p, i) => {
    // All four corresponding rim points move together, including the
    // commissure. This preserves contact, lip thickness and aperture.
    const x = (Math.min(i % 20, 20 - (i % 20)) - 5) / 5;
    const travel = axes.size * lift[x > 0 ? 1 : 0] * x * x;
    return p.map((v, k) => v - axes.axis[1][k] * travel);
  });
}
export function portraitContour(
  frame: number[][],
  neutral: number[][],
  base: number[][],
  samples: MaterialSample[],
  expression?: number[],
  stableShare?: Frame['stableShare'],
) {
  const out = retarget(frame, neutral, base, samples, true);
  const from = lipAxes(frame),
    rest = lipAxes(neutral),
    target = lipAxes(out);
  if (!from || !rest || !target) return base;
  const { upper, confidence } = stableShare ?? captureShare(frame, neutral, expression);
  const baseline = (p: number[][], i: number, axes: Axes) =>
    dot(diff(mix(p[20 + i], p[40 - i], upper), axes.center), axes.axis[1]) / axes.size;
  const centerBias = baseline(frame, 5, from) - baseline(base, 5, target);
  let peakGap = 0;
  for (let i = 1; i < 10; i++) {
    const u = 20 + i,
      l = 40 - i;
    const gap = Math.max(0, dot(diff(frame[l], frame[u]), from.axis[1]) / from.size);
    peakGap = Math.max(peakGap, gap);
    const seam = (p: number[][], axes: Axes) => baseline(p, i, axes);
    const motion = seam(frame, from) - seam(neutral, rest);
    const center = mix(base[u], base[l], upper);
    const opening = gap <= 0.38 ? gap : 0.38 + 0.12 * Math.tanh((gap - 0.38) / 0.12);
    // Carry the measured curvature in the actor's mouth axes. Bound the
    // displacement at the corners so the source cannot resize the actor.
    const measured = seam(frame, from) - dot(diff(center, target.center), target.axis[1]) / target.size;
    const shift =
      0.72 * clip(measured - centerBias, -0.045, 0.045) * Math.sin((Math.PI * i) / 10) +
      (1 - confidence) * 0.045 * Math.tanh(motion / 0.07);
    // Bring the two rims into actual 3-D contact also in a profile view.
    const contact = 1 - smoothStep(clip(gap / 0.055, 0, 1));
    const line = mix(out[u], out[l], upper);
    for (const [index, share] of [
      [u, -upper],
      [l, 1 - upper],
    ]) {
      const p = mix(out[index], line, contact);
      const dy = dot(diff(center, p), target.axis[1]) + target.size * (shift + share * opening);
      for (let k = 0; k < 3; k++) {
        const next = p[k] + target.axis[1][k] * dy;
        out[index - 20][k] = next + base[index - 20][k] - base[index][k];
        out[index][k] = next;
      }
    }
  }
  // Near contact, a one-pixel dark slit can read as a much wider mouth.
  // Ease into the actor's own closed seam as the last visible gap disappears.
  const centerGap = Math.max(0, dot(diff(frame[35], frame[25]), from.axis[1]) / from.size);
  const release = smoothStep(clip((0.65 * peakGap + 0.35 * centerGap - 0.018) / 0.038, 0, 1));
  if (release === 1) return out;
  const closed = apertureProfile(base).every((g) => Math.abs(g) < 0.012) ? base : closedContour(base);
  return release === 0 ? closed : out.map((p, i) => mix(closed[i], p, release));
}
