import type { Demo } from './types.js';

const clamp = (x: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, x));
function smooth(x: number) {
  const t = clamp(x, 0, 1);
  return t * t * (3 - 2 * t);
}

// 10 ms windows. Keep unvoiced fricatives in the audible span, but do
// not mistake their noisy burst for the beginning of a vowel.
function energy(samples: Float32Array) {
  const rms: number[] = [],
    crossings: number[] = [];
  let peak = 0;
  for (let i = 0; i < samples.length; i += 160) {
    let sum = 0,
      changes = 0;
    const end = Math.min(samples.length, i + 160);
    for (let j = i; j < end; j++) {
      sum += samples[j] ** 2;
      if (j && samples[j - 1] * samples[j] < 0) changes++;
    }
    const value = Math.sqrt(sum / 160);
    rms.push(value);
    peak = Math.max(value, peak);
    crossings.push(changes / 160);
  }
  if (peak < 0.0001) return null;
  const audible = (value: number) => value > peak * 0.028;
  const first = rms.findIndex(audible),
    last = rms.findLastIndex(audible);
  if (last - first < 5) return null;
  const voiced = rms.map((value, i) => value > peak * 0.17 && crossings[i] < 0.24);
  const begin = voiced.findIndex((yes, i) => yes && voiced[i + 1]);
  const finish = voiced.findLastIndex((yes, i) => yes && voiced[i - 1]);
  return { rms, peak, crossings, first, last, begin, finish };
}

// Piecewise monotone mapping from a recording to the phoneme guide. Use
// acoustic landmarks only when the guide actually contains a vowel.
export function demoTiming(samples: Float32Array, guide: Demo, checked: boolean) {
  const signal = energy(samples);
  if (!signal || !guide.lips.length || guide.lips.length !== guide.tongue.length) return null;
  const { rms, peak, crossings, first, last, begin, finish } = signal;
  const lastIndex = guide.lips.length - 1,
    step = guide.stepMs ?? 20;
  const onset = guide.landmarks?.onset ?? '',
    coda = guide.landmarks?.coda ?? '';
  const labiodental = onset === 'f' || onset === 'v';
  // A weak fricative can be quieter than the energy gate. Use the
  // available lead-in without moving the recorded vowel downstream.
  const start = Math.max(0, first - (labiodental ? 9 : 5)),
    end = Math.min(rms.length - 1, last + 7);
  const knots = [[start, 0]];
  const add = (at: number, pose: number) => {
    const [x, y] = knots.at(-1)!;
    if (at > x && at < end && pose > y && pose < lastIndex) knots.push([at, pose]);
  };
  const vowel = guide.landmarks?.vowels;
  const source = (ms: number) => ms / step - 0.5;
  const linear = (index: number) => start + ((end - start) * index) / lastIndex;
  let rise = 5.5,
    release = -1,
    cutoff = -1;
  if (lastIndex > 0 && vowel?.length && begin >= 0 && finish - begin >= 3) {
    const attack = source(vowel[0][0]);
    const tail = source(vowel.at(-1)![1]);
    // Nasals, liquids and glides are themselves voiced. Retain the
    // duration estimate for them rather than collapsing their constriction.
    const voicedOnset = ['m', 'n', 'ŋ', 'l', 'j', 'w', 'ɹ', 'ʐ'].includes(onset);
    if (attack > 0) {
      const minHold = attack >= 2 && !voicedOnset ? 5 : 3.5;
      release = clamp(voicedOnset ? linear(attack) : begin - 1, start + minHold, finish - 2);
      if (attack >= 2 && !voicedOnset) {
        const duration = release - start;
        // On a clipped recording, reach the constriction before fading
        // into the vowel. Keep an exact labiodental contact knot even
        // when the compressed 20 ms guide falls between 10 ms samples.
        rise = clamp(duration * 0.37, 1.5, 5.5);
        if (labiodental && duration >= 3) {
          let peak = 0;
          for (let i = 1; i < Math.min(attack, guide.lips.length); i++)
            if (guide.lips[i][3] > guide.lips[peak][3]) peak = i;
          const touch = Math.round(start + duration * 0.54);
          add(touch, peak);
          rise = Math.min(rise, touch - start);
        }
      }
      add(release, attack);
      if (!voicedOnset && tail - attack > 5) {
        // Keep the burst short even when the recorded vowel is sustained.
        add(release + Math.min(4, (finish - release) * 0.32), attack + 1.9);
      }
    }
    // Locate the weak/noisy region between two syllables in words
    // such as "teacher" and "about".
    for (let i = 1; i < vowel.length; i++) {
      const middle = source((vowel[i - 1][1] + vowel[i][0]) * 0.5);
      const expected = linear(middle);
      const radius = Math.min(10, Math.round(0.22 * (last - first)));
      let at = expected,
        best = Infinity;
      for (
        let j = Math.max(begin + 2, Math.ceil(expected - radius));
        j <= Math.min(finish - 2, expected + radius);
        j++
      ) {
        const score = rms[j] / peak - Math.min(0.4, crossings[j]) + 0.02 * Math.abs(j - expected);
        if (score < best) {
          best = score;
          at = j;
        }
      }
      add(at, middle);
    }
    if (tail < lastIndex - 1 && !['m', 'n', 'ŋ', 'ɹ'].includes(coda)) {
      cutoff = clamp(finish - (checked ? 1.5 : 0), Math.max(start + 3, release + 3), end - 2);
      add(cutoff, tail);
    }
  }
  knots.push([end, lastIndex]);
  let next = 1;
  // Slow pressure changes within a sustained vowel. Average across 70 ms
  // so pitch cycles cannot produce frame-to-frame jaw chatter.
  const rows = rms.map((_, i) => {
    while (next < knots.length - 1 && i > knots[next][0]) next++;
    const [from, a] = knots[next - 1],
      [to, b] = knots[next];
    const index = a + (b - a) * clamp((i - from) / (to - from), 0, 1);
    const gain = smooth((i - start) / rise) * smooth((end - i) / 6);
    let level = 0;
    for (let j = -3; j <= 3; j++) level += (rms[i + j] ?? 0) * (4 - Math.abs(j));
    const voiced = begin >= 0 && i >= begin - 2 && i <= finish + 2;
    const intensity = voiced ? Math.sqrt(clamp(level / (16 * peak), 0, 1)) : 0;
    const closure = checked && cutoff >= 0 ? smooth((i - cutoff + 2) / 4) : 0;
    return { index, gain, closure, intensity };
  });
  return { rows, start, end, release, cutoff, begin, finish };
}

