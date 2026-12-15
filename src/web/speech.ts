import type { Language } from './openlipsync.js';
import type { RigFrame } from './types.js';

const clip = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const smoothStep = (x: number) => x * x * (3 - 2 * x);
const ease = (x: number) => smoothStep(clip(x, 0, 1));
const width = (p: number[][]) => Math.hypot(p[10][0] - p[0][0], p[10][1] - p[0][1], p[10][2] - p[0][2]);

// Gap and width are relative to a resting mouth width. The same gesture
// uses the same distribution in every language. Broad vowels recruit the
// jaw; spread vowels and smiles lift the upper rim more than pursed ones.
export function openingShare(
  [gap, span = 1, purse = 0, contact = 0]: number[],
  expression: number[] = [],
  tongue: number[] = [],
) {
  const smile =
    ((expression[0] || 0) + (expression[1] || 0) - (expression[2] || 0) - (expression[3] || 0)) * 0.5;
  const spread = Math.tanh((span - 1) / 0.115);
  const round = clip(purse / 0.12 + (expression[8] || 0) * 0.6, 0, 1);
  const blade = (tongue[1] ?? 0.12) - 0.12;
  return clip(
    0.408 - 0.31 * gap + 0.095 * spread - 0.047 * round + 0.11 * smile + 0.045 * blade - 0.06 * contact,
    0.21,
    0.49,
  );
}
// Visible crown heights in resting mouth widths. Use continuous articulation
// cues so transitions also work for blended phones and unlabelled tracks.
export function speechExposure(frame: RigFrame, neutral: number[][], gap: number) {
  const [guide, span, purse, contact] = frame.dentalGuide ?? frame.guideLips ?? [];
  const spread = clip(((span ?? width(frame.p) / Math.max(0.001, width(neutral))) - 1) / 0.13, 0, 1);
  const round = clip((purse ?? (frame.expression?.[8] ?? 0) * 0.1) / 0.1, 0, 1);
  const bite = ease(((contact ?? 0) - 0.235) / 0.52);
  const tongue = frame.tongue ?? [];
  const blade = clip(Math.max(tongue[0] ?? 0, tongue[1] ?? 0) - 0.2, 0, 0.8);
  const smile = clip(((frame.expression?.[0] ?? 0) + (frame.expression?.[1] ?? 0)) * 0.5, 0, 1);
  const open = smoothStep(clip((gap - 0.09) / 0.19, 0, 1));
  const narrow = 1 - smoothStep(clip(((guide ?? gap) - 0.045) / 0.09, 0, 1));
  const show = spread * 0.055 + blade * 0.05 + smile * 0.045;
  // Jaw motion and lip motion do not peak together. Uncover the lower
  // edge slightly on release and let the lip rise first on the return.
  const speed = clip(frame.apertureVelocity ?? 0, -1, 1);
  const upper =
    (0.327 - 0.091 * open + show + 0.019 * narrow + 0.035 * bite - 0.014 * speed) * (1 - 0.7 * round);
  // Frontal examples expose the lower edge most reliably on medium
  // openings. Keep it behind the lip on a purse or labiodental contact.
  const midOpen = ease((gap - 0.105) / 0.085) * (1 - ease((gap - 0.24) / 0.115));
  const lower =
    (0.204 - 0.067 * open + 0.023 * midOpen + 0.45 * show + 0.015 * narrow + 0.03 * speed) *
    (1 - 0.83 * round) *
    (1 - 0.96 * bite);
  return {
    upper: Math.min(0.066 + 0.009 * spread, gap * upper),
    lower,
    shift: 0.015 * smoothStep(clip((gap - 0.065) / 0.105, 0, 1)) * (1 - round) * (1 - bite),
  };
}

// Blend the phonetic guide with acoustic motion rather than using phoneme
// labels as discrete poses. Language-specific cues are places of articulation.
export function guideMovement(frame: RigFrame, language: Language) {
  const guide = frame.dentalGuide ?? frame.guideLips;
  if (!guide || guide.length < 4 || !guide.every(Number.isFinite)) return null;
  const [goal, span, purse, bite] = guide;
  const round = clip(purse / 0.102, 0, 1);
  const contact = ease((bite - 0.2) / 0.64);
  const active = ease((goal - 0.006) / 0.055);
  const narrow = 1 - ease((goal - 0.056) / 0.08);
  const tongue = frame.tongue;
  const dental = language === 'en-US' && tongue ? ease((tongue[3] - 0.84) / 0.12) : 0;
  const spread = span < 1 ? clip((span - 1) * 0.53, -0.135, 0) : 0.037 * Math.tanh((span - 1) * 5);
  return {
    gap: Math.max(0.065 * dental, goal),
    gain: 0.41 + 0.084 * narrow + 0.075 * round,
    stretch: (spread - 0.035 * round) * active,
    round: round * active,
    contact,
  };
}
