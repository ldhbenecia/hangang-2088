// 사용법: npm run perf -- [label] [--swiftshader] [--no-build] [--no-screen]
//   [--quality=ci|low|medium|high] [--frames=240] [--only=<substring>]
// 실제 GPU(Metal ANGLE)의 헤드리스 Chromium에서 재고 표(docs/PERF.md)와 perf-results/<label>.json을 낸다.
import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { chromium, type Browser, type Page } from '@playwright/test';
import { SWIFTSHADER_ARGS, collectErrors, localPort } from '../tests/e2e/helpers';
import { TIER_DPR, type UserTier } from '../src/ux/quality';
import { bundleGzip } from './bundle';
import { buildDist, parseCli, safeLabel, startPreview } from './cli';
import { checkScreen, lightAt, type ScreenCheck } from './screen';

const VIEWS = [
  ['preset=1', '1 한강과 용산'],
  ['preset=2', '2 여의도 상공'],
  ['preset=6', '6 잠실 스카이라인'],
  ['preset=7', '7 홍대 골목'],
  ['cam=overview', 'overview'],
  ['cam=topdown', 'topdown'],
] as const;
const TIMES = [
  [0.0, 'night'],
  [0.78, 'sunset'],
  [0.5, 'noon'],
] as const;
const BUDGET = { calls: 300, triangles: 2_000_000, programs: 50, textures: 40, gpuMB: 320 };

const { flags, positional, opt } = parseCli('perf', [
  '--swiftshader',
  '--no-build',
  '--no-screen',
  '--quality=',
  '--frames=',
  '--only=',
]);
const swiftshader = flags.has('--swiftshader');
const screen = !flags.has('--no-screen');
const quality = opt('quality');
const frames = Number(opt('frames') ?? 240);
if (!Number.isInteger(frames) || frames <= 0) {
  console.error(`--frames must be a positive integer, got ${opt('frames')}`);
  process.exit(2);
}
const only = opt('only');
const label = safeLabel(positional[0] ?? new Date().toISOString());
const PORT = localPort('perf');
const BASE = `http://localhost:${PORT}/`;
const VIEWPORT = { width: 1600, height: 900 }; // DPR 2(레티나 노트북)로 띄우고 앱이 1.5로 제한한다
const GPU_ARGS = [
  '--use-angle=metal',
  '--enable-gpu',
  '--ignore-gpu-blocklist',
  '--disable-gpu-vsync', // rAF 제한을 풀어 프레임 간격이 vsync가 아닌 실제 비용이 되게
  '--disable-frame-rate-limit',
];

type Hangang = NonNullable<Window['__hangang']>;

interface Result {
  name: string;
  query: string;
  boot: Record<string, number>;
  frame: { mean: number; p50: number; p95: number; fps: number };
  stats: {
    calls: number;
    triangles: number;
    programs: number;
    textures: number;
    dpr: number;
    tier: string;
  };
  memory: ReturnType<Hangang['memory']>;
  cpu: NonNullable<Window['__city']>['cpu'];
  screen: ScreenCheck | null;
  errors: string[];
}

async function measure(
  browser: Browser,
  name: string,
  query: string,
  time: number,
): Promise<Result> {
  const page = await browser.newPage({ viewport: VIEWPORT, deviceScaleFactor: 2 });
  try {
    return await measurePage(page, name, query, time);
  } finally {
    await page.close(); // 시간 초과로 남은 페이지가 다음 시나리오의 GPU를 같이 쓰지 않게
  }
}

