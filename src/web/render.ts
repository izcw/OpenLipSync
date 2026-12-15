import { openingShare, speechExposure, guideMovement } from './speech.js';
export { openingShare, speechExposure } from './speech.js';
import {
  oralRenderer,
  oralVertices,
  incisalMidpoint,
  restingBite,
  upperLabialFace,
  upperIncisalEdge,
  crownLimit,
} from './anatomy.js';
import type { Frame, Language, Quality } from './openlipsync.js';
import type {
  Contour,
  RigFrame,
  Portrait,
  MaterialSample,
  Projection,
  TextureImage,
  Nose,
  NoseProfile,
} from './types.js';
type PoseView = Pick<Portrait, 'width' | 'height' | 'origin' | 'r' | 'scale'>;
type Texture = TextureImage | WebGLTexture;
type Axes = NonNullable<ReturnType<typeof lipAxes>>;
type Renderer = ReturnType<typeof webgl>;
type Rim = ReturnType<typeof specimenRim>;
// The inspector and the portrait share one solved pose. Keep camera-only
// options separate from numeric observations and never pass reference pixels.
export interface StageInput {
  frame: RigFrame | null;
  neutral: Contour;
  samples: MaterialSample[];
  action?: Portrait | null;
  resting?: boolean;
  referenceVideo?: boolean;
  language?: Language;
  exposure?: number[] | null;
  quality?: Quality;
  inspectLips?: number[] | null;
  inspectTongue?: number[] | null;
  /** 3x3 rotation applied only to the specimen, or null for front view. */
  follow?: number[] | null;
  cutaway?: boolean;
  wire?: boolean;
  showSkin?: boolean;
  sectioned?: boolean;
  tissues?: boolean;
  tongueGrid?: boolean;
}
interface Jaw {
  origin: number[];
  sin: number;
  cos: number;
}
interface DentalPixel {
  rgb: number[];
  l: number;
  pale: boolean;
  x: number;
  y: number;
}
interface DentalPoint extends DentalPixel {
  body: DentalPixel;
  size: number;
  boundary: number;
}
interface SolvedRig {
  fine: boolean;
  material: ReturnType<typeof portraitMaterial> | null;
  lips: Contour;
  resting: boolean;
  lipsAtRest: boolean;
  tissue: Contour | null | undefined;
  expression: number[] | null | undefined;
  aperture: number;
  rounding: number;
  dental: Jaw;
  mouthOrigin: number[];
  mouthWidth: number;
  jaw: number;
  tongue: number[];
  lipAperture: number;
  photometric: boolean;
}
// Two observed contours, with smooth interpolation between the measured anchors.
const N = 288,
  LIP = 20,
  LAYERS = 44,
  BACK = 19;
