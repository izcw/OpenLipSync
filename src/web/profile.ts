import type { Frame, Point, Track } from './openlipsync.js';
import type { MaterialSample } from './types.js';

// JSON is untrusted at the boundary. Validate once, outside the render loop.
export function vector(value: unknown, size: number): value is number[] {
  if (!Array.isArray(value) || value.length !== size) return false;
  for (let i = 0; i < size; i++) if (!Number.isFinite(value[i])) return false;
  return true;
}

export function contour(value: unknown): value is Point[] {
  if (!Array.isArray(value) || value.length !== 40) return false;
  for (let i = 0; i < 40; i++) if (!vector(value[i], 3)) return false;
  return true;
}

function calibrated(value: unknown): value is Frame {
  if (!value || typeof value !== 'object') return false;
  const f = value as Partial<Frame>;
  return (
    contour(f.p) &&
    vector(f.r, 9) &&
    vector(f.origin, 2) &&
    typeof f.scale === 'number' &&
    Number.isFinite(f.scale) &&
    f.scale > 0
  );
}

function validFrame(f: unknown): f is Frame {
  if (!calibrated(f)) return false;
  if (f.language !== undefined && !['zh-CN', 'yue-HK', 'en-US'].includes(f.language)) return false;
  if (f.tongue !== undefined && !vector(f.tongue, 4)) return false;
  if (f.expression !== undefined && !vector(f.expression, 10)) return false;
  if (f.guideLips !== undefined && !vector(f.guideLips, 4)) return false;
  if (f.dentalGuide !== undefined && !vector(f.dentalGuide, 4)) return false;
  if (f.guideGap !== undefined && !Number.isFinite(f.guideGap)) return false;
  if (f.phonation !== undefined && (!vector(f.phonation, 4) || f.phonation.some((v) => v < 0 || v > 1)))
    return false;
  if (
    f.speechEnvelope !== undefined &&
    (!Number.isFinite(f.speechEnvelope) || f.speechEnvelope < 0 || f.speechEnvelope > 1)
  )
    return false;
  if (f.apertureVelocity !== undefined && !Number.isFinite(f.apertureVelocity)) return false;
  if (f.atRest !== undefined && typeof f.atRest !== 'boolean') return false;
  if (f.occluded !== undefined && typeof f.occluded !== 'boolean') return false;
  if (
    f.stableShare !== undefined &&
    (!Number.isFinite(f.stableShare?.upper) || !Number.isFinite(f.stableShare?.confidence))
  )
    return false;
  if (f.tissue !== undefined) {
    if (!Array.isArray(f.tissue) || f.tissue.length !== 4) return false;
    for (let i = 0; i < 4; i++) if (!vector(f.tissue[i], 3)) return false;
  }
  return true;
}

export function decodeTrack(value: unknown): Track {
  if (!value || typeof value !== 'object') throw new TypeError('Invalid track');
  const { times, frames, neutral } = value as Partial<Track>;
  if (!Array.isArray(times) || !times.length || !Array.isArray(frames) || times.length !== frames.length)
    throw new TypeError('Invalid track timeline');
  if (!contour(neutral)) throw new TypeError('Invalid neutral contour');
  for (let i = 0; i < times.length; i++) {
    if (!Number.isFinite(times[i]) || times[i] < 0 || (i > 0 && times[i] < times[i - 1]))
      throw new TypeError('Invalid track time at index ' + i);
    if (frames[i] !== null && !validFrame(frames[i]))
      throw new TypeError('Invalid track frame at index ' + i);
  }
  return value as Track;
}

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

