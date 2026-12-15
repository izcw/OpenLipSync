// Run from the lab directory after recording round1..3.mp4 in the folder below.
// Use tracking.track on each 25 fps clip and save the result as roundN.json.
// node tests/verify-frames.ts --dialogue renders the held-out third clip.
import fs from 'node:fs';
import assert from 'node:assert/strict';
Object.defineProperty(globalThis, 'document', {
  value: { createElement: () => ({ getContext: () => null }) },
});
globalThis.fetch = async (url) => {
  if (!(url instanceof URL) || url.protocol !== 'file:') throw new Error('Expected local model');
  return new Response(fs.readFileSync(url));
};
const { portraitContour, referenceContour } = (await import(
  '../dist/web/' + 'render.js'
)) as typeof import('../src/web/render.js');
const root = '../../output/口型网格实验/',
  dir = root + '验收/星云金融/';
const read = (file: string) => JSON.parse(fs.readFileSync(file, 'utf8'));
const samples = read(root + 'ayang/profile.json'),
  plates = read(root + 'action/track.json').frames;
function gap(p: number[][]) {
  const [x, y, z] = p[10].map((v, i) => v - p[0][i]);
  return ((p[35][1] - p[25][1]) * x - (p[35][0] - p[25][0]) * y) / Math.hypot(x, y) / Math.hypot(x, y, z);
}
console.log('轮次 总帧 开口MAE(%嘴宽) 小开口帧 小开口MAE(%嘴宽) 闭口帧 闭口异常');
const rows = ['round,ms,observed,mesh,portrait'];
for (let round = 1; round <= 3; round++) {
  const { frames, times, neutral } = read(dir + 'round' + round + '.json');
  const soft: number[] = [],
    rest: number[][] = [],
    all: number[] = [];
  frames.forEach((f: import('../src/web/openlipsync.js').Frame | null, i: number) => {
    if (!f) return;
    const base = plates[i % plates.length].p;
    const g = Math.max(0, gap(f.p)),
      m = gap(referenceContour(f.p, neutral, base, samples)),
      a = gap(portraitContour(f.p, neutral, base, samples, f.expression));
    rows.push([round, times[i], g, m, a].join(','));
    if (g >= 0.035 && g < 0.085) soft.push(Math.abs(a - g));
    if (g <= 0.01) rest.push([m, a]);
    all.push(Math.abs(a - g));
  });
  const mae = (x: number[]) => ((100 * x.reduce((a, b) => a + b, 0)) / x.length).toFixed(3);
  assert.ok(soft.length > 0 && rest.length > 0 && Number(mae(soft)) < 1, '小开口误差超过嘴宽的1%');
  assert.ok(
    rest.every(([m, a]) => Math.abs(m) <= 0.01 && Math.abs(a) <= 0.01),
    '闭唇残留或交叉',
  );
  console.log(
    round,
    all.length,
    mae(all),
    soft.length,
    mae(soft),
    rest.length,
    rest.filter(([m, a]) => Math.abs(m) > 0.01 || Math.abs(a) > 0.01).length,
  );
}
fs.writeFileSync(dir + 'aperture.csv', rows.join('\n'));
