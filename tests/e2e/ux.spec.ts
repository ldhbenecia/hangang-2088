import { errors, expect, test, type Page } from '@playwright/test';
import { cameraFloor, targetFloor } from '../../src/ux/collision';
import '../setup-layout';
import { CITY, LAYOUT, buildingContaining, zoneAt } from '../../src/city/layout';
import { LANDMARK_PICK_R, mapRect, mapTransform } from '../../src/ux/minimap';
import { districtViews, landmarkViews } from '../../src/ux/presets';
import {
  SETTLE_FRAMES,
  WAIT_MS,
  app,
  canvasStats,
  collectErrors,
  scrubTo,
  stream,
  waitForCity,
  waitFrames,
  waitText,
} from './helpers';

type Cam = NonNullable<Window['__hangang']>;

async function cam(page: Page): Promise<ReturnType<Cam['camera']>> {
  return page.evaluate(() => {
    const r = window.__hangang;
    if (!r) throw new Error('__hangang missing (needs ?stats)');
    return r.camera();
  });
}

async function waitMode(page: Page, mode: string): Promise<void> {
  await page.waitForFunction((m) => window.__hangang?.camera().mode === m, mode, {
    timeout: 60_000,
  });
}

type Metric = 'horizontal' | 'up' | 'distance' | 'zoom';

/**
 * Waits (condition, not wall-clock) until the camera crossed a threshold from `from` along a
 * metric. `amount` is metres, except for 'zoom': the orbit distance must drop below `amount` ×
 * the start distance. SwiftShader runs a few fps and dt is capped at 0.1 s, so fixed timeouts
 * under-move. This only sees the crossing: tests re-check the settled pose afterwards.
 */
async function waitMoved(
  page: Page,
  from: Awaited<ReturnType<typeof cam>>,
  metric: Metric,
  amount: number,
): Promise<void> {
  const wait = page.waitForFunction(
    ({ from, metric, min }) => {
      const c = window.__hangang?.camera();
      if (!c) return false;
      const dx = c.position.x - from.position.x;
      const dy = c.position.y - from.position.y;
      const dz = c.position.z - from.position.z;
      if (metric === 'horizontal') return Math.hypot(dx, dz) > min;
      if (metric === 'up') return dy > min;
      if (metric === 'distance') return Math.hypot(dx, dy, dz) > min;
      const d0 = Math.hypot(
        from.position.x - from.target.x,
        from.position.y - from.target.y,
        from.position.z - from.target.z,
      );
      const d1 = Math.hypot(
        c.position.x - c.target.x,
        c.position.y - c.target.y,
        c.position.z - c.target.z,
      );
      return d1 < d0 * min;
    },
    { from, metric, min: amount },
    { timeout: 60_000 },
  );
  try {
    await wait;
  } catch (err) {
    if (!(err instanceof errors.TimeoutError)) throw err;
    const now = await cam(page).catch(() => null);
    const pose = (c: typeof now): string =>
      c ? `${JSON.stringify(c.position)} → target ${JSON.stringify(c.target)}` : 'unknown';
    const ratio =
      metric === 'zoom' && now
        ? `, orbit distance ${orbit(from).toFixed(1)} → ${orbit(now).toFixed(1)}`
        : '';
    throw new Error(
      `camera did not move ${metric} ${amount}: from ${pose(from)} to ${pose(now)}${ratio}`,
      { cause: err },
    );
  }
}

/** Holds `key` until the camera moved by `amount` along `metric` (see waitMoved), then releases. */
async function holdUntil(page: Page, key: string, metric: Metric, amount: number): Promise<void> {
  const from = await cam(page);
  await page.keyboard.down(key);
  try {
    await waitMoved(page, from, metric, amount);
  } finally {
    await page.keyboard.up(key);
  }
}

const dist = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) =>
  Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
const orbit = (c: Awaited<ReturnType<typeof cam>>): number => dist(c.position, c.target);

