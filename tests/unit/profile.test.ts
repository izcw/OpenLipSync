import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame, Track } from '../../src/web/openlipsync.ts';
import { lastFrame, sampleSpeech, decodeTrack } from '../../src/web/profile.ts';
import { guideMovement, speechExposure } from '../../src/web/speech.ts';
import { articulate } from '../../src/web/articulation.ts';

function sample(gap: number): Frame {
  return {
    p: [[0, gap, 0]],
    r: [1, 0, 0, 0, 1, 0, 0, 0, 1],
    scale: 1,
    origin: [0.5, 0.5],
    guideLips: [gap, 1, 0, 0],
  };
}

test('timeline clamps at the ends and selects the latest exact timestamp', () => {
  const times = [20, 40, 40, 80];
  assert.deepEqual(
    [0, 20, 30, 40, 55, 110].map((t) => lastFrame(times, t)),
    [0, 0, 0, 2, 2, 3],
  );
});

test('speech envelope protects closure without changing source frames', () => {
  const rest = sample(0),
    open = sample(0.2);
  const track: Track = {
    neutral: rest.p,
    times: [0, 20, 40, 60, 80, 100, 120],
    frames: [rest, open, open, open, open, open, rest],
  };
  const before = structuredClone(track);
  assert.deepEqual(
    track.times.map((t, i) => sampleSpeech(track, i, t)?.speechEnvelope),
    [0, 1 / 3, 2 / 3, 1, 2 / 3, 1 / 3, 0],
  );
  assert.deepEqual(track, before);
});

test('an isolated prediction in a pause stays silent, including interpolated samples', () => {
  const guided = (gap: number): Frame => ({
    ...sample(0.08),
    guideGap: 0.08,
    p: Array.from({ length: 40 }, (_, i) => [i === 10 ? 1 : 0, i === 35 ? gap : 0, 0]),
  });
  const rest = guided(0),
    open = guided(0.19);
  const track: Track = {
    neutral: rest.p,
    frames: [rest, rest, open, rest, rest],
    times: [0, 20, 40, 60, 80],
  };
  const before = structuredClone(track);
  for (let t = 20; t <= 60; t += 5) {
    const frame = sampleSpeech(track, lastFrame(track.times, t), t)!;
    assert.equal(frame.speechEnvelope, 0);
    assert.deepEqual(frame.p, rest.p);
  }
  assert.deepEqual(track, before);

  // Preserve a short voiced run, bilabial contact, partial stream, missing
  // sample, explicit envelope, unannotated speech and lower-rate tracks.
  for (const neighbor of [
    open,
    { ...open, guideGap: 0, guideLips: [0, 1, 0, 0] },
    null,
    { ...rest, occluded: true },
  ]) {
    assert.ok(
      sampleSpeech({ ...track, frames: [rest, rest, open, neighbor, rest] }, 2, 40)!.speechEnvelope! > 0,
    );
  }
  for (const input of [
    { ...track, frames: track.frames.slice(0, 4), times: track.times.slice(0, 4) },
    { ...track, times: [0, 40, 80, 120, 160] },
    { ...track, frames: [rest, rest, { ...open, speechEnvelope: 1 }, rest, rest] },
    { ...track, frames: [rest, rest, { ...open, guideGap: undefined }, rest, rest] },
  ]) {
    assert.ok(sampleSpeech(input, 2, input.times[2])!.speechEnvelope! > 0);
  }
});

test('interpolates continuous frames and leaves discontinuities alone', () => {
  const track: Track = {
    neutral: sample(0).p,
    times: [0, 20, 160, 180],
    frames: [sample(0.1), sample(0.3), sample(0.2), null],
  };
  assert.equal(sampleSpeech(track, 0, 10)?.p[0][1], 0.2);
  assert.equal(sampleSpeech(track, 1, 100)?.p[0][1], 0.3);
  assert.equal(sampleSpeech(track, 3, 180), null);
});

test('Mandarin narrow sibilants stay close while the open vowel releases the jaw', () => {
  const sh = [0.09, 1, 0, 0],
    ba = [0.28, 1, 0, 0],
    xi = [0.11, 1.2, 0, 0];
  articulate('zh-CN', 'sh', [0.6, 0.4, 0.1, -0.4], sh);
  articulate('zh-CN', 'b', [0.08, 0.1, 0.1, 0], ba);
  articulate('zh-CN', 'x', [0.1, 0.7, 0.2, 0.1], xi);
  assert(sh[4] < 0.025 && ba[4] > 0.14);
  assert(xi[1] < 1.03 && xi[0] < 0.1);
});

test('a sealed consonant blocks anticipation even when the acoustic pose is open', () => {
  const a = sample(0.1),
    b = sample(0.24),
    c = sample(0.15);
  a.tongue = [0.1, 0.2, 0.3, 0.4];
  c.tongue = [0.8, 0.6, 0.5, -0.1];
  c.guideLips = [0.15, 0.75, 0.11, 0];
  b.guideGap = 0;
  b.guideLips = [0, 1, 0, 0];
  const track: Track = { neutral: sample(0).p, frames: [a, b, b, c], times: [0, 20, 40, 60] };
  const pose = sampleSpeech(track, 0, 0)!;
  assert.deepEqual(pose.tongue, a.tongue);
  assert.equal(pose.dentalGuide?.[2], 0);
  assert.equal(sampleSpeech(track, 1, 20)?.speechEnvelope, 0);
  assert.equal(sampleSpeech(track, 1, 32)?.speechEnvelope, 0);
  assert.equal(sampleSpeech(track, 2, 50)?.speechEnvelope, 1 / 6);
  track.frames[1] = null;
  track.frames[2] = c;
  assert.deepEqual(sampleSpeech(track, 0, 0)?.tongue, a.tongue);
  assert.equal(sampleSpeech(track, 0, 0)?.dentalGuide?.[2], 0);
});

