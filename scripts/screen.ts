// npm run perf의 화면 검사: HDR 타깃의 NaN이 블룸으로 번져 생기는 검은 사각형을 매 프레임 잡는다.
// Metal에서는 움직일 때 1–3프레임만 나타나 스크린샷 간격으로는 놓친다.
import type { Page } from '@playwright/test';

export type Phase = 'rest' | 'move';

export interface PhaseStats {
  frames: number;
  maxBlack: number; // 64×36 축소에서 R+G+B < 6인 픽셀 비율 최댓값, 0..100
  minLum: number; // 0..255
  maxLum: number; // 0이면 모든 읽기가 비었다(START 참고)
}

export interface ScreenCheck {
  rest: PhaseStats;
  move: PhaseStats;
  failures: string[];
}

// 시간대별 검은 픽셀 상한(%), 정상 빌드의 Metal 측정 기준. 잡으려는 NaN 사각형은 낮과 해 질 녘에 94–100 %다
export const BLACK_MAX = {
  day: { rest: 30, move: 50 },
  dusk: { rest: 50, move: 70 },
  night: { rest: 90, move: 90 }, // 밤 거리와 산자락은 76 %까지 정상
} as const;
export const LUM_MIN = 2; // 프레임 평균 밝기 하한, 0..255

export type Light = keyof typeof BLACK_MAX;

export function lightAt(time: number): Light {
  const h = time * 24;
  if (h < 5 || h > 20) return 'night';
  if (h < 7 || h > 17) return 'dusk';
  return 'day';
}

export function judgeScreen(rest: PhaseStats, move: PhaseStats, light: Light): string[] {
  const out: string[] = [];
  const limits = BLACK_MAX[light];
  if (rest.frames + move.frames > 0 && Math.max(rest.maxLum, move.maxLum) === 0) {
    return ['canvas read failed: every frame was exactly 0 (sampler ran outside the render task?)'];
  }
  const check = (name: Phase, s: PhaseStats, max: number): void => {
    if (s.frames === 0) out.push(`${name}: no frames sampled`);
    if (s.maxBlack > max) out.push(`${name}: a frame was ${s.maxBlack}% black (max ${max}%)`);
    if (s.minLum < LUM_MIN) {
      out.push(`${name}: a frame had mean brightness ${s.minLum} (min ${LUM_MIN})`);
    }
  };
  check('rest', rest, limits.rest);
  check('move', move, limits.move);
  return out;
}

// 함수가 아닌 문자열: tsx(esbuild keepNames)가 정의되지 않은 __name 헬퍼를 넣는다.
// 앱 루프 뒤 rAF에서 읽어야 한다: preserveDrawingBuffer가 false라 합성 뒤에는 버퍼가 비어 모두 0이 된다.
const START = `(() => {
  const gl = document.querySelector('#city-canvas');
  const c = document.createElement('canvas');
  c.width = 64;
  c.height = 36;
  const g = c.getContext('2d', { willReadFrequently: true });
  const acc = { rest: { frames: 0, maxBlack: 0, minLum: 255, maxLum: 0 }, move: { frames: 0, maxBlack: 0, minLum: 255, maxLum: 0 } };
  window.__screen = { phase: 'rest', acc, on: true };
  const tick = () => {
    const s = window.__screen;
    if (!s.on) return;
    g.drawImage(gl, 0, 0, 64, 36);
    const d = g.getImageData(0, 0, 64, 36).data;
    let sum = 0, black = 0;
    for (let i = 0; i < d.length; i += 4) {
      const v = d[i] + d[i + 1] + d[i + 2];
      sum += v;
      if (v < 6) black++;
    }
    const a = s.acc[s.phase];
    a.frames++;
    a.maxBlack = Math.max(a.maxBlack, Math.round((100 * black) / 2304));
    const lum = Math.round((sum / 2304 / 3) * 10) / 10;
    a.minLum = Math.min(a.minLum, lum);
    a.maxLum = Math.max(a.maxLum, lum);
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
})()`;

const phase = (page: Page, p: Phase): Promise<unknown> =>
  page.evaluate(`window.__screen.phase = '${p}'`);

// 경로는 프리셋 자세 근처에 머문다: 거리에서 크게 돌면 밤에 정상적으로 검은 벽을 마주한다.
export async function checkScreen(page: Page, light: Light): Promise<ScreenCheck> {
  await page.evaluate(START);
  const vp = page.viewportSize() ?? { width: 1600, height: 900 };
  const cx = vp.width / 2;
  const cy = vp.height / 2;
  try {
    await page.waitForTimeout(1000);
    await phase(page, 'move');
    await page.mouse.move(cx, cy);
    for (const dy of [400, 400, -400, -400]) {
      await page.mouse.wheel(0, dy);
      await page.waitForTimeout(120);
    }
    for (const key of ['KeyW', 'KeyS']) {
      await page.keyboard.down(key);
      try {
        await page.waitForTimeout(400);
      } finally {
        await page.keyboard.up(key);
      }
    }
    await page.mouse.down();
    try {
      for (let i = 1; i <= 6; i++) {
        await page.mouse.move(cx + i * 25, cy + i * 3);
        await page.waitForTimeout(60);
      }
    } finally {
      await page.mouse.up();
    }
    await page.waitForTimeout(300);
    await phase(page, 'rest');
    await page.waitForTimeout(1000);
  } finally {
    await page.evaluate('window.__screen.on = false');
  }
  const acc = await page.evaluate<{ rest: PhaseStats; move: PhaseStats }>('window.__screen.acc');
  return { ...acc, failures: judgeScreen(acc.rest, acc.move, light) };
}