test.describe('full motion', () => {
  // The only test with the default motion: dolly-in, power ramp and loader fade at full length.
  test.use({ contextOptions: { reducedMotion: 'no-preference' } });

  test('boot skeleton paints before JS and is removed after power-on', async ({ page }) => {
    const ctx = await page.context().browser()?.newContext();
    if (ctx) {
      const noJs = await ctx.newPage();
      await noJs.route('**/*.js', (r) => r.abort());
      await noJs.goto('./');
      await expect(noJs.locator('#boot .boot-neon')).toHaveText('한강');
      await expect(noJs.locator('#boot .boot-skyline > span')).toHaveCount(28);
      await expect(noJs.locator('#boot .boot-pct')).toHaveText('000%');
      await ctx.close();
    }

    const errors = collectErrors(page);
    // 콜백 하나에 여러 변경이 묶여도 값을 잃지 않게: 변경마다 이전 값을, 마지막 값은 따로 페이지 안에 기록한다
    await page.addInitScript(() => {
      const w = window as unknown as { __bootOld: number[]; __bootLast: number | null };
      w.__bootOld = [];
      w.__bootLast = null;
      new MutationObserver((records) => {
        for (const r of records) if (r.oldValue !== null) w.__bootOld.push(Number(r.oldValue));
        const p = (records.at(-1)?.target as Element | undefined)?.getAttribute('data-progress'); // 떼어진 뒤에도 읽힌다
        if (p != null) w.__bootLast = Number(p);
      }).observe(document, {
        attributes: true,
        subtree: true,
        attributeFilter: ['data-progress'],
        attributeOldValue: true,
      });
    });
    await page.goto(app('nogui'));
    await waitForCity(page);
    await page.waitForFunction(() => !document.getElementById('boot'), undefined, {
      timeout: 60_000,
    });
    const seen = await page.evaluate(() => {
      const w = window as unknown as { __bootOld: number[]; __bootLast: number | null };
      return w.__bootLast === null ? w.__bootOld : [...w.__bootOld, w.__bootLast];
    });
    expect(seen.length).toBeGreaterThan(3);
    expect(seen.at(-1)).toBe(100);
    expect(seen).toEqual([...seen].sort((a, b) => a - b));
    expect(errors).toEqual([]);
  });
});

test('HUD: brand mark, clock, help sheet on ?, inline SVG favicon', async ({ page }) => {
  await page.goto(app('nogui&time=0.25'));
  await waitForCity(page);
  await expect(page.locator('.brand-name')).toHaveText(/한강\s*\/\/\s*HANGANG/);
  await expect(page.locator('#clock')).toHaveText('06:00');
  await expect(page.locator('#help')).toBeHidden();
  await page.keyboard.press('Shift+Slash');
  await expect(page.locator('#help')).toBeVisible();
  await expect(page.locator('#help')).toContainText('비행 모드');
  await page.keyboard.press('Escape');
  await expect(page.locator('#help')).toBeHidden();
  const href = await page.locator('link[rel="icon"]').getAttribute('href');
  expect(href).toMatch(/^data:image\/svg\+xml,/);
  await page.keyboard.press('h');
  await expect(page.locator('#hud')).toHaveClass(/is-hidden/);
  await page.keyboard.press('h');
  await expect(page.locator('#hud')).not.toHaveClass(/is-hidden/);
});

test('first entry starts before sunset and shows a controls hint that fades out', async ({
  page,
}) => {
  await page.goto(app('nogui'));
  await waitForCity(page);
  // 0.76 of the day is 18:14; the clock runs on from there (about 3 minutes a second), so only
  // "after 18:14, before midnight" holds however slow the boot is.
  await expect(page.locator('#clock')).toHaveText(/^(18:(1[4-9]|[2-5]\d)|(19|2[0-3]):\d\d)$/);
  await expect(page.locator('#hud-hint')).toBeVisible();
  await expect(page.locator('#hud-hint')).toBeHidden({ timeout: 15_000 });
});

test('lil-gui is a developer panel: hidden by default, shown with ?debug', async ({ page }) => {
  await page.goto(app());
  await waitForCity(page);
  await expect(page.locator('.lil-gui')).toHaveCount(0);
  await page.goto(app('debug'));
  await waitForCity(page);
  await expect(page.locator('.lil-gui.lil-root')).toBeVisible();
  // ?nogui wins: the panel is not even fetched.
  await page.goto(app('debug&nogui'));
  await waitForCity(page);
  await expect(page.locator('.lil-gui')).toHaveCount(0);
});