const totalRings = LAYERS + 1 + BACK;
const mix = (a: number[], b: number[], t: number) => a.map((v, k) => v + (b[k] - v) * t);
const diff = (a: number[], b: number[]) => a.map((v, k) => v - b[k]);
const len = (a: number[]) => Math.hypot(...a);
const smoothStep = (t: number) => t * t * (3 - 2 * t);
const clip = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const width = (p: number[][]) => len(diff(p[10], p[0]));
function frameShare(p: number[][], neutral: number[][], frame: Partial<RigFrame> = {}) {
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
function apertureProfile(p: number[][]) {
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
const mid = (p: number[][]) => mix(p[0], p[10], 0.5);
const rotate = (p: number[], m: number[]) =>
  [0, 3, 6].map((i) => m[i] * p[0] + m[i + 1] * p[1] + m[i + 2] * p[2]);
export const topology = {
  anchors: 40,
  vertices: N * totalRings,
  get oralVertices() {
    return oralVertices;
  },
};

// Catmull-Rom evaluation for the fixed 20-point contours. Avoid allocating
// neighbour lists and closures for every column of each projected surface.
function cubic(a: number, b: number, c: number, d: number, t: number) {
  return (
    0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (-a + 3 * b - 3 * c + d) * t * t * t)
  );
}
function curve(points: number[][], index: number, offset: number) {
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
const triangles: number[] = [],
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
const cavity: number[] = [];
// End the exposed lip where its material has fully faded into the lining.
const returnSteps = Math.round(0.55 * (BACK + 1));
const returnEnd = returnSteps / (BACK + 1);
function innerLipFade(t: number) {
  // Rings compress in depth near the back of the roll. Shade by travel
  // along the curve so the last few rings don't form a dark stripe.
  const progress = clip(t / returnEnd, 0, 1);
  return smoothStep(0.35 * progress + 0.65 * Math.sin((progress * Math.PI) / 2));
}
const throatRing = innerWall[innerWall.length - 1 - returnSteps];
const lipReturn = backShell.slice(-returnSteps * N * 6);
const innerOpening: number[] = [];
const lipSurface = triangles.slice(0, LIP * N * 6);
// Registered contours of the 910 × 898 frontal reference, left to right.
// Each lip samples its own side of the closed seam as the aperture opens.
function lipStrip(ring: number, back: boolean) {
  // Reserve the inner third of the source lip for the curved return.
  return back ? 0.32 * (1 - innerLipFade(ring)) : 0.32 + 0.68 * smoothStep(ring);
}
function lipMaterialUV() {
  const seam = [629, 632, 634, 635, 636, 638, 636, 635, 634, 634, 631];
  const upper = [629, 628, 624, 618, 615, 618, 615, 618, 624, 630, 631];
  const lower = [629, 644, 654, 662, 666, 668, 665, 661, 654, 644, 631];
  const uv = new Float32Array(topology.vertices * 3);
  for (let i = 0; i < N; i++) {
    const u = (1 - Math.cos((2 * Math.PI * i) / N)) / 2,
      top = i <= N / 2;
    const key = Math.min(9, Math.floor(u * 10)),
      f = u * 10 - key;
    const at = (row: number[]) => row[key] * (1 - f) + row[key + 1] * f;
    for (let j = 0; j < totalRings; j++) {
      const skin = j > LIP && j <= LAYERS;
      if (skin && j > LIP + 5) continue;
      const ring = skin ? 1 : j <= LIP ? j / LIP : 1 - (j - LAYERS) / (BACK + 1);
      // Keep the photographed contact shadow on the crest. Return to
      // vermilion inside so opening the mouth never duplicates the seam.
      const inside = j > LAYERS;
      const t = inside ? 0.42 * innerLipFade(ring) : ring * (0.56 + 0.44 * ring);
      const edge = at(top ? upper : lower),
        y = at(seam);
      const offset = (j * N + i) * 3;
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
// Unwrap each photographed lip separately. The same column in every
// strip follows the same mesh meridian, never crossing teeth or the seam.
const materials = new WeakMap<MaterialSample[], ReturnType<typeof buildMaterial>>();
function poseFeatures(points: number[][], span: number) {
  const axes = lipAxes(points)!;
  const height = (i: number, j: number) => dot(diff(points[i], points[j]), axes.axis[1]) / span;
  return [height(35, 25), axes.size / span, height(25, 20) + height(25, 30), height(15, 5)];
}
export function materialWeights(features: number[][], goal: number[]) {
  const scores = features.map((row) =>
    Math.exp(
      -Math.min(
        50,
        row.reduce((d, v, k) => d + ((v - goal[k]) / [0.105, 0.14, 0.15, 0.16][k]) ** 2, 0),
      ),
    ),
  );
  const total = scores.reduce((a, b) => a + b, 0);
  return scores.map((v) => v / total);
}
// Fit a small radial basis network once per character. Solve for the
// output weights in sample space rather than fitting each texel separately.
// Near-duplicate poses are regularised and predictions stay in the convex hull.
function fitResidual(features: number[][]) {
  const count = features.length;
  const rows = features.map((goal, i) => [
    ...materialWeights(features, goal).map((w, j) => w + (i === j ? 0.18 : 0)),
    ...features.map((_, j) => Number(i === j)),
  ]);
  for (let i = 0; i < count; i++) {
    const pivot = rows[i][i];
    rows[i] = rows[i].map((x) => x / pivot);
    for (let j = 0; j < count; j++) {
      if (j === i) continue;
      const factor = rows[j][i];
      rows[j] = rows[j].map((x, k) => x - factor * rows[i][k]);
    }
  }
  return (weights: number[]) => {
    const out = weights.map((_, j) =>
      Math.max(
        0,
        weights.reduce((v, w, k) => v + w * rows[k][count + j], 0),
      ),
    );
    const sum = out.reduce((a, b) => a + b, 0);
    return sum > 0 ? out.map((x, i) => 0.35 * weights[i] + (0.65 * x) / sum) : weights;
  };
}
// Enhance luminance in registered lip space once, before motion blending.
// Columns wrap around the lip contour. Rows stop at the wet line and skin.
function detailStrip(layer: HTMLCanvasElement) {
  const { width: w, height: h } = layer;
  const image = layer.getContext('2d')!.getImageData(0, 0, w, h);
  const rgba = image.data,
    light = new Float32Array(w * h);
  for (let i = 0; i < light.length; i++) {
    const k = 4 * i;
    light[i] = 0.299 * rgba[k] + 0.587 * rgba[k + 1] + 0.114 * rgba[k + 2];
  }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = y * w + x;
      const band = (dx: number, dy: number) =>
        light[i] -
        0.25 *
          (light[y * w + ((x + w - dx) % w)] +
            light[y * w + ((x + dx) % w)] +
            light[Math.max(0, y - dy) * w + x] +
            light[Math.min(h - 1, y + dy) * w + x]);
      const fade = smoothStep(Math.min(1, Math.min(y, h - 1 - y) / 4));
      const contrast = band(2, 2) * 0.9 + band(7, 6) * 1.25;
      // Soft limit keeps isolated highlights and dark creases from clipping.
      const gain = fade * 12 * Math.tanh(contrast / 12);
      for (let k = i * 4; k < i * 4 + 3; k++) rgba[k] += gain;
    }
  const result = document.createElement('canvas');
  result.width = w;
  result.height = h;
  result.getContext('2d')!.putImageData(image, 0, 0);
  return result;
}

// Measure only calibrated stills, never the driving clip. Sample along
// inner-lip meridians and use the mouth axis to remove roll from the edge.
function dentalBands(sample: MaterialSample, pixels: Uint8ClampedArray, w: number, h: number) {
  const point = (p: number[]) => {
    const [x, y] = uv(p, sample);
    return [x * w, y * h];
  };
  const left = point(sample.p[0]),
    right = point(sample.p[10]);
  const span = len(diff(right, left));
  if (span < 55 || Math.abs(sample.r[8]) < 0.88) return [];
  const dx = (right[0] - left[0]) / span,
    dy = (right[1] - left[1]) / span;
  const arches: DentalPoint[][] = [[], []];
  for (let j = 0; j <= 64; j++) {
    const t = 0.12 + (0.76 * j) / 64;
    const a = point(curve(sample.p, (N * t) / 2, 20)),
      b = point(curve(sample.p, N * (1 - t / 2), 20));
    const height = Math.round(len(diff(a, b)));
    if (height < 5) continue;
    const line = [];
    for (let i = 0; i < height; i++) {
      const [x, y] = mix(a, b, (i + 0.5) / height);
      if (x < 0 || x >= w || y < 0 || y >= h) break;
      const k = 4 * (Math.floor(y) * w + Math.floor(x));
      const r = pixels[k],
        g = pixels[k + 1],
        blue = pixels[k + 2];
      const l = 0.24 * r + 0.68 * g + 0.08 * blue;
      const pale =
        pixels[k + 3] > 225 &&
        l > 91 &&
        l < 248 &&
        Math.max(r, g, blue) - Math.min(r, g, blue) < 0.23 * l &&
        r - g < 0.14 * l;
      line.push({
        rgb: [r, g, blue],
        l,
        pale,
        x: ((x - left[0]) * dx + (y - left[1]) * dy) / span - 0.5,
        y: ((y - left[1]) * dx - (x - left[0]) * dy) / span,
      });
    }
    if (line.length !== height) continue;
    for (const arch of arches) {
      const start = line.findIndex((v) => v.pale);
      if (start >= 0 && start < height * 0.3) {
        let end = start;
        while (end < height && line[end].pale) end++;
        const edge = line[end - 1],
          size = end - start;
        // Require a visible boundary against oral tissue, not a lip glint
        // or a closed bite with no identifiable incisal boundary.
        if (size >= 2 && end < height * 0.78 && line[end].l < edge.l - 8) {
          const body = line.slice(start, end - 1).reduce((a, b) => (a.l > b.l ? a : b));
          arch.push({ ...edge, body, size, boundary: 0.75 * edge.l + 0.25 * line[end].l });
        }
      }
      line.reverse();
    }
  }
  return arches;
}

function fitDentalBand(bands: DentalPoint[][], lower: number) {
  const median = (values: number[]) => values.sort((a, b) => a - b)[values.length >> 1];
  const valid = bands.filter(
    (b) => b?.length >= 9 && b.some((p) => p.x < -0.065) && b.some((p) => p.x > 0.065),
  );
  if (!valid.length) return null;
  const colors: Contour = [],
    slopes: number[] = [],
    edges: number[] = [];
  for (const band of valid) {
    const center = band.filter((p) => Math.abs(p.x) < 0.075);
    if (center.length < 3) continue;
    colors.push(...center.map((p) => p.body.rgb));
    for (const p of band) if (p.size >= 4) edges.push(1 - p.boundary / p.body.l);
    const sides = band.filter((p) => Math.abs(p.x) > 0.095 && Math.abs(p.x) < 0.19);
    if (sides.length >= 4 && sides.some((p) => p.x < 0) && sides.some((p) => p.x > 0)) {
      slopes.push((lower ? 1 : -1) * (median(sides.map((p) => p.y)) - median(center.map((p) => p.y))));
    }
  }
  if (!colors.length) return null;
  const rgb = [0, 1, 2].map((k) => median(colors.map((c) => c[k])) / 255);
  const edge = edges.length >= 6 ? clip(median(edges), 0.035, 0.28) : 0.11;
  return { color: [...rgb, edge], curve: slopes.length ? clip(median(slopes), -0.005, 0.032) : null };
}

function buildMaterial(samples: MaterialSample[]) {
  const span = width(samples[0].p),
    height = LIP + 1;
  const canvas = Object.assign(document.createElement('canvas'), { revision: 0 });
  canvas.width = N;
  canvas.height = height;
  canvas.revision = 0;
  const ctx = canvas.getContext('2d')!;
  const probe = document.createElement('canvas'),
    read = probe.getContext('2d', { willReadFrequently: true })!;
  const atlasUV = new Float32Array(topology.vertices * 3);
  const registered = lipMaterialUV();
  // The registered high-resolution specimen contributes fine lip detail
  // to the actor as well as to the inspection model.
  const reference = samples[0].meshLipImage;
  let detail: Uint8ClampedArray | undefined;
  if (reference) {
    probe.width = reference.width;
    probe.height = reference.height;
    read.drawImage(reference, 0, 0);
    detail = read.getImageData(0, 0, probe.width, probe.height).data;
  }
  const bands: DentalPoint[][][] = [];
  const strips = samples.map((sample, index) => {
    const { image: photo, p } = sample;
    probe.width = photo.width;
    probe.height = photo.height;
    read.drawImage(photo, 0, 0);
    const pixels = read.getImageData(0, 0, probe.width, probe.height).data;
    bands.push(dentalBands(sample, pixels, probe.width, probe.height));
    const strip = ctx.createImageData(N, height);
    const pixel = (x: number, y: number, k: number) => pixels[4 * (y * probe.width + x) + k];
    for (let i = 0; i < N; i++) {
      const inside = curve(p, i, 20),
        outside = curve(p, i, 0);
      for (let j = 0; j < height; j++) {
        const f = j / LIP,
          idx = j * N + i;
        const [u, v] = uv(mix(inside, outside, 0.19 + 0.73 * smoothStep(f)), sample);
        const x = clip(u * probe.width - 0.5, 0, probe.width - 1.001),
          y = clip(v * probe.height - 0.5, 0, probe.height - 1.001);
        const l = Math.floor(x),
          t = Math.floor(y),
          dx = x - l,
          dy = y - t;
        for (let k = 0; k < 3; k++) {
          const row = (r: number) => pixel(l, r, k) * (1 - dx) + pixel(l + 1, r, k) * dx;
          let value = row(t) * (1 - dy) + row(t + 1) * dy;
          if (detail && reference) {
            const col = Math.floor(registered[3 * idx] * reference.width);
            const line = Math.floor(registered[3 * idx + 1] * reference.height);
            const texel = detail[4 * (line * reference.width + col) + k];
            value += 0.36 * clip(texel - value, -40, 40);
          }
          strip.data[idx * 4 + k] = value;
        }
        const offset = idx * 4;
        if (j < 5 && strip.data[offset + 1] > 142 && strip.data[offset] - strip.data[offset + 1] < 22) {
          const [mx, my] = uv(mix(inside, outside, 0.57), sample);
          const sx = clip(Math.floor(mx * probe.width), 0, probe.width - 1);
          const sy = clip(Math.floor(my * probe.height), 0, probe.height - 1);
          for (let k = 0; k < 3; k++) strip.data[offset + k] = pixel(sx, sy, k);
        }
        strip.data[offset + 3] = 255;
        if (index === 0) {
          atlasUV[idx * 3] = (i + 0.5) / N;
          atlasUV[idx * 3 + 1] = (j + 0.5) / height;
          atlasUV[idx * 3 + 2] = registered[idx * 3 + 2] * smoothStep(clip((1 - f) * 3, 0, 1));
        }
      }
    }
    const layer = document.createElement('canvas');
    layer.width = N;
    layer.height = height;
    layer.getContext('2d')!.putImageData(strip, 0, 0);
    return layer;
  });
  const dental = [0, 1].map((i) =>
    fitDentalBand(
      bands.map((b) => b[i]),
      i,
    ),
  );
  const features = samples.map((s) => poseFeatures(s.p, span));
  const refine = fitResidual(features);
  let previous: number[] = [],
    previousLayers: HTMLCanvasElement[] | undefined,
    enhanced: HTMLCanvasElement[] | undefined;
  return (lips: Contour, rest: Contour, rounding: number, quality: Quality) => {
    const goal = poseFeatures(lips, width(rest));
    goal[1] -= 0.1 * Math.max(0, rounding);
    const raw = materialWeights(features, goal);
    const fine = quality === 'detail';
    const weights = fine ? refine(raw) : raw;
    const layers = fine ? (enhanced ??= strips.map(detailStrip)) : strips;
    if (layers !== previousLayers || weights.some((w, i) => Math.abs(w - previous[i]) > 0.006)) {
      previousLayers = layers;
      ctx.clearRect(0, 0, N, height);
      let sum = 0;
      weights.forEach((w, i) => {
        if (w < 0.001) return;
        sum += w;
        ctx.globalAlpha = w / sum;
        ctx.drawImage(layers[i], 0, 0);
      });
      ctx.globalAlpha = 1;
      canvas.revision++;
      previous = weights;
    }
    const expected = features.reduce((v, f, i) => v + f[1] * weights[i], 0);
    const stretch = clip(expected - goal[1], -0.18, 0.13) * 0.32;
    return { canvas, atlasUV, stretch, weights, dental };
  };
}
export function portraitMaterial(
  samples: MaterialSample[],
  lips: number[][],
  rest: number[][],
  rounding = 0,
  quality: Quality = 'balanced',
) {
  if (!materials.has(samples)) materials.set(samples, buildMaterial(samples));
  return materials.get(samples)!(lips, rest, rounding, quality);
}
const skinSurface = triangles.slice(LIP * N * 6);
// Circumoral bands, plus oblique paths from the commissures into the cheeks
// and from the lower lip into the chin. All indices share the driven skin.
const lipWireColor = [0.08, 0.81, 0.56];
const faceWireColor = [0.91, 0.68, 0.4];
const muscleLines: number[] = [],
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
function lipAxes(points: number[][]) {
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
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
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
function uv(p: number[], s: PoseView) {
  const q = rotate(p, s.r);
  return [s.origin[0] + s.scale * q[0], s.origin[1] + ((s.scale * s.width) / s.height) * q[1]];
}
// Read only a mouth-sized patch and estimate light and visibility for each dental arch.
// The actor's rigid crowns supply all visible tooth geometry and colour.
let exposureProbe: CanvasRenderingContext2D | undefined;
const referenceExposure = new WeakMap<Frame, number[]>();
export function enamelExposure(video: HTMLVideoElement, frame: Frame) {
  if (!frame?.p || video.readyState < 2) return null;
  if (referenceExposure.has(frame)) return referenceExposure.get(frame)!;
  const w = video.videoWidth,
    h = video.videoHeight;
  const pose = { ...frame, width: w, height: h };
  const pixels = frame.p.map((p) => {
    const q = uv(p, pose);
    return [w * q[0], h * q[1]];
  });
  const span = len(diff(pixels[10], pixels[0]));
  if (span < 14 || len(diff(pixels[35], pixels[25])) < 2.5) return null;
  const skin = pixels.slice(3, 8).map(([x, y]) => [x, y - Math.max(2, 0.065 * span)]);
  const sampleAt = (t: number) => Array.from({ length: 5 }, (_, j) => mix(pixels[23 + j], pixels[37 - j], t));
  const points = [
    ...skin,
    ...sampleAt(0.18),
    ...sampleAt(0.8),
    ...sampleAt(0.09),
    ...sampleAt(0.28),
    ...sampleAt(0.69),
    ...sampleAt(0.89),
  ];
  const x = Math.floor(Math.min(...points.map((p) => p[0]))) - 1,
    y = Math.floor(Math.min(...points.map((p) => p[1]))) - 1;
  const dw = Math.ceil(Math.max(...points.map((p) => p[0]))) - x + 2,
    dh = Math.ceil(Math.max(...points.map((p) => p[1]))) - y + 2;
  if (x < 0 || y < 0 || x + dw > w || y + dh > h) return null;
  exposureProbe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  exposureProbe.canvas.width = dw;
  exposureProbe.canvas.height = dh;
  exposureProbe.drawImage(video, x, y, dw, dh, 0, 0, dw, dh);
  const rgba = exposureProbe.getImageData(0, 0, dw, dh).data;
  const luma = points.map(([cx, cy]) => {
    const k = 4 * ((Math.round(cy) - y) * dw + Math.round(cx) - x);
    return 0.22 * rgba[k] + 0.7 * rgba[k + 1] + 0.08 * rgba[k + 2];
  });
  const median = (i: number) => luma.slice(i, i + 5).sort((a, b) => a - b)[2];
  const surround = median(0);
  if (surround < 20) return null;
  const gain = (i: number) => 0.6 + 0.48 * smoothStep(clip((median(i) / surround - 0.32) / 0.55, 0, 1));
  // A narrow upper incisor band can sit above the old single sample.
  // Require a broad highlight across the arch, not a bright lone pixel.
  const band = Math.max(gain(5), gain(15), gain(20));
  // Identify pale enamel across multiple columns, rejecting red lip and tongue.
  const evidence = (i: number) => {
    const votes = points.slice(i, i + 5).map(([cx, cy], j) => {
      const k = 4 * ((Math.round(cy) - y) * dw + Math.round(cx) - x);
      const red = (rgba[k] - rgba[k + 1]) / Math.max(32, rgba[k]);
      return (
        smoothStep(clip((0.49 - red) / 0.28, 0, 1)) *
        smoothStep(clip((luma[i + j] / surround - 0.34) / 0.39, 0, 1))
      );
    });
    return votes.sort((a, b) => a - b)[2];
  };
  const gate = smoothStep(clip((len(diff(pixels[35], pixels[25])) - 2.5) / 3, 0, 1));
  const top = gate * Math.max(evidence(5), evidence(15), evidence(20));
  const bottom = gate * Math.max(evidence(10), evidence(25), evidence(30));
  const result = [gain(5) * 0.35 + band * 0.65, gain(10) + 0.46 * bottom, top, bottom];
  referenceExposure.set(frame, result);
  return result;
}
// Estimate the native edge spread of the upper lip. The median of five
// transects rejects a specular highlight or a single compression block.
let lipProbe: CanvasRenderingContext2D | undefined;
interface OpticalProfile {
  time: number;
  width: number;
  height: number;
  sigma: number;
  light: number;
  lateral: number;
  warmth: number;
  revision?: number;
}
const opticalWidths = new WeakMap<TextureImage, OpticalProfile>();
function portraitOptics(s: Portrait) {
  const last = opticalWidths.get(s.image);
  const revision =
    s.image.revision ?? (s.image instanceof HTMLVideoElement ? s.image.currentTime : undefined);
  const now = performance.now();
  const previous = last?.width === s.width && last.height === s.height ? last : undefined;
  if (previous && (previous.revision === revision || now - previous.time < 750)) return previous;
  const pixel = (p: number[]) => {
    const [u, v] = uv(p, s);
    return [u * s.width, v * s.height];
  };
  const centers = s.p.slice(3, 8).map(pixel);
  const span = len(diff(pixel(s.p[0]), pixel(s.p[10])));
  const radius = clip(Math.round(span * 0.09), 3, 12);
  const x = Math.floor(Math.min(...centers.map((p) => p[0]))) - 1,
    y = Math.floor(Math.min(...centers.map((p) => p[1]))) - radius;
  const w = Math.ceil(Math.max(...centers.map((p) => p[0]))) - x + 2,
    h = Math.ceil(Math.max(...centers.map((p) => p[1]))) - y + radius + 2;
  lipProbe ??= document.createElement('canvas').getContext('2d', { willReadFrequently: true })!;
  lipProbe.canvas.width = w;
  lipProbe.canvas.height = h;
  lipProbe.drawImage(s.image, -x, -y);
  const rgba = lipProbe.getImageData(0, 0, w, h).data,
    estimates = [];
  for (const [cx, cy] of centers) {
    const gradients = [];
    let k = 4 * ((Math.round(cy) - y - radius) * w + Math.round(cx) - x);
    for (let i = 0; i < 2 * radius; i++, k += 4 * w) {
      gradients.push(Math.max(0, rgba[k + 1] - rgba[k + 4 * w + 1]));
    }
    const peak = Math.max(...gradients),
      j = gradients.indexOf(peak);
    if (peak >= 3) {
      let area = peak;
      for (const dir of [-1, 1])
        for (let n = j + dir; gradients[n] > peak * 0.12; n += dir) area += gradients[n];
      estimates.push(clip(area / (2.5066 * peak), 0.4, 2.8));
    }
  }
  estimates.sort((a, b) => a - b);
  // Linear sampling and the multisampled rim already soften by a fraction
  // of a source pixel. Apply only the remaining blur to synthetic detail.
  const measured = estimates[Math.floor(estimates.length / 2)] ?? 0.8;
  let sigma = clip(
    Math.sqrt(Math.max(0, measured * measured - 0.45 * 0.45)),
    0.3,
    clip(span * 0.018, 0.5, 2.4),
  );
  // Follow the curve above the vermilion even under head roll. A short
  // transect per side reuses the edge probe and ignores transparent pixels.
  let brightness = 0,
    redBlue = 0,
    count = 0;
  const totals = [0, 0],
    hits = [0, 0];
  const stride = Math.max(1, Math.round(span * 0.022));
  for (const [j, [cx, cy]] of centers.entries()) {
    const side = j < 2 ? 0 : 1;
    const ix = Math.round(cx) - x,
      iy = Math.round(cy) - y - radius;
    for (let row = iy; row < iy + Math.max(1, Math.floor(radius * 0.55)); row++) {
      for (let col = Math.max(0, ix - stride); col <= Math.min(w - 1, ix + stride); col++) {
        const k = (row * w + col) * 4;
        if (rgba[k + 3] < 200) continue;
        const level = 0.3 * rgba[k] + 0.6 * rgba[k + 1] + 0.1 * rgba[k + 2];
        brightness += level;
        redBlue += rgba[k] - rgba[k + 2];
        count++;
        if (j !== 2) {
          totals[side] += level;
          hits[side]++;
        }
      }
    }
  }
  const sample = (value: number, old?: number) => (old === undefined ? value : old + 0.28 * (value - old));
  const light = sample(count ? clip((brightness / count - 155) / 360 + 1, 0.8, 1.16) : 1, previous?.light);
  const warmth = sample(count ? clip((redBlue / count - 36) / 850, -0.035, 0.047) : 0, previous?.warmth);
  const lateral = sample(
    hits[0] && hits[1] ? clip((totals[1] / hits[1] - totals[0] / hits[0]) / 375, -0.09, 0.09) : 0,
    previous?.lateral,
  );
  sigma = sample(sigma, previous?.sigma);
  const profile = { time: now, width: s.width, height: s.height, sigma, light, lateral, warmth, revision };
  opticalWidths.set(s.image, profile);
  return profile;
}
function webgl(canvas: HTMLCanvasElement, frontFill = false) {
  const context = canvas.getContext('webgl', {
    alpha: !frontFill,
    premultipliedAlpha: false,
    antialias: true,
    stencil: true,
    depth: true,
    preserveDrawingBuffer: true,
  });
  if (!context) throw Error('当前浏览器不支持 WebGL。');
  const gl = context;
  const program = gl.createProgram();
  for (const [type, src] of [
    [
      gl.VERTEX_SHADER,
      `
    attribute vec3 pos,lipMap; attribute vec2 uvA,uvB; varying vec2 a,b; varying float depth,feather,lipWeight; uniform mediump float perimeter;uniform float lineOpacity;uniform mediump float pointSize;varying float tone;
    varying float liningMix;
    void main(){
      gl_Position=vec4(pos,1.);
      gl_PointSize=pointSize;
      tone=uvB.y;
      a=uvA;
      b=lipMap.x>0.?lipMap.xy:uvB;
      lipWeight=lipMap.z;
      depth=pos.z;
      feather=lineOpacity*(perimeter>.5?uvB.x:1.);
      liningMix=perimeter>.5?0.:1.-uvB.x;
    }`,
    ],
    [
      gl.FRAGMENT_SHADER,
      `precision mediump float;
    varying vec2 a,b; varying float depth,feather,lipWeight; uniform vec3 color;
    varying float tone;uniform float sculpt;uniform mediump float pointSize;uniform float textured,blend,fineLip;uniform sampler2D texA,texB;
    uniform mediump float perimeter;uniform vec2 opticalStep;
    varying float liningMix;
    void main(){
    if(opticalStep.x>0.){
      vec4 sum=vec4(0.);
      for(int y=-2;y<=2;y++)for(int x=-2;x<=2;x++){
        float weight=(x==0?6.:x==-1||x==1?4.:1.)*(y==0?6.:y==-1||y==1?4.:1.)/256.;
        vec4 pixel=texture2D(texA,a+vec2(float(x),float(y))*opticalStep);
        sum+=weight*pixel.a*vec4(pixel.rgb*pixel.rgb,1.);
      }
      gl_FragColor=vec4(sqrt(sum.rgb/max(.001,sum.a)),1.-smoothstep(.65,1.,length(2.*a-1.)));return;
    }
    vec4 texel=textured>.5?texture2D(texA,a):vec4(1.);
    vec3 c=textured>.5?texel.rgb:color*(.95-.36*depth);
    if(blend>0.)c=mix(c,texture2D(texB,b).rgb,blend);
    if(lipWeight>.0){
      vec3 pigment=texture2D(texB,b).rgb;
      // Keep the live frame's illumination and attenuate outlier highlights.
      if(perimeter>.5){
        vec3 delta=clamp(pigment-c,vec3(-.15),vec3(.15));
        if(fineLip>.5){
          // Keep the actor's colour along the outer border and shade the wet rim.
          float coverage=smoothstep(.04,.96,lipWeight);
          float rim=1.-smoothstep(.02,.26,b.y);
          float crest=smoothstep(.04,.21,b.y)*(1.-smoothstep(.22,.42,b.y));
          c+=delta*coverage*.61;
          c*=1.-vec3(.13,.17,.18)*rim*coverage;
          // Only return a little wet sheen where the source has a highlight.
          c+=vec3(.020,.015,.013)*crest*coverage*smoothstep(.24,.52,c.g);
        }else{
          float toneShift=dot(delta,vec3(.30,.59,.11));
          c+=(delta-.24*toneShift)*lipWeight*.52;
          c*=1.-.067*(1.-smoothstep(.015,.20,b.y))*lipWeight;
        }
      }else c=mix(c,pigment,lipWeight*.86);
    }
    if(pointSize>1.&&distance(gl_PointCoord,vec2(.5))>.5)discard;
    c*=mix(1.,tone,sculpt*(1.-.78*lipWeight*(1.-perimeter)));
    if(textured>.5 && sculpt>.5 && liningMix>0.)
      c=mix(c,vec3(.33,.137,.145)*(.95-.36*depth)*.81,liningMix);
    gl_FragColor=vec4(c,feather*texel.a);}`,
    ],
  ] as const) {
    const sh = gl.createShader(type);
    if (!sh) throw Error('WebGL shader allocation failed');
    gl.shaderSource(sh, src);
    gl.compileShader(sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS))
      throw Error(gl.getShaderInfoLog(sh) ?? 'Shader compile failed');
    gl.attachShader(program, sh);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS))
    throw Error(gl.getProgramInfoLog(program) ?? 'Program link failed');
  gl.useProgram(program);
  const data = gl.createBuffer();
  const lipAttribute = gl.getAttribLocation(program, 'lipMap');
  let lipBuffer: WebGLBuffer | undefined, activeMap: Float32Array | undefined;
  const meshMap = lipMaterialUV();
  const input = (
    [
      ['pos', 3, 0],
      ['uvA', 2, 12],
      ['uvB', 2, 20],
    ] as const
  ).map(([name, n, offset]) => [gl.getAttribLocation(program, name), n, offset]);
  function bind() {
    gl.useProgram(program);
    gl.bindBuffer(gl.ARRAY_BUFFER, data);
    for (const [loc, n, offset] of input) {
      gl.enableVertexAttribArray(loc);
      gl.vertexAttribPointer(loc, n, gl.FLOAT, false, 28, offset);
    }
  }
  const oral = oralRenderer(gl, frontFill);
  let uploadedVideo: TextureImage | null = null;
  const un = (name: string) => gl.getUniformLocation(program, name);
  const uniforms = Object.fromEntries(
    [
      'texA',
      'texB',
      'fineLip',
      'textured',
      'blend',
      'color',
      'perimeter',
      'lineOpacity',
      'sculpt',
      'pointSize',
    ].map((k) => [k, un(k)]),
  );
  gl.uniform1i(uniforms.texA, 0);
  gl.uniform1i(uniforms.texB, 1);
  const indices = new Map<number[] | Uint16Array, WebGLBuffer>(),
    textures = new WeakMap<
      TextureImage,
      { tex: WebGLTexture; width: number; height: number; revision?: number }
    >();
  let opticalTexture: WebGLTexture | undefined,
    opticalWidth = 0,
    opticalHeight = 0;
  const opticalRect = new Float32Array(4 * 7);
  const opticalStep = un('opticalStep');
  const blank = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, blank);
  gl.texImage2D(
    gl.TEXTURE_2D,
    0,
    gl.RGBA,
    1,
    1,
    0,
    gl.RGBA,
    gl.UNSIGNED_BYTE,
    new Uint8Array([255, 255, 255, 255]),
  );
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  function texture(image: Texture | null, unit: number) {
    gl.activeTexture(gl.TEXTURE0 + unit);
    if (image instanceof WebGLTexture) {
      gl.bindTexture(gl.TEXTURE_2D, image);
      return;
    }
    if (!image) {
      gl.bindTexture(gl.TEXTURE_2D, blank);
      return;
    }
    const width = image instanceof HTMLVideoElement ? image.videoWidth : image.width,
      height = image instanceof HTMLVideoElement ? image.videoHeight : image.height;
    const previous = textures.get(image);
    if (!previous || previous.width !== width || previous.height !== height) {
      if (previous) gl.deleteTexture(previous.tex);
      const tex = gl.createTexture();
      textures.set(image, { tex, width, height, revision: image.revision });
      gl.bindTexture(gl.TEXTURE_2D, tex);
      for (const [p, v] of [
        [gl.TEXTURE_MIN_FILTER, gl.LINEAR],
        [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
        [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE],
        [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE],
      ])
        gl.texParameteri(gl.TEXTURE_2D, p, v);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
    } else {
      gl.bindTexture(gl.TEXTURE_2D, previous.tex);
      if (
        image !== uploadedVideo &&
        (image instanceof HTMLCanvasElement ||
          (image instanceof HTMLVideoElement && image.readyState >= 2)) &&
        (image.revision === undefined || previous.revision !== image.revision)
      ) {
        gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, image);
        previous.revision = image.revision;
      }
    }
    if (image instanceof HTMLVideoElement || image instanceof HTMLCanvasElement) uploadedVideo = image;
  }
  return {
    oral,
    lost: () => gl.isContextLost(),
    release() {
      if (!gl.isContextLost()) gl.getExtension('WEBGL_lose_context')?.loseContext();
    },
    colorWrite(on: boolean) {
      gl.colorMask(on, on, on, on);
    },
    depthWrite(on: boolean) {
      gl.depthMask(on);
    },
    clearDepth() {
      gl.clear(gl.DEPTH_BUFFER_BIT);
    },
    offset(on: boolean) {
      if (on) {
        gl.enable(gl.POLYGON_OFFSET_FILL);
        gl.polygonOffset(1, 1);
      } else gl.disable(gl.POLYGON_OFFSET_FILL);
    },
    depth(on: boolean) {
      if (on) {
        gl.enable(gl.DEPTH_TEST);
        gl.depthFunc(gl.LEQUAL);
      } else gl.disable(gl.DEPTH_TEST);
    },
    mask(mode: number) {
      // Only the camera-facing lip can exclude samples from the oral pass.
      if (mode === 3) gl.enable(gl.CULL_FACE);
      else gl.disable(gl.CULL_FACE);
      if (mode === 0) {
        gl.disable(gl.STENCIL_TEST);
        return;
      }
      gl.enable(gl.STENCIL_TEST);
      gl.stencilFunc(mode === 1 ? gl.ALWAYS : gl.EQUAL, 1, 255);
      gl.stencilOp(gl.KEEP, gl.KEEP, mode === 1 ? gl.REPLACE : mode === 3 ? gl.ZERO : gl.KEEP);
    },
    clear(color: [number, number, number], source: Portrait | null = null) {
      uploadedVideo = null;
      bind();
      const size = source?.width && source?.height ? source : canvas.getBoundingClientRect(),
        d = Math.min(devicePixelRatio, 2);
      const w = source?.width || Math.max(1, Math.round(size.width * d)),
        h = source?.height || Math.max(1, Math.round(size.height * d));
      if (canvas.width !== w || canvas.height !== h) {
        canvas.width = w;
        canvas.height = h;
      }
      gl.viewport(0, 0, w, h);
      gl.clearColor(...color, 1);
      gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT | gl.STENCIL_BUFFER_BIT);
    },
    vertices(array: Float32Array<ArrayBuffer> | number[]) {
      bind();
      gl.bufferData(
        gl.ARRAY_BUFFER,
        array instanceof Float32Array ? array : new Float32Array(array),
        gl.DYNAMIC_DRAW,
      );
    },
    matchAperture(surface: Float32Array, sigma: number) {
      let left = Infinity,
        bottom = Infinity,
        right = -Infinity,
        top = -Infinity;
      for (let i = 0; i < N; i += 4) {
        const k = i * 7,
          px = (surface[k] + 1) * canvas.width * 0.5,
          py = (surface[k + 1] + 1) * canvas.height * 0.5;
        left = Math.min(left, px);
        right = Math.max(right, px);
        bottom = Math.min(bottom, py);
        top = Math.max(top, py);
      }
      const pad = 3 * Math.ceil(sigma);
      const x = Math.max(0, Math.floor(left) - pad),
        y = Math.max(0, Math.floor(bottom) - pad);
      const w = Math.min(canvas.width, Math.ceil(right) + pad) - x,
        h = Math.min(canvas.height, Math.ceil(top) + pad) - y;
      if (w < 2 || h < 2) return;
      gl.activeTexture(gl.TEXTURE0);
      if (!opticalTexture) {
        opticalTexture = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, opticalTexture);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      } else gl.bindTexture(gl.TEXTURE_2D, opticalTexture);
      // Keep the framebuffer format. A repeated crop size can reuse its storage.
      if (w === opticalWidth && h === opticalHeight) {
        gl.copyTexSubImage2D(gl.TEXTURE_2D, 0, 0, 0, x, y, w, h);
      } else {
        gl.copyTexImage2D(gl.TEXTURE_2D, 0, gl.RGBA, x, y, w, h, 0);
        opticalWidth = w;
        opticalHeight = h;
      }
      for (let i = 0; i < 4; i++) {
        const k = i * 7,
          u = i & 1,
          v = i >> 1;
        opticalRect[k] = (2 * (x + w * u)) / canvas.width - 1;
        opticalRect[k + 1] = (2 * (y + h * v)) / canvas.height - 1;
        opticalRect[k + 3] = u;
        opticalRect[k + 4] = v;
      }
      this.vertices(opticalRect);
      gl.uniform2f(opticalStep, sigma / w, sigma / h);
      gl.enable(gl.BLEND);
      // Convolve radiance only. Preserve the portrait's original coverage.
      gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ZERO, gl.ONE);
      this.draw(quad, [1, 1, 1], opticalTexture);
      gl.disable(gl.BLEND);
      gl.uniform2f(opticalStep, 0, 0);
    },
    draw(
      ids: number[] | Uint16Array,
      color: number[],
      imA: Texture | null = null,
      imB = imA,
      blend = 0,
      wire = false,
      feather = false,
      sculpt = false,
      pointSize = 1,
      lipImage: TextureImage | null = null,
      map = meshMap,
      fineLip = false,
    ) {
      if (!indices.has(ids)) {
        const buf = gl.createBuffer();
        indices.set(ids, buf);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, buf);
        gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, new Uint16Array(ids), gl.STATIC_DRAW);
      }
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indices.get(ids)!);
      texture(imA, 0);
      texture(lipImage || imB, 1);
      if (lipImage) {
        if (!lipBuffer) {
          lipBuffer = gl.createBuffer();
          gl.bindBuffer(gl.ARRAY_BUFFER, lipBuffer);
        } else gl.bindBuffer(gl.ARRAY_BUFFER, lipBuffer);
        if (activeMap !== map) {
          gl.bufferData(gl.ARRAY_BUFFER, map, gl.STATIC_DRAW);
          activeMap = map;
        }
        gl.enableVertexAttribArray(lipAttribute);
        gl.vertexAttribPointer(lipAttribute, 3, gl.FLOAT, false, 0, 0);
      } else {
        gl.disableVertexAttribArray(lipAttribute);
        gl.vertexAttrib3f(lipAttribute, 0, 0, 0);
      }
      gl.uniform1f(uniforms.lineOpacity, wire ? 0.7 : 1);
      gl.uniform1f(uniforms.perimeter, feather ? 1 : 0);
      if (feather || wire) {
        gl.enable(gl.BLEND);
        gl.blendFuncSeparate(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
      }
      gl.uniform1f(uniforms.fineLip, Number(fineLip));
      gl.uniform3fv(uniforms.color, color);
      gl.uniform1f(uniforms.textured, imA ? 1 : 0);
      gl.uniform1f(uniforms.blend, blend);
      gl.uniform1f(uniforms.sculpt, Number(sculpt));
      gl.uniform1f(uniforms.pointSize, pointSize);
      gl.drawElements(
        pointSize > 1 ? gl.POINTS : wire ? gl.LINES : gl.TRIANGLES,
        ids.length,
        gl.UNSIGNED_SHORT,
        0,
      );
      if (feather || wire) gl.disable(gl.BLEND);
    },
  };
}
const quad = [0, 1, 2, 2, 1, 3];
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
const specimenBands: Contour = [[], [], []];
const sectionRings = 4;
for (let j = 0; j < sectionRings - 1; j++) connectRings(specimenBands[j < 1 ? 0 : 1], j, j + 1);
for (let i = 0; i < N; i++) specimenBands[2].push(3 * N + i, 3 * N + ((i + 1) % N), 4 * N);
const liningBands: number[] = [],
  liningSteps = 12;
