import { expect, test, type Page } from '@playwright/test';
import { app, waitForCity, waitFrames } from './helpers';

// Floating HUD surfaces that must never cover each other. The toast is left out on purpose:
// it is a short-lived announcement drawn above everything.
const SURFACES = [
  '.hud-brand',
  '#panel-toggle',
  '#panel',
  '#hud-card',
  '#timeline',
  '#help',
  '#hud-hint',
  '.touch-pad',
  '#hud-stats',
  '.zone-label',
] as const;

interface Box {
  name: string;
  x: number;
  y: number;
  w: number;
  h: number;
}

async function settle(page: Page): Promise<void> {
  // HUD transitions run on wall-clock CSS time, not frames.
  await page.evaluate(() =>
    Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect instanceof KeyframeEffect && a.effect.target instanceof Element)
        .filter((a) => (a.effect as KeyframeEffect).target!.closest('#hud'))
        .map((a) => a.finished),
    ),
  );
  await waitFrames(page, 2);
}

async function visibleBoxes(page: Page): Promise<Box[]> {
  return page.evaluate((selectors) => {
    const out: Box[] = [];
    for (const sel of selectors) {
      document.querySelectorAll<HTMLElement>(sel).forEach((el, i) => {
        const st = getComputedStyle(el);
        // Opacity of the element itself and of its layer (zone labels fade as a group).
        const layer = el.parentElement ? Number(getComputedStyle(el.parentElement).opacity) : 1;
        if (
          st.display === 'none' ||
          st.visibility === 'hidden' ||
          Number(st.opacity) * layer < 0.05
        ) {
          return;
        }
        const r = el.getBoundingClientRect();
        if (r.width < 1 || r.height < 1) return;
        out.push({ name: i ? `${sel}[${i}]` : sel, x: r.left, y: r.top, w: r.width, h: r.height });
      });
    }
    return out;
  }, SURFACES);
}

async function expectNoOverlap(page: Page, step: string): Promise<void> {
  await settle(page);
  const boxes = await visibleBoxes(page);
  const vw = page.viewportSize()!;
  for (const b of boxes) {
    expect(b.x, `${step}: ${b.name} off the left edge`).toBeGreaterThanOrEqual(-0.5);
    expect(b.y, `${step}: ${b.name} off the top edge`).toBeGreaterThanOrEqual(-0.5);
    expect(b.x + b.w, `${step}: ${b.name} off the right edge`).toBeLessThanOrEqual(vw.width + 0.5);
    expect(b.y + b.h, `${step}: ${b.name} off the bottom edge`).toBeLessThanOrEqual(
      vw.height + 0.5,
    );
  }
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]!;
      const b = boxes[j]!;
      const ix = Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x);
      const iy = Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y);
      expect(
        ix > 1 && iy > 1,
        `${step}: ${a.name} overlaps ${b.name} ${JSON.stringify([a, b])}`,
      ).toBe(false);
    }
  }
}

async function selectBuilding(page: Page): Promise<void> {
  const at = await page.evaluate(() => window.__hangang?.buildingPoint() ?? null);
  expect(at, 'no building under an uncovered canvas point').not.toBeNull();
  await page.mouse.click(at!.x, at!.y);
  await page.waitForFunction(
    () =>
      window.__hangang?.camera().mode === 'orbit' &&
      document.getElementById('hud-card')?.hidden === false,
    undefined,
    { timeout: 90_000 },
  );
}

async function waitMode(page: Page, mode: string): Promise<void> {
  await page.waitForFunction((m) => window.__hangang?.camera().mode === m, mode, {
    timeout: 90_000,
  });
}

const VIEWPORTS = [
  { name: 'phone', width: 390, height: 844, touch: true },
  { name: 'phone landscape', width: 844, height: 390, touch: true },
  { name: 'tablet', width: 768, height: 1024, touch: true },
  { name: 'laptop', width: 1280, height: 720, touch: false },
  { name: 'desktop', width: 1600, height: 900, touch: false },
] as const;

async function buttonFlow(page: Page): Promise<void> {
  await expectNoOverlap(page, 'start');

  await page.click('#panel-toggle');
  await expect(page.locator('#panel')).toBeVisible();
  await expectNoOverlap(page, 'panel open');

  await selectBuilding(page);
  await expectNoOverlap(page, 'building selected');

  await page.click('#panel-toggle');
  await expect(page.locator('#panel')).toBeVisible();
  await expectNoOverlap(page, 'panel reopened with a selection');

  await page.click('#open-help');
  await expect(page.locator('#help')).toBeVisible();
  await expectNoOverlap(page, 'help open');

  await page.keyboard.press('Escape');
  await expect(page.locator('#help')).toBeHidden();
  await expectNoOverlap(page, 'help closed');
}

