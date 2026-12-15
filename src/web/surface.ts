// Shared topology and deformation of the outer surface, inner lip and section walls.
import type { Contour, Nose, NoseProfile, Projection, Portrait } from './types.js';
import { oralVertices, incisalMidpoint, restingBite, upperLabialFace, crownLimit } from './anatomy.js';
import {
  N,
  totalRings,
  LAYERS,
  LIP,
  BACK,
  clip,
  smoothStep,
  width,
  mid,
  curve,
  len,
  diff,
  uv,
} from './geometry.js';
import { closedContour } from './retarget.js';

export type Rim = ReturnType<typeof specimenRim>;
export interface Jaw {
  origin: number[];
  sin: number;
  cos: number;
}
export const topology = {
  anchors: 40,
  vertices: N * totalRings,
  get oralVertices() {
    return oralVertices;
  },
};

export const triangles: number[] = [],
  lines: number[] = [],
  nodes: number[] = [],
  backShell: number[] = [];
function connectRings(indices: number[], ring: number, next: number) {
  for (let i = 0; i < N; i++) {
    const j = (i + 1) % N,
      a = ring * N + i,
      b = ring * N + j,
      c = next * N + i,
      d = next * N + j;
    indices.push(a, b, c, c, b, d);
  }
}
for (let j = 0; j < LAYERS; j++) connectRings(triangles, j, j + 1);
const innerWall = [LIP, ...Array.from({ length: BACK }, (_, j) => LAYERS + 1 + j), 0];
for (let j = 1; j < innerWall.length; j++) connectRings(backShell, innerWall[j - 1], innerWall[j]);
for (const rings of [Array.from({ length: LIP + 1 }, (_, j) => j), innerWall]) {
  for (let j = 0; j < rings.length; j++) {
    for (let i = 0; i < N; i++) {
      const a = rings[j] * N + i;
      lines.push(a, rings[j] * N + ((i + 1) % N));
      if (i % 3 === 0 && j + 1 < rings.length) lines.push(a, rings[j + 1] * N + i);
      if (i % 3 === 0 && j % 2 === 0) nodes.push(a);
    }
  }
}
export const cavity: number[] = [];
// End the exposed lip where its material has fully faded into the lining.
const returnSteps = Math.round(0.55 * (BACK + 1));
const returnEnd = returnSteps / (BACK + 1);
function innerLipFade(t: number) {
  // Rings compress in depth near the back of the roll. Shade by travel
  // along the curve so the last few rings don't form a dark stripe.
  const progress = clip(t / returnEnd, 0, 1);
  return smoothStep(0.35 * progress + 0.65 * Math.sin((progress * Math.PI) / 2));
}
export const throatRing = innerWall[innerWall.length - 1 - returnSteps];
export const lipReturn = backShell.slice(-returnSteps * N * 6);
export const innerOpening: number[] = [];
export const lipSurface = triangles.slice(0, LIP * N * 6);
// Registered contours of the 910 × 898 frontal reference, left to right.
// Each lip samples its own side of the closed seam as the aperture opens.
function lipStrip(ring: number, back: boolean) {
  // Reserve the inner third of the source lip for the curved return.
  return back ? 0.32 * (1 - innerLipFade(ring)) : 0.32 + 0.68 * smoothStep(ring);
}
// The specimen needs all rings. A photograph can use a denser UV atlas
// on the front lip without changing the geometry or the oral rig.
export function lipMaterialUV(density = 1) {
  const columns = N * density;
  const rows = density === 1 ? totalRings : LIP * density + 1;
  const seam = [629, 632, 634, 635, 636, 638, 636, 635, 634, 634, 631];
  const upper = [629, 628, 624, 618, 615, 618, 615, 618, 624, 630, 631];
  const lower = [629, 644, 654, 662, 666, 668, 665, 661, 654, 644, 631];
  const uv = new Float32Array(columns * rows * 3);
  for (let i = 0; i < columns; i++) {
    const u = (1 - Math.cos((2 * Math.PI * i) / columns)) / 2,
      top = i <= columns / 2;
    const key = Math.min(9, Math.floor(u * 10)),
      f = u * 10 - key;
    const at = (row: number[]) => row[key] * (1 - f) + row[key + 1] * f;
    for (let row = 0; row < rows; row++) {
      const j = row / density;
      const skin = j > LIP && j <= LAYERS;
      if (skin && j > LIP + 5) continue;
      const ring = skin ? 1 : j <= LIP ? j / LIP : 1 - (j - LAYERS) / (BACK + 1);
      // Keep the photographed contact shadow on the crest. Return to
      // vermilion inside so opening the mouth never duplicates the seam.
      const inside = j > LAYERS;
      const t = inside ? 0.42 * innerLipFade(ring) : ring * (0.56 + 0.44 * ring);
      const edge = at(top ? upper : lower),
        y = at(seam);
      const offset = (row * columns + i) * 3;
      uv[offset] = (395.5 + 159 * u) / 910;
      uv[offset + 1] = (y + 0.5 + (edge - y) * t) / 898;
      // Carry the same color across the mesh boundary, then fade into skin.
      const distance = skin ? (j - LIP) / 5 : 0;
      if (skin) uv[offset + 1] += ((top ? -1 : 1) * distance * 19) / 898;
      const fade = inside
        ? 1 - innerLipFade(ring)
        : 1 - smoothStep(clip((t - 0.45 + distance * 0.47) / 1.02, 0, 1));
      uv[offset + 2] = fade * smoothStep(clip(Math.sin(Math.PI * u) * 2.6, 0, 1));
    }
  }
  return uv;
}
export const skinSurface = triangles.slice(LIP * N * 6);
// Circumoral bands, plus oblique paths from the commissures into the cheeks
// and from the lower lip into the chin. All indices share the driven skin.
export const lipWireColor = [0.08, 0.81, 0.56];
export const faceWireColor = [0.91, 0.68, 0.4];
export const muscleLines: number[] = [],
  muscleNodes: number[] = [];
