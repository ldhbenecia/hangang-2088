import { expect, test } from '@playwright/test';
import {
  SETTLE_FRAMES,
  app,
  canvasStats,
  collectErrors,
  scrubTo,
  waitForCity,
  waitFrames,
} from './helpers';

// Lighting draws the sky dome, so even with the other modules still stubbed the frame has a
// time-of-day gradient. Flip back to false only if nothing renders at all.
const MODULES_RENDER = true;

test('loads with zero console errors and renders frames', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(app());
  await waitForCity(page);
  await expect(page.locator('#city-canvas')).toBeVisible();
  // lil-gui is fetched only with ?debug.
  await expect(page.locator('.lil-gui')).toHaveCount(0);
  await expect(page.locator('#clock')).toHaveText(/^\d{2}:\d{2}$/);
  // The lazily loaded panel, mini-map and zone labels are attached and the toggle is live.
  expect(await page.evaluate(() => window.__city?.ui)).toBe('ready');
  await expect(page.locator('#panel-toggle')).not.toHaveAttribute('aria-disabled');
  expect(errors).toEqual([]);
});

test('?nogui hides the control panel', async ({ page }) => {
  const errors = collectErrors(page);
  await page.goto(app('nogui&cam=street&time=0.5&rain=0'));
  await waitForCity(page);
  await expect(page.locator('.lil-gui')).toHaveCount(0);
  await expect(page.locator('#clock')).toHaveText('12:00');
  expect(errors).toEqual([]);
});

test('canvas is not blank', async ({ page }) => {
  test.fixme(!MODULES_RENDER, 'stub modules render an empty scene');
  await page.goto(app('nogui&cam=overview&time=0.9'));
  await waitForCity(page);
  const stats = await canvasStats(page);
  expect(stats.distinct).toBeGreaterThan(50);
});

test('noon is brighter than midnight', async ({ page }) => {
  test.fixme(!MODULES_RENDER, 'stub modules render an empty scene');
  // Booted at noon (checks the ?time=0.5 boot path renders a lit frame), then scrubbed to midnight.
  await page.goto(app('nogui&cam=overview&time=0.5'));
  await waitForCity(page);
  await waitFrames(page, SETTLE_FRAMES);
  const noon = await canvasStats(page);
  await scrubTo(page, 0);
  await waitFrames(page, SETTLE_FRAMES);
  const night = await canvasStats(page);
  expect(noon.mean).toBeGreaterThan(night.mean + 10);
});

test('looking straight down at the river at night is not a black screen', async ({ page }) => {
  await page.goto(app('nogui&time=0.02&weather=clear&pose=421.4,21,103.3,421.4,1,103.2'));
  await waitForCity(page);
  await waitFrames(page, SETTLE_FRAMES);
  expect((await canvasStats(page)).mean).toBeGreaterThan(2); // 0..255, 물만 보이는 자리
});

for (const [name, query] of [
  ['a forest on a rainy night', 'time=0.02&weather=rain&pose=-61,194,-271,-58,67,-300'],
  ['rooftops at dusk', 'time=0.78&pose=100,233,-475,100,13,-475'],
] as const) {
  test(`looking down at ${name} is not a black screen`, async ({ page }) => {
    await page.goto(app(`nogui&${query}`));
    await waitForCity(page);
    await waitFrames(page, SETTLE_FRAMES);
    expect((await canvasStats(page)).mean).toBeGreaterThan(7); // 채움빛이 없던 때는 4.0, 4.8이었다
  });
}
