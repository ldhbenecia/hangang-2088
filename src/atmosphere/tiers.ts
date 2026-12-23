import { RAIN } from './weather';

export const LENS = { aberration: 0.0012, vignette: 0.38, grain: 0.025 } as const;

// 화면 배율보다 낮춰 그릴 때는 끈다: 켜면 해상도를 낮춰 아낀 것보다 더 들어 자동 화질이 느린 기기를 더 느리게 만든다
export function msaaSamplesFor(pixelRatio: number, deviceRatio: number): number {
  if (pixelRatio < deviceRatio - 0.01) return 0;
  if (pixelRatio <= 1.01) return 4;
  if (pixelRatio < 1.5) return 2;
  return 0;
}

// UnrealBloomPass가 내부에서 다시 절반으로 줄인다
export function bloomScaleFor(pixelRatio: number, tier: number): number {
  return Math.min(pixelRatio, 1) * (tier >= 1 ? 0.5 : 1);
}

export function userTier(quality: string): number {
  return quality === 'medium' ? 1 : quality === 'low' ? 2 : 0;
}

export function rainPoolFor(tier: number): number {
  return tier >= 2 ? 0 : tier >= 1 ? RAIN.maxDrops / 2 : RAIN.maxDrops;
}

export function bloomMipsFor(tier: number): number {
  return tier >= 2 ? 3 : tier >= 1 ? 4 : 5;
}

export function skyExtrasFor(tier: number): boolean {
  return tier < 2;
}
