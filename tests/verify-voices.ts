import { evidence } from '../scripts/workspace.mts';
import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
(async () => {
  const b = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await b.newPage({ viewport: { width: 1600, height: 990 } });
    p.setDefaultTimeout(12000);
    p.on('pageerror', (e) => console.error(e));
    await p.goto('http://127.0.0.1:18779/');
    const ready = () =>
      p.waitForFunction(() => document.querySelector<HTMLElement>('#state')!.textContent.includes('就绪'));
    await ready();
    const info = await p.evaluate(async () => {
      const { prepareDemo, articulate } = await import('./demo.js');
      const counts: Record<string, number> = {};
      for (const lang of ['en-US', 'yue-HK'] as const) {
        const groups = await (await fetch('/api/articulation?language=' + lang)).json();
        for (const key of Object.keys(Object.assign({}, ...Object.values(groups)))) {
          const demo = await prepareDemo(lang, key, {
            hint: '',
            audio: '',
            tongue: [[0, 0, 0, 0]],
            lips: [[0, 1, 0, 0]],
          });
          if (!demo.audio?.endsWith('.mp3')) throw Error(lang + ' ' + key);
          counts[lang] = (counts[lang] || 0) + 1;
        }
      }
      const x = await prepareDemo('zh-CN', 'x', await (await fetch('/api/articulation/x')).json());
      const before = Math.max(...x.lips.map((l) => l[1]));
      x.lips.forEach((l, i) => articulate('zh-CN', 'x', x.tongue[i], l));
      return { counts, before, after: Math.max(...x.lips.map((l) => l[1])) };
    });
    console.log(info);
    assert(info.after < 1.03);
    assert.equal(await p.getAttribute('#demo', 'aria-pressed'), 'true');
    await p.click('#star');
    await p.waitForSelector('#star[aria-pressed=true]');
    await p.click('[data-phone=x]');
    await p.waitForFunction(() => document.querySelector<HTMLInputElement>('#phase')!.valueAsNumber > 4);
    await p.locator('#phase').evaluate((el: HTMLInputElement) => {
      el.value = '55';
      el.dispatchEvent(new Event('input'));
    });
    const shots: Buffer[] = [],
      models: Buffer[] = [];
    for (const mode of ['actor', 'none', 'reference']) {
      await p.check(`#follow input[value="${mode}"]`);
      await p.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
      );
      shots.push(await p.locator('#result').screenshot());
      models.push(await p.locator('#mesh').screenshot());
    }
    assert(shots.every((s) => s.equals(shots[0])));
    assert(!models[0].equals(models[1]) && !models[1].equals(models[2]));
    await p.locator('.panels').screenshot({ path: evidence + '/联动-x.png' });
    await p.reload();
    await ready();
    assert.equal(await p.inputValue('#follow input:checked'), 'reference');
    for (const [tab, key, clip] of [
      ['enTab', 'i', 'feet'],
      ['yueTab', 'b', 'baa1'],
    ]) {
      await p.click('#' + tab);
      await p.click('[data-phone="' + key + '"]');
      await p.waitForFunction((s) => {
        const v = document.querySelector<HTMLAudioElement>('#demoVoice')!;
        return v.src.endsWith(s + '.mp3') && v.currentTime > 0;
      }, clip);
    }
    console.log('pose isolation, selection, persistence, playback OK');
  } finally {
    await b.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