test.describe('city controls', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(app('stats&cam=overview&time=0.9'));
    await waitForCity(page);
  });

  test('time bar weather button cycles and stays in sync with the panel', async ({ page }) => {
    const quick = page.locator('#tl-weather');
    await expect(quick).toBeVisible();
    await expect(quick).toHaveAttribute('data-state', 'overcast');
    await quick.click();
    await expect(quick).toHaveAttribute('data-state', 'rain');
    await quick.click();
    await expect(quick).toHaveAttribute('data-state', 'clear');
    await expect(quick).toHaveAttribute('aria-label', /맑음/);
    await page.locator('#panel-toggle').click();
    await expect(page.locator('[data-weather="clear"]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('[data-weather="overcast"]').click();
    await expect(quick).toHaveAttribute('data-state', 'overcast');
  });

  test('panel opens from the top-right button and closes with Esc', async ({ page }) => {
    const toggle = page.locator('#panel-toggle');
    await expect(page.locator('#panel')).toBeHidden();
    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(page.locator('#panel')).toBeVisible();
    await expect(page.locator('[data-weather="overcast"]')).toHaveAttribute('aria-checked', 'true');
    await page.locator('[data-weather="rain"]').click();
    await expect(page.locator('[data-weather="rain"]')).toHaveAttribute('aria-checked', 'true');
    const before = await cam(page);
    const box = await page.locator('#panel').boundingBox();
    await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2);
    await page.mouse.wheel(0, -600);
    await waitFrames(page, 10);
    expect(dist((await cam(page)).position, before.position)).toBeLessThan(0.01);
    await page.keyboard.press('Escape');
    await expect(page.locator('#panel')).toBeHidden();
    await expect(toggle).toBeFocused();
  });

  test('preset chips and the cinematic switch drive the camera', async ({ page }) => {
    await page.locator('#panel-toggle').click();
    await page.locator('[data-preset="8"]').click();
    await waitMode(page, 'flight');
    await waitMode(page, 'orbit');
    await expect(page.locator('[data-preset="8"]')).toHaveAttribute('aria-current', 'true');
    await page.locator('#sw-cinematic').click();
    await waitMode(page, 'cinematic');
    await expect(page.locator('#hud-mode')).toBeVisible();
    await page.locator('#panel-toggle').click();
    await expect(page.locator('#sw-cinematic')).toHaveAttribute('aria-checked', 'true');
    await page.locator('#sw-cinematic').click();
    await waitMode(page, 'orbit');
  });

  test('timeline scrubs the clock, tick marks jump, play toggles the cycle', async ({ page }) => {
    const play = page.locator('#tl-play');
    // ?time locks the cycle: the button offers "play".
    await expect(play).toHaveAttribute('aria-pressed', 'false');
    await page.locator('.tl-ticks [data-time="0.5"]').click();
    await waitText(page, '#clock', '12:00');
    await scrubTo(page, 1110);
    await waitText(page, '#clock', '18:30');
    await play.click();
    await expect(play).toHaveAttribute('aria-pressed', 'true');
  });
});

test('?hud=0 starts hidden', async ({ page }) => {
  await page.goto(app('nogui&hud=0'));
  await waitForCity(page);
  await expect(page.locator('#hud')).toHaveClass(/is-hidden/);
});

test('?pose= sets the initial camera pose', async ({ page }) => {
  await page.goto(app('nogui&stats&pose=300,400,700,0,80,0'));
  await waitForCity(page);
  const c = await cam(page);
  expect(c.mode).toBe('orbit');
  expect(c.position.x).toBeCloseTo(300, 0);
  expect(c.position.y).toBeCloseTo(400, 0);
  expect(c.position.z).toBeCloseTo(700, 0);
  expect(c.target.x).toBeCloseTo(0, 0);
  expect(c.target.y).toBeCloseTo(80, 0);
  expect(c.target.z).toBeCloseTo(0, 0);
});

test('?district= starts at a zone and the title names the zone in view', async ({ page }) => {
  await page.goto(app('nogui&district=jongno&time=0'));
  await waitForCity(page);
  await expect(page.locator('#hud-district')).toHaveText('종로·광화문');
  await page.click('#panel-toggle');
  await expect(page.locator('#district-chips button')).toHaveCount(districtViews().length);
  await expect(page.locator('#district-chips button[aria-current="true"]')).toHaveText(
    '종로·광화문',
  );
});

test('landmark chips: one per landmark; a tower opens its card, a non-building flies there', async ({
  page,
}) => {
  await page.goto(app('nogui&district=jongno&time=0'));
  await waitForCity(page);
  await page.click('#panel-toggle');
  await page.click('#landmark-label');
  await expect(page.locator('#landmark-chips button')).toHaveCount(landmarkViews().length);
  await page.click('#landmark-chips button[data-landmark="jamsil-blade"]');
  await expect(page.locator('#hud-toast')).toContainText('롯데월드타워');
  await waitText(page, '#hud-card [data-field="name"]', '롯데월드타워'); // 카드는 비행이 끝나야 열린다
  if ((await page.locator('#panel-toggle').getAttribute('aria-expanded')) !== 'true') {
    await page.click('#panel-toggle');
  }
  await page.click('#landmark-chips button[data-landmark="palace"]');
  await waitText(page, '#hud-district', '경복궁');
});

