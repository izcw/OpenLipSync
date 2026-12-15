// Calibrate and sample one actor's textures. Reference measurements yield only
// lighting and visibility signals, never pixels for the target portrait.
import type { Quality, Frame } from './openlipsync.js';
import type { MaterialSample, Contour, TextureImage, Portrait } from './types.js';
import { lipAxes, dot } from './retarget.js';
import { diff, smoothStep, uv, len, curve, N, mix, clip, width, LIP } from './geometry.js';
import { topology, lipMaterialUV } from './surface.js';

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
export function portraitOptics(s: Portrait) {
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
