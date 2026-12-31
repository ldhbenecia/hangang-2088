import { expect, test } from '@playwright/test';
import { WAIT_MS, app, waitForCity } from './helpers';

test('finds a place by its first consonants and flies there', async ({ page }) => {
  test.setTimeout(180_000);
  const asked: string[] = [];
  page.on('request', (r) => {
    if (r.url().includes('search.json')) asked.push(r.url());
  });
  await page.goto(app('world=real&time=0.5&stats'));
  await waitForCity(page);
  expect(asked, 'the names come only when the box opens').toEqual([]);

  await page.keyboard.press('/');
  const input = page.locator('#place-search input');
  await expect(input).toBeFocused();
  await input.fill('ㅈㄱㅇ');
  const first = page.locator('#place-results [data-index="0"]');
  await expect(first).toContainText('역', { timeout: WAIT_MS });
  await input.fill('종각역');
  await expect(first).toContainText('종각역');
  await page.keyboard.press('Enter');
  await expect(page.locator('#place-results')).toBeHidden();
  await page.waitForFunction(
    () => {
      // 종각역은 (372, -424)
      const { mode, target } = window.__hangang!.camera();
      return mode === 'orbit' && Math.hypot(target.x - 372, target.z + 424) < 150;
    },
    undefined,
    { timeout: WAIT_MS },
  );
});