export function alignDemo(samples: Float32Array, guide: Demo, checked: boolean) {
  const timing = demoTiming(samples, guide, checked);
  if (!timing) return null;
  const { rows, start, end } = timing;
  const remap = (poses: number[][], neutral: number[]) =>
    rows.map(({ index, gain }) => {
      const a = Math.floor(index),
        b = Math.min(poses.length - 1, a + 1);
      return poses[a].map((v, k) => neutral[k] + (v + (poses[b][k] - v) * (index - a) - neutral[k]) * gain);
    });
  // Anticipate rounding and tongue placements without pulling jaw release
  // across a closure. A final unreleased stop has no following vowel.
  const tongueGuide = remap(guide.tongue, [0.08, 0.12, 0.13, 0.1]);
  const lead = (poses: number[][], channels: number[]) =>
    poses.map((row, i) =>
      row.map((value, k) => {
        if (!channels.includes(k) || i <= start || i >= end - 4 || rows[i].closure > 0) return value;
        const next = poses[i + 2][k],
          future = poses[i + 4][k];
        const hold = poses === tongueGuide && i < timing.release && value > 0.68;
        const weight = Math.min(1, Math.abs(future - value) * 6) * (hold ? 0.24 : 1);
        return value + weight * (0.24 * (next - value) + 0.12 * (future - value));
      }),
    );
  const lips = lead(remap(guide.lips, [0, 1, 0, 0]), [1, 2]);
  const tongue = lead(tongueGuide, [0, 1, 2]);
  const coda = guide.landmarks?.coda;
  if (checked)
    rows.forEach(({ closure, gain }, i) => {
      if (coda === 'p') lips[i][0] *= 1 - closure;
      else if (coda === 't' || coda === 'k') {
        const channel = coda === 't' ? 0 : 2;
        tongue[i][channel] += closure * (0.94 * gain - tongue[i][channel]);
        lips[i][0] += closure * (Math.min(lips[i][0], 0.053 * gain) - lips[i][0]);
      }
    });
  const bilabial = ['b', 'p', 'm'].includes(guide.landmarks?.onset ?? '');
  const smoothLips = lips.map((row, i) => {
    const { intensity, closure } = rows[i];
    const [gap, width, purse, contact] = row;
    const filter = (channel: number) => {
      const before = lips[i - 1]?.[channel] ?? row[channel];
      const after = lips[i + 1]?.[channel] ?? row[channel];
      const shoulders = (lips[i - 2]?.[channel] ?? before) + (lips[i + 2]?.[channel] ?? after);
      return 0.4 * row[channel] + 0.23 * (before + after) + 0.07 * shoulders;
    };
    const open = gap <= 0.001 || i <= start || i >= end ? 0 : filter(0) * (0.918 + 0.082 * intensity);
    const release = timing.release - i;
    const jawPrep =
      bilabial && release >= 0 && release < 7
        ? 0.023 * smooth((7 - release) / 4) * smooth(release / 2) * rows[i].gain
        : 0;
    const mix = rows[i].gain * (1 - closure);
    return [open, width + (filter(1) - width) * mix, purse + (filter(2) - purse) * mix, contact, jawPrep];
  });
  return { lips: smoothLips, tongue, stepMs: 10 };
}
