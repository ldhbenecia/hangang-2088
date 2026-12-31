// 임시: 커밋마다 같은 자리의 프레임 시간을 SwiftShader로 잰다
import { execSync, spawn } from 'node:child_process';
import { chromium } from '@playwright/test';
const [first, second, ...rest] = process.argv.slice(2);
const sh = (c) => execSync(c, { stdio: 'pipe' }).toString();
const poses = { start: null };
const built = new Set();
const fmt = (c) =>
  [c.position, c.target]
    .flatMap((v) => [v.x, v.y, v.z])
    .map((n) => n.toFixed(2))
    .join(',');
async function frames(p, ms) {
  return p.evaluate(
    (ms) =>
      new Promise((res) => {
        const f0 = window.__city.frames,
          t0 = performance.now();
        const tick = () => {
          const t = performance.now() - t0;
          if (t > ms && window.__city.frames > f0) res(t / (window.__city.frames - f0));
          else setTimeout(tick, 20);
        };
        tick();
      }),
    ms,
  );
}
async function run(sha, label, gesture) {
  const dir = `/tmp/w-${sha}`;
  if (!built.has(sha)) {
    sh(
      `git worktree add -f --detach ${dir} ${sha} && ln -s ${process.cwd()}/node_modules ${dir}/node_modules && cd ${dir} && npx vite build`,
    );
    built.add(sha);
  }
  const srv = spawn('npx', ['vite', 'preview', '--port', '4999', '--strictPort'], {
    cwd: dir,
    detached: true,
    stdio: 'ignore',
  });
  await new Promise((r) => setTimeout(r, 3000));
  const b = await chromium.launch({
    args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader'],
  });
  const out = [];
  const open = async (q) => {
    const c = await b.newContext({
      viewport: { width: 960, height: 540 },
      reducedMotion: 'reduce',
    });
    const p = await c.newPage();
    const t = Date.now();
    await p.goto(`http://localhost:4999/?quality=ci&world=old&nogui&time=0.0&stats${q}`);
    await p.waitForFunction(() => window.__city?.powered && window.__city.frames > 5, null, {
      timeout: 180000,
    });
    return [p, c, (Date.now() - t) / 1000];
  };
  for (const [name, pose] of Object.entries(poses)) {
    const [p, c, boot] = await open(pose ? `&pose=${pose}` : '&cam=overview');
    await p.waitForTimeout(4000);
    out.push(`${name} ${(await frames(p, 9000)).toFixed(0)}ms(boot ${boot.toFixed(0)}s)`);
    if (name === 'start' && gesture) {
      const at = await p.evaluate(() => window.__hangang.buildingPoint());
      await p.mouse.move(at.x, at.y);
      for (let i = 0; i < 6; i++) {
        await p.mouse.wheel(0, -1200);
        await p.waitForTimeout(1500);
      }
      await p.waitForTimeout(6000);
      poses[gesture] = fmt(await p.evaluate(() => window.__hangang.camera()));
      out.push(`[${gesture} ${poses[gesture]}] ${(await frames(p, 9000)).toFixed(0)}ms`);
    }
    await c.close();
  }
  await b.close();
  process.kill(-srv.pid);
  console.log(`RESULT ${label.padEnd(10)} ${sha} ${out.join(' | ')}`);
  await new Promise((r) => setTimeout(r, 1000));
}
await run(first, 'green', 'old');
await run(second, 'main', 'new');
for (const s of rest) await run(s, 'mid');
await run(first, 'green2');
await run(second, 'main2');
