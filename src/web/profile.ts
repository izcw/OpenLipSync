import type { Frame, Track } from './openlipsync.js';
import type { MaterialSample } from './types.js';
export function lastFrame(times: readonly number[], t: number) {
  let lo = 0,
    hi = times.length;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (times[mid] <= t) lo = mid + 1;
    else hi = mid;
  }
  return Math.max(0, lo - 1);
}

export async function loadProfile(url: string | URL): Promise<MaterialSample[]> {
  const response = await fetch(url);
  if (!response.ok) throw Error('人物资料加载失败 HTTP ' + response.status);
  const data = await response.json();
  if (!Array.isArray(data) || !data.length) throw Error('人物素材为空');
  return Promise.all(
    data.map(async (sample: Omit<MaterialSample, 'image'>) => {
      if (!sample.file || sample.p?.length !== 40 || sample.r?.length !== 9 || !(sample.scale > 0))
        throw Error('人物校准数据不完整');
      const image = new Image();
      image.crossOrigin = 'anonymous';
      image.src = new URL(sample.file, response.url).href;
      await image.decode();
      return { ...sample, image };
    }),
  );
}

export function interpolate(a: Frame | null, b: Frame | null | undefined, weight: number) {
  if (!a || !b || weight <= 0) return a;
  const blend = <T extends number[]>(p: T, q: T) => p.map((v, j) => v + (q[j] - v) * weight) as T;
  return {
    ...a,
    guideGap:
      Number.isFinite(a.guideGap) && Number.isFinite(b.guideGap)
        ? a.guideGap! + (b.guideGap! - a.guideGap!) * weight
        : a.guideGap,
    guideLips: a.guideLips && b.guideLips ? blend(a.guideLips, b.guideLips) : a.guideLips,
    expression: a.expression && b.expression ? blend(a.expression, b.expression) : a.expression,
    tissue: a.tissue && b.tissue ? a.tissue.map((p, i) => blend(p, b.tissue![i])) : a.tissue,
    tongue: a.tongue && b.tongue ? blend(a.tongue, b.tongue) : a.tongue,
    p: a.p.map((p, i) => blend(p, b.p[i])),
    r: blend(a.r, b.r),
    origin: blend(a.origin, b.origin),
    scale: a.scale + (b.scale - a.scale) * weight,
  };
}

export function sampleSpeech(track: Track, i: number, timeMs: number): Frame | null {
  const span = track.times[i + 1] - track.times[i],
    frac = span > 0 && span <= 100 ? Math.max(0, Math.min(1, (timeMs - track.times[i]) / span)) : 0;
  const sourceFrame = track.frames[i];
  let f = interpolate(sourceFrame, track.frames[i + 1], frac);
  // Use only already buffered speech. Never delay playback or change
  // contact timing to anticipate the next tongue and rounding gesture.
  if (f) {
    const future = track.frames[i + 2];
    if (future && track.times[i + 2] - track.times[i] <= 85) {
      if (f === sourceFrame) f = { ...f };
      if (f.tongue && future.tongue)
        f.tongue = f.tongue.map((v, k) => v + 0.16 * (future.tongue![k] - v)) as Frame['tongue'];
      if (f.guideLips && future.guideLips)
        f.guideLips = f.guideLips.map((v, k) => (k === 2 ? v + 0.2 * (future.guideLips![k] - v) : v));
    }
  }
  if (f && track.neutral && f.p && !f.occluded) {
    // Blend articulation cues over nearby buffered samples only. Never
    // smooth across a sealed frame, or move an actual closure in time.
    let envelope = 1,
      total = 0;
    const guide = [0, 0, 0, 0];
    for (let j = Math.max(0, i - 3); j <= Math.min(track.frames.length - 1, i + 4); j++) {
      const dt = Math.abs(track.times[j] - timeMs),
        other = track.frames[j];
      if (dt >= 68 || !other?.p || other.occluded) continue;
      const sealed =
        other.atRest || other.p.every((p, n) => p.every((x, k) => Math.abs(x - track.neutral[n][k]) < 1e-6));
      if (sealed) {
        envelope = Math.min(envelope, dt / 60);
      } else if (other.guideLips && other.guideLips.length >= 4) {
        const w = 1 - dt / 68;
        for (let k = 0; k < 4; k++) guide[k] += other.guideLips[k] * w;
        total += w;
      }
    }
    f = { ...f, speechEnvelope: envelope };
    if (total && f.guideLips) f.dentalGuide = guide.map((x) => x / total);
  }
  return f;
}