for (let ring = LIP + 1; ring <= LAYERS; ring++) {
  for (let i = 0; i < N; i++) muscleLines.push(ring * N + i, ring * N + ((i + 1) % N));
  if (ring % 2 === 0) for (let i = 0; i < N; i += 3) muscleNodes.push(ring * N + i);
}
for (let start = 0; start < N; start += 3) {
  let prev = LIP * N + start;
  for (let j = 1; j <= LAYERS - LIP; j++) {
    const i = start;
    const next = (LIP + j) * N + i;
    muscleLines.push(prev, next);
    prev = next;
  }
}
// Pair upper and lower inner-lip arcs so a narrow or closed mouth cannot
// be filled by a triangle fan protruding past its sides.
for (let i = 0; i < N / 2; i++) {
  const a = i,
    b = i + 1,
    c = (N - i) % N,
    d = N - i - 1;
  cavity.push(a, b, c, c, b, d);
}
for (const index of cavity) innerOpening.push(throatRing * N + index);
const neutralBite = incisalMidpoint(0);
// Recess the maxillary incisal edge behind the resting upper lip. With
// equal lip travel this exposes enamel gradually instead of the whole gum.
const dentalSeam = neutralBite[0] + restingBite.overbite * 0.5 + 0.028;
const centralLipDepth = 0.127;
// Register the upper crown to the inner surface of the resting upper lip.
// Use the same cross-section as fillSurface, at the height of the labial face.
export function oralAnchor(points: number[][]) {
  const span = width(points),
    closed = closedContour(points),
    inner = closed[25],
    outer = closed[5],
    origin = mid(points);
  origin[1] = inner[1] - dentalSeam * span;
  const height = origin[1] + upperLabialFace[1] * span;
  const fraction = clip((inner[1] - height) / Math.max(0.001 * span, inner[1] - outer[1]), 0, 1);
  const ring = 0.5 - Math.sin(Math.asin(1 - 2 * fraction) / 3);
  const inside =
    inner[2] + fraction * (outer[2] - inner[2]) + centralLipDepth * span * Math.sin(Math.PI * ring);
  // Keep a thin clearance at the supporting crown and bound noisy depth estimates.
  origin[2] = inside + span * (0.003 - upperLabialFace[2]);
  return origin;
}
// Side wall and closed posterior cut face of the lip specimen.
export const specimenBands: Contour = [[], [], []];
export const sectionRings = 4;
for (let j = 0; j < sectionRings - 1; j++) connectRings(specimenBands[j < 1 ? 0 : 1], j, j + 1);
for (let i = 0; i < N; i++) specimenBands[2].push(3 * N + i, 3 * N + ((i + 1) % N), 4 * N);
export const liningBands: number[] = [],
  liningSteps = 12;
