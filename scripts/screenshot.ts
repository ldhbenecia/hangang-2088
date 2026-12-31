// 사용법: npm run shots -- [label] [--swiftshader|--gpu] [--no-build] [--only=<substring>] [--burst]
//   [--keep] [--black-limit=<percent>]
// 검은 픽셀 비율이 상한(기본 60 %)을 넘으면 실패한다. --burst는 움직이는 동안 찍어 넘는 프레임만 저장한다.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { buildDist, parseCli, safeLabel, startPreview } from './cli';
import { SWIFTSHADER_ARGS, collectErrors, waitFrames, localPort } from '../tests/e2e/helpers';

const NIGHT_LIMIT = 40; // 밤 실측 최대 약 35 %, 잡으려는 NaN 사각형은 92-97 %

const SHOTS: { name: string; query: string; limit?: number }[] = [
  { name: 'night-overview', query: 'time=0.0&cam=overview&rain=0.4', limit: NIGHT_LIMIT },
  { name: 'night-street', query: 'time=0.0&cam=street&rain=0.5', limit: NIGHT_LIMIT },
  { name: 'night-core-closeup', query: 'time=0.95&cam=core&rain=0.3', limit: NIGHT_LIMIT },
  { name: 'night-topdown', query: 'time=0.02&cam=topdown&rain=0.2', limit: NIGHT_LIMIT },
  { name: 'noon-topdown', query: 'time=0.5&cam=topdown&rain=0' },
  { name: 'sunset-skyline', query: 'time=0.74&cam=skyline&rain=0' },
  { name: 'noon-overview', query: 'time=0.5&cam=overview&rain=0' },
  { name: 'noon-street', query: 'time=0.5&cam=street&rain=0' },
  { name: 'sunset-overview', query: 'time=0.74&cam=overview&rain=0' },
  { name: 'heavy-rain-street', query: 'time=0.92&cam=street&rain=1', limit: NIGHT_LIMIT },
];

const BURST_SCENES: { name: string; query: string; limit?: number }[] = [
  { name: 'burst-noon-overview', query: 'time=0.5&cam=overview&rain=0' },
  { name: 'burst-night-overview', query: 'time=0.0&cam=overview&rain=0.4', limit: NIGHT_LIMIT },
  { name: 'burst-night-street', query: 'time=0.0&cam=street&rain=0', limit: NIGHT_LIMIT },
];

const { flags, positional, opt } = parseCli('shots', [
  '--swiftshader',
  '--gpu',
  '--no-build',
  '--only=',
  '--burst',
  '--keep',
  '--black-limit=',
]);
const only = opt('only');
const label = safeLabel(positional[0] ?? new Date().toISOString().replace(/[:.]/g, '-'));
const outDir = resolve('screenshots', label);
const PORT = localPort('shots');
const BASE = `http://localhost:${PORT}/`;
const ANIMATION_MS = 3000;
const VIEWPORT = { width: 1600, height: 900 };
const limitArg = opt('black-limit');
const BLACK_LIMIT = limitArg === undefined ? 60 : Number(limitArg);
const limitFor = (own?: number): number =>
  limitArg === undefined ? (own ?? BLACK_LIMIT) : BLACK_LIMIT;
if (limitArg?.trim() === '' || !Number.isFinite(BLACK_LIMIT) || BLACK_LIMIT < 0) {
  throw new Error('--black-limit=<percent> needs a non-negative number');
}
if (flags.has('--gpu') && flags.has('--swiftshader')) {
  throw new Error('--gpu and --swiftshader exclude each other');
}
// 실제 GPU가 있는 곳(macOS, --gpu)에서 찍는다: SwiftShader는 pow()의 NaN 같은 드라이버 결함을 숨긴다.
const GPU = flags.has('--gpu') || (process.platform === 'darwin' && !flags.has('--swiftshader'));
const GPU_ARGS =
  process.platform === 'darwin'
    ? ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist']
    : ['--enable-gpu', '--ignore-gpu-blocklist'];

interface Luma {
  mean: number; // (r + g + b) / 3 평균, 0..255
  black: number; // 160×90 축소에서 r + g + b < 6인 픽셀 %
}

async function measure(page: Page, png: Buffer): Promise<Luma> {
  return page.evaluate(async (b64) => {
    const img = new Image();
    img.src = `data:image/png;base64,${b64}`;
    await img.decode();
    const W = 160;
    const H = 90;
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const g = c.getContext('2d');
    if (!g) throw new Error('2d context unavailable');
    g.drawImage(img, 0, 0, W, H);
    const d = g.getImageData(0, 0, W, H).data;
    let sum = 0;
    let black = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = (d[i] ?? 0) + (d[i + 1] ?? 0) + (d[i + 2] ?? 0);
      sum += v;
      if (v < 6) black++;
    }
    return { mean: sum / (W * H) / 3, black: (black / (W * H)) * 100 };
  }, png.toString('base64'));
}

