import { expect, test, type Page } from '@playwright/test';
import { worldOf } from '../../src/core/worldFlag';
import { VIEWS } from '../../src/world/views';
import { WAIT_MS, app, collectErrors, waitForCity, waitFrames } from './helpers';

const settle = (page: Page): Promise<unknown> =>
  page.waitForFunction(
    () => window.__hangang!.camera().mode === 'orbit' && window.__city?.lod0Pending === 0,
    undefined,
    { timeout: WAIT_MS },
  );

test('flies to every view of the real map without entering a building', async ({ page }) => {
  test.setTimeout(300_000);
  const errors = collectErrors(page);
  await page.goto(app('world=real&time=0.5&stats'));
  await waitForCity(page);
  await settle(page);
  await page.evaluate(() => window.__hangang!.resetInside());
  for (const [i, v] of [...VIEWS.entries()].slice(1)) {
    await page.keyboard.press(String(i + 1));
    await page.waitForFunction(
      ([x, z]) => {
        const { position: p, mode } = window.__hangang!.camera();
        return mode === 'orbit' && Math.hypot(p.x - x, p.z - z) < 5;
      },
      [v.position.x, v.position.z] as const,
      { timeout: WAIT_MS },
    );
    const { position } = await page.evaluate(() => window.__hangang!.camera());
    expect(Math.abs(position.y - v.position.y), v.id).toBeLessThan(5);
  }
  expect(await page.evaluate(() => window.__hangang!.inside().frames)).toBe(0);
  expect(errors).toEqual([]);
});

test('goes down to the street of the real map and stays above the ground', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(app('world=real&time=0.5&stats&nogui&pose=-75,75,-560,-75,32,-640'));
  await waitForCity(page);
  await settle(page);
  await page.evaluate(() => window.__hangang!.resetInside());
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width / 2, vp.height / 2);
  for (let i = 0; i < 14; i++) await page.mouse.wheel(0, -200);
  await page.waitForFunction(() => window.__hangang!.camera().position.y < 50, undefined, {
    timeout: WAIT_MS,
  });
  await waitFrames(page, 10);
  const { position } = await page.evaluate(() => window.__hangang!.camera());
  expect(position.y).toBeGreaterThan(20); // 광화문광장의 땅은 해발 약 30 m
  expect(await page.evaluate(() => window.__hangang!.inside().frames)).toBe(0);
  await expect(page.locator('#hud-district')).toContainText('동');
});

test('shows the map credit, its full list and the way back', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(app('world=real&time=0.5&stats'));
  await waitForCity(page);
  await settle(page);
  await expect(page.locator('#district-chips [data-place]').first()).toBeAttached();
  await expect(page.locator('#map-progress')).toBeHidden();
  await page.locator('#map-credit').click();
  await expect(page.locator('#credits')).toBeVisible();
  await expect(page.locator('#credits')).toContainText('U.S. Geological Survey');
  await page.keyboard.press('Escape');
  await expect(page.locator('#credits')).toBeHidden();
  await page.locator('#panel-toggle').click();
  const toggle = page.locator('#sw-world');
  await expect(toggle).toHaveAttribute('aria-checked', 'true');
  await toggle.click();
  await page.waitForURL((u) => worldOf(u.search) === 'old');
});
