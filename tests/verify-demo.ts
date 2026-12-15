import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { evidence, portraits } from '../scripts/workspace.mts';
const out = evidence + path.sep;
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
  try {
    const p = await browser.newPage({ viewport: { width: 1600, height: 990 } });
    p.setDefaultTimeout(10000);
    p.on('pageerror', (e) => console.error(e.message));
    await p.goto('http://127.0.0.1:18779/');
    const ready = () =>
      p.waitForFunction(() => document.querySelector<HTMLElement>('#state')!.textContent.includes('就绪'));
    await ready();
    await p.click('#openAssets');
    assert.equal(await p.locator('#assetCards img').count(), 10);
    await p.locator('#assets').screenshot({ path: out + '人物口型素材.png' });
    await p.locator('#assetCards button').first().click();
    await p.click('#lightbox button');
    await p.click('#closeAssets');
    await p.check('#slowDemo');
    await p.uncheck('#tongueGrid');
    for (const k of ['sh', 'b']) {
      await p.click('[data-phone="' + k + '"]');
      await p.waitForFunction(
        (k) =>
          document.querySelector<HTMLAudioElement>('#demoVoice')!.src.endsWith(k + '.mp3') &&
          !document.querySelector<HTMLAudioElement>('#demoVoice')!.paused,
        k === 'sh' ? 'shi1' : 'ba1',
      );
      assert.equal(await p.locator('#demoVoice').evaluate((v: HTMLAudioElement) => v.playbackRate), 0.65);
      const shot = async (t: number) => {
        await p.locator('#phase').evaluate((el: HTMLInputElement, t) => {
          el.value = String(t);
          el.dispatchEvent(new Event('input'));
        }, t);
        await p.evaluate(
          () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(() => r(true)))),
        );
        return p.locator('#result').screenshot();
      };
      const closed = await shot(0),
        open = await shot(55);
      assert(!open.equals(closed));
      assert(closed.equals(await shot(100)));
      await shot(55);
      await p.locator('.panels').screenshot({ path: out + '联动-' + k + '.png' });
    }
    const dir = portraits;
    const formats = p.locator('.preview-card #personFormats');
    assert(await formats.isVisible());
    assert.match(await formats.innerText(), /1–20 张图片.*1 个视频.*透明 WebM/);
    const accepted = (await p.getAttribute('#photos', 'accept'))!.split(',');
    for (const type of ['image/*', 'video/*', '.webm']) assert(accepted.includes(type));
    const add = p.locator('#personList .add-person').first();
    for (const entry of [add, p.locator('#replacePerson')]) {
      assert.equal(await entry.getAttribute('aria-describedby'), 'personFormats');
    }
    const [chooser] = await Promise.all([p.waitForEvent('filechooser'), add.click()]);
    await chooser.setFiles(
      fs
        .readdirSync(dir)
        .sort()
        .slice(0, 4)
        .map((n) => path.join(dir, n)),
    );
    await p.waitForFunction(() => document.querySelector<HTMLElement>('#samples')!.textContent === '4 张');
    await p.reload();
    await ready();
    assert(await p.isChecked('#slowDemo'));
    assert.equal(await p.locator('#assetCards img').count(), 4);
    await p.click('#openAssets');
    const prior = await p.getAttribute('#personList [aria-pressed=true]', 'data-person');
    await p
      .locator('#assetCards input')
      .nth(2)
      .setInputFiles(path.join(dir, fs.readdirSync(dir).sort()[4]));
    await p.waitForFunction(
      (id) =>
        document.querySelector<HTMLDialogElement>('#assets')!.open &&
        document.querySelector<HTMLElement>('#personList [aria-pressed=true]')!.dataset.person !== id,
      prior,
    );
    assert.equal(await p.locator('#assetCards img').count(), 4);
    await p.click('#closeAssets');
    await p.click('#ayang');
    await p.waitForFunction(
      () => document.querySelectorAll<HTMLImageElement>('#assetCards img').length === 10,
    );
    console.log('双预览开合与复位、慢速记忆、人物素材切换通过');
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
