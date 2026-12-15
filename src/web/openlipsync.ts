// Public browser API. Only the host owns playback, clocks and animation scheduling.
import { stage } from './render.js';
import { loadProfile, lastFrame, sampleSpeech } from './profile.js';

export type Quality = 'basic' | 'balanced' | 'detail';

export type Tongue = [number, number, number, number];
export interface Pose {
  gap?: number;
  spread?: number;
  purse?: number;
  contact?: number;
  teeth?: number;
  tongue?: Tongue;
}
export type Point = [number, number, number];
export interface Frame {
  p: Point[];
  r: number[];
  origin: [number, number];
  scale: number;
  tongue?: Tongue;
  atRest?: boolean;
  occluded?: boolean;
  language?: Language;
  guideGap?: number;
  guideLips?: number[];
  expression?: number[];
  tissue?: number[][];
  speechEnvelope?: number;
  dentalGuide?: number[];
  /** Signed opening velocity normalized to [-1, 1], calculated from buffered speech. */
  apertureVelocity?: number;
  stableShare?: { upper: number; confidence: number };
}
export interface Track {
  times: number[];
  frames: (Frame | null)[];
  neutral: Point[];
  actorFile?: string;
  coverage?: number;
  hasAudio?: boolean;
  tongueSource?: string;
  transcript?: string;
  width?: number;
}
export interface Actor {
  video: HTMLVideoElement;
  track: Track;
  timeMs: number;
}
export type Input = { actor?: Actor } & (
  | { pose?: Pose; track?: never; timeMs?: never; source?: never }
  | { track: Track; timeMs: number; source?: 'speech' | 'video'; pose?: never }
);
export interface Player {
  draw(input?: Input): boolean;
  setQuality(quality: Quality): void;
  dispose(): void;
}
export type Language = 'zh-CN' | 'en-US' | 'yue-HK';
export interface PlayerOptions {
  canvas: HTMLCanvasElement;
  profile?: URL | string;
  quality?: Quality;
}

export const version = '1.0.0';
export const apiVersion = 1;
export const qualities: readonly Quality[] = Object.freeze(['basic', 'balanced', 'detail']);
const vector = (a: unknown, n: number) => Array.isArray(a) && a.length === n && a.every(Number.isFinite);
const contour = (a: unknown): a is Point[] =>
  Array.isArray(a) && a.length === 40 && a.every((p) => vector(p, 3));
function number(value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new RangeError('Expected ' + min + ' … ' + max);
  return value;
}

// Validate the time axis once when loading, never scan a long clip per draw.
export async function loadTrack(url: URL | string): Promise<Track> {
  const response = await fetch(url);
  if (!response.ok) throw Error('Track HTTP ' + response.status);
  const track = await response.json();
  const { times, frames } = track;
  if (
    !Array.isArray(times) ||
    !times.length ||
    !Array.isArray(frames) ||
    times.length !== frames.length ||
    times.some((v, i) => !Number.isFinite(v) || v < 0 || (i > 0 && v < times[i - 1]))
  )
    throw Error('Invalid track timeline');
  return track;
}

export async function createOpenLipSync({
  canvas,
  profile = new URL('./materials/profile.json', import.meta.url),
  quality = 'balanced',
}: PlayerOptions): Promise<Player> {
  if (!(canvas instanceof HTMLCanvasElement)) throw TypeError('Expected a dedicated canvas');
  function setQuality(value: Quality) {
    if (!qualities.includes(value)) throw RangeError('Unknown quality: ' + value);
    quality = value;
  }
  setQuality(quality);
  let samples: Awaited<ReturnType<typeof loadProfile>> | null = await loadProfile(profile);
  let renderer: ReturnType<typeof stage> | null = stage(null, canvas);
  function draw({ pose, track, timeMs = 0, actor, source = 'speech' }: Input = {}) {
    if (!renderer || !samples) throw Error('Renderer disposed');
    if (pose && track) throw TypeError('Choose pose or track');
    let target = null;
    if (actor) {
      const { video, track: motion, timeMs: stamp } = actor;
      if (!Number.isFinite(stamp) || stamp < 0) throw TypeError('Missing actor timeMs');
      if (video.readyState < 2 || video.seeking) return false;
      const frame = motion.frames[lastFrame(motion.times, stamp + 0.5)];
      if (!frame?.p) return false;
      target = { ...frame, image: video, width: video.videoWidth, height: video.videoHeight };
    }
    let neutral = samples[0].p,
      frame: Partial<Frame> & { p: Point[] } = { p: neutral },
      rest = true,
      lips: number[] | null = null,
      tongue: Tongue | null = null,
      reference = false;
    if (track) {
      number(timeMs, 0, Infinity);
      if (!contour(track.neutral)) throw TypeError('Invalid neutral contour');
      neutral = track.neutral;
      const i = lastFrame(track.times, timeMs),
        a = track.frames[i];
      if (!['speech', 'video'].includes(source)) throw RangeError('Unknown track source');
      reference = source === 'video';
      const sampled = reference ? a : sampleSpeech(track, i, timeMs);
      frame = sampled ?? { p: neutral };
      rest =
        !sampled ||
        !!frame.atRest ||
        !!frame.occluded ||
        timeMs < track.times[0] ||
        (!reference &&
          contour(frame.p) &&
          frame.p.every((p, j) => p.every((v, k) => Math.abs(v - neutral[j][k]) < 1e-6)));
      if (rest) frame = { p: neutral };
      if (!contour(frame.p)) throw TypeError('Invalid frame contour');
    } else if (pose) {
      const { gap = 0, spread = 1, purse = 0, contact = 0, teeth, tongue: shape } = pose;
      lips = [number(gap, 0, 0.55), number(spread, 0.65, 1.4), number(purse, 0, 0.15), number(contact, 0, 1)];
      if (teeth !== undefined) lips.push(number(teeth, 0, 0.48));
      if (shape !== undefined && !vector(shape, 4)) throw TypeError('Expected four tongue controls');
      tongue = shape || null;
      rest = gap <= 0.001;
    }
    renderer.draw(
      frame,
      neutral,
      samples,
      false,
      target,
      false,
      false,
      tongue,
      true,
      false,
      lips,
      rest,
      false,
      false,
      reference,
      frame.language ?? 'zh-CN',
      null,
      quality,
    );
    return true;
  }
  draw();
  return {
    draw,
    setQuality,
    dispose() {
      if (!renderer) return;
      renderer = samples = null;
      canvas.getContext('webgl')?.getExtension('WEBGL_lose_context')?.loseContext();
    },
  };
}