// 구역 경계에서 3 px 안쪽이면서 랜드마크 점의 클릭 반경에서 가장 먼 지도 위 점(css px)
function zonePoint(
  zoneId: string,
  box: { width: number; height: number },
): { px: number; py: number } {
  const t = mapTransform(mapRect(LAYOUT.bounds, CITY.halfX, CITY.halfZ), box.width, box.height);
  const dots = LAYOUT.landmarks.map((l) => t.toMap(l.x, l.z));
  let pick: { px: number; py: number } | null = null;
  let room = LANDMARK_PICK_R + 1;
  for (let px = 0; px < box.width; px += 2) {
    for (let py = 0; py < box.height; py += 2) {
      const inside = [-3, 0, 3].every((dx) =>
        [-3, 0, 3].every((dy) => {
          const w = t.toWorld(px + dx, py + dy);
          return zoneAt(w.x, w.z).id === zoneId;
        }),
      );
      if (!inside) continue;
      const d = Math.min(...dots.map((q) => Math.hypot(q.px - px, q.py - py)));
      if (d > room) {
        room = d;
        pick = { px, py };
      }
    }
  }
  if (!pick) throw new Error(`no clickable ${zoneId} point on the minimap`);
  return pick;
}

test('minimap: drawn in the panel, and clicking a zone flies there', async ({ page }) => {
  const view = districtViews().find((d) => d.id === 'seocho');
  if (!view) throw new Error('no seocho district view');
  const errors = collectErrors(page);
  // The ResizeObserver loop warning arrives as a window error event, not a page error.
  await page.addInitScript(() => {
    const seen: string[] = [];
    (window as unknown as { __winErrors: string[] }).__winErrors = seen;
    window.addEventListener('error', (e) => seen.push(e.message));
  });
  await page.goto(app('nogui&district=jongno&time=0'));
  await waitForCity(page);
  await page.click('#panel-toggle');
  const map = page.locator('#minimap');
  await expect(map).toBeVisible();
  await expect
    .poll(
      () =>
        map.evaluate((el) => {
          const cv = el as HTMLCanvasElement;
          const d = cv.getContext('2d')?.getImageData(0, 0, cv.width, cv.height).data;
          let lit = 0;
          for (let i = 3; d && i < d.length; i += 4) if ((d[i] ?? 0) > 0) lit++;
          return lit;
        }),
      { timeout: WAIT_MS }, // 첫 픽셀 읽기는 밀린 WebGL 프레임을 기다려 느린 CI에서 30초를 넘는다
    )
    .toBeGreaterThan(1000);
  const box = await map.boundingBox();
  if (!box) throw new Error('minimap has no box');
  await map.screenshot({ path: test.info().outputPath('minimap.png') });
  const pick = zonePoint(view.id, box);
  await map.click({ position: { x: pick.px, y: pick.py } });
  await waitText(page, '#hud-district', view.name);
  await page.setViewportSize({ width: 1100, height: 720 });
  await waitFrames(page, 10);
  expect(
    await page.evaluate(() => (window as unknown as { __winErrors: string[] }).__winErrors),
  ).toEqual([]);
  expect(errors).toEqual([]);
});

// #314: 랜드마크 점이 몰린 여의도도 점 사이를 누르면 구역으로 간다
test('minimap: clicking 여의도 between the landmark dots flies to the district', async ({
  page,
}) => {
  const view = districtViews().find((d) => d.id === 'yeouido');
  if (!view) throw new Error('no yeouido district view');
  await page.goto(app('nogui&district=jongno&time=0'));
  await waitForCity(page);
  await page.click('#panel-toggle');
  const map = page.locator('#minimap');
  if (!(await map.isVisible())) await page.click('#district-label');
  await expect(map).toBeVisible();
  const box = await map.boundingBox();
  if (!box) throw new Error('minimap has no box');
  const { px, py } = zonePoint(view.id, box);
  await map.click({ position: { x: px, y: py } });
  await waitText(page, '#hud-district', view.name);
});

test('quality row: a fixed tier is applied and saved, auto goes back to the device tier', async ({
  page,
}) => {
  // Plain URL (no ?quality=): the stored pick drives the tier. Start from a stored 'low' so the
  // boot never depends on the device estimate.
  await page.addInitScript(() => localStorage.setItem('hangang.quality', 'low'));
  await page.goto('./?world=old&nogui&time=0');
  await waitForCity(page);
  await page.click('#panel-toggle');
  const now = page.locator('#quality-now');
  await expect(now).toHaveText('· 하');
  await page.click('#quality-group button[data-quality="medium"]');
  await expect(now).toHaveText('· 중');
  await page.keyboard.press('ArrowRight');
  await expect(now).toHaveText('· 하');
  await expect(page.locator('#quality-group button[data-quality="low"]')).toHaveAttribute(
    'aria-checked',
    'true',
  );
  expect(await page.evaluate(() => localStorage.getItem('hangang.quality'))).toBe('low');
  await page.click('#quality-group button[data-quality="auto"]');
  await expect(now).toHaveText(/^· 자동 · (상|중|하)$/);
  expect(await page.evaluate(() => localStorage.getItem('hangang.quality'))).toBe('auto');
});

