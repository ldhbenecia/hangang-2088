import { expect, test, type Page } from '@playwright/test';
import '../setup-layout';
import { CAMERA_LIMITS } from '../../src/core/query';
import { cameraFloor } from '../../src/ux/collision';
import { WAIT_MS, app, waitForCity, waitFrames } from './helpers';

type Cam = ReturnType<NonNullable<Window['__hangang']>['camera']>;

const cam = (page: Page): Promise<Cam> => page.evaluate(() => window.__hangang!.camera());
const orbit = (c: Cam): number =>
  Math.hypot(c.position.x - c.target.x, c.position.y - c.target.y, c.position.z - c.target.z);

async function drag(page: Page, dy: number): Promise<void> {
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width / 2, vp.height / 2);
  await page.mouse.down();
  await page.mouse.move(vp.width / 2, vp.height / 2 + dy, { steps: 6 });
  await page.mouse.up();
}

test('goes down to the street, looks up at the buildings and comes back up', async ({ page }) => {
  test.setTimeout(180_000);
  await page.goto(app('nogui&stats&time=0.5&pose=5.6,14,-656,-8,2,-690'));
  await waitForCity(page);
  await page.evaluate(() => window.__hangang!.resetInside());
  const vp = page.viewportSize()!;
  await page.mouse.move(vp.width / 2, vp.height / 2);
  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, -200);
  await page.waitForFunction(
    () => {
      const c = window.__hangang!.camera();
      return Math.hypot(c.position.x - c.target.x, c.position.z - c.target.z) < 12;
    },
    undefined,
    { timeout: WAIT_MS },
  );
  await waitFrames(page, 10);

  // 화면 위로 끌면 카메라가 바닥까지 내려가고, 더 끌면 수평 위를 본다
  for (let i = 0; i < 4; i++) await drag(page, -vp.height * 0.4);
  await page.waitForFunction(
    () => {
      const c = window.__hangang!.camera();
      return c.target.y > c.position.y + 0.3;
    },
    undefined,
    { timeout: WAIT_MS },
  );
  const low = await cam(page);
  const floor = cameraFloor(low.position.x, low.position.z);
  expect(low.position.y).toBeGreaterThanOrEqual(floor - 0.01);
  expect(low.position.y).toBeLessThan(floor + 6);

  for (let i = 0; i < 12; i++) await page.mouse.wheel(0, 300);
  await page.waitForFunction(
    () => {
      const c = window.__hangang!.camera();
      return c.position.y > c.target.y && c.position.y > 0;
    },
    undefined,
    { timeout: WAIT_MS },
  );
  expect(orbit(await cam(page))).toBeGreaterThan(CAMERA_LIMITS.minDistance);
  expect(await page.evaluate(() => window.__hangang!.inside().frames)).toBe(0);
});