const fmt = (l: Luma): string => `L=${l.mean.toFixed(1)} black=${l.black.toFixed(0)}%`;

// 카메라가 움직이는 동안 찍고, 상한을 넘은 프레임과 오류를 실패 줄로 돌려준다.
async function burst(
  browser: Browser,
  scene: { name: string; query: string; limit?: number },
): Promise<string[]> {
  const limit = limitFor(scene.limit);
  // 같은 라벨로 다시 돌려도 이전 실행의 실패 프레임이 남지 않게.
  for (const f of readdirSync(outDir)) {
    if (f.startsWith(`${scene.name}-`) && f.endsWith('.png')) rmSync(resolve(outDir, f));
  }
  const page = await browser.newPage({ viewport: VIEWPORT });
  try {
    const errors = collectErrors(page);
    await page.goto(`${BASE}?world=old&nogui&${scene.query}`);
    await waitPowered(page);
    const log: string[] = [];
    const bad: string[] = [];
    const snap = async (tag: string, keep = false): Promise<void> => {
      const png = await page.screenshot();
      const l = await measure(page, png);
      log.push(`${tag}:${l.black.toFixed(0)}`);
      const over = l.black > limit;
      if (over) bad.push(`${tag} ${fmt(l)}`);
      if (over || keep) {
        const file = resolve(outDir, `${scene.name}-${tag}.png`);
        writeFileSync(file, png);
        console.log(file);
      }
    };
    for (let i = 0; i < 3; i++) {
      await waitFrames(page, 2);
      await snap(`idle${i}`);
    }
    await page.mouse.move(VIEWPORT.width / 2, VIEWPORT.height / 2);
    // 한 번의 연속 스크롤: 사이에 스크린샷을 찍으면 별개 제스처로 나뉜다.
    for (let i = 0; i < 8; i++) await page.mouse.wheel(0, -500);
    for (let i = 0; i < 8; i++) {
      await waitFrames(page, 2);
      await snap(`zoom${i}`);
    }
    for (let i = 0; i < 3; i++) {
      await page.mouse.wheel(0, 500);
      await waitFrames(page, 2);
      await snap(`out${i}`);
    }
    await page.keyboard.down('w');
    for (let i = 0; i < 8; i++) {
      await waitFrames(page, 2);
      await snap(`fly${i}`);
    }
    await page.keyboard.up('w');
    await page.mouse.down();
    for (let i = 0; i < 8; i++) {
      await page.mouse.move(VIEWPORT.width / 2 + i * 60, VIEWPORT.height / 2 + i * 8);
      await waitFrames(page, 1);
      await snap(`orbit${i}`);
    }
    await page.mouse.up();
    // 손을 뗀 뒤의 정지 화면(리그가 가린 시점을 약 1초 안에 연다).
    for (let i = 0; i < 3; i++) {
      await waitFrames(page, 30);
      await snap(`rest${i}`, i === 2 && flags.has('--keep'));
    }
    console.log(`${scene.name} black% ${log.join(' ')}`);
    const out = bad.map((b) => `${scene.name}: black frame ${b}`);
    if (errors.length > 0) out.push(`${scene.name}: ${errors.join(' | ')}`);
    return out;
  } finally {
    await page.close();
  }
}

async function waitPowered(page: Page): Promise<void> {
  await page.waitForFunction(
    () => window.__city?.powered === true && window.__city.lod0Pending === 0,
    undefined,
    {
      timeout: 90_000,
    },
  );
}

async function bootSkeleton(browser: Browser, file: string): Promise<void> {
  const page = await browser.newPage({ viewport: VIEWPORT });
  await page.route('**/*.js', (route) => route.abort());
  await page.goto(`${BASE}?world=old`);
  await page.waitForTimeout(3200);
  await page.screenshot({ path: file });
  await page.close();
}

async function bootProgress(browser: Browser, file: string): Promise<void> {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 12 });
  await page.goto(`${BASE}?world=old&nogui&time=0.0`);
  await page.waitForFunction(
    () => {
      const p = Number(document.getElementById('boot')?.dataset.progress ?? 0);
      return p >= 30 && p < 90;
    },
    undefined,
    { timeout: 60_000, polling: 16 },
  );
  await page.screenshot({ path: file });
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
  await page.close();
}

async function hudPanel(browser: Browser, file: string): Promise<void> {
  const page = await browser.newPage({ viewport: VIEWPORT });
  await page.goto(`${BASE}?world=old&time=0.0`);
  await waitPowered(page);
  await page.screenshot({ path: file.replace('.png', '-hint.png') });
  await page.click('#panel-toggle');
  await page.waitForTimeout(300);
  await page.screenshot({ path: file });
  await page.close();
}