export async function loadProfile(
  url: string | URL | Response,
  builtinPhoto?: URL,
  credentials: RequestCredentials = 'same-origin',
): Promise<MaterialSample[]> {
  const response = url instanceof Response ? url : await fetch(url, { credentials });
  if (!response.ok) throw Error('人物资料加载失败 HTTP ' + response.status);
  const data = await response.json();
  if (!Array.isArray(data) || !data.length) throw Error('人物素材为空');
  return Promise.all(
    data.map(async (sample: Omit<MaterialSample, 'image'>) => {
      if (
        !validFrame(sample) ||
        typeof sample.file !== 'string' ||
        !sample.file ||
        !Number.isFinite(sample.width) ||
        sample.width <= 0 ||
        !Number.isFinite(sample.height) ||
        sample.height <= 0
      )
        throw Error('人物校准数据不完整');
      const image = new Image();
      image.crossOrigin = credentials === 'include' ? 'use-credentials' : 'anonymous';
      // Bundlers can inline the bundled JSON and rename its image. External
      // profiles always resolve their files from the final response URL.
      const photo = builtinPhoto ?? new URL(sample.file, response.url);
      if (credentials === 'include' && photo.origin !== new URL(response.url).origin)
        throw Error('带凭证的图片必须与人物资料同源');
      image.src = photo.href;
      await image.decode();
      // Calibration uses normalized coordinates. The decoded asset can be
      // a different resolution from the copy used for landmark detection.
      return { ...sample, width: image.naturalWidth, height: image.naturalHeight, image };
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
    phonation: a.phonation && b.phonation ? blend(a.phonation, b.phonation) : a.phonation,
    expression: a.expression && b.expression ? blend(a.expression, b.expression) : a.expression,
    tissue: a.tissue && b.tissue ? a.tissue.map((p, i) => blend(p, b.tissue![i])) : a.tissue,
    tongue: a.tongue && b.tongue ? blend(a.tongue, b.tongue) : a.tongue,
    p: a.p.map((p, i) => blend(p, b.p[i])),
    r: blend(a.r, b.r),
    origin: blend(a.origin, b.origin),
    scale: a.scale + (b.scale - a.scale) * weight,
  };
}

function matchesRest(frame: Frame, neutral: Track['neutral']) {
  return frame.p.every((point, n) => point.every((x, k) => Math.abs(x - neutral[n]?.[k]) < 1e-6));
}

function sealed({ neutral, times, frames }: Track, i: number, frame: Frame) {
  if (frame.atRest || matchesRest(frame, neutral)) return true;
  if (frame.phonation) return frame.phonation[0] === 0;
  if (frame.guideGap !== 0 || !validGuide(frame.guideLips) || frame.guideLips[0] !== 0) return false;
  // A single 20 ms reference pause can land inside a sustained vowel.
  // Ignore it only with three independent, clearly open acoustic samples.
  // Preserve real stops, explicit silence and boundaries of a live stream.
  if (neutral.length !== 40 || frame.speechEnvelope !== undefined) return true;
  const a = neutral[0],
    b = neutral[10];
  const span = Math.max(0.001, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  const threshold = neutral[35][1] - neutral[25][1] + 0.04 * span;
  for (let j = i - 1; j <= i + 1; j++) {
    const other = frames[j];
    if (!other || other.atRest || other.occluded || other.p.length !== 40) return true;
    if (other.p[35][1] - other.p[25][1] < threshold) return true;
    if (j === i) continue;
    const dt = Math.abs(times[j] - times[i]);
    if (dt < 16 || dt > 25 || (other.guideGap ?? 0) <= 0) return true;
  }
  return false;
}

function validGuide(guide: Frame['guideLips']): guide is number[] {
  return !!guide && guide.length >= 4 && guide.every(Number.isFinite);
}

// Near the acoustic noise floor a single prediction can interrupt an
// otherwise exact neutral pose. Require two neutral samples on either side
// and an uninterrupted phonetic guide. Never wait for more stream data.
function isolatedPrediction({ frames, times, neutral }: Track, i: number) {
  const pose = frames[i];
  if (
    !pose ||
    neutral.length !== 40 ||
    i < 2 ||
    i + 2 >= frames.length ||
    pose.speechEnvelope !== undefined ||
    !validGuide(pose.guideLips) ||
    (pose.guideGap ?? 0) <= 0
  )
    return false;
  for (let j = i - 2; j <= i + 2; j++) {
    const frame = frames[j];
    if (!frame || frame.occluded || frame.p.length !== neutral.length) return false;
    if (j > i - 2) {
      const dt = times[j] - times[j - 1];
      if (!(dt >= 16 && dt <= 25)) return false;
    }
    if (Math.abs(j - i) === 1 && (frame.guideGap ?? 0) <= 0) return false;
    if (j !== i && !matchesRest(frame, neutral)) return false;
  }
  return true;
}

function aperture(frame: Frame, width: number) {
  return frame.p.length === 40 ? (frame.p[35][1] - frame.p[25][1]) / width : 0;
}

// A hard acoustic gate can join silence directly to a large vowel. Size
// the ramp from the adjacent voiced sample, so every time in the release
// uses the same duration. Narrow consonants keep their original timing.
function sealDuration(boundary: Frame | null, neutral: Point[]) {
  if (boundary?.phonation) return 32;
  if (!boundary || neutral.length !== 40) return 60;
  const a = neutral[0],
    b = neutral[10];
  const width = Math.max(0.001, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
  const gap = aperture(boundary, width);
  // Stay inside the 86 ms sampling window even on the widest vowels.
  return 60 + 22 * Math.min(1, Math.max(0, (gap - 0.1) / 0.1));
}

export function sampleSpeech(track: Track, i: number, timeMs: number): Frame | null {
  const { times, frames, neutral } = track;
  const source = frames[i],
    next = frames[i + 1];
  if (!source || source.occluded) return source ?? null;
  const span = times[i + 1] - times[i];
  const frac =
    span > 0 && span <= 100 && !next?.occluded ? Math.max(0, Math.min(1, (timeMs - times[i]) / span)) : 0;
  const f = { ...interpolate(source, next, frac)! };
  if (!validGuide(f.guideLips)) delete f.guideLips;
  if (!neutral) return f;

  // A pause or a missing face splits coarticulation. Do not let a vowel
  // after a stop round the lips or change the preceding dental contact.
  const closed = sealed(track, i, source);
  const opening = closed && frac && next && !sealed(track, i + 1, next);
  if ((!closed || opening) && isolatedPrediction(track, opening ? i + 1 : i)) {
    return { ...f, p: neutral, atRest: true, speechEnvelope: 0 };
  }
  let envelope = closed ? (opening ? Math.min(1, (timeMs - times[i]) / sealDuration(next, neutral)) : 0) : 1,
    total = 0;
  const guide = [0, 0, 0, 0];
  // Use compact kernels in milliseconds. A sample must have zero weight
  // as it enters/leaves a window, even at a refresh rate above track FPS.
  const tongue = [0, 0, 0, 0];
  let purse = 0,
    lipLead = 0,
    tongueLead = 0,
    narrowHold = 0;
  const window: { frame: Frame; t: number; w: number }[] = [];
  let sum = 0,
    first = 0,
    second = 0,
    left = 0,
    right = 0;
  const kernel = (x: number) => (1 - x) ** 2 * (1 + 2 * x);
  for (const direction of [-1, 1]) {
    for (
      let j = direction < 0 ? i : i + 1;
      j >= 0 && j < frames.length && Math.abs(j - i) <= 12;
      j += direction
    ) {
      const dt = Math.abs(times[j] - timeMs),
        other = frames[j];
      if (dt >= 86 || !other || other.occluded) break;
      if (sealed(track, j, other)) {
        envelope = Math.min(envelope, dt / sealDuration(frames[j - direction], neutral));
        break;
      }
      if (closed) break;
      const t = times[j] - timeMs;
      if (t > 0 && t < 64) {
        const lead = kernel(Math.abs(t - 32) / 32);
        if (other.tongue) {
          for (let k = 0; k < 4; k++) tongue[k] += other.tongue[k] * lead;
          tongueLead += lead;
        }
        if (validGuide(other.guideLips)) {
          purse += other.guideLips[2] * lead;
          lipLead += lead;
        }
      }
      if (dt < 70 && neutral.length === 40 && other.p.length === 40) {
        const w = kernel(dt / 70);
        window.push({ frame: other, t, w });
        sum += w;
        first += w * t;
        second += w * t * t;
        if (t < 0) left -= w * t;
        else right += w * t;
      }
      if (validGuide(other.guideLips)) {
        const w = kernel(dt / 86);
        for (let k = 0; k < 4; k++) guide[k] += other.guideLips[k] * w;
        // A time-warped reference can dwell on the last low-opening
        // transition even while the recording continues through new syllables.
        const [gap, , , bite] = other.guideLips;
        if (gap > 0.01 && gap < 0.05 && bite < 0.2) narrowHold += w;
        total += w;
      }
    }
  }
  if (f.tongue && tongueLead)
    f.tongue = f.tongue.map(
      (v, k) => v + (0.16 * (tongue[k] - tongueLead * v)) / Math.max(1, tongueLead),
    ) as Frame['tongue'];
  if (f.guideLips && lipLead) {
    f.guideLips = f.guideLips.slice();
    f.guideLips[2] += (0.2 * (purse - lipLead * f.guideLips[2])) / Math.max(1, lipLead);
  }
  f.speechEnvelope = envelope;
  if (f.phonation && sum > 0) {
    // Preserve the short closure of a stop, but avoid a full seal from
    // a solitary uncertain 20 ms match in the middle of a vowel.
    let contact = 0;
    for (const { frame, w } of window) contact += (frame.phonation?.[2] ?? 0) * w;
    f.phonation = [...f.phonation];
    f.phonation[2] = 0.45 * f.phonation[2] + (0.55 * contact) / sum;
  }
  if (total && f.guideLips) {
    f.dentalGuide = guide.map((v, k) => {
      // Labiodental contact is shorter than the span and purse gestures.
      const retain = k === 3 ? 0.54 : f.phonation ? 0.38 : k === 2 ? 0.08 : 0.09;
      return retain * f.guideLips![k] + ((1 - retain) * v) / total;
    });
    // A weak transition alone is not a closure. Ease back towards a narrow
    // consonant only if it spans most of the acoustic window. Actual pauses
    // and lip contacts split the window above, including during live playback.
    if (narrowHold && total > 2 && envelope > 0 && f.dentalGuide[3] < 0.2) {
      const held = kernel(Math.min(1, Math.max(3 - total, (1 - narrowHold / total) * 3)));
      f.dentalGuide[0] += held * envelope * Math.max(0, 0.055 - f.dentalGuide[0]);
    }
  }
  // Local linear regression attenuates the encoder's alternating 25 Hz
  // phases. Preserve a constant-speed gesture even for irregular timestamps.
  // Taper at the edges instead of borrowing a pose across a closure.
  const det = sum * second - first * first;
  if (det > 1e-5 && left > 0 && right > 0) {
    const support = Math.min(1, left / 14, right / 14);
    const [a, b] = [neutral[0], neutral[10]];
    const width = Math.max(1e-4, Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]));
    let velocity = 0;
    for (const point of window) {
      velocity += (aperture(point.frame, width) * point.w * (sum * point.t - first)) / det;
      point.w *= (second - first * point.t) / det;
    }
    // Audio trajectories already have a separate syllable pulse below the
    // display frame rate. Smooth the encoder's two alternating phases more
    // strongly without flattening the vowel or delaying a lip closure.
    const blend = (f.phonation ? 0.88 : 0.64) * support;
    f.p = f.p.map((p, j) => {
      const fit: typeof p = [0, 0, 0];
      for (const { frame, w } of window) {
        const q = frame.p[j];
        for (let k = 0; k < 3; k++) fit[k] += w * q[k];
      }
      for (let k = 0; k < 3; k++) fit[k] = p[k] + blend * (fit[k] - p[k]);
      return fit;
    });
    f.apertureVelocity = support * Math.tanh(700 * velocity);
  }
  return f;
}