async function keyboardFlow(page: Page): Promise<void> {
  const panel = page.locator('#panel');
  const help = page.locator('#help');
  const card = page.locator('#hud-card');

  await page.click('#panel-toggle');
  await page.keyboard.press('?');
  await expect(help).toBeVisible();
  await expect(panel).toBeHidden();
  await expectNoOverlap(page, '? over the panel');
  await page.click('#panel-toggle');
  await expect(panel).toBeVisible();
  await expect(help).toBeHidden();
  await expectNoOverlap(page, 'panel toggle over help');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();

  await selectBuilding(page);
  await page.keyboard.press('?');
  await expect(help).toBeVisible();
  await expectNoOverlap(page, '? with a card');
  await page.keyboard.press('Escape');
  await expect(help).toBeHidden();
  await expect(card).toBeVisible();
  await page.click('#panel-toggle');
  await expectNoOverlap(page, 'panel with a card');
  await page.keyboard.press('Escape');
  await expect(panel).toBeHidden();
  await expect(card).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(card).toBeHidden();

  await page.keyboard.press('3');
  await waitMode(page, 'flight');
  await waitMode(page, 'orbit');
  await expectNoOverlap(page, 'preset key');
  await page.keyboard.press('c');
  await waitMode(page, 'cinematic');
  await expectNoOverlap(page, 'cinematic');
  await page.keyboard.press('c');
  await page.keyboard.press('f');
  await waitMode(page, 'fly');
  await expectNoOverlap(page, 'fly mode');
  await page.keyboard.press('Escape');
  await waitMode(page, 'orbit');
}

/** Back to nothing open and nothing selected, high over the Yeouido towers (preset 2). */
async function reset(page: Page): Promise<void> {
  for (let i = 0; i < 4; i++) {
    const open =
      (await page.locator('#help').isVisible()) ||
      (await page.locator('#panel').isVisible()) ||
      (await page.locator('#hud-card').isVisible());
    if (!open) break;
    await page.keyboard.press('Escape');
    await settle(page);
  }
  await page.keyboard.press('2');
  await waitMode(page, 'orbit');
}

/**
 * The other sizes skip the long interaction flows but rebuild each state at that size (the
 * compact rules are partly JS: on narrow or short screens opening the card closes the panel),
 * so every size is checked in the states its users can actually reach.
 */
async function statesAt(page: Page, vp: { width: number; height: number }): Promise<void> {
  const at = `${vp.width}x${vp.height}`;
  await page.setViewportSize({ width: vp.width, height: vp.height });
  await reset(page);
  await page.click('#panel-toggle');
  await expectNoOverlap(page, `panel at ${at}`);
  await selectBuilding(page);
  await expectNoOverlap(page, `card at ${at}`);
  await page.click('#panel-toggle');
  await expectNoOverlap(page, `card + panel at ${at}`);
  await page.keyboard.press('?');
  await expect(page.locator('#help')).toBeVisible();
  await expectNoOverlap(page, `help at ${at}`);
  await page.keyboard.press('Escape');
  await reset(page);
  await page.keyboard.press('c');
  await waitMode(page, 'cinematic');
  await expectNoOverlap(page, `cinematic at ${at}`);
  await page.keyboard.press('c');
}

const GROUPS = [
  { name: 'touch', touch: true, full: VIEWPORTS[0], rest: [VIEWPORTS[1], VIEWPORTS[2]] },
  { name: 'mouse', touch: false, full: VIEWPORTS[3], rest: [VIEWPORTS[4]] },
] as const;

for (const g of GROUPS) {
  test.describe(`floating HUD on ${g.name} screens`, () => {
    test.use({
      viewport: { width: g.full.width, height: g.full.height },
      hasTouch: g.touch,
      isMobile: g.touch,
    });

    test(`full flows at ${g.full.width}x${g.full.height}, layout at the other sizes`, async ({
      page,
    }) => {
      test.setTimeout(480_000);
      await page.goto(app('nogui&stats&cam=overview&time=0'));
      await waitForCity(page);
      await test.step(`button flow at ${g.full.width}x${g.full.height}`, () => buttonFlow(page));
      await reset(page);
      await test.step(`keyboard flow at ${g.full.width}x${g.full.height}`, () =>
        keyboardFlow(page));
      for (const vp of g.rest) {
        await test.step(`states at ${vp.width}x${vp.height}`, () => statesAt(page, vp));
      }
    });
  });
}