async function hudMobile(browser: Browser, file: string): Promise<void> {
  const context = await browser.newContext({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  });
  const page = await context.newPage();
  await page.goto(`${BASE}?world=old&time=0.78&cam=overview`);
  await waitPowered(page);
  await page.screenshot({ path: file.replace('.png', '-closed.png') });
  await page.click('#panel-toggle');
  await page.waitForTimeout(300);
  await page.screenshot({ path: file });
  await context.close();
}

async function hudSelected(browser: Browser, file: string): Promise<void> {
  const page = await browser.newPage({ viewport: VIEWPORT });
  const errors = collectErrors(page);
  await page.goto(`${BASE}?world=old&stats&time=0.0&cam=overview`);
  await waitPowered(page);
  await page.mouse.click(VIEWPORT.width / 2, VIEWPORT.height / 2);
  // 무거운 프레임에선 비행이 10초를 넘기도 하고, 카드는 도착한 뒤에야 열린다.
  await page.waitForFunction(
    () => {
      const cam = window.__hangang?.camera();
      return (
        cam?.selected != null &&
        cam.mode === 'orbit' &&
        window.__city?.lod0Pending === 0 &&
        document.getElementById('hud-card')?.hidden === false
      );
    },
    undefined,
    { timeout: 60_000 },
  );
  // 카드 슬라이드는 CSS 전환(벽시계)이라 프레임이 아니라 애니메이션 종료를 기다린다.
  await page
    .locator('#hud-card')
    .evaluate((el) => Promise.all(el.getAnimations().map((a) => a.finished)));
  await waitFrames(page, 2);
  await page.screenshot({ path: file });
  await page.close();
  if (errors.length > 0) throw new Error(errors.join(' | '));
}

async function main(): Promise<void> {
  if (!flags.has('--no-build')) buildDist();
  mkdirSync(outDir, { recursive: true });

  const server = await startPreview(PORT);
  const browser = await chromium.launch({
    args: GPU ? GPU_ARGS : flags.has('--swiftshader') ? SWIFTSHADER_ARGS : [],
  });
  const failures: string[] = [];
  const want = (name: string): boolean => !only || name.includes(only);
  try {
    for (const shot of SHOTS) {
      if (!want(shot.name)) continue;
      const page = await browser.newPage({ viewport: VIEWPORT });
      const errors = collectErrors(page);
      try {
        await page.goto(`${BASE}?world=old&nogui&${shot.query}`);
        await waitPowered(page);
        await page.waitForTimeout(ANIMATION_MS);
        const file = resolve(outDir, `${shot.name}.png`);
        const l = await measure(page, await page.screenshot({ path: file }));
        console.log(`${file}  ${fmt(l)}`);
        const limit = limitFor(shot.limit);
        if (l.black > limit) failures.push(`${shot.name}: black ${fmt(l)} > ${limit}%`);
        if (errors.length > 0) failures.push(`${shot.name}: ${errors.join(' | ')}`);
      } catch (err) {
        failures.push(`${shot.name}: ${err instanceof Error ? err.message : String(err)}`); // 한 장면이 시간을 넘겨도 나머지는 찍는다
      } finally {
        await page.close();
      }
    }
    if (flags.has('--burst')) {
      for (const scene of BURST_SCENES) {
        if (!want(scene.name)) continue;
        try {
          failures.push(...(await burst(browser, scene)));
        } catch (err) {
          failures.push(`${scene.name}: ${err instanceof Error ? err.message : String(err)}`);
        }
      }
    }
    const ux: [string, (b: Browser, f: string) => Promise<void>][] = [
      ['ux-boot-skeleton', bootSkeleton],
      ['ux-boot-progress', bootProgress],
      ['ux-hud-selected', hudSelected],
      ['ux-hud-panel', hudPanel],
      ['ux-hud-mobile', hudMobile],
    ];
    for (const [name, run] of ux) {
      if (!want(name)) continue;
      const file = resolve(outDir, `${name}.png`);
      try {
        await run(browser, file);
        console.log(file);
      } catch (err) {
        // 남은 페이지는 브라우저와 함께 닫힌다. 하나 실패해도 나머지는 계속 찍는다.
        failures.push(`${name}: ${err instanceof Error ? err.message : String(err)}`);
      }
    }
  } finally {
    await browser.close();
    await new Promise<void>((done) => server.httpServer.close(() => done()));
  }
  if (failures.length > 0) {
    console.error(`failures:\n${failures.join('\n')}`);
    process.exitCode = 1;
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