async function measurePage(page: Page, name: string, query: string, time: number): Promise<Result> {
  const errors = collectErrors(page);
  await page.goto(`${BASE}?${query}`);
  await page.waitForFunction(() => window.__city?.powered === true, undefined, {
    timeout: swiftshader ? 600_000 : 120_000,
  });
  const result = await page.evaluate(async (n) => {
    // 이름 붙은 헬퍼 금지: tsx(esbuild keepNames)가 정의되지 않은 __name을 참조한다.
    for (let i = 0; i < 60; i++) await new Promise<number>((r) => requestAnimationFrame(r));
    const deltas: number[] = [];
    let last = await new Promise<number>((r) => requestAnimationFrame(r));
    for (let i = 0; i < n; i++) {
      const now = await new Promise<number>((r) => requestAnimationFrame(r));
      deltas.push(now - last);
      last = now;
    }
    const marks = performance.getEntriesByType('mark').filter((m) => m.name.startsWith('boot:'));
    const boot: Record<string, number> = {};
    marks.forEach((m, i) => {
      const end = marks[i + 1]?.startTime;
      if (end !== undefined) boot[m.name.slice(5)] = end - m.startTime;
    });
    boot.interactive = marks.at(-1)?.startTime ?? 0;
    const r = window.__hangang;
    if (!r) throw new Error('__hangang missing (needs ?stats)');
    return { deltas, boot, stats: r.stats(), memory: r.memory(), cpu: window.__city?.cpu ?? {} };
  }, frames);
  // 프레임 측정 뒤에 한다: 화면 검사가 카메라를 움직인다.
  let screenCheck: ScreenCheck | null = null;
  if (screen) {
    try {
      screenCheck = await checkScreen(page, lightAt(time));
    } catch (err) {
      const none = { frames: 0, maxBlack: 0, minLum: 0, maxLum: 0 };
      screenCheck = { rest: none, move: none, failures: [`screen check error: ${String(err)}`] };
    }
  }
  const sorted = [...result.deltas].sort((a, b) => a - b);
  const q = (p: number): number =>
    sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0;
  const mean = sorted.reduce((a, b) => a + b, 0) / sorted.length;
  return {
    name,
    query,
    boot: result.boot,
    frame: { mean, p50: q(0.5), p95: q(0.95), fps: 1000 / mean },
    stats: result.stats,
    memory: result.memory,
    cpu: result.cpu,
    screen: screenCheck,
    errors,
  };
}

function screenCell(c: ScreenCheck | null): string {
  if (!c) return '-';
  const lum = Math.min(c.rest.minLum, c.move.minLum);
  return `${c.rest.maxBlack} / ${c.move.maxBlack}, ${lum.toFixed(1)}${warn(c.failures.length > 0)}`;
}

// device-scale 2 페이지에서 이 단계가 돌아야 할 DPR. 다르면 단계가 내려간 것이다.
function expectedDpr(tier: string): number {
  if (tier === 'ci') return 0.5;
  return Math.min(tier in TIER_DPR ? TIER_DPR[tier as UserTier] : 1.5, 2);
}

const mb = (b: number): string => (b / 1024 / 1024).toFixed(1);
const ms = (v: number | undefined): string => (v === undefined ? '-' : v.toFixed(0));
const warn = (bad: boolean): string => (bad ? ' ⚠' : '');

function table(results: Result[]): string {
  const rows = [
    '| scenario | frame ms (mean / p95) | fps | dpr | calls | tris | programs | textures | geo MB | tex MB | canvas MB | update ms | black % rest / move, lum |',
    '| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |',
  ];
  for (const r of results) {
    const s = r.stats;
    const cpu = Object.values(r.cpu).reduce((a, b) => a + b, 0);
    rows.push(
      `| ${r.name} | ${r.frame.mean.toFixed(1)} / ${r.frame.p95.toFixed(1)} | ${r.frame.fps.toFixed(0)} | ` +
        // 적응형 DPR이 측정 중 내려갔으면 수치가 1.5 기준이 아니다.
        `${s.dpr} ${s.tier}${warn(s.dpr !== expectedDpr(s.tier))} | ` +
        `${s.calls}${warn(s.calls > BUDGET.calls)} | ${(s.triangles / 1e6).toFixed(2)} M${warn(s.triangles > BUDGET.triangles)} | ` +
        `${s.programs}${warn(s.programs > BUDGET.programs)} | ${s.textures}${warn(s.textures > BUDGET.textures)} | ` +
        `${mb(r.memory.geometryBytes)} | ${mb(r.memory.textureBytes)} | ` +
        `${mb(r.memory.canvasBytes)} (×${r.memory.samples}) | ${cpu.toFixed(2)} | ${screenCell(r.screen)} |`,
    );
  }
  const stages = [...new Set(results.flatMap((r) => Object.keys(r.boot)))];
  rows.push('', `| scenario | ${stages.join(' | ')} |`, `| --- |${' --- |'.repeat(stages.length)}`);
  for (const r of results)
    rows.push(`| ${r.name} | ${stages.map((k) => ms(r.boot[k])).join(' | ')} |`);
  const mods = [...new Set(results.flatMap((r) => Object.keys(r.cpu)))];
  rows.push(
    '',
    `| scenario (update ms) | ${mods.join(' | ')} |`,
    `| --- |${' --- |'.repeat(mods.length)}`,
  );
  for (const r of results)
    rows.push(`| ${r.name} | ${mods.map((k) => (r.cpu[k] ?? 0).toFixed(3)).join(' | ')} |`);
  return rows.join('\n');
}

