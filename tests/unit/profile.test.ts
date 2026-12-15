import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Frame, Track } from '../../src/web/openlipsync.ts';
import { lastFrame, sampleSpeech } from '../../src/web/profile.ts';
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
