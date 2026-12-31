import { expect, test } from '@playwright/test';
import { app, canvasStats, collectErrors, waitForCity, waitFrames } from './helpers';

test('?world=real boots, draws its tiles and leaves the old city out', async ({ page }) => {
  const errors = collectErrors(page);
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.goto(app('world=real&time=0.5&stats'));
  await waitForCity(page);
  await page.waitForFunction(() => window.__city?.lod0Pending === 0);
  await waitFrames(page, 2);
  expect(await page.evaluate(() => window.__city?.ready)).toBe(true);
  const triangles = await page.evaluate(() => window.__hangang?.stats().triangles ?? 0);
  expect(triangles).toBeGreaterThan(5000);
  expect((await canvasStats(page)).distinct).toBeGreaterThan(50);
  expect(requested.filter((u) => /layout\.worker|\/infra-/.test(u))).toEqual([]);
  await expect(page.locator('#map-credit')).toHaveText('© OpenStreetMap contributors');
  expect(errors).toEqual([]);
});

test('the old city does not download the new world', async ({ page }) => {
  const requested: string[] = [];
  page.on('request', (r) => requested.push(r.url()));
  await page.goto(app('nogui'));
  await waitForCity(page);
  expect(requested.filter((u) => /\/world-|tile\.worker|\/world\/v/.test(u))).toEqual([]);
});

test('the plain address opens the real map and old shared places open the old city', async ({
  page,
}) => {
  const real = page.waitForRequest(/\/world\/v0\/index\.json/);
  await page.goto('./?quality=ci');
  await real;
  const old = page.waitForRequest(/layout\.worker/);
  await page.goto('./?quality=ci&cam=street');
  await old;
});