for (let j = 0; j < liningSteps; j++) connectRings(liningBands, j, j + 1);
export const liningArc = Array.from({ length: N }, (_, i) => [
  -Math.cos((i * 2 * Math.PI) / N),
  -Math.sin((i * 2 * Math.PI) / N),
]);
export const liningRings = Array.from({ length: liningSteps + 1 }, (_, j) => {
  const t = j / liningSteps,
    z = t * 1.46;
  return {
    t,
    z,
    flare: smoothStep(clip(z / 0.22, 0, 1)),
    radius: Math.cos(Math.max(0, (t - 0.72) / 0.28) * Math.PI * 0.5),
    cheekWidth: 0.32 + 0.19 * smoothStep(clip((z - 0.26) / 0.52, 0, 1)),
    tone: 0.81 - 0.46 * Math.sqrt(t),
  };
});
// Include the Cupid's bow when measuring the upper edge. The highest point
// is usually displaced from the centre of the upper lip.
export function specimenRim(points: number[][], size: number) {
  let left = Infinity,
    right = -Infinity,
    top = Infinity,
    bottom = -Infinity;
  for (let i = 0; i < N; i++) {
    const [x, y] = curve(points, i, 0);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  const pad = 0.46 * size;
  return {
    x: (right + left) / 2,
    y: (bottom + top) / 2,
    rx: (right - left) / 2 + pad,
    ry: (bottom - top) / 2 + pad,
  };
}
function skinMargin(side: number, vertical: number, size: number, specimen: boolean) {
  const horizontal = specimen ? 0.46 : 0.64,
    // Extend the portrait above the nasal wings. The source UVs and the
    // deformed surface must use the same border, including in profile.
    height = specimen ? 0.46 : vertical > 0 ? 0.67 : 0.66;
  return [
    size * horizontal * side,
    size * height * vertical,
    size * (0.09 * side * side + 0.045 * Math.abs(vertical)),
  ];
}
export function rimSide(side: number, vertical: number) {
  return side * (1 - 0.16 * smoothStep(Math.max(0, vertical)));
}
function nasalDepth(nose: Nose, x: number, y: number) {
  const u = clip((x + 1) * 0.5, 0, 1) * (nose.cols - 1),
    v = clip(1 + y / nose.top, 0, 1) * (nose.rows - 1);
  const col = Math.min(Math.floor(u), nose.cols - 2),
    row = Math.min(Math.floor(v), nose.rows - 2);
  const k = row * nose.cols + col,
    dx = u - col,
    d = nose.depth;
  // Interpolate the vertical profile with shared slopes across sample rows.
  const dy = v - row;
  const at = (offset: number) => d[offset] * (1 - dx) + d[offset + 1] * dx;
  const a = at(k),
    b = at(k + nose.cols);
  const left = row > 0 ? at(k - nose.cols) : a;
  const right = row + 2 < nose.rows ? at(k + 2 * nose.cols) : b;
  const curve = 0.5 * dy * (1 - dy) * ((1 - dy) * (2 * a - left - b) + dy * (2 * b - a - right));
  return a + (b - a) * dy + curve;
}
const noseBases = new WeakMap<Nose, number>();
function profileRelief(profile: NoseProfile, height: number) {
  const { step, relief } = profile;
  const u = clip(height / step, 0, relief.length - 1),
    i = Math.round(u),
    t = u - i;
  // Quadratic interpolation rounds the silhouette through the sampled tip.
  return (
    0.5 * (0.5 - t) ** 2 * relief[Math.max(0, i - 1)] +
    (0.75 - t * t) * relief[i] +
    0.5 * (0.5 + t) ** 2 * relief[Math.min(i + 1, relief.length - 1)]
  );
}
function noseBaseY(nose: Nose) {
  if (!noseBases.has(nose)) {
    // Find where the central profile turns forward above the philtrum.
    const step = nose.top / (nose.rows - 1);
    let base = -0.29,
      steepest = 0;
    for (let row = 1; row < nose.rows; row++) {
      const y = row * step - nose.top;
      if (y < -0.55 || y > -0.14) continue;
      const rise = nasalDepth(nose, 0, y) - nasalDepth(nose, 0, y - step);
      if (rise > steepest) {
        steepest = rise;
        base = y;
      }
    }
    noseBases.set(nose, base);
  }
  return noseBases.get(nose)!;
}
export function orbitRadius(rest: number[][], local: Projection, cutaway: boolean, oralOrigin: number[]) {
  const pivot = cutaway ? [oralOrigin[0], oralOrigin[1] + 0.07, oralOrigin[2] + 0.63] : [0, 0, 0.095];
  let radius = 1.05;
  for (let i = 0; i < 20; i++) {
    const theta = (i * Math.PI) / 10,
      margin = skinMargin(-Math.cos(theta), -Math.sin(theta), 1, true);
    const edge = local(rest[i]).map((v, k) => v + margin[k]);
    for (const p of [edge, local(rest[i]), local(rest[i + 20])]) {
      radius = Math.max(radius, len(diff(p, pivot)) + 0.1);
      if (!cutaway) radius = Math.max(radius, len(diff([p[0], p[1], p[2] + 0.21], pivot)) + 0.07);
    }
  }
  if (cutaway) radius = Math.max(1.24, radius);
  return radius;
}
const columns = Array.from({ length: N }, (_, i) => {
  const theta = (2 * Math.PI * i) / N,
    side = -Math.cos(theta),
    vertical = -Math.sin(theta);
  const lobe = Math.abs(vertical),
    lower = vertical > 0;
  const pad = lower ? 0.78 + 0.22 * lobe : 0.62 + 0.38 * Math.exp(-((Math.abs(side) - 0.28) ** 2) / 0.045);
  return { side, vertical, lobe, lower, pad };
});
const ringProfile = Array.from({ length: totalRings }, (_, j) => {
  const back = j > LAYERS,
    skin = j > LIP && !back;
  const ringT = back ? 1 - (j - LAYERS) / (BACK + 1) : skin ? (j - LIP) / (LAYERS - LIP) : j / LIP;
  const t = skin ? ringT : smoothStep(ringT);
  return {
    back,
    skin,
    ringT,
    t,
    fade: back ? innerLipFade(ringT) : 0,
    strip: lipStrip(ringT, back),
    rimLight: 0.85 + 0.15 * smoothStep(clip(ringT / 0.45, 0, 1)),
    arc:
      back && ringT < returnEnd
        ? Math.sin(Math.PI * returnEnd) * Math.sin((Math.PI * 0.5 * ringT) / returnEnd)
        : 0,
    section: skin ? 0 : Math.sin(Math.PI * ringT),
    envelope: skin ? (1 - t) ** 2 : 1,
    spread: skin ? t * (1 - t) ** 2 : 0,
    portraitOpacity: skin ? 1 - smoothStep(clip((t - 0.32) / 0.68, 0, 1)) : 1,
    portraitSpread: skin ? 1.95 * t * (1 - t) : 0,
    cheekBlend: skin ? smoothStep(Math.min(1, t / 0.33)) : 0,
    // Spread the transition across the philtrum. A narrow image-space
    // clamp compresses several rows of nose shadow into a single pixel.
    nasalPin: skin ? smoothStep(Math.min(1, t / 0.4)) : 0,
  };
});
function projectionAxes(project: Projection, o: number[]) {
  return [
    [1, 0, 0],
    [0, 1, 0],
    [0, 0, 1],
  ].map((p) => diff(project(p), o));
}

function lipThickness(inner: number[], outer: number[], size: number) {
  return (
    clip(Math.hypot(inner[0] - outer[0], inner[1] - outer[1], inner[2] - outer[2]) / size, 0.045, 0.26) * size
  );
}
function lipFullness(tissue: number, size: number, { lower, lobe }: (typeof columns)[number]) {
  return Math.min(tissue * (lower ? 0.24 : 0.21), 0.024 * size) * lobe;
}

// Preserve the rounding at each former Float32 vertex-buffer write.
// Keeping the partial dot product in registers avoids three writes per axis.
function projectAxis(o: number, x: number, y: number, z: number, ax: number, ay: number, az: number) {
  return Math.fround(Math.fround(o + x * ax) + y * ay) + z * az;
}

// The actor uses the front rings only. Project directly to a two-float UV
// buffer so changing video frames never allocate or upload the hidden shell.
export function fillActorUV(out: Float32Array, sample: Portrait) {
  const size = width(sample.p),
    project = (p: number[]) => uv(p, sample);
  const o = project([0, 0, 0]),
    axes = projectionAxes(project, o);
  const ox = Math.fround(o[0]),
    oy = Math.fround(o[1]);
  const [axisX, axisY, axisZ] = axes;
  for (let i = 0; i < N; i++) {
    const inner = curve(sample.p, i, 20),
      outer = curve(sample.p, i, 0);
    const { side, vertical } = columns[i],
      margin = skinMargin(side, vertical, size, false);
    const fullness = lipFullness(lipThickness(inner, outer, size), size, columns[i]);
    const dx = outer[0] - inner[0],
      dy = outer[1] - inner[1],
      dz = outer[2] - inner[2];
    const mx = outer[0] + margin[0] - outer[0],
      my = outer[1] + margin[1] - outer[1],
      mz = outer[2] + margin[2] - outer[2];
    for (let j = 0; j <= LAYERS; j++) {
      const { skin, t, section } = ringProfile[j];
      // No lip motion, jaw collision or nasal relief in the source UV pass.
      const sx = skin ? outer[0] + mx * t : inner[0] + dx * t;
      const sy = skin ? outer[1] + my * t : inner[1] + dy * t;
      const sz = skin ? outer[2] + mz * t : inner[2] + dz * t - section * fullness;
      const offset = (j * N + i) * 2;
      out[offset] = projectAxis(ox, sx, sy, sz, axisX[0], axisY[0], axisZ[0]);
      out[offset + 1] = projectAxis(oy, sx, sy, sz, axisX[1], axisY[1], axisZ[1]);
    }
  }
}
// Motion along the fold from one nasal wing to the corner of the mouth.
// Work in the solved head frame. The source can be speech, an isolated sound
// or video. A moving portrait already includes its own motion in the rest pose.
function cheekPull(
  index: number,
  corner: number[],
  upper: number[],
  jaw: number[],
  size: number,
  tissue: number[] | undefined,
  expression: number[] | null,
) {
  const sign = index ? 1 : -1;
  const lift = (expression?.[index] ?? 0) - (expression?.[index + 2] ?? 0);
  const dimple = expression?.[index + 4] ?? 0;
  const puff = expression?.[9] ?? 0;
  // Approximate the travel of the cheek landmarks relative to the nose.
  // Jaw release tensions the cheek sideways, but does not drag it down.
  let x = 0.55 * corner[0] + sign * (0.046 * jaw[1] - 0.095 * upper[1]);
  let y = 0.57 * corner[1] + 0.16 * upper[1] + 0.05 * jaw[1];
  let z = 0.31 * corner[2] - 0.058 * jaw[1];
  if (tissue) {
    x += 0.25 * (size * tissue[0] * 0.58 - x);
    y += 0.25 * (size * tissue[1] * 0.58 - y);
    z += 0.2 * (size * tissue[2] * 0.36 - z);
  }
  const limit = 0.076 * size;
  return {
    // A broad change in relief as the cheek tightens, not a painted crease.
    tension: clip((sign * x - 1.15 * y + 0.095 * (jaw[1] - upper[1])) / (0.067 * size), -0.55, 1),
    x: clip(x + sign * size * (0.02 * dimple + 0.016 * puff), -limit, limit),
    y: clip(y - 0.036 * size * lift, -limit, limit),
    z: clip(z - size * (0.034 * lift + 0.058 * puff), -limit, limit),
  };
}

// Sample the cubic contours once per angular column. Project directly into the reusable GPU upload.
// Front and rear surfaces share their boundary vertices. The outer skin patch
// follows cheek pull, perioral compression and jaw descent, with a fixed border.
export function fillSurface(
  out: Float32Array,
  points: number[][],
  rest: number[][],
  project: Projection,
  material: Float32Array | null,
  tissueMotion: number[][] | null | undefined,
  expression: number[] | null = null,
  nose: Nose | null = null,
  rim: Rim | null = null,
  textureUV = false,
  lipRoll = 0,
  rounding = 0,
  dental: Jaw | null = null,
  ringCount = totalRings,
) {
  const c = mid(rest),
    size = width(rest),
    o = project([0, 0, 0]);
  const baseY = nose ? noseBaseY(nose) : 0;
  const attachmentY = baseY + 0.06;
  const centerAttachment = nose?.profile ? nasalDepth(nose, 0, attachmentY) : 0;
  const upperLipDepth = (rest[5][2] - c[2]) / size;
  const [axisX, axisY, axisZ] = projectionAxes(project, o);
  const ox = Math.fround(o[0]),
    oy = Math.fround(o[1]),
    oz = Math.fround(o[2]);
  const specimen = ringCount === totalRings;
  const rollCrest = specimen && !textureUV;
  const jaw = diff(points[35], rest[35]),
    upper = diff(points[5], rest[5]);
  const portrait = ringCount === LAYERS + 1;
  const corners = [diff(points[0], rest[0]), diff(points[10], rest[10])];
  const purse = clip(1 - width(points) / size, -0.3, 0.32);
  const pulls = corners.map((corner, i) =>
    cheekPull(i, corner, upper, jaw, size, tissueMotion?.[i], expression),
  );
  for (let i = 0; i < N; i++) {
    const inner = curve(points, i, 20),
      outer = curve(points, i, 0),
      base = points === rest ? outer : curve(rest, i, 0);
    const { side, vertical, lobe, lower, pad } = columns[i];
    const tissue = lipThickness(inner, outer, size);
    const fullness = lipFullness(tissue, size, columns[i]) * (1 + lipRoll * (0.4 + 0.85 * rounding));
    const rearDepth = size * (0.032 + (centralLipDepth - 0.032) * lobe);
    const rollVolume = lipRoll * lobe * (0.5 + 0.5 * rounding);
    const rimRadius = Math.min(0.032 * size, tissue * 0.23) * rollVolume;
    const corner = corners[side < 0 ? 0 : 1],
      cheek = side * side,
      jawWeight = Math.max(0, vertical);
    const margin = skinMargin(side, vertical, size, Boolean(rim));
    if (rim) {
      margin[0] = rim.x + rimSide(side, vertical) * rim.rx - outer[0];
      margin[1] = rim.y + vertical * rim.ry - outer[1];
    }
    const muscle = [
      corner[0] * cheek * 0.68 + side * jaw[1] * 0.12 - purse * size * side * 0.15,
      corner[1] * cheek * 0.62 + jaw[1] * jawWeight * 0.85 + upper[1] * Math.max(-vertical, 0) * 0.45,
      corner[2] * cheek * 0.42 + jaw[2] * jawWeight * 0.44 - purse * size * 0.14,
    ];
    if (tissueMotion) {
      const lateral = tissueMotion[side < 0 ? 0 : 1],
        medial = tissueMotion[lower ? 3 : 2];
      for (let k = 0; k < 3; k++) {
        const measured = size * (lateral[k] * cheek + medial[k] * (1 - cheek));
        const weight = portrait ? 0.4 : 0.72;
        muscle[k] += (measured - muscle[k]) * weight;
      }
    }
    if (expression) {
      const sideIndex = side < 0 ? 0 : 1;
      muscle[1] += size * cheek * 0.1 * (expression[2 + sideIndex] - expression[sideIndex]);
      muscle[2] += size * cheek * (0.09 * expression[4 + sideIndex] - 0.13 * expression[9]);
    }
    for (let k = 0; k < 3; k++) muscle[k] = clip(muscle[k], -0.12 * size, 0.12 * size);
    // One column spans the full profile. Motion, lip thickness and border
    // vectors are constant across its rings.
    const dx = outer[0] - inner[0],
      dy = outer[1] - inner[1],
      dz = outer[2] - inner[2];
    const border = rim ? outer : base;
    const mx = border[0] + margin[0] - outer[0],
      my = border[1] + margin[1] - outer[1],
      mz = base[2] + margin[2] - outer[2];
    const pull = pulls[side < 0 ? 0 : 1];
    const restX = (base[0] - c[0]) / size,
      restY = (base[1] - c[1]) / size;
    const spanX = (border[0] + margin[0] - base[0]) / size;
    const spanY = (border[1] + margin[1] - base[1]) / size;
    const mobilityY = 1 - 0.68 * Math.max(0, -vertical);
    const rollY = vertical * Math.min(size * 0.02, 0.16 * Math.abs(dy)) * lipRoll;
    const rollZ = size * 0.038 * lipRoll * rounding * lobe * lobe;
    const shoulder = size * (lower ? 0.023 : 0.014) * lobe + rimRadius * 0.65;
    const shadow = specimen ? (lower ? 0.39 : 0.3) : lower ? 0.21 : 0.28;
    const seamLight = lipRoll ? 1 - (lower ? 0.39 : 0.3) * lipRoll * lobe : 0.85;
    for (let j = 0; j < ringCount; j++) {
      const {
        skin,
        back,
        ringT,
        t,
        section,
        arc,
        fade,
        strip,
        rimLight,
        envelope,
        spread,
        portraitOpacity,
        portraitSpread,
        cheekBlend,
        nasalPin,
      } = ringProfile[j];
      // The portrait samples the actor's own skin. Keep it opaque through
      // the active region and pin the nose base sooner than the lower jaw.
      const mobility = portrait ? portraitSpread * mobilityY : spread;
      // Interpolate between the moving vermilion and fixed skin border.
      // A second large displacement here can turn the annulus inside out
      // when the lower lip approaches the chin in an open vowel.
      let crop = 0,
        nasalWeight = 0,
        nasalZ = 0;
      if (skin && nose) {
        const fixedY = ((rim ? outer : base)[1] + margin[1] * t - c[1]) / size;
        const fixedX = ((rim ? outer : base)[0] + margin[0] * t - c[0]) / size;
        // Match source scale from the upper lip to the nasal attachment.
        // Limit the sampled underside only above the attachment.
        const nasalMask = smoothStep(clip((0.81 - Math.abs(fixedX)) / 0.26, 0, 1));
        const above = Math.max(0, baseY - fixedY);
        // Retain a finite sampling slope near the superior border so one row
        // of dark nostril pixels cannot stretch into a long vertical streak.
        const cropWeight = nose?.profile ? 0.1 : 0.68;
        crop = above && nasalMask ? cropWeight * nasalMask * (above + 0.055 * Math.expm1(-above / 0.055)) : 0;
        const sampleY = fixedY + crop;
        // Let the first skin rings travel with the vermilion. Pinning them to the
        // resting philtrum can pull them across the moving Cupid's bow.
        nasalWeight =
          nasalMask * smoothStep(clip(t / 0.45, 0, 1)) * smoothStep(clip((-sampleY - 0.12) / 0.14, 0, 1));
        if (nasalWeight) {
          nasalZ = nasalDepth(nose, fixedX, sampleY);
          // Preserve the attachment at the philtrum. Reduce only the forward
          // relief of the tip and wings relative to that column's nasal base.
          const attachment = nasalDepth(nose, fixedX, attachmentY);
          const forwardRelief = Math.max(0, attachment - nasalZ);
          const blend = smoothStep(clip((baseY + 0.06 - sampleY) / 0.1, 0, 1));
          if (nose.profile && forwardRelief > 0) {
            // Keep the measured alar shape across each row, with its central
            // projection constrained by the character's side silhouette.
            const centerRelief = centerAttachment - nasalDepth(nose, 0, sampleY);
            const depth = profileRelief(nose.profile, attachmentY - fixedY);
            const targetZ = upperLipDepth + nose.profile.baseBehindLip - depth;
            const scale = clip((centerAttachment - targetZ) / Math.max(0.03, centerRelief), 0, 1);
            nasalZ += (1 - scale) * forwardRelief * blend;
          } else nasalZ += 0.44 * forwardRelief * blend;
        }
      }
      const offset = (j * N + i) * 7;
      // Keep per-axis effects explicit. The dental constraint needs X and
      // Y after lip roll, but before any texture-only remapping.
      let x: number, y: number, z: number;
      let cheekLight = 1;
      if (skin) {
        x = outer[0] + mx * t + muscle[0] * mobility;
        y = outer[1] + my * t + muscle[1] * mobility;
        z = outer[2] + mz * t + muscle[2] * mobility;
        if (!textureUV && vertical < 0.48 && t < 1) {
          const u = Math.abs(restX + spanX * t),
            v = restY + spanY * t;
          // Oblique support in resting mouth widths. Fade the independent
          // left/right pulls to zero at the midline and the fixed perimeter.
          const center = 0.34 + 0.78 * (v + 0.36);
          const sideWeight = smoothStep(clip((u - 0.19) / 0.23, 0, 1));
          const cheekWeight =
            cheekBlend *
            sideWeight *
            smoothStep(clip((0.13 - v) / 0.22, 0, 1)) *
            smoothStep(clip(1 - ((u - center) / 0.43) ** 2 - ((v + 0.21) / 0.47) ** 2, 0, 1));
          const pin = nasalPin * (1 - sideWeight) * smoothStep(clip(-vertical / 0.5, 0, 1));
          const travel = (1 - t) * cheekWeight;
          const weight = cheekWeight + pin;
          cheekLight += 0.05 * travel * lipRoll * pull.tension * clip((u - center) / 0.16, -1, 1);
          // Blend towards the target displacement, never add the full
          // motion on top of the lip warp. This also pins the nasal tip.
          x += pull.x * travel - ((outer[0] - base[0]) * (1 - t) + muscle[0] * mobility) * weight;
          y += pull.y * travel - ((outer[1] - base[1]) * (1 - t) + muscle[1] * mobility) * weight;
          z += pull.z * travel - ((outer[2] - base[2]) * (1 - t) + muscle[2] * mobility) * weight;
        }
        if (nasalWeight) z += (c[2] + size * nasalZ - z) * nasalWeight;
      } else {
        x = inner[0] + dx * t;
        y = inner[1] + dy * t;
        z = inner[2] + dz * t;
        if (rollCrest) {
          y -= vertical * rimRadius * 0.32 * (1 - t) ** 2;
          if (back) x -= side * rimRadius * section;
        }
        if (lipRoll) {
          // The in-plane roll must taper in the contour coordinate.
          if (!back) y += rollY * (4 * t * (1 - t)) * lobe * (0.5 + rounding) * pad;
          z -= rollZ * (1 - t);
        }
        z += section * (back ? rearDepth : -fullness);
        // Ease the inner lip into the vestibule with a quarter ellipse.
        if (back && ringT < returnEnd) z += (arc - section) * rearDepth * lobe;
        if (rollCrest && !back) z -= shoulder * section * (1 - t) ** 2;
        if (dental) {
          const lipX = (x - dental.origin[0]) / size;
          const lipY = (y - dental.origin[1]) / size;
          z = Math.min(z, dental.origin[2] + size * crownLimit(lipX, lipY, dental.sin, dental.cos));
        }
        if (textureUV && rim) {
          x = inner[0] + dx * strip;
          y = inner[1] + dy * strip;
        }
      }
      if (textureUV) y += size * crop;
      out[offset] = projectAxis(ox, x, y, z, axisX[0], axisY[0], axisZ[0]);
      out[offset + 1] = projectAxis(oy, x, y, z, axisX[1], axisY[1], axisZ[1]);
      out[offset + 2] = projectAxis(oz, x, y, z, axisX[2], axisY[2], axisZ[2]);
      if (material) {
        out[offset + 3] = material[(j * N + i) * 2];
        out[offset + 4] = material[(j * N + i) * 2 + 1];
        out[offset + 5] = portrait ? portraitOpacity : envelope;
        // Both surfaces meet at the same value and tangent at the wet line.
        if (back) {
          out[offset + 5] = 1 - fade;
          out[offset + 6] = seamLight * (1 - 0.32 * fade);
        } else if (lipRoll && !skin) {
          // Light rolls over the lower lip and falls away into the wet line.
          // Both the light and the displacement fade out at the commissures.
          const rollLight =
            (lower ? 0.14 : 0.055) * section * pad * (1 + 0.55 * rounding) -
            shadow * (1 - smoothStep(clip(ringT / (specimen ? 0.55 : 0.52), 0, 1)));
          // Portraits already carry photographed highlights. Compress the
          // added crest only, retaining the wet-line shadow, cheek relief
          // and full inspection lighting. A tight pucker catches less light.
          const lift = portrait && rollLight > 0 ? rollLight / (1 + 15 * rollLight) : rollLight;
          out[offset + 6] = 1 + lift * lipRoll * lobe;
        } else out[offset + 6] = skin ? cheekLight : rimLight - 0.035 * section;
      }
    }
  }
}
