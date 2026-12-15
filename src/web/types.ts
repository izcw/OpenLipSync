import type { Frame, Point } from './openlipsync.js';
export type Contour = number[][];
export type RigFrame = Omit<Partial<Frame>, 'p' | 'tongue'> & { p: Contour; tongue?: number[] };
export interface NoseProfile {
  step: number;
  relief: number[];
  baseBehindLip: number;
}
export interface Nose {
  cols: number;
  rows: number;
  top: number;
  depth: number[];
  profile?: NoseProfile;
}
export type TextureImage = (HTMLImageElement | HTMLVideoElement | HTMLCanvasElement) & {
  revision?: number;
  mediaTime?: number;
};
export interface Portrait extends Frame {
  meshLipImage?: HTMLImageElement;
  nasalSurface?: Nose;
  image: TextureImage;
  width: number;
  height: number;
  skin?: Point[];
  file?: string;
}
export interface MaterialSample extends Portrait {
  image: HTMLImageElement;
  file: string;
}
export type Projection = (point: number[]) => number[];
export interface ToothTone {
  color: number[];
  curve: number | null;
}
export type DentalProfile = (ToothTone | null)[];
export interface Demo {
  lips: number[][];
  tongue: number[][];
  hint: string;
  audio: string;
  stepMs?: number;
  landmarks?: { vowels: [number, number][]; onset: string; coda: string };
}