test('automated runs never contact Google Analytics', async ({ page }) => {
  const calls: string[] = [];
  page.on('request', (r) => {
    if (/googletagmanager\.com|google-analytics\.com/.test(r.url())) calls.push(r.url());
  });
  await page.goto(app('nogui&time=0'));
  await waitForCity(page);
  // Analytics records its decision once the city is ready; automation must get 'off'.
  await expect(page.locator('html')).toHaveAttribute('data-analytics', 'off');
  await waitFrames(page, 10);
  expect(calls).toEqual([]);
  expect(await page.evaluate(() => 'gtag' in window)).toBe(false);
});

test('zone labels: shown from high up, a click flies there, gone at street level', async ({
  page,
}) => {
  await page.goto(app('nogui&stats&cam=topdown&time=0'));
  await waitForCity(page);
  const labels = page.locator('#zone-labels');
  await expect(labels).toBeVisible();
  const yeouido = labels.locator('button', { hasText: '여의도' });
  await expect(yeouido).toBeVisible();
  // A wheel over a label still zooms the map (handed to the canvas).
  const before = (await cam(page)).position.y;
  await yeouido.evaluate((el) => {
    const r = el.getBoundingClientRect();
    const at = { clientX: r.left + r.width / 2, clientY: r.top + r.height / 2 };
    el.dispatchEvent(
      new WheelEvent('wheel', { ...at, deltaY: -100, bubbles: true, cancelable: true }),
    );
  });
  await expect.poll(async () => (await cam(page)).position.y).toBeLessThan(before - 50);
  await yeouido.click();
  await waitText(page, '#hud-district', '여의도');

  await page.goto(app('nogui&cam=street&time=0'));
  await waitForCity(page);
  await waitFrames(page, 5);
  await expect(labels).toBeHidden();
});

test('zone labels: a drag that starts on a label orbits the camera instead of flying', async ({
  page,
}) => {
  await page.goto(app('nogui&stats&cam=overview&time=0'));
  await waitForCity(page);
  const label = page.locator('#zone-labels button:not([hidden])').first();
  await expect(label).toBeVisible();
  const box = (await label.boundingBox())!;
  const azimuth = async (): Promise<number> => {
    const c = await cam(page);
    return Math.atan2(c.position.x - c.target.x, c.position.z - c.target.z);
  };
  const before = await azimuth();
  const title = await page.locator('#hud-district').textContent();
  const x = box.x + box.width / 2;
  const y = box.y + box.height / 2;
  await page.mouse.move(x, y);
  await page.mouse.down();
  for (let i = 1; i <= 12; i++) await page.mouse.move(x + i * 15, y);
  await page.mouse.up();
  await expect.poll(async () => Math.abs((await azimuth()) - before)).toBeGreaterThan(0.05);
  // No click on the label: the camera did not fly off to its zone.
  await waitFrames(page, 30);
  expect(await page.locator('#hud-district').textContent()).toBe(title);
  expect(await page.locator('#zone-labels').getAttribute('class')).not.toContain('is-passing');
});

test('UI chunk: attached before the loader lifts; if it never loads, no dead controls stay', async ({
  page,
}) => {
  // Two full boots in one test.
  test.setTimeout(300_000);
  // Order of events: the boot overlay leaves only once the UI is ready (powered waits for it).
  await page.addInitScript(() => {
    const w = window as unknown as { __order: string[] };
    w.__order = [];
    let seen = false;
    new MutationObserver(() => {
      const boot = document.getElementById('boot');
      if (boot) seen = true;
      else if (seen && w.__order.length === 0) {
        w.__order.push(`boot-gone:${window.__city?.ui ?? 'none'}`);
      }
    }).observe(document, { childList: true, subtree: true });
  });
  await page.goto(app('nogui&time=0'));
  await waitForCity(page);
  const order = await page.evaluate(() => (window as unknown as { __order: string[] }).__order);
  test.info().annotations.push({ type: 'ui at boot-gone', description: order.join(',') });
  expect(order[0]).toMatch(/^boot-gone:(ready|loading)$/);
  expect(await page.evaluate(() => window.__city?.ui)).toBe('ready');

  // Same page, chunk blocked (one page rendering at a time keeps software GL fast enough).
  await page.route(/\/assets\/ui-[^/]+\.js$/, (r) => r.abort());
  await page.goto(app('nogui&time=0'));
  await page.waitForFunction(() => window.__city?.ui === 'failed', null, { timeout: 120_000 });
  await expect(page.locator('#panel-toggle')).toBeHidden();
  await expect(page.locator('#timeline')).toBeHidden();
  // The city itself keeps rendering.
  const f = await page.evaluate(() => window.__city?.frames ?? 0);
  await page.waitForFunction((n) => (window.__city?.frames ?? 0) > n + 10, f);
});

