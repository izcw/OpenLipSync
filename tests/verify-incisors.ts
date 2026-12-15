import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1850, height: 1060 } });
    p.setDefaultTimeout(12000);
    const ready = () =>
      p.waitForFunction(() => document.querySelector<HTMLElement>('#state')!.textContent.includes('就绪'));
    await p.goto('http://127.0.0.1:18779');
    await ready();
    for (const v of [true, false]) {
      await p.locator('#trace').setChecked(v);
      await p.reload();
      await ready();
      assert.equal(await p.isChecked('#trace'), v);
    }
    await p.uncheck('#tongueGrid');
    await p.check('#follow input[value="none"]');
    await p.click('[data-phone=t]');
    await p.waitForFunction(() => Number(document.querySelector<HTMLInputElement>('#phase')!.value) > 3);
    for (const t of [25, 55, 80]) {
      await p.locator('#phase').evaluate((el: HTMLInputElement, t) => {
        el.value = String(t);
        el.dispatchEvent(new Event('input'));
      }, t);
      await p.evaluate(
        () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
      );
      await p.locator('.panels').screenshot({ path: '../../output/口型网格实验/验收/他-' + t + '.png' });
    }
    console.log('trace persistence OK');
    for (const lang of ['zh-CN', 'en-US', 'yue-HK'] as const) {
      console.log(
        lang,
        await p.evaluate(async (lang) => {
          const { prepareDemo, articulate } = await import('./demo.js');
          const keys = Object.keys(
            Object.assign(
              {},
              ...Object.values(await (await fetch('/api/articulation?language=' + lang)).json()),
            ),
          );
          let rows = 0;
          for (const key of keys) {
            const data = await (
              await fetch('/api/articulation/' + encodeURIComponent(key) + '?language=' + lang)
            ).json();
            const d = await prepareDemo(lang, key, data);
            d.lips.forEach((l, i) => {
              articulate(lang, key, d.tongue[i], l);
              if (!l.every(Number.isFinite) || l[4] < 0 || l[4] > 0.48) throw Error(key + ' ' + i);
              rows++;
            });
          }
          return [keys.length, rows];
        }, lang),
      );
    }
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