async function main(): Promise<void> {
  if (!flags.has('--no-build')) buildDist();
  const server = await startPreview(PORT);
  const browser = await chromium.launch({ args: swiftshader ? SWIFTSHADER_ARGS : GPU_ARGS });
  const results: Result[] = [];
  const broken: string[] = [];
  try {
    // 앱이 아닌 빈 페이지: 여기서 도시를 띄우면 첫 시나리오의 셰이더 캐시가 데워진다.
    const probe = await browser.newPage();
    const gpu = await probe.evaluate(() => {
      const gl = document.createElement('canvas').getContext('webgl2');
      const ext = gl?.getExtension('WEBGL_debug_renderer_info');
      return ext && gl ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : 'unknown';
    });
    await probe.close();
    console.log(`GPU: ${gpu}`);
    for (const [view, vname] of VIEWS) {
      for (const [time, tname] of TIMES) {
        const name = `${vname} · ${tname}`;
        if (only && !name.includes(only)) continue;
        const query = `nogui&stats&${view}&time=${time}&rain=0.35${quality ? `&quality=${quality}` : ''}`;
        let r: Result;
        try {
          r = await measure(browser, name, query, time);
        } catch (err) {
          console.error(`  FAILED ${name}: ${err instanceof Error ? err.message : String(err)}`); // 나머지 시나리오와 결과 파일은 남긴다
          broken.push(name);
          continue;
        }
        console.log(
          `${name}: ${r.frame.mean.toFixed(1)} ms, ${r.stats.calls} calls, ` +
            `${(r.stats.triangles / 1e6).toFixed(2)} M tris, boot ${ms(r.boot.interactive)} ms` +
            (r.errors.length ? `, ${r.errors.length} errors` : ''),
        );
        for (const f of r.screen?.failures ?? []) console.error(`  SCREEN ${name}: ${f}`);
        results.push(r);
      }
    }
    const bundle = bundleGzip();
    const md = `GPU: ${gpu}\n\n${table(results)}\n\nJS gzip: ${bundle
      .map((b) => `${b.file} ${(b.gzip / 1024).toFixed(1)} KB`)
      .join(', ')}`;
    console.log(`\n${md}`);
    mkdirSync('perf-results', { recursive: true });
    writeFileSync(
      resolve('perf-results', `${label}.json`),
      JSON.stringify({ gpu, swiftshader, quality, frames, results, bundle }, null, 2),
    );
    if (broken.length) {
      console.error(`\n${broken.length} scenario(s) did not finish: ${broken.join(', ')}`);
      process.exitCode = 1;
    }
    const failed = results.filter((r) => r.screen?.failures.length);
    if (failed.length) {
      console.error(
        `\nscreen check failed in ${failed.length} scenario(s): ${failed.map((r) => r.name).join(', ')}`,
      );
      process.exitCode = 1;
    }
  } finally {
    await browser.close();
    await server.close();
  }
}

main().catch((err: unknown) => {
  console.error(err);
  process.exit(1);
});
