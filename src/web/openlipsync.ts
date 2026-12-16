// Public browser API. Only the host owns playback, clocks and animation scheduling.
import { stage, type StageInput } from './render.js';
import { projectedMouthWidth, uv } from './geometry.js';
import { loadOralModel } from './anatomy.js';
import { loadProfile, lastFrame, sampleSpeech, decodeTrack, contour, vector } from './profile.js';

/** Selects how lip material and the oral cavity are synthesized. All
 * methods resolve onto the decoded portrait's native pixel grid. */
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
  /** Local activity, vowel energy, bilabial closure and timing support (each 0..1). */
  phonation?: [number, number, number, number];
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
/** A host portrait can be calibrated separately from its mouth material library. */
export interface StillActor {
  image: HTMLImageElement;
  frame: Frame;
}
export type Input = { actor?: Actor | StillActor } & (
  | { pose?: Pose; track?: never; timeMs?: never; source?: never }
  | { track: Track; timeMs: number; source?: 'speech' | 'video'; pose?: never }
);
export interface Player {
  draw(input?: Input): boolean;
  /** Visible aperture in the last submitted portrait, not the predicted acoustic gap. */
  readonly mouthOpen: boolean;
  /** True for a neutral input. Hosts may show the original video without compositing. */
  readonly atRest: boolean;
  setQuality(quality: Quality): void;
  dispose(): void;
}
export type Language = 'zh-CN' | 'en-US' | 'yue-HK';
export interface PlayerOptions {
  canvas: HTMLCanvasElement;
  /** A fetched profile response is consumed once, preserving its final URL for relative images. */
  profile?: URL | string | Response;
  /** Set to include only for a trusted cross-origin profile and its images. */
  credentials?: RequestCredentials;
  quality?: Quality;
}

export const version = '1.0.2';
export const apiVersion = 1;
export const qualities: readonly Quality[] = Object.freeze(['basic', 'balanced', 'detail']);
function number(value: number, min: number, max: number) {
  if (!Number.isFinite(value) || value < min || value > max)
    throw new RangeError('Expected ' + min + ' … ' + max);
  return value;
}

/** Project the two mouth corners onto the actor's native pixels for inspection. */
export function locateMouth(actor: Actor | StillActor) {
  const still = 'image' in actor;
  const frame = still ? actor.frame : actor.track.frames[lastFrame(actor.track.times, actor.timeMs + 0.5)];
  const width = still ? actor.image.naturalWidth : actor.video.videoWidth;
  const height = still ? actor.image.naturalHeight : actor.video.videoHeight;
  if (!frame || !width || !height) return;
  const view = { ...frame, width, height };
  const left = uv(frame.p[0], view);
  const right = uv(frame.p[10], view);
  return {
    x: ((left[0] + right[0]) * width) / 2,
    y: ((left[1] + right[1]) * height) / 2,
    width: projectedMouthWidth(view),
  };
}

/** Validate a decoded JSON track once. Frame indices in errors are zero-based. */
export function parseTrack(value: unknown): Track {
  return decodeTrack(value);
}

export async function loadTrack(url: URL | string): Promise<Track> {
  const response = await fetch(url);
  if (!response.ok) throw Error('Track HTTP ' + response.status);
  return parseTrack(await response.json());
}

export async function createOpenLipSync({
  canvas,
  profile,
  credentials,
  quality = 'balanced',
}: PlayerOptions): Promise<Player> {
  if (!(canvas instanceof HTMLCanvasElement)) throw TypeError('Expected a dedicated canvas');
  function setQuality(value: Quality) {
    if (!qualities.includes(value)) throw RangeError('Unknown quality: ' + value);
    quality = value;
  }
  setQuality(quality);
  const loaded =
    profile === undefined
      ? import('./default-avatar.js').then(({ calibration, portrait }) => loadProfile(calibration, portrait))
      : loadProfile(profile, undefined, credentials);
  let samples: Awaited<typeof loaded> | null = (await Promise.all([loaded, loadOralModel()]))[0];
  // Keep only the most recent sampled state, never the whole animation.
  // A suspended player may not get another draw call when the GPU returns.
  let latest: StageInput | null = null;
  let videoTime = 0;
  let mouthOpen = false;
  let atRest = true;
  let renderer: ReturnType<typeof stage> | null = stage(null, canvas, () => {
    if (!renderer || !latest) return;
    const video = latest.action?.image;
    if (
      video instanceof HTMLVideoElement &&
      (video.readyState < 2 || video.seeking || video.currentTime !== videoTime)
    )
      return;
    mouthOpen = !!renderer.draw(latest);
    atRest = !!latest.resting;
  });
  function draw({ pose, track, timeMs = 0, actor, source = 'speech' }: Input = {}) {
    if (!renderer || !samples) throw Error('Renderer disposed');
    if (pose && track) throw TypeError('Choose pose or track');
    let target = null;
    if (actor && 'image' in actor) {
      const { image, frame } = actor;
      if (!image.complete || !image.naturalWidth || !image.naturalHeight) return false;
      if (
        !contour(frame.p) ||
        !vector(frame.origin, 2) ||
        !vector(frame.r, 9) ||
        !Number.isFinite(frame.scale) ||
        frame.scale <= 0
      )
        throw TypeError('Invalid portrait calibration');
      target = { ...frame, image, width: image.naturalWidth, height: image.naturalHeight };
    } else if (actor) {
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
    latest = {
      frame,
      neutral,
      samples,
      action: target,
      inspectTongue: tongue,
      inspectLips: lips,
      resting: rest,
      tongueGrid: false,
      referenceVideo: reference,
      language: frame.language ?? 'zh-CN',
      quality,
    };
    videoTime = target?.image instanceof HTMLVideoElement ? target.image.currentTime : 0;
    if (renderer.lost) return false;
    mouthOpen = !!renderer.draw(latest);
    atRest = rest;
    return true;
  }
  draw();
  return {
    draw,
    get mouthOpen() {
      return mouthOpen;
    },
    get atRest() {
      return atRest;
    },
    setQuality,
    dispose() {
      if (!renderer) return;
      renderer.dispose();
      renderer = samples = latest = null;
    },
  };
}
