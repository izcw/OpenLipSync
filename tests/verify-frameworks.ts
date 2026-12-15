import assert from 'node:assert/strict';
import { chromium } from 'playwright-core';
import { createHash } from 'node:crypto';
(async () => {
  const { preview } = await import('vite');
  const server = await preview({ root: 'examples', preview: { host: '127.0.0.1', port: 0 } });
  let browser;
  try {
    browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(m.text());
    });
    await page.goto(server.resolvedUrls!.local[0]);
    const results = [];
    for (const id of ['vue', 'react']) {
      const root = page.locator('#' + id);
      const read = async () => {
        await page.waitForFunction(
          (id) => document.querySelector<HTMLCanvasElement>('#' + id + ' canvas')?.width === 910,
          id,
          { timeout: 8000 },
        );
        const pixels = await root.locator('canvas').evaluate((c: HTMLCanvasElement) => c.toDataURL());
        return createHash('sha256').update(pixels).digest('hex');
      };
      const rest = await read();
      await root.locator('input').fill('0.2');
      const opened = await read();
      assert.notEqual(rest, opened);
      for (const mode of ['basic', 'balanced', 'detail']) await root.locator('select').selectOption(mode);
      const detail = await read();
      await root.locator('button').click();
      await root.locator('canvas').waitFor({ state: 'detached' });
      await root.locator('button').click();
      assert.equal(await read(), detail);
      assert.equal(await root.locator('canvas').count(), 1);
      results.push([rest, opened, detail]);
      console.log(id, 'mount / change / unmount / remount passed');
    }
    assert.deepEqual(results[0], results[1]);
    assert.deepEqual(errors, []);
    console.log('Vue and React pixel match');
  } finally {
    await browser?.close();
    await server.close();
  }
})().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
