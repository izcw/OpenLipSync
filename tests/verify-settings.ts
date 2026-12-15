import { chromium } from 'playwright-core';
import assert from 'node:assert/strict';

// Fresh browser profile and intercepted speech requests. No paid services or
// user credentials are needed, including when a local server key is set.
const browser = await chromium.launch({ channel: 'chrome', args: ['--enable-unsafe-swiftshader'] });
try {
  const page = await browser.newPage({ viewport: { width: 1440, height: 960 } });
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(e.message));
  page.setDefaultTimeout(12000);
  const attempts: { path: string; auth?: string }[] = [];
  const tokens = ['demo-test-personal-9876', 'next-test-replacement-1234'];
  const leaks: string[] = [];
  page.on('request', (req) => {
    const path = new URL(req.url()).pathname;
    if (tokens.some((t) => req.url().includes(t) || req.postData()?.includes(t))) leaks.push(path);
    if (req.headers().authorization && !['/api/speech', '/api/speech-stream'].includes(path))
      leaks.push(path);
  });
  await page.route('**/api/speech*', (route) => {
    const request = route.request();
    attempts.push({ path: new URL(request.url()).pathname, auth: request.headers().authorization });
    return route.fulfill({ status: 503, json: { detail: '离线测试 ' + attempts.length } });
  });
  const ready = async () => {
    await page.waitForFunction(
      () =>
        document.querySelector('#state')?.textContent?.includes('就绪') &&
        document.querySelector('#currentFrame')?.textContent?.includes('/'),
    );
    assert.equal(await page.getAttribute('#videoTab', 'aria-selected'), 'true');
  };
  await page.goto('http://127.0.0.1:18779/');
  await ready();
  assert.equal(await page.locator('aside').count(), 0);
  assert.equal(await page.locator('.panels > article > .stage-stats').count(), 3);
  assert.match(await page.innerText('.driver-card #coverage'), /^\d+\.\d%$/);
  assert.match(await page.innerText('.model-card #lipVertices'), /^[1-9]\d+$/);
  assert.match(await page.innerText('.model-card #oralVertices'), /^[1-9]\d+$/);
  assert.match(await page.innerText('.preview-card #portraitYaw'), /°$/);
  assert.equal(await page.locator('.preview-card #rates dd').count(), 3);
  const pose = page.locator('.model-card #follow input[name=pose]');
  assert.deepEqual(await pose.evaluateAll((nodes) => nodes.map((n) => (n as HTMLInputElement).value)), [
    'reference',
    'actor',
    'none',
  ]);
  assert.ok(await pose.first().isChecked());
  await pose.nth(1).check();
  await page.waitForFunction(
    () =>
      document.querySelector('#meshYaw')?.textContent === document.querySelector('#portraitYaw')?.textContent,
  );
  await pose.last().check();
  await page.getByText('不跟随', { exact: true }).and(page.locator('#meshYaw')).waitFor();
  await pose.first().check();
  await page.waitForFunction(() => document.querySelector('#meshYaw')?.textContent?.endsWith('°'));
  const books = page.locator('#phonePanel a[data-book]:visible');
  for (const [tab, lang, host] of [
    ['yueTab', 'yue-HK', 'hkupress.hku.hk'],
    ['enTab', 'en-US', 'iastate.pressbooks.pub'],
    ['zhTab', 'zh-CN', 'www.tup.tsinghua.edu.cn'],
  ] as const) {
    await page.click('#' + tab);
    assert.equal(await books.count(), 1);
    assert.equal(await books.getAttribute('data-book'), lang);
    assert.equal(new URL((await books.getAttribute('href'))!).hostname, host);
  }
  const input = page.locator('#apiKey');
  async function checkMask(mask: string) {
    await page.locator('#savedKey').waitFor();
    assert.equal(await page.textContent('#keyMask'), mask);
    assert.equal(await input.inputValue(), '');
    assert.ok(await input.isHidden());
    assert.ok(
      await page.evaluate(
        (keys) =>
          keys.every(
            (k) =>
              !document.documentElement.innerHTML.includes(k) && !JSON.stringify(localStorage).includes(k),
          ),
        tokens,
      ),
    );
  }
  async function attempt(button: string, auth?: string) {
    const index = attempts.length;
    await page.click(button);
    await page
      .locator('#voiceStatus.error')
      .filter({ hasText: '离线测试 ' + (index + 1) })
      .waitFor();
    assert.deepEqual(attempts[index], {
      path: button === '#speak' ? '/api/speech' : '/api/speech-stream',
      auth,
    });
  }
  await page.click('#audioTab');
  assert.equal(await input.getAttribute('type'), 'password');
  await input.fill('has spaces');
  await page.click('#saveKey');
  await page.locator('#keyError').waitFor();
  await input.fill(tokens[0]);
  await page.click('#speak');
  await page.locator('#voiceStatus.error').filter({ hasText: '请先保存' }).waitFor();
  await input.press('Enter');
  await checkMask('demo*****9876');
  await page.reload();
  await ready();
  await page.click('#audioTab');
  await checkMask('demo*****9876');
  assert.equal(attempts.length, 0);
  await attempt('#speak', 'Bearer ' + tokens[0]);
  await attempt('#live', 'Bearer ' + tokens[0]);
  await page.click('#editKey');
  assert.equal(await input.inputValue(), '');
  await input.fill(tokens[1]);
  await input.press('Escape');
  await checkMask('demo*****9876');
  await page.click('#editKey');
  await input.fill(tokens[1]);
  await page.click('#saveKey');
  await checkMask('next*****1234');
  await attempt('#live', 'Bearer ' + tokens[1]);
  await page.click('#clearKey');
  await input.waitFor();
  await page.reload();
  await ready();
  await page.click('#audioTab');
  assert.equal(await input.inputValue(), '');
  await attempt('#speak');
  await attempt('#live');
  assert.deepEqual(leaks, []);
  assert.deepEqual(errors, []);
  console.log(
    'Panel metrics, pose controls, three localized books and the offline speech key lifecycle passed',
  );
} finally {
  await browser.close();
}