test.describe('time bar weather button on a phone', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });

  test('fits inside the time bar with a 44 px target and leaves the track room', async ({
    page,
  }) => {
    await page.goto(app('nogui&time=0.5'));
    await waitForCity(page);
    const box = await page.evaluate(() => {
      const r = (id: string): DOMRect => document.getElementById(id)!.getBoundingClientRect();
      const track = document.querySelector('.tl-track')!.getBoundingClientRect();
      return { bar: r('timeline'), btn: r('tl-weather'), clock: r('clock'), track };
    });
    expect(box.btn.width).toBeGreaterThanOrEqual(44);
    expect(box.btn.height).toBeGreaterThanOrEqual(44);
    expect(box.btn.right).toBeLessThanOrEqual(box.bar.right);
    expect(box.btn.left).toBeGreaterThanOrEqual(box.track.right);
    expect(box.track.left).toBeGreaterThanOrEqual(box.clock.right);
    expect(box.track.width).toBeGreaterThan(120);
  });
});

// 클릭이 실제로 떨어진 자리와 포인터 잠금 상태를 적어 둔다. 실패하면 오류에 붙인다
async function recordClicks(page: Page): Promise<() => Promise<string>> {
  await page.evaluate(() => {
    const log: string[] = [];
    const name = (el: unknown): string => (el instanceof Element ? el.id || el.tagName : 'none');
    for (const type of ['pointerdown', 'mousedown', 'pointerlockchange', 'pointerlockerror']) {
      document.addEventListener(
        type,
        (e) => {
          const at = e instanceof MouseEvent ? ` ${e.clientX},${e.clientY}` : '';
          log.push(`${type}${at} on ${name(e.target)}, lock ${name(document.pointerLockElement)}`);
          document.body.dataset.clicks = log.slice(-8).join('\n');
        },
        true,
      );
    }
  });
  return () =>
    page.evaluate(
      () =>
        `${document.body.dataset.clicks ?? 'no events'}\nlock now: ${document.pointerLockElement?.id ?? 'none'}`,
    );
}

for (const touch of [true, false]) {
  test.describe(`title row on ${touch ? 'touch' : 'mouse'} screens`, () => {
    test.use({ viewport: { width: 390, height: 844 }, hasTouch: touch, isMobile: touch });

    test('never reaches the panel toggle and never cuts the mode label', async ({ page }) => {
      test.setTimeout(240_000);
      // 용산 국제업무지구 is the longest zone name; fly mode adds its label to the same row.
      await page.goto(app('nogui&stats&district=yongsan&time=0'));
      await waitForCity(page);
      await expect(page.locator('#hud-district')).toHaveText('용산 국제업무지구');
      const clicks = await recordClicks(page);
      await page.keyboard.press('f');
      await waitMode(page, 'fly');
      for (const vp of [{ width: 320, height: 640 }, ...VIEWPORTS]) {
        const at = `${vp.width}x${vp.height}`;
        await page.setViewportSize({ width: vp.width, height: vp.height });
        await expectNoOverlap(page, `title row at ${at}`);
        const row = await page.evaluate(() => {
          const brand = document.querySelector<HTMLElement>('.hud-brand')!;
          const toggle = document.getElementById('panel-toggle')!.getBoundingClientRect();
          const right = (id: string): number => {
            const el = document.getElementById(id);
            return el && !el.hidden ? el.getBoundingClientRect().right : 0;
          };
          return {
            overflow: brand.scrollWidth - brand.clientWidth,
            mode: right('hud-mode'),
            exit: right('hud-mode-exit'),
            toggle: toggle.left,
          };
        });
        expect(row.overflow, `title row overflows at ${at}`).toBeLessThanOrEqual(0.5);
        expect(row.mode, `mode label reaches the toggle at ${at}`).toBeLessThan(row.toggle);
        expect(row.exit, `× reaches the toggle at ${at}`).toBeLessThan(row.toggle);
      }
      const exit = page.locator('#hud-mode-exit');
      if (touch) {
        await expect(exit).toBeVisible();
        await exit.click({ timeout: 60_000 }).catch(async (err: unknown) => {
          throw new Error(`× did not take the click:\n${await clicks()}`, { cause: err });
        });
        await waitMode(page, 'orbit');
      } else {
        await expect(exit).toBeHidden();
      }
    });
  });
}