test('a restored WebGL context brings back the baked reflections', async ({ page }) => {
  await page.goto(app('nogui&cam=hongdae&time=0.5&weather=rain'));
  await waitForCity(page);
  await waitFrames(page, SETTLE_FRAMES);
  const before = await canvasStats(page);
  await page.evaluate(async () => {
    const canvas = document.getElementById('city-canvas') as HTMLCanvasElement;
    const ext = canvas.getContext('webgl2')?.getExtension('WEBGL_lose_context');
    if (!ext) throw new Error('WEBGL_lose_context missing');
    const event = (name: string): Promise<unknown> =>
      new Promise((r) => canvas.addEventListener(name, r, { once: true }));
    const lost = event('webglcontextlost');
    ext.loseContext();
    await lost;
    const restored = event('webglcontextrestored');
    setTimeout(() => ext.restoreContext(), 0); // 손실 이벤트 처리 중에는 복구할 수 없다
    await restored;
  });
  await waitFrames(page, SETTLE_FRAMES);
  const after = await canvasStats(page);
  expect(Math.abs(after.mean - before.mean)).toBeLessThan(before.mean * 0.05);
});

test('missing late neon chunks leave the city running without unhandled errors', async ({
  page,
}) => {
  const uncaught: string[] = [];
  page.on('pageerror', (e) => uncaught.push(e.message));
  let blocked = 0;
  await page.route(
    /\/assets\/(drones|stationSigns|skyHolos|signals|skyRibbons|robotsSite|pedestrians)-[^/]+\.js$/,
    (r) => {
      blocked++;
      return r.abort();
    },
  );
  await page.goto(app('nogui&time=0'));
  await waitForCity(page);
  await waitFrames(page, 10);
  expect(blocked).toBeGreaterThan(4);
  expect(uncaught).toEqual([]);
});

test('a blocked analytics chunk leaves the panel and the time bar working', async ({ page }) => {
  await page.route(/\/assets\/analytics-[^/]+\.js$/, (r) => r.abort());
  await page.goto(app('nogui&time=0'));
  await waitForCity(page);
  expect(await page.evaluate(() => window.__city?.ui)).toBe('ready');
  await expect(page.locator('#timeline')).toBeVisible();
  await page.locator('#panel-toggle').click();
  await expect(page.locator('#panel')).toBeVisible();
  await expect(page.locator('#sw-analytics')).toBeHidden();
});

test('an entry script that fails to load shows the boot error', async ({ page }) => {
  await page.route(/\/assets\/index-[^/]+\.js$/, (r) => r.abort());
  await page.goto(app('nogui'));
  await expect(page.locator('#boot')).toHaveClass(/is-error/);
  await expect(page.locator('.boot-log')).toContainText('새로고침');
});

test('the canvas resolution follows a changed device pixel ratio', async ({ page }) => {
  const errors = collectErrors(page);
  const cdp = await page.context().newCDPSession(page);
  const size = { width: 320, height: 240 };
  const setDpr = (deviceScaleFactor: number): Promise<unknown> =>
    cdp.send('Emulation.setDeviceMetricsOverride', {
      ...size,
      screenWidth: size.width, // 작은 화면은 low의 DPR 상한이 2라 배율 변화가 그대로 드러난다
      screenHeight: size.height,
      deviceScaleFactor,
      mobile: false,
    });
  await setDpr(1);
  await page.goto('./?world=old&nogui&stats&time=0&quality=low'); // ci 단계는 DPR이 고정이다
  await waitForCity(page);
  for (const [device, want] of [
    [1, 1],
    [2, 2],
    [0.5, 0.5],
    [3, 2],
    [1.25, 1.25],
  ] as const) {
    await setDpr(device);
    await page.waitForFunction((d) => window.devicePixelRatio === d, device);
    await waitFrames(page, 2);
    const got = await page.evaluate(() => {
      const c = document.getElementById('city-canvas') as HTMLCanvasElement;
      const s = window.__hangang?.stats();
      return { width: c.width, height: c.height, dpr: s?.dpr, tier: s?.tier };
    });
    expect(got).toEqual({
      width: size.width * want,
      height: size.height * want,
      dpr: want,
      tier: 'low',
    });
  }
  expect((await canvasStats(page)).mean).toBeGreaterThan(2);
  expect(errors).toEqual([]);
});

