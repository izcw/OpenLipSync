import assert from 'node:assert/strict';
import test from 'node:test';
import { alignDemo, demoTiming } from '../../src/web/timing.ts';

function syntheticRecording() {
  const samples = new Float32Array(160 * 63);
  for (let i = 1600; i < 160 * 20; i++) samples[i] = i % 2 ? 0.15 : -0.15;
  for (let i = 160 * 20; i < 160 * 51; i++) samples[i] = 0.45 * Math.sin(i / 13);
  return samples;
}
const guide = {
  lips: Array.from({ length: 13 }, (_, i) => [i < 4 ? 0 : 0.22, 1, 0, 0]),
  tongue: Array.from({ length: 13 }, () => [0.08, 0.12, 0.13, 0.1]),
  audio: '',
  hint: '',
  stepMs: 20,
  landmarks: { vowels: [[90, 210] as [number, number]], onset: 'p', coda: 'p' },
};
test('a noisy onset stays ahead of the vowel; a bilabial coda seals the lips', () => {
  const source = syntheticRecording();
  const clock = demoTiming(source, guide, true)!;
  assert.equal(clock.begin, 20);
  assert.equal(clock.finish, 50);
  assert.ok(clock.rows.every((r, i, rows) => i === 0 || r.index >= rows[i - 1].index));
  const motion = alignDemo(source, guide, true)!;
  assert.equal(motion.lips[0][0], 0);
  assert.ok(motion.lips[15][4] > 0);
  assert.ok(motion.lips[28][0] > 0.2);
  assert.equal(motion.lips[51][0], 0);
  assert.equal(motion.lips.at(-1)![0], 0);
});
test('checked tongue-tip and tongue-body stops diverge before the recording finishes', () => {
  for (const coda of ['t', 'k']) {
    const motion = alignDemo(
      syntheticRecording(),
      {
        ...guide,
        landmarks: { ...guide.landmarks, coda },
      },
      true,
    )!;
    const [tip, , body] = motion.tongue[51];
    assert.ok(coda === 't' ? tip > 0.8 && body < 0.2 : body > 0.8 && tip < 0.2);
    assert.ok(motion.lips[51][0] < 0.08);
  }
});
test('silent or too short a recording retains the original guide', () => {
  assert.equal(alignDemo(new Float32Array(2560), guide, false), null);
  assert.equal(alignDemo(new Float32Array(400).fill(0.2), guide, false), null);
});

test('a short /f/ or /v/ keeps its contact peak before vowel release', () => {
  for (const onset of ['f', 'v']) {
    for (const begin of [4, 14, 19]) {
      const samples = new Float32Array(160 * 54);
      for (let n = begin * 160; n < 160 * 44; n++) samples[n] = 0.4 * Math.sin(n / 13);
      const clip = {
        ...guide,
        landmarks: { ...guide.landmarks, onset, coda: 'a' },
        lips: guide.lips.map((row, i) => [
          i < 4 ? 0.06 : row[0],
          1,
          0,
          [0.28, 0.74, 0.85, 0.72, 0.26, 0.07][i] ?? 0,
        ]),
      };
      const motion = alignDemo(samples, clip, false)!;
      const values = motion.lips.map((x) => x[3]);
      assert.equal(values[0], 0);
      assert.equal(values.at(-1), 0);
      assert.equal(Math.max(...values), 0.85);
      assert.ok(values.indexOf(0.85) < begin);
      assert.ok(motion.lips[begin + 6][0] > 0.18);
    }
  }
});
