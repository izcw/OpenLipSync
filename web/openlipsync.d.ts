export const version: '1.0.0';
export const apiVersion: 1;
export type Quality = 'basic' | 'balanced' | 'detail';
export const qualities: readonly Quality[];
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
}
export interface Track {
  times: number[];
  frames: (Frame | null)[];
  neutral: Point[];
  actorFile?: string;
}
export interface Actor {
  video: HTMLVideoElement;
  track: Track;
  timeMs: number;
}
export type Input = {actor?: Actor} & (
  {pose?: Pose; track?: never} |
  {track: Track; timeMs: number; source?: 'speech' | 'video'; pose?: never}
);
export interface Player {
  draw(input?: Input): boolean;
  setQuality(quality: Quality): void;
  dispose(): void;
}
export function loadTrack(url: URL | string): Promise<Track>;
export function createOpenLipSync(options: {
  canvas: HTMLCanvasElement;
  profile?: URL | string;
  quality?: Quality;
}): Promise<Player>;