for (let j = 0; j < liningSteps; j++) connectRings(liningBands, j, j + 1);
const liningArc = Array.from({ length: N }, (_, i) => [
  -Math.cos((i * 2 * Math.PI) / N),
  -Math.sin((i * 2 * Math.PI) / N),
]);
const liningRings = Array.from({ length: liningSteps + 1 }, (_, j) => {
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
function specimenRim(points: number[][], size: number) {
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
    height = specimen ? 0.46 : vertical > 0 ? 0.67 : 0.28;
  return [
    size * horizontal * side,
    size * height * vertical,
    size * (0.09 * side * side + 0.045 * Math.abs(vertical)),
  ];
}
function rimSide(side: number, vertical: number) {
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
function orbitRadius(rest: number[][], local: Projection, cutaway: boolean, oralOrigin: number[]) {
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

// The actor uses the front rings only. Project directly to a two-float UV
// buffer so changing video frames never allocate or upload the hidden shell.
function fillActorUV(out: Float32Array, sample: Portrait) {
  const size = width(sample.p),
    project = (p: number[]) => uv(p, sample);
  const o = project([0, 0, 0]),
    axes = projectionAxes(project, o);
  for (let i = 0; i < N; i++) {
    const inner = curve(sample.p, i, 20),
      outer = curve(sample.p, i, 0);
    const { side, vertical } = columns[i],
      margin = skinMargin(side, vertical, size, false);
    const fullness = lipFullness(lipThickness(inner, outer, size), size, columns[i]);
    for (let j = 0; j <= LAYERS; j++) {
      const { skin, t, section } = ringProfile[j];
      // No lip motion, jaw collision or nasal relief in the source UV pass.
      // Match the Float32 rounding of the full vertex projection at each axis.
      const sx = skin
        ? outer[0] + (outer[0] + margin[0] - outer[0]) * t
        : inner[0] + (outer[0] - inner[0]) * t;
      const sy = skin
        ? outer[1] + (outer[1] + margin[1] - outer[1]) * t
        : inner[1] + (outer[1] - inner[1]) * t;
      const sz = skin
        ? outer[2] + (outer[2] + margin[2] - outer[2]) * t
        : inner[2] + (outer[2] - inner[2]) * t - section * fullness;
      const offset = (j * N + i) * 2;
      for (let d = 0; d < 2; d++) {
        const x = Math.fround(Math.fround(o[d]) + sx * axes[0][d]);
        out[offset + d] = Math.fround(x + sy * axes[1][d]) + sz * axes[2][d];
      }
    }
  }
}
// Sample the cubic contours once per angular column. Project directly into the reusable GPU upload.
// Front and rear surfaces share their boundary vertices. The outer skin patch
// follows cheek pull, perioral compression and jaw descent, with a fixed border.
function fillSurface(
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
  const axes = projectionAxes(project, o);
  const jaw = diff(points[35], rest[35]),
    upper = diff(points[5], rest[5]);
  const portrait = ringCount === LAYERS + 1;
  const corners = [diff(points[0], rest[0]), diff(points[10], rest[10])];
  const purse = clip(1 - width(points) / size, -0.3, 0.32);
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
      } = ringProfile[j];
      // The portrait samples the actor's own skin. Keep it opaque through
      // the active region and pin the nose base sooner than the lower jaw.
      const mobility = portrait ? portraitSpread * (1 - 0.68 * Math.max(0, -vertical)) : spread;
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
      out[offset] = o[0];
      out[offset + 1] = o[1];
      out[offset + 2] = o[2];
      let lipX = 0,
        lipY = 0;
      for (let k = 0; k < 3; k++) {
        const border = rim && k < 2 ? outer[k] : base[k];
        let v = skin
          ? outer[k] + (border + margin[k] - outer[k]) * t + muscle[k] * mobility
          : inner[k] + (outer[k] - inner[k]) * t;
        if (!skin && ringCount === totalRings && !textureUV) {
          // Carry the crest into the opening on both surfaces. The larger
          // inner radius spreads the bend across the visible wet lip.
          if (k === 1) v -= vertical * rimRadius * 0.32 * (1 - t) ** 2;
          if (k === 0 && back) v -= side * rimRadius * section;
        }
        if (!skin && lipRoll) {
          // The in-plane roll must taper in the same coordinate as the
          // contour interpolation, or the last lip rings overshoot the rim.
          if (k === 1 && !back)
            v +=
              vertical *
              Math.min(size * 0.02, 0.16 * Math.abs(outer[1] - inner[1])) *
              lipRoll *
              (4 * t * (1 - t)) *
              lobe *
              (0.5 + rounding) *
              pad;
          if (k === 2) v -= size * 0.038 * lipRoll * rounding * lobe * lobe * (1 - t);
        }
        if (k === 2 && !skin) {
          v += section * (back ? rearDepth : -fullness);
          if (back && ringT < returnEnd) {
            // Ease into the inner wall with a quarter-ellipse. Match the
            // original depth at the shared vestibule ring.
            v += (arc - section) * rearDepth * lobe;
          }
          // Round the visible shoulder of the lip before it turns inward.
          if (ringCount === totalRings && !back && !textureUV)
            v -= (size * (lower ? 0.023 : 0.014) * lobe + rimRadius * 0.65) * section * (1 - t) ** 2;
        }
        if (dental && !skin) {
          if (k === 0) lipX = (v - dental.origin[0]) / size;
          if (k === 1) lipY = (v - dental.origin[1]) / size;
          if (k === 2)
            v = Math.min(v, dental.origin[2] + size * crownLimit(lipX, lipY, dental.sin, dental.cos));
        }
        if (k === 2 && nasalWeight) v += (c[2] + size * nasalZ - v) * nasalWeight;
        if (textureUV && rim && !skin && k < 2) {
          // Continue the same strip of vermilion over the crest into the mouth.
          v = inner[k] + (outer[k] - inner[k]) * strip;
        }
        if (textureUV && k === 1) v += size * crop;
        const axis = axes[k];
        out[offset] += v * axis[0];
        out[offset + 1] += v * axis[1];
        out[offset + 2] += v * axis[2];
      }
      if (material) {
        out[offset + 3] = material[(j * N + i) * 2];
        out[offset + 4] = material[(j * N + i) * 2 + 1];
        out[offset + 5] = portrait ? portraitOpacity : envelope;
        // Both surfaces meet at the same value and tangent at the wet line.
        if (back) {
          out[offset + 5] = 1 - fade;
          const seamLight = lipRoll ? 1 - (lower ? 0.39 : 0.3) * lipRoll * lobe : 0.85;
          out[offset + 6] = seamLight * (1 - 0.32 * fade);
        } else if (lipRoll && !skin) {
          // Light rolls over the lower lip and falls away into the wet line.
          // Both the light and the displacement fade out at the commissures.
          const specimen = ringCount === totalRings;
          const shadow = specimen ? (lower ? 0.39 : 0.3) : lower ? 0.21 : 0.28;
          const rollLight =
            (lower ? 0.14 : 0.055) * section * pad * (1 + 0.55 * rounding) -
            shadow * (1 - smoothStep(clip(ringT / (specimen ? 0.55 : 0.52), 0, 1)));
          out[offset + 6] = 1 + rollLight * lipRoll * lobe;
        } else out[offset + 6] = skin ? 1 : rimLight - 0.035 * section;
      }
    }
  }
}
export function stage(
  meshCanvas: HTMLCanvasElement | null,
  actorCanvas: HTMLCanvasElement,
  invalidate?: () => void,
) {
  let mesh = meshCanvas && webgl(meshCanvas, true);
  let actor: Renderer | null = webgl(actorCanvas);
  const events = new AbortController();
  const { signal } = events;
  // Restored contexts keep their canvas, but none of their old shaders,
  // textures or buffers. Rebuild just that view, preserving orbit and pose.
  function observe(canvas: HTMLCanvasElement, model: boolean) {
    canvas.addEventListener(
      'webglcontextlost',
      (event) => {
        event.preventDefault();
        if (model) mesh = null;
        else actor = null;
      },
      { signal },
    );
    canvas.addEventListener(
      'webglcontextrestored',
      () => {
        if (model) mesh = webgl(canvas, true);
        else actor = webgl(canvas);
        invalidate?.();
      },
      { signal },
    );
  }
  observe(actorCanvas, false);
  if (meshCanvas) observe(meshCanvas, true);
  let yaw = 0,
    pitch = 0,
    zoom = 1,
    drag: number[] | null = null;
  // Playback retains every contour in the track. Keep a single projected
  // UV grid for the current actor, independent of video length.
  const actorUV = new Float32Array((LAYERS + 1) * N * 2);
  let currentProjection: Portrait | undefined;
  const specimenUV = new WeakMap<Contour, Float32Array>();
  const specimens = new WeakMap<Contour, { anchor: number[]; rim: Rim; rear: number; radius: number[] }>();
  const surface = new Float32Array(topology.vertices * 7),
    frontSurface = surface.subarray(0, (LAYERS + 1) * N * 7),
    view = new Float32Array(surface.length);
  const cover = new Float32Array((sectionRings * N + 1) * 7);
  const lining = new Float32Array((liningSteps + 1) * N * 7);
  function drawLining(
    renderer: Renderer,
    boundary: Float32Array,
    lips: number[][],
    origin: number[],
    span: number,
    project: Projection,
    gap: number,
  ) {
    // The vestibule extends inward from the actual wet line. Its side walls
    // narrow behind the commissures before joining the buccal mucosa.
    const center = project([0, 0, 0]);
    const axes = [
      [1, 0, 0],
      [0, 1, 0],
      [0, 0, 1],
    ].map((p) => diff(project(p), center));
    const attachment = renderer === mesh ? throatRing * N : 0;
    for (let i = 0; i < N; i++) {
      const [x, y] = liningArc[i],
        edge = diff(curve(lips, i, 20), origin).map((v) => v / span);
      for (let j = 0; j <= liningSteps; j++) {
        const { t, z, flare, radius, cheekWidth, tone } = liningRings[j];
        const lx = edge[0] + (cheekWidth * x * radius - edge[0]) * flare;
        const ly = edge[1] + (0.045 + (y < 0 ? 0.31 : 0.3 + gap * (1 - t)) * y * radius - edge[1]) * flare;
        const lz = edge[2] + z;
        const k = (j * N + i) * 7;
        // Attach the vestibule partway around the rounded inner lip.
        for (let d = 0; d < 3; d++) {
          const attach = j === 0 && (attachment || d < 2);
          lining[k + d] = attach
            ? boundary[(attachment + i) * 7 + d]
            : center[d] + axes[0][d] * lx + axes[1][d] * ly + axes[2][d] * lz;
        }
        lining[k + 6] = tone;
      }
      // The first nominal depth can lie in front of a pursed lip. Ease
      // from the shared ring into the cheek instead of folding back on it.
      if (attachment) {
        const start = i * 7,
          stride = N * 7;
        for (let d = 0; d < 3; d++) {
          const a = lining[start + d],
            b = lining[start + 2 * stride + d];
          const tangent = a - boundary[(attachment + N + i) * 7 + d];
          lining[start + stride + d] = 0.6 * a + 0.4 * b + 1.5 * tangent;
        }
      }
    }
    renderer.depth(true);
    renderer.vertices(lining);
    renderer.draw(liningBands, [0.33, 0.137, 0.145], null, null, 0, false, false, true);
  }
  function actorCoordinates(sample: Portrait) {
    if (
      !currentProjection ||
      sample.p !== currentProjection.p ||
      sample.r !== currentProjection.r ||
      sample.origin !== currentProjection.origin ||
      sample.scale !== currentProjection.scale ||
      sample.width !== currentProjection.width ||
      sample.height !== currentProjection.height
    ) {
      fillActorUV(actorUV, sample);
      currentProjection = sample;
    }
    return actorUV;
  }
  function specimenCoordinates(sample: Portrait) {
    const cached = specimenUV.get(sample.p);
    if (cached) return cached;
    const rim = specimenRim(sample.p, width(sample.p));
    fillSurface(
      surface,
      sample.p,
      sample.p,
      (p) => [...uv(p, sample), 0],
      null,
      null,
      null,
      sample.nasalSurface,
      rim,
      true,
    );
    const mat = new Float32Array(topology.vertices * 2);
    for (let j = 0; j < mat.length / 2; j++) {
      mat[j * 2] = surface[j * 7];
      mat[j * 2 + 1] = surface[j * 7 + 1];
    }
    specimenUV.set(sample.p, mat);
    return mat;
  }
  const pos = (uv: number[]) => [uv[0] * 2 - 1, 1 - uv[1] * 2, 0];
  const background = new Float32Array(
    [
      [0, 0],
      [1, 0],
      [0, 1],
      [1, 1],
    ].flatMap((u) => [...pos(u), ...u, ...u]),
  );
  // A stationary perspective floor, independent of the rig's head pose.
  const floorLines = Uint16Array.from({ length: (49 + 18) * 2 }, (_, i) => i);
  const floorVertices = new Float32Array(floorLines.length * 7);
  let floorAspect = 0;
  function drawFloor() {
    if (!mesh || !meshCanvas) return;
    const aspect = meshCanvas.width / meshCanvas.height;
    if (aspect !== floorAspect) {
      floorAspect = aspect;
      let offset = 0;
      const point = (x: number, z: number) => {
        const d = 1 / (1 + 0.17 * z);
        floorVertices.set(
          [
            (x * d) / Math.max(1, aspect),
            -0.18 - 0.83 * d,
            0,
            0,
            0,
            0.42 * smoothStep(clip((d - 0.25) / 0.75, 0, 1)),
            1,
          ],
          offset,
        );
        offset += 7;
      };
      for (let i = -24; i <= 24; i++) {
        point(i * 0.25, 0);
        point(i * 0.25, 18);
      }
      for (let z = 1; z <= 18; z++) {
        point(-6, z);
        point(6, z);
      }
    }
    mesh.depthWrite(false);
    mesh.vertices(floorVertices);
    mesh.draw(floorLines, [0.34, 0.43, 0.43], null, null, 0, true, true);
    mesh.depthWrite(true);
  }
  // Composition accepts only an actor and the solved rig, never a reference
  // frame, reference pixels or detector scores. Orbit controls stay local.
  function compose(s: Portrait, rig: SolvedRig) {
    if (!actor || !s.p) return;
    const {
      lips,
      resting,
      lipsAtRest,
      tissue,
      expression,
      aperture,
      rounding,
      dental,
      mouthOrigin,
      mouthWidth,
      jaw,
      tongue,
      lipAperture,
    } = rig;
    if (resting) {
      // Read the first optical sample before playback, off the attack frame.
      portraitOptics(s);
      if (apertureProfile(s.p).every((gap) => gap < 0.005)) return;
      fillSurface(
        surface,
        lips,
        s.p,
        (p) => pos(uv(p, s)),
        actorCoordinates(s),
        null,
        null,
        null,
        null,
        false,
        0,
        0,
        null,
        LAYERS + 1,
      );
      actor.vertices(frontSurface);
      actor.draw(triangles, [1, 1, 1], s.image, s.image, 0, false, true);
      return;
    }
    if (lipsAtRest && !tissue?.some((p) => p.some((v) => Math.abs(v) > 0.0001))) return;
    const lipRoll = smoothStep(clip(aperture / 0.13, 0, 1));
    fillSurface(
      surface,
      lips,
      s.p,
      (p) => pos(uv(p, s)),
      actorCoordinates(s),
      tissue,
      expression,
      null,
      null,
      false,
      lipRoll,
      rounding,
      dental,
      LAYERS + 1,
    );
    actor.vertices(frontSurface);
    if (lipsAtRest) {
      actor.draw(skinSurface, [1, 1, 1], s.image, s.image, 0, false, true);
      return;
    }
    const mat = rig.material;
    actor.draw(
      triangles,
      [1, 1, 1],
      s.image,
      s.image,
      0,
      false,
      true,
      lipRoll > 0,
      1,
      mat?.canvas,
      mat?.atlasUV,
      rig.fine,
    );
    actor.mask(1);
    actor.draw(cavity, [0.2, 0.065, 0.075]);
    actor.mask(2);
    const gap = aperture;
    const optics = portraitOptics(s);
    if (gap > 0) {
      const projectOral = (p: number[]) => {
        const point = p.map((v, k) => v * mouthWidth + mouthOrigin[k]);
        const v = pos(uv(point, s));
        v[2] = rotate(p, s.r)[2] * 0.55;
        return v;
      };
      actor.clearDepth();
      drawLining(actor, surface, lips, mouthOrigin, mouthWidth, projectOral, jaw);
      const illumination = optics.light;
      const smile = clip(((expression?.[0] || 0) + (expression?.[1] || 0)) * 0.5, 0, 1);
      const bounce = illumination * (1 + 0.12 * smile) * (1 - 0.05 * Math.max(0, rounding));
      const light = [bounce * (1 + 0.06 * lipRoll), bounce * (1 + 0.16 * lipRoll)];
      actor.oral(
        projectOral,
        jaw,
        tongue,
        1,
        false,
        false,
        false,
        false,
        light,
        lipAperture,
        rig.fine,
        rig.fine ? mat?.dental : null,
        rig.photometric
          ? {
              upper: (lips[25][1] - mouthOrigin[1]) / mouthWidth,
              lower: (lips[35][1] - mouthOrigin[1]) / mouthWidth,
              lateral: optics.lateral,
              warmth: optics.warmth,
            }
          : null,
      );
    }
    actor.mask(0);
    if (gap > 0) actor.matchAperture(surface, optics.sigma * (1 - (rig.fine ? 0.46 : 0.14) * lipRoll));
    // Measure the visible gap perpendicular to the projected mouth, including head roll.
    const dx = (surface[(N / 2) * 7] - surface[0]) * actorCanvas.width * 0.5;
    const dy = (surface[(N / 2) * 7 + 1] - surface[1]) * actorCanvas.height * 0.5;
    const lx = (surface[((3 * N) / 4) * 7] - surface[(N / 4) * 7]) * actorCanvas.width * 0.5;
    const ly = (surface[((3 * N) / 4) * 7 + 1] - surface[(N / 4) * 7 + 1]) * actorCanvas.height * 0.5;
    const span = Math.hypot(dx, dy);
    return Math.abs(dx * ly - dy * lx) > Math.max(span, span * span * 0.035);
  }
  if (meshCanvas) {
    meshCanvas.addEventListener(
      'pointerdown',
      (e) => {
        drag = [e.clientX, e.clientY];
        meshCanvas.setPointerCapture(e.pointerId);
      },
      { signal },
    );
    const release = () => {
      drag = null;
    };
    meshCanvas.addEventListener('pointerup', release, { signal });
    meshCanvas.addEventListener('pointercancel', release, { signal });
    meshCanvas.addEventListener('lostpointercapture', release, { signal });
    meshCanvas.addEventListener(
      'pointermove',
      (e) => {
        if (!drag) return;
        yaw -= (e.clientX - drag[0]) * 0.012;
        pitch = clip(pitch + (e.clientY - drag[1]) * 0.012, -1.5, 1.5);
        drag = [e.clientX, e.clientY];
        invalidate?.();
      },
      { signal },
    );
    meshCanvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        zoom = clip(zoom * Math.exp(-e.deltaY * 0.001), 0.45, 3);
        invalidate?.();
      },
      { passive: false, signal },
    );
  }
  return {
    get lost() {
      return !actor || actor.lost();
    },
    dispose() {
      events.abort();
      mesh?.release();
      actor?.release();
      mesh = actor = null;
    },
    reset() {
      yaw = pitch = 0;
      zoom = 1;
      invalidate?.();
    },
    draw({
      frame,
      neutral,
      samples,
      follow = null,
      action = null,
      cutaway = false,
      wire = false,
      inspectTongue = null,
      showSkin = true,
      sectioned = false,
      inspectLips = null,
      resting = false,
      tissues = false,
      tongueGrid = true,
      referenceVideo = false,
      language = 'zh-CN',
      exposure = null,
      quality = 'balanced',
    }: StageInput) {
      const s = action || samples[0];
      if (mesh) {
        mesh.clear([0.067, 0.067, 0.067]);
        drawFloor();
      }
      if (actor) {
        actor.clear([0.93, 0.93, 0.93], s);
        actor.vertices(background);
        actor.draw(quad, [1, 1, 1], s.image);
      } else if (!mesh) return false;
      if (inspectLips) {
        // An isolated sound owns both views even when the source is paused.
        frame = { p: neutral, tongue: inspectTongue ?? undefined };
        referenceVideo = false;
        exposure = null;
        resting = inspectLips[0] <= 0.001;
      }
      if (!frame) return;
      const lowerShare = 1 - frameShare(frame.p, neutral, frame);
      const pts = frame.p,
        aspect = mesh && meshCanvas ? meshCanvas.width / meshCanvas.height : 1;
      const base = s.p ? s : samples[0];
      const movement = !resting && !referenceVideo && !inspectLips ? guideMovement(frame, language) : null;
      let dst: Contour;
      if (resting) dst = closedContour(base.p);
      else if (referenceVideo)
        dst = portraitContour(pts, neutral, base.p, samples, frame.expression, frame.stableShare);
      else {
        // A moving portrait may already be talking. Drive from its sealed
        // contour so the recorded aperture is not added to the speech pose.
        const speechBase = action ? closedContour(base.p) : base.p;
        dst = retarget(pts, neutral, speechBase, samples, true, lowerShare);
        if (frame.guideGap !== undefined && Number.isFinite(frame.guideGap)) {
          const span = width(base.p),
            current = (dst[35][1] - dst[25][1]) / span;
          // Preserve the actor's measured asymmetry. Only blend the central
          // opening; clip the correction near contact before moving both rims.
          const goal = movement?.gap ?? frame.guideGap;
          const gain = movement?.gain ?? 0.32;
          const change = clip((goal - current) * gain, -0.105, 0.065) * span;
          for (let j = 1; j < 10; j++) {
            const up = 20 + j,
              down = 40 - j;
            const dy = Math.max(
              -Math.max(0, dst[down][1] - dst[up][1]),
              change * Math.sin((j * Math.PI) / 10),
            );
            for (const index of [up, up - 20]) dst[index][1] -= (1 - lowerShare) * dy;
            for (const index of [down, down - 20]) dst[index][1] += lowerShare * dy;
          }
        }
        if (movement) {
          // Roll the wet rim inward more than the dry lip. The two contours
          // still meet at both corners, in the actor's own lip coordinate system.
          const axes = lipAxes(base.p);
          if (axes) {
            const {
              center,
              size,
              axis: [lateral, vertical, depth],
            } = axes;
            const seam = dot(diff(mix(dst[25], dst[35], 0.5), center), vertical);
            const closure = dst.slice(20).map((point, i) => {
              const opposite = dst[20 + ((20 - i) % 20)];
              return 0.5 * dot(diff(opposite, point), vertical);
            });
            dst = dst.map((point, i) => {
              const t = Math.abs(Math.sin((Math.PI * (i % 20)) / 10));
              const delta = diff(point, center);
              const x = dot(delta, lateral);
              const dx = x * (movement.stretch - (i >= 20 ? 0.25 : 0.035) * movement.round * t);
              const dy = movement.round * (1 - t) * (0.7 * seam + closure[i % 20] * 0.86);
              const dz = -size * movement.round * (0.014 + 0.043 * t);
              return point.map((v, k) => v + dx * lateral[k] + dy * vertical[k] + dz * depth[k]);
            });
          }
        }
        if (frame.tissue || frame.expression) dst = expressionContour(dst, frame, neutral, base.p);
      }
      const identity = samples[0];
      const mouthWidth = width(base.p),
        centerTarget = mid(base.p);
      const aperture = clip((dst[35][1] - dst[25][1]) / mouthWidth, 0, 0.55);
      // The upper arch remains attached to the maxilla throughout each syllable.
      if (!specimens.has(identity.p)) {
        const size = width(identity.p),
          center = mid(identity.p);
        const fixed = (p: number[]) => diff(p, center).map((v) => v / size);
        const rest = identity.p.map(fixed),
          anchor = fixed(oralAnchor(identity.p));
        specimens.set(identity.p, {
          anchor,
          rim: specimenRim(rest, 1),
          rear: Math.max(...rest.map((p) => p[2])) + 0.2,
          radius: [false, true].map((c) => orbitRadius(identity.p, fixed, c, anchor)),
        });
      }
      const specimen = specimens.get(identity.p)!;
      const mouthOrigin = specimen.anchor.map((v, k) => centerTarget[k] + v * mouthWidth);
      const local = (p: number[]) => diff(p, centerTarget).map((v) => v / mouthWidth);
      const origin = local(mouthOrigin);
      // Measure exposure in the portrait camera, perpendicular to the
      // projected corners. Correct the lip contours while keeping the upper arch fixed.
      const speaking = !inspectLips && !resting;
      const speech = speaking && !referenceVideo ? speechExposure(frame, neutral, aperture) : null;
      if (speaking && aperture > 0.015) {
        const span = rotate(diff(base.p[10], base.p[0]), s.r);
        const norm = Math.max(0.001, Math.hypot(span[0], span[1]));
        const normal = s.r.slice(3, 6).map((v, k) => (v * span[0] - s.r[k] * span[1]) / norm);
        const tip = upperIncisalEdge.map((v, k) => mouthOrigin[k] + (k ? v : 0) * mouthWidth);
        const visible = dot(diff(tip, dst[25]), normal) / mouthWidth;
        // Shift both rims down together to rebalance incisor visibility
        // without changing the speech aperture or the recorded head pose.
        const desired = speech?.upper ?? Math.min(0.052, 0.19 * aperture);
        const strength = smoothStep(clip((aperture - 0.015) / 0.06, 0, 1));
        const correction =
          clip(desired - visible, -0.12, referenceVideo ? 0.03 : 0.052) *
          (visible > desired ? 1 : referenceVideo ? Math.sqrt(exposure?.[2] ?? 0) : 0.85) *
          strength;
        const axis = lipAxes(base.p)?.axis[1] ?? [0, 1, 0];
        const travel = (mouthWidth * correction) / Math.max(0.7, dot(axis, normal));
        const shift = mouthWidth * (speech?.shift ?? 0);
        const upperTravel = travel;
        const lowerTravel = speech ? Math.min(0, travel) * 0.55 - shift : travel;
        dst = dst.map((p, i) => {
          const lower = i % 20 > 10;
          const weight = Math.abs(Math.sin((Math.PI * (i % 20)) / 10));
          return p.map((v, k) => v - axis[k] * (lower ? lowerTravel : upperTravel) * weight);
        });
      }
      if (movement && movement.contact > 0 && aperture > 0.015) {
        // The lower wet line approaches the upper incisors during /f, v/.
        // Leave the corners mobile and retain a slit for airflow.
        const contact = movement.contact * smoothStep(clip((aperture - 0.015) / 0.06, 0, 1));
        const incisal = mouthOrigin[1] + mouthWidth * upperIncisalEdge[1];
        const lowerGoal = Math.max(dst[25][1] + 0.028 * mouthWidth, incisal + 0.02 * mouthWidth);
        const lift = clip(dst[35][1] - lowerGoal, 0, mouthWidth * 0.13) * contact * 0.78;
        for (let i = 11; i < 20; i++) {
          const weight = Math.abs(Math.sin((Math.PI * i) / 10)) ** 2;
          dst[i + 20][1] -= lift * weight;
          dst[i][1] -= lift * weight * 0.82;
          dst[i + 20][2] +=
            weight * contact * (mouthOrigin[2] + mouthWidth * upperIncisalEdge[2] - dst[i + 20][2]) * 0.52;
        }
      }
      const phase = frame.speechEnvelope ?? 1;
      if (speech && phase < 1) {
        const envelope = 0.8 * phase + 0.2 * smoothStep(phase);
        const sealed = closedContour(base.p);
        // With a low resting seam the lower teeth would flash into view
        // alone on release. Centre the slit near the fixed incisal edge
        // while both rims are moving. Keep the corners and the gap intact.
        const seam = (mouthOrigin[1] - sealed[25][1]) / mouthWidth + upperIncisalEdge[1];
        const offset =
          0.8 *
          mouthWidth *
          clip(seam, -0.024, 0.024) *
          (1 - envelope) *
          smoothStep(clip(phase / 0.32, 0, 1));
        dst = dst.map((p, i) => {
          const point = mix(sealed[i], p, envelope);
          point[1] += offset * Math.abs(Math.sin((Math.PI * i) / 10));
          return point;
        });
      }
      if (referenceVideo && !resting) dst = matchCornerLift(dst, pts, frame.expression);
      const lipSpread = clip((width(dst) / mouthWidth - 0.93) * 2, 0, 1);
      const tongue = frame.tongue || [0.08, 0.12 + 0.34 * lipSpread, 0.13, 0.1 - 0.65 * aperture];
      const rounding = inspectLips
        ? clip(inspectLips[2] / 0.115, 0, 1)
        : frame.guideLips
          ? (movement?.round ?? clip(frame.guideLips[2] / 0.115, 0, 1))
          : clip(
              (1 - width(pts) / Math.max(0.001, width(neutral))) * 4 + (frame.expression?.[8] || 0) * 0.7,
              -1,
              1,
            );
      // In a rounded vowel the commissures meet before the central aperture
      // closes. Moving both entire lip rows vertically produces a smile.
      // Both views use the same actor-local landmarks. Only the inspection
      // camera and explicitly selected articulation may override this view.
      let meshLips = dst,
        demoMuscle = null;
      if (inspectLips) {
        const [gap, spread, purse, labiodental] = inspectLips;
        const stretch = clip((spread - 1) / 0.14, 0, 1),
          compress = clip(purse / 0.12, 0, 1);
        const lift = 0.13 * stretch + 0.035 * labiodental;
        demoMuscle = [lift, lift, 0, 0, 0.1 * stretch, 0.1 * stretch, 0, 0, 0.24 * compress, 0.19 * compress];
        // Open vowels lower the bottom rim more as the tongue blade releases.
        const release = smoothStep(clip((gap - 0.1) / 0.15, 0, 1)) * (1 - clip(purse / 0.115, 0, 1));
        const upperTravel =
          openingShare(inspectLips, demoMuscle, inspectTongue || []) - 0.046 * release * (1 - labiodental);
        const sealed = closedContour(base.p);
        const rounded = clip(purse / 0.115, 0, 1);
        meshLips = sealed.map((p, i) => {
          const s = Math.sin((Math.PI * (i % 20)) / 10),
            inside = i >= 20;
          const spreadAtRim = spread * (1 - rounded * (inside ? 0.49 : 0.12));
          // The aperture of a pursed vowel is an oval centred on the resting
          // seam, with raised commissures released. Carry the outer lip along
          // by the same displacement to preserve its vermilion thickness.
          const inner = sealed[20 + (i % 20)];
          const travel = (s > 0 ? upperTravel : 1 - upperTravel) * s * gap * mouthWidth;
          const unrounded = p[1] - travel;
          const oval = p[1] - inner[1] + sealed[25][1] - travel;
          const y =
            unrounded + (oval - unrounded) * rounded - 0.04 * mouthWidth * labiodental * Math.max(0, s) ** 2;
          const z = p[2] - mouthWidth * purse * (0.45 + 0.55 * Math.abs(s));
          const contact = labiodental * Math.max(0, -s) ** 3 * (inside ? 1 : 0.55);
          // The lower wet line rises to the fixed upper incisal edge for /f,v/.
          const edgeY = mouthOrigin[1] + mouthWidth * upperIncisalEdge[1];
          const edgeZ = mouthOrigin[2] + mouthWidth * upperIncisalEdge[2];
          return [
            mouthOrigin[0] + (p[0] - mouthOrigin[0]) * spreadAtRim,
            y + contact * (edgeY - (inner[1] - travel)),
            z + contact * (edgeZ - inner[2]),
          ];
        });
      }
      if (inspectLips) {
        if (resting) meshLips = closedContour(meshLips);
      }
      const nose = showSkin && !cutaway ? identity.nasalSurface : null;
      const fit = (zoom * 0.88) / specimen.radius[Number(cutaway)];
      const projectMesh = (point: number[]) => {
        const centered = cutaway ? point : [point[0], point[1], point[2] - 0.095];
        const v = follow ? rotate(centered, follow) : centered;
        const x = v[0] * Math.cos(yaw) + v[2] * Math.sin(yaw),
          z = v[2] * Math.cos(yaw) - v[0] * Math.sin(yaw);
        const y = v[1] * Math.cos(pitch) - z * Math.sin(pitch);
        // Fit a rotation-invariant envelope (in resting mouth widths) into
        // the shorter viewport axis, including cheeks, jaw and posterior wall.
        return [
          (x * fit) / Math.max(1, aspect),
          -y * fit * Math.min(aspect, 1),
          (z * Math.cos(pitch) + v[1] * Math.sin(pitch)) * 0.5,
        ];
      };
      const projectLocal = (p: number[]) => projectMesh(local(p));
      const forward = 2 * (projectMesh([0, 0, 1])[2] - projectMesh([0, 0, 0])[2]);
      const frontVisible = forward > 0;
      const material =
        resting || quality === 'basic'
          ? null
          : portraitMaterial(samples, meshLips, base.p, rounding, quality);
      if (material && samples.length > 1) {
        const openness = clip((meshLips[35][1] - meshLips[25][1]) / mouthWidth / 0.12, 0, 1);
        const factor = material.stretch * smoothStep(openness);
        meshLips = meshLips.map(([x, y, z]) => [x + (x - centerTarget[0]) * factor, y, z]);
      }
      const meshGap = inspectLips
        ? inspectLips[0]
        : clip((meshLips[35][1] - meshLips[25][1]) / mouthWidth, 0, 0.55);
      // Teaching gestures set an inter-incisor gap independently of lip spread.
      const jawTravel = 1.18;
      // Lips can part while the incisors stay close. Fit the rigid mandible
      // to the detected lower tooth band, using the same hinge as the shader.
      // Project the moving lower edge along the screen-space lip normal.
      // Weak reference highlights are common at portrait resolution.
      const jawFor = (lips: number[][], gap: number, travel: number) => {
        const threshold = speech ? 0.024 : 0.055;
        if (gap <= threshold) return travel;
        const span = rotate(diff(base.p[10], base.p[0]), s.r);
        const length = Math.max(0.001, Math.hypot(span[0], span[1]));
        const normal = s.r.slice(3, 6).map((v, k) => (v * span[0] - s.r[k] * span[1]) / length);
        const frontal = smoothStep(clip((Math.abs(s.r[8]) - 0.67) / 0.29, 0, 1));
        const signal = exposure?.[3] || 0;
        const reveal =
          frontal * (1 - 0.87 * Math.max(0, rounding)) * (1 - smoothStep(clip((gap - 0.32) / 0.18, 0, 1)));
        const freeLip = inspectLips ? 1 - inspectLips[3] : 1;
        const weight =
          smoothStep(clip((gap - threshold) / (speech ? 0.07 : 0.082), 0, 1)) *
          (speech ? frontal : (signal + (1 - signal) * reveal) * freeLip);
        const edge = dot(diff(lips[35], mouthOrigin), normal) / mouthWidth;
        // Leave the incisal edge above the projected lower wet line.
        // Do not widen a narrow consonant or force teeth through rounded lips.
        const band = inspectLips
          ? 0.2 + 0.035 * smoothStep(clip((gap - 0.13) / 0.14, 0, 1))
          : (speech?.lower ?? 0.155 + 0.024 * signal);
        const target = edge - Math.min(inspectLips ? 0.06 : referenceVideo ? 0.043 : 0.051, gap * band);
        // Allow the jaw to descend when repositioning both lips uncovers
        // too much lower enamel. Preserve explicit phoneme clearances.
        let lo = Math.min(speech ? 0.018 : 0.04, travel),
          hi = inspectLips ? travel : Math.min(0.69, travel + 0.15);
        for (let i = 0; i < 9; i++) {
          const mid = (lo + hi) * 0.5,
            [y, z] = incisalMidpoint(mid);
          const projected =
            (2 * y - upperIncisalEdge[1]) * normal[1] + (2 * z - upperIncisalEdge[2]) * normal[2];
          if (projected < target) lo = mid;
          else hi = mid;
        }
        return travel + (hi - travel) * weight;
      };
      let inspectionGap = meshGap * jawTravel;
      if (inspectLips) {
        const clearance = inspectLips[4] ?? meshGap * 0.62;
        let lo = 0,
          hi = 0.48;
        for (let i = 0; i < 12; i++) {
          const a = (lo + hi) / 2;
          if (2 * (incisalMidpoint(a)[0] - upperIncisalEdge[1]) < clearance) lo = a;
          else hi = a;
        }
        inspectionGap = resting && clearance === 0 ? 0 : hi;
      }
      // Keep the prescribed gap for an interdental tip even if fitting the
      // lower enamel band to a narrow lip opening would close it.
      const forwardTip = smoothStep(clip((tongue[3] - 0.88) / 0.076, 0, 1));
      const fittedJaw = jawFor(meshLips, meshGap, inspectionGap);
      inspectionGap = fittedJaw + (inspectionGap - fittedJaw) * forwardTip;
      const contactAt = (gap: number) => {
        const angle = Math.atan(gap / 0.68);
        return { origin: mouthOrigin, sin: Math.sin(angle), cos: Math.cos(angle) };
      };
      // Light enters between the lips even when the two arches nearly touch.
      const lipAperture = inspectLips ? Math.max(inspectionGap, 1.35 * meshGap) : meshGap;
      const dental = contactAt(inspectionGap);
      // The incisal edges remain visible past profile. Let the specimen
      // walls and the depth buffer occlude them as the camera turns.
      const tissue =
        resting || inspectLips
          ? null
          : frame.tissue?.map((row, i) =>
              row.map((v, k) => clip(v - (referenceVideo ? s.tissue?.[i]?.[k] || 0 : 0), -0.1, 0.1)),
            );
      const expression =
        demoMuscle ||
        (resting ? null : frame.expression?.map((v, i) => v - (referenceVideo ? s.expression?.[i] || 0 : 0)));
      const lipsAtRest =
        meshLips === s.p ||
        (!inspectLips &&
          !referenceVideo &&
          pts.every((p, i) => p.every((v, k) => Math.abs(v - neutral[i][k]) < 1e-6)));
      const rig = {
        fine: quality === 'detail',
        photometric: quality !== 'basic',
        material,
        lips: meshLips,
        resting,
        lipsAtRest,
        tissue,
        expression,
        aperture: meshGap,
        rounding,
        dental,
        mouthOrigin,
        mouthWidth,
        jaw: inspectionGap,
        tongue,
        lipAperture,
      };
      // Compress wide openings in portrait space around the same anchor
      // for lips, lining and teeth. Keep the resting texture at native scale.
      if (referenceVideo && !resting) {
        const weight = smoothStep(clip((meshGap - 0.1) / 0.24, 0, 1));
        const scale = 1 - weight * (0.075 + 0.045 * clip(rounding, 0, 1));
        rig.lips = meshLips.map((p) => p.map((v, k) => mouthOrigin[k] + (v - mouthOrigin[k]) * scale));
        rig.mouthWidth *= scale;
      }
      if (!mesh) return compose(s, rig);
      const visibleInterior = inspectLips ? inspectLips[0] > 0.001 : !resting;
      const bounds = specimen.rim;
      const rim =
        showSkin && (!cutaway || wire)
          ? {
              x: centerTarget[0] + bounds.x * mouthWidth,
              y: centerTarget[1] + bounds.y * mouthWidth,
              rx: bounds.rx * mouthWidth,
              ry: bounds.ry * mouthWidth,
            }
          : null;
      if (!cutaway) {
        const meshRoll = smoothStep(clip(meshGap / 0.13, 0, 1));
        fillSurface(
          view,
          meshLips,
          base.p,
          projectLocal,
          specimenCoordinates(identity),
          rig.tissue,
          rig.expression,
          nose,
          rim,
          false,
          meshRoll,
          inspectLips ? clip(inspectLips[2] / 0.12, 0, 1) : rounding,
          dental,
        );
        const last = showSkin ? LAYERS : LIP;
        // Extrude the displayed perimeter to one continuous posterior disk.
        // The cut face shares every boundary vertex with the side wall.
        const rearZ = specimen.rear;
        const hub = projectMesh([0, 0, rearZ]);
        cover.set(hub, sectionRings * N * 7);
        for (let i = 0; i < N; i++) {
          const [x, y] = liningArc[i];
          const outer = rim
            ? local([rim.x + rimSide(x, y) * rim.rx, rim.y + y * rim.ry, 0])
            : local(curve(meshLips, i, 0));
          const back = projectMesh([outer[0], outer[1], rearZ]);
          const edge = (last * N + i) * 7;
          for (let j = 0; j < sectionRings; j++)
            for (let k = 0; k < 3; k++) {
              cover[(j * N + i) * 7 + k] =
                view[edge + k] + ((back[k] - view[edge + k]) * j) / (sectionRings - 1);
            }
        }
        mesh.vertices(cover);
        mesh.depth(true);
        mesh.draw(specimenBands[0], [0.67, 0.45, 0.39]);
        mesh.draw(specimenBands[1], [0.55, 0.3, 0.29]);
        mesh.draw(specimenBands[2], [0.59, 0.34, 0.35]);
        mesh.vertices(view);
        mesh.depth(true);
        mesh.offset(wire);
        const lipImage = identity.meshLipImage;
        const wall = visibleInterior ? lipReturn : backShell;
        if (!visibleInterior)
          mesh.draw(wall, [1, 1, 1], identity.image, identity.image, 0, false, false, true, 1, lipImage);
        mesh.draw(lipSurface, [1, 1, 1], identity.image, identity.image, 0, false, false, true, 1, lipImage);
        if (showSkin)
          mesh.draw(
            skinSurface,
            [1, 1, 1],
            identity.image,
            identity.image,
            0,
            false,
            false,
            false,
            1,
            lipImage,
          );
        mesh.offset(false);
        if (wire && frontVisible) {
          if (showSkin) {
            mesh.draw(muscleLines, faceWireColor, null, null, 0, true);
            mesh.draw(muscleNodes, [1, 0.84, 0.57], null, null, 0, false, false, false, 2.4);
          }
          mesh.draw(lines, lipWireColor, null, null, 0, true);
          mesh.draw(nodes, [0.75, 1, 0.91], null, null, 0, false, false, false, 2.6);
        }
        mesh.mask(1);
        mesh.depthWrite(false);
        mesh.colorWrite(false);
        mesh.draw(innerOpening, [0, 0, 0]);
        mesh.draw(lipReturn, [0, 0, 0]);
        mesh.draw(cavity, [0, 0, 0]);
        mesh.mask(3);
        mesh.draw(lipSurface, [0, 0, 0]);
        mesh.depthWrite(true);
        mesh.mask(2);
        if (visibleInterior) {
          // Drop the specimen backing, then restore lip depth so teeth can
          // occlude the far lip without showing through the near lip.
          mesh.clearDepth();
          mesh.draw(lipSurface, [0, 0, 0]);
          mesh.colorWrite(true);
          // Keep the rounded return of the lip in front of the vestibule.
          mesh.draw(wall, [1, 1, 1], identity.image, identity.image, 0, false, false, true, 1, lipImage);
          drawLining(
            mesh,
            view,
            meshLips,
            mouthOrigin,
            mouthWidth,
            (p) => projectMesh(p.map((v, k) => v + origin[k])),
            inspectionGap,
          );
        } else mesh.colorWrite(true);
      }
      // Inspection uses the selected articulation even when the reference
      // video is paused on a completely different vowel.
      // Show the bite in a shared moving frame. The shader already rotates
      // the mandible; counter-rotate the entire specimen about that same
      // hinge so arches, palate, tongue and lip wire retain their contacts.
      const upperShare =
        0.38 - 0.1 * smoothStep(clip(inspectionGap / 0.32, 0, 1)) - 0.035 * Math.max(0, rounding);
      const tilt = -upperShare * Math.atan(inspectionGap / 0.68);
      const cs = Math.cos(tilt),
        sn = Math.sin(tilt);
      const anatomical = ([x, y, z]: number[]) =>
        projectMesh([x, cs * (y + 0.05) - sn * (z - 0.78) - 0.12, sn * (y + 0.05) + cs * (z - 0.78) + 0.15]);
      if (cutaway || visibleInterior)
        mesh.oral(
          cutaway ? anatomical : (p) => projectMesh(p.map((v, j) => v + origin[j])),
          inspectionGap,
          rig.tongue,
          1,
          tongueGrid,
          cutaway,
          cutaway && sectioned,
          tissues,
          null,
          lipAperture,
        );
      mesh.mask(0);
      if (cutaway && wire) {
        fillSurface(
          view,
          meshLips,
          base.p,
          (p) => anatomical(p.map((v, k) => (v - mouthOrigin[k]) / mouthWidth)),
          null,
          rig.tissue,
          rig.expression,
          null,
          rim,
          false,
          0,
          0,
          dental,
        );
        mesh.vertices(view);
        mesh.depth(true);
        if (showSkin) mesh.draw(muscleLines, faceWireColor, null, null, 0, true);
        mesh.draw(lines, lipWireColor, null, null, 0, true);
        mesh.draw(nodes, [0.64, 0.83, 0.77], null, null, 0, false, false, false, 1.8);
        mesh.depth(false);
      }
      return compose(s, rig);
    },
  };
}