test('vowel rounding moves corners, contact hides lower crowns and opening differs from return', () => {
  const f = sample(0.12);
  f.guideLips = [0.12, 0.72, 0.115, 0];
  const round = guideMovement(f, 'zh-CN')!;
  assert(round.stretch < -0.1 && round.stretch >= -0.18);
  const covered = speechExposure(f, [], 0.16);
  f.guideLips = [0.12, 1, 0, 0];
  const release = speechExposure({ ...f, apertureVelocity: 1 }, [], 0.16);
  const returning = speechExposure({ ...f, apertureVelocity: -1 }, [], 0.16);
  assert(release.lower > returning.lower && returning.lower > covered.lower);
  assert(release.upper < returning.upper && release.upper > covered.upper);
  f.guideLips = [0.08, 0.99, 0, 1];
  assert.equal(guideMovement(f, 'en-US')!.contact, 1);
  assert(speechExposure(f, [], 0.16).lower < 0.02);
  f.guideLips = [0.12, 1, NaN, 0];
  assert.equal(guideMovement(f, 'en-US'), null);
});

test('sampling is continuous between timestamps and damps alternating encoder phases without delaying ramps', () => {
  const times = [0, 20, 38, 60, 80, 100, 120, 140, 160, 183, 200, 223, 240];
  const points = (gap: number): Frame['p'] =>
    Array.from({ length: 40 }, (_, i) => [i / 10, i === 35 ? gap : 0, 0]);
  const frames: Frame[] = times.map((t, j) => ({
    ...sample(0.08 + t * 0.001),
    p: points(0.08 + t * 0.001),
    tongue: [(j % 2) * 0.4, 0, 0, 0],
  }));
  const track = { frames, times, neutral: points(0) };
  const at = (t: number) => sampleSpeech(track, lastFrame(times, t), t)!;
  for (let t = 70; t < 161; t += 1) assert(Math.abs(at(t).p[35][1] - (0.08 + t * 0.001)) < 1e-8);
  frames.forEach((f, j) => {
    f.p[35][1] += (j % 2 ? 1 : -1) * 0.028;
  });
  const center = at(100);
  assert(Math.abs(center.p[35][1] - 0.18) < 0.016);
  const before = structuredClone(track);
  for (let t = 65; t < 178; t++) {
    const l = at(t - 0.001),
      r = at(t + 0.001);
    assert(Math.abs(l.p[35][1] - r.p[35][1]) < 0.00002);
    assert(Math.abs(l.tongue![0] - r.tongue![0]) < 0.0001);
    assert(Math.abs(l.apertureVelocity! - r.apertureVelocity!) < 0.0002);
  }
  assert.deepEqual(track, before);
});

test('decoded JSON is checked once, retaining missing frames and duplicate times', () => {
  const frame = sample(0.2);
  frame.p = Array.from({ length: 40 }, (_, i) => [i * 0.01, 0, 0]);
  const track: Track = { times: [0, 0, 20], frames: [null, frame, frame], neutral: frame.p };
  assert.equal(decodeTrack(track), track);
  for (const times of [
    [0, 20, 19],
    [NaN, 0, 20],
    [-1, 0, 20],
    [0, 1],
  ]) {
    assert.throws(() => decodeTrack({ ...track, times }), /track time/);
  }
  assert.throws(() => decodeTrack({ ...track, neutral: new Array(40) }), /neutral/);
  for (const bad of [
    { p: new Array(40) },
    { origin: [0, Infinity] },
    { tongue: [0, 1, 2] },
    { scale: 0 },
    { expression: [0, 1] },
    { tissue: [[1, 2, 3]] },
    { language: 'unknown' },
    { guideGap: NaN },
    { guideLips: [1, 2, 3] },
  ]) {
    assert.throws(
      () => decodeTrack({ ...track, frames: [null, frame, { ...frame, ...bad }] }),
      /frame at index 2/,
    );
  }
});

test('speech transitions cover hard gates without delaying small openings or breaking a seal', () => {
  const pose = (gap: number) => {
    const f = sample(gap);
    f.p = Array.from({ length: 40 }, (_, i): [number, number, number] => [
      i === 10 ? 1 : 0,
      i === 35 ? gap : 0,
      0,
    ]);
    return f;
  };
  const rest = pose(0);
  const at = (gap: number, t: number) => {
    const open = pose(gap);
    const track: Track = {
      neutral: rest.p,
      times: Array.from({ length: 11 }, (_, i) => i * 20),
      frames: [rest, ...Array<Frame>(9).fill(open), rest],
    };
    return sampleSpeech(track, lastFrame(track.times, t), t)!.speechEnvelope!;
  };
  for (const gap of [0.065, 0.15, 0.25]) {
    assert.equal(at(gap, 0), 0);
    assert.equal(at(gap, 100), 1);
    assert.equal(at(gap, 200), 0);
    for (let t = 1; t <= 100; t++) {
      const a = at(gap, t);
      assert(Math.abs(a - at(gap, 200 - t)) < 1e-9);
      assert(a >= at(gap, t - 1) && a - at(gap, t - 1) <= 1 / 60 + 1e-9);
    }
  }
  assert.equal(at(0.065, 60), 1);
  assert(at(0.25, 60) < at(0.15, 60));
  assert.equal(at(0.25, 82), 1);
});
