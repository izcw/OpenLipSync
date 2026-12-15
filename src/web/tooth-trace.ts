// A visible-enamel sampling grid, not a set of inferred individual crowns.
// Work in local upper-to-lower lip columns so a head tilt doesn't swap arches.
import { clip, smoothStep } from './geometry.js';
import { mouthPatch, type MouthPatch } from './material.js';
import type { Frame } from './openlipsync.js';

const columns = 40;
const rows = 24;
type Band = { top: number; bottom: number; confidence: number };
type Section = { column: number; ax: number; ay: number; bx: number; by: number };
type Strip = { sections: Section[]; confidence: number };

function lipPoint(lips: number[][], column: number, lower: boolean) {
  const f = (10 * column) / columns,
    i = Math.floor(f),
    t = f - i;
  const a = lips[lower && i ? 40 - i : 20 + i],
    b = lips[lower ? 39 - i : 21 + i];
  return [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
}

const ramp = (value: number) => smoothStep(clip(value, 0, 1));
const redCast = (r: number, g: number, b: number) => (r - 0.85 * g - 0.15 * b) / Math.max(48, r);
const luma = (r: number, g: number, b: number) => 0.25 * r + 0.63 * g + 0.12 * b;

// Relative light and colour keep the detector usable in warm, pink and
// desaturated recordings. Score subpixels to avoid a staircase at low resolution.
function enamelScore(patch: MouthPatch) {
  const { rgba, dw, x, y, skin } = patch;
  const nearby = skin.map(([u, v]) => 4 * ((Math.round(v) - y) * dw + Math.round(u) - x));
  const median = (measurement: (r: number, g: number, b: number) => number) =>
    nearby.map((k) => measurement(rgba[k], rgba[k + 1], rgba[k + 2])).sort((a, b) => a - b)[2];
  const light = median(luma);
  if (light < 32) return null;
  const maxRed = clip(median(redCast) + 0.095, 0.175, 0.398);
  const dark = Math.max(35, light * 0.33);
  const range = Math.max(36, light * 0.39);
  return (u: number, v: number) => {
    const px = u - x - 0.5,
      py = v - y - 0.5,
      i = Math.floor(px),
      j = Math.floor(py);
    const k = 4 * (j * dw + i),
      l = k + 4 * dw,
      fx = px - i,
      fy = py - j;
    function channel(offset: number) {
      const a = rgba[k + offset],
        b = rgba[l + offset];
      return (1 - fy) * (a + fx * (rgba[k + 4 + offset] - a)) + fy * (b + fx * (rgba[l + 4 + offset] - b));
    }
    const r = channel(0),
      g = channel(1),
      b = channel(2);
    const value = luma(r, g, b);
    const chroma = (Math.max(r, g, b) - Math.min(r, g, b)) / Math.max(48, r, g, b);
    return (
      ramp((value - dark) / range) * ramp((maxRed - redCast(r, g, b)) / 0.125) * ramp((0.49 - chroma) / 0.18)
    );
  };
}

export function detectTeeth(lips: number[][], patch: MouthPatch): Strip[] {
  const score = enamelScore(patch);
  if (!score) return [];
  const bands: (Band | undefined)[][] = [new Array(columns), new Array(columns)];
  const top: number[][] = [],
    bottom: number[][] = [];
  for (let x = 1; x < columns; x++) {
    const a = (top[x] = lipPoint(lips, x, false)),
      b = (bottom[x] = lipPoint(lips, x, true));
    const dx = b[0] - a[0],
      dy = b[1] - a[1],
      length = Math.hypot(dx, dy);
    if (length < 2.1) continue;
    let start = 0,
      sum = 0;
    for (let y = 0; y <= rows; y++) {
      const t = (y + 0.5) / rows;
      const weight = y === rows ? 0 : score(a[0] + dx * t, a[1] + dy * t);
      if (weight > 0.29) {
        if (!sum) start = y;
        sum += weight;
      } else if (sum) {
        const height = ((y - start) * length) / rows,
          center = (start + y) / (2 * rows);
        const arch = center <= 0.55 ? 0 : 1;
        const confidence = sum / (y - start);
        // A tiny isolated specular dot is not a dental arch.
        if (height >= 0.95 && confidence > 0.41 && (start <= rows * 0.39 || y >= rows * 0.61)) {
          const old = bands[arch][x];
          if (!old || sum > old.confidence * (old.bottom - old.top) * rows)
            bands[arch][x] = { top: start / rows, bottom: y / rows, confidence };
        }
        sum = 0;
      }
    }
  }

  const strips: Strip[] = [];
  for (const [arch, band] of bands.entries()) {
    // Close one-column gaps between compatible neighbours. Preserve actual
    // dark spaces and disconnected fragments instead of spanning the mouth.
    for (let x = 2; x < columns - 1; x++) {
      const a = band[x - 1],
        b = band[x + 1];
      if (!band[x] && a && b && Math.max(a.top, b.top) < Math.min(a.bottom, b.bottom)) {
        band[x] = {
          top: (a.top + b.top) / 2,
          bottom: (a.bottom + b.bottom) / 2,
          confidence: Math.min(a.confidence, b.confidence),
        };
      }
    }
    let sections: Section[] = [];
    let confidence = 0;
    for (let x = 1; x <= columns; x++) {
      const center = band[x];
      if (!center) {
        // A bright patch at one corner of the lower lip can match tooth
        // colour. Require wider support there, especially away from centre.
        const offCenter = x <= columns * 0.45 || x - sections.length >= columns * 0.55;
        const minimum = arch === 1 ? (offCenter ? 9 : 7) : 5;
        if (sections.length >= minimum && confidence / sections.length > 0.49)
          strips.push({ sections, confidence: confidence / sections.length });
        sections = [];
        confidence = 0;
        continue;
      }
      const l = band[x - 1] ?? center,
        r = band[x + 1] ?? center;
      const t1 = (l.top + 2 * center.top + r.top) / 4,
        t2 = (l.bottom + 2 * center.bottom + r.bottom) / 4;
      const [u, v] = top[x],
        dx = bottom[x][0] - u,
        dy = bottom[x][1] - v;
      sections.push({ column: x, ax: u + dx * t1, ay: v + dy * t1, bx: u + dx * t2, by: v + dy * t2 });
      confidence += center.confidence;
    }
  }
  return strips;
}

export function toothProbe() {
  const cache = new WeakMap<Frame, Strip[]>();
  return (video: HTMLVideoElement, frame: Frame, lips: number[][]) => {
    const existing = cache.get(frame);
    if (existing) return existing;
    const width = Math.hypot(lips[0][0] - lips[10][0], lips[0][1] - lips[10][1]);
    const gap = Math.hypot(lips[35][0] - lips[25][0], lips[35][1] - lips[25][1]);
    if (width < 14 || gap < Math.max(2.5, width * 0.027)) return [];
    const patch = mouthPatch(video, frame, lips, width);
    if (!patch) return [];
    const strips = detectTeeth(lips, patch);
    cache.set(frame, strips);
    return strips;
  };
}

export function drawTeeth(ctx: CanvasRenderingContext2D, strips: Strip[], fit: number) {
  for (const { sections, confidence } of strips) {
    const n = sections.length;
    const height = (sections.reduce((s, p) => s + Math.hypot(p.bx - p.ax, p.by - p.ay), 0) * fit) / n;
    ctx.globalAlpha = 0.48 + 0.52 * ramp((confidence - 0.45) / 0.35);
    ctx.lineWidth = Math.min(1, Math.max(0.55, height * 0.25)) / fit;
    ctx.strokeStyle = '#ffcf69';
    ctx.fillStyle = 'rgba(255,194,72,.10)';
    ctx.beginPath();
    ctx.moveTo(sections[0].ax, sections[0].ay);
    for (const p of sections) ctx.lineTo(p.ax, p.ay);
    for (let j = n - 1; j >= 0; j--) ctx.lineTo(sections[j].bx, sections[j].by);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    // These are sampling cells. Suppress dense cross lines on tiny portraits.
    ctx.beginPath();
    const stride = height < 4 ? 8 : 4;
    for (let j = 1; j < n - 1; j++) {
      const p = sections[j];
      if (p.column % stride === 0) {
        ctx.moveTo(p.ax, p.ay);
        ctx.lineTo(p.bx, p.by);
      }
    }
    if (height > 7) {
      ctx.moveTo((sections[0].ax + sections[0].bx) / 2, (sections[0].ay + sections[0].by) / 2);
      for (const p of sections) ctx.lineTo((p.ax + p.bx) / 2, (p.ay + p.by) / 2);
    }
    ctx.stroke();
  }
}