test.describe('camera rig', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(app('nogui&stats&cam=overview&time=0.0'));
    await waitForCity(page);
  });

  test('W moves camera and target forward together, E climbs', async ({ page }) => {
    const a = await cam(page);
    await holdUntil(page, 'w', 'horizontal', 25);
    await waitFrames(page, 10);
    const b = await cam(page);
    const fx = a.target.x - a.position.x;
    const fz = a.target.z - a.position.z;
    const mx = b.position.x - a.position.x;
    const mz = b.position.z - a.position.z;
    // Settled after release: damping must not pull the camera back.
    expect(Math.hypot(mx, mz)).toBeGreaterThan(20);
    expect((fx * mx + fz * mz) / Math.hypot(fx, fz) / Math.hypot(mx, mz)).toBeGreaterThan(0.95);
    expect(dist(b.position, b.target)).toBeCloseTo(dist(a.position, a.target), -1);

    await holdUntil(page, 'e', 'up', 25);
    await waitFrames(page, 10);
    expect((await cam(page)).position.y).toBeGreaterThan(b.position.y + 20);
  });

  test('wheel zooms smoothly toward the cursor', async ({ page }) => {
    const a = await cam(page);
    // Off-center cursor: the camera must drift toward that side, not only along the view axis.
    const vp = page.viewportSize()!;
    await page.mouse.move(vp.width * 0.7, vp.height * 0.42);
    await page.mouse.wheel(0, -600);
    await waitFrames(page, 3);
    const mid = await cam(page);
    await waitMoved(page, a, 'zoom', 0.8);
    await waitFrames(page, 10);
    const b = await cam(page);
    expect(orbit(b)).toBeLessThan(orbit(a) * 0.8);
    expect(dist(b.position, mid.position)).toBeGreaterThan(1);
    expect(b.mode).toBe('orbit');
  });

  test('left drag orbits around the target', async ({ page }) => {
    const a = await cam(page);
    await page.mouse.move(600, 350);
    await page.mouse.down();
    await page.mouse.move(800, 350, { steps: 8 });
    await page.mouse.up();
    await waitMoved(page, a, 'distance', 50);
    await waitFrames(page, 10);
    const b = await cam(page);
    expect(dist(b.position, a.position)).toBeGreaterThan(50);
    expect(dist(b.target, a.target)).toBeLessThan(1);
    expect(b.selected).toBeNull();
  });

  test('clicking a building flies to it and shows the card; Esc clears it', async ({ page }) => {
    const at = await page.evaluate(() => window.__hangang?.buildingPoint() ?? null);
    expect(at, 'no building under the central viewport').not.toBeNull();
    await page.mouse.click(at!.x, at!.y);
    await waitMode(page, 'flight');
    await waitMode(page, 'orbit');
    const c = await cam(page);
    expect(c.selected).toBe(at!.id);
    await expect(page.locator('#hud-card')).toBeVisible();
    await expect(page.locator('#hud-card [data-field="name"]')).not.toBeEmpty();
    await page.keyboard.press('Escape');
    await expect(page.locator('#hud-card')).toBeHidden();
    expect((await cam(page)).selected).toBeNull();
  });

  test('Esc during the flight to a building keeps its card closed on landing', async ({ page }) => {
    const at = await page.evaluate(() => window.__hangang?.buildingPoint() ?? null);
    expect(at, 'no building under the central viewport').not.toBeNull();
    await page.mouse.click(at!.x, at!.y);
    await waitMode(page, 'flight');
    await page.keyboard.press('Escape');
    await waitMode(page, 'orbit');
    await waitFrames(page, 3);
    expect((await cam(page)).selected).toBeNull();
    await expect(page.locator('#hud-card')).toBeHidden();
  });

  test('clicking the selected building during a preset flight selects it again', async ({
    page,
  }) => {
    const at = await page.evaluate(() => window.__hangang?.buildingPoint() ?? null);
    expect(at, 'no building under the central viewport').not.toBeNull();
    await page.mouse.click(at!.x, at!.y);
    await waitMode(page, 'flight');
    await waitMode(page, 'orbit');
    const p = await page.evaluate(() => window.__hangang?.buildingPoint() ?? null);
    expect(p, 'selected building left the viewport').not.toBeNull();
    await page.keyboard.press('2');
    await waitMode(page, 'flight');
    // 같은 건물이 아니어도 된다: 예전 선택으로 프리셋 비행을 이어 가면 안 된다는 것만 본다.
    await page.mouse.click(p!.x, p!.y);
    await waitFrames(page, 3);
    await waitMode(page, 'orbit');
    const preset = await page.evaluate(() => window.__hangang!.preset(2).position);
    expect(dist((await cam(page)).position, preset)).toBeGreaterThan(50);
  });

  test('wheel zoom left over when entering fly mode is dropped', async ({ page }) => {
    await page.mouse.move(600, 350);
    await page.mouse.wheel(0, -1200);
    await page.keyboard.press('f');
    await waitMode(page, 'fly');
    await waitFrames(page, 5);
    await page.keyboard.press('f');
    await waitMode(page, 'orbit');
    const a = await cam(page);
    await waitFrames(page, 15);
    const b = await cam(page);
    expect(Math.abs(orbit(b) - orbit(a))).toBeLessThan(orbit(a) * 0.02);
  });

  test('number keys fly to presets, R returns to preset 1', async ({ page }) => {
    await page.keyboard.press('8');
    await waitMode(page, 'flight');
    await waitMode(page, 'orbit');
    const top = await page.evaluate(() => window.__hangang!.preset(8).position);
    expect(dist((await cam(page)).position, top)).toBeLessThan(2);
    await expect(page.locator('#hud-toast')).toContainText('북악에서');
    await page.keyboard.press('r');
    await waitMode(page, 'flight');
    await waitMode(page, 'orbit');
    const p = (await cam(page)).position;
    const home = await page.evaluate(() => window.__hangang!.preset(1).position);
    expect(dist(p, home)).toBeLessThan(2);
  });

  test.describe('the camera never renders from inside a building', () => {
    // 한 테스트로 두면 느린 러너에서 프레임을 기다리는 시간만 4분에 가까워 둘로 나눈다
    test.describe.configure({ timeout: 240_000 });
    test.beforeEach(async ({ page }) => {
      const at = await page.evaluate(() => window.__hangang?.buildingPoint() ?? null);
      expect(at, 'no building under the central viewport').not.toBeNull();
      await page.evaluate(() => window.__hangang!.resetInside());
      // Zoom toward the cursor on a building as far as the rig lets it.
      const vp = page.viewportSize()!;
      await page.mouse.move(at!.x, at!.y);
      for (let i = 0; i < 6; i++) {
        await stream(page, -1200, 1, false, { fx: at!.x / vp.width, fy: at!.y / vp.height });
        await waitFrames(page, 2);
      }
    });

    test.afterEach(async ({ page }) => {
      const inside = await page.evaluate(() => window.__hangang!.inside());
      expect(inside.frames, `camera inside building: ${JSON.stringify(inside)}`).toBe(0);
    });

    test('while zooming, moving and orbiting', async ({ page }) => {
      await page.keyboard.down('w');
      await waitFrames(page, 20);
      await page.keyboard.up('w');
      await page.mouse.move(600, 350);
      await page.mouse.down();
      await page.mouse.move(900, 380, { steps: 6 });
      await page.mouse.up();
      await waitFrames(page, 5);
    });

    test('while flying', async ({ page }) => {
      await page.keyboard.press('f');
      await waitMode(page, 'fly');
      await page.keyboard.down('w');
      await waitFrames(page, 20);
      await page.keyboard.up('w');
      await waitFrames(page, 5);
    });
  });

  test('F toggles fly mode, C toggles the cinematic and any input stops it', async ({ page }) => {
    await page.keyboard.press('f');
    await waitMode(page, 'fly');
    await expect(page.locator('#hud')).toHaveAttribute('data-mode', 'fly');
    const a = await cam(page);
    await holdUntil(page, 'w', 'distance', 25);
    await waitFrames(page, 10);
    expect(dist((await cam(page)).position, a.position)).toBeGreaterThan(20);
    await page.keyboard.press('f');
    await waitMode(page, 'orbit');

    await page.keyboard.press('c');
    await waitMode(page, 'cinematic');
    await waitFrames(page, 10);
    await page.keyboard.press('c');
    await waitMode(page, 'orbit');
    await page.keyboard.press('c');
    await waitMode(page, 'cinematic');
    await page.mouse.move(300, 300);
    await page.mouse.down();
    await page.mouse.up();
    await waitMode(page, 'orbit');
  });

  test('camera never ends up inside the ground', async ({ page }) => {
    test.setTimeout(240_000);
    await page.keyboard.down('q');
    await page.keyboard.down('Shift');
    // Until the descent stops (short frame steps, so a slow machine only takes longer), not a
    // fixed frame count that can outlast the wait under parallel software rendering.
    let prev = Infinity;
    let settled = false;
    for (let i = 0; i < 120 && !settled; i++) {
      await waitFrames(page, 10);
      const y = (await cam(page)).position.y;
      settled = prev - y < 0.05;
      prev = y;
    }
    expect(settled, 'the descent never stopped').toBe(true);
    await page.keyboard.up('Shift');
    await page.keyboard.up('q');
    const c = await cam(page);
    const floor = cameraFloor(c.position.x, c.position.z);
    expect(c.position.y).toBeGreaterThanOrEqual(floor - 0.01);
    // It may come to rest on a roof instead of the ground; either way never inside a volume.
    expect(buildingContaining(LAYOUT, c.position.x, c.position.y, c.position.z)).toBeNull();
    expect(c.target.y).toBeGreaterThanOrEqual(targetFloor(c.target.x, c.target.z) - 0.01);
  });
});
