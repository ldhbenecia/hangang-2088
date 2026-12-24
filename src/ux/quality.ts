// 사용자 품질 단계(docs/PERF.md). DOM 없는 순수 로직이고 perf.ts가 매 프레임 돌린다.
import type { Quality } from '../core/types';

export type UserTier = Exclude<Quality, 'ci'>;
export const TIERS: readonly UserTier[] = ['low', 'medium', 'high'];

// 단계별 DPR 상한. 단계를 내리기 전에 단계 안에서 DPR부터 낮춘다.
export const TIER_DPR: Readonly<Record<UserTier, number>> = { high: 1.5, medium: 1, low: 0.75 };
const DPR_STEP = 0.25;
export const REFERENCE_SCREEN_PX = 1440 * 900; // TIER_DPR의 기준 화면(CSS px, 1440×900 노트북)
export const MAX_DPR = 2; // 2를 넘는 픽셀은 휴대폰을 가까이 들어도 보이지 않는다

// 작은 화면(휴대폰)은 기준 화면과 같은 픽셀 수까지 DPR을 올린다. TIER_DPR 아래로는 내리지 않는다.
export function tierDprCap(tier: UserTier, screenPx: number): number {
  const base = TIER_DPR[tier];
  const scaled = base * Math.sqrt(REFERENCE_SCREEN_PX / Math.max(1, screenPx));
  return Math.max(base, Math.min(MAX_DPR, Math.round(scaled / DPR_STEP) * DPR_STEP));
}

export function tierFromRenderer(renderer: string | null | undefined, touch = false): UserTier {
  const r = (renderer ?? '').toLowerCase();
  if (!r) return 'medium';
  // Safari는 모든 Apple GPU를 "Apple GPU"로 가린다: 터치 기기(iPhone, iPad)는 low, Mac은 Chrome의 "Apple M"과 같이 high.
  if (/apple gpu\b/.test(r)) return touch ? 'low' : 'high';
  if (/swiftshader|llvmpipe|software|mali|adreno|powervr/.test(r)) return 'low';
  if (/apple m\d|nvidia|geforce|rtx|radeon rx|radeon pro/.test(r)) return 'high';
  if (/intel|iris|uhd|radeon/.test(r)) return 'medium';
  return 'medium';
}

export interface QualityTuning {
  windowS: number; // 프레임 시간 중앙값 창(초)
  slowMs: number;
  fastMs: number; // rAF 간격은 화면 주사율 아래로 못 가므로 그보다 커야 한다
  slowForS: number; // 초
  fastForS: number; // 초
  minGapS: number; // 단계 변경 최소 간격(초)
  probeS: number; // 부팅 직후 이 시간(초) 안에 probeMs를 넘으면 바로 내린다
  probeMs: number;
  skipFrames: number; // 셰이더 예열, LOD0 빌드, 점등 동안의 첫 프레임은 버린다
  undoWindowS: number; // 올린 뒤 이 시간(초) 안의 느려짐만 그 탓으로 본다
  holdS: number; // 올렸다가 되돌린 뒤 다시 올려 보기까지(초), 실패할 때마다 두 배
}

const MAX_SAMPLES = 512; // 프레임 수: 240 Hz에서 2초

export const TUNING: QualityTuning = {
  windowS: 2,
  slowMs: 20,
  fastMs: 1000 / 55, // 55 fps: 60 Hz 화면을 주사율로 유지
  slowForS: 2,
  fastForS: 8,
  minGapS: 3,
  probeS: 2,
  probeMs: 25,
  skipFrames: 60,
  undoWindowS: 6,
  holdS: 30,
};

export interface QualityState {
  tier: UserTier;
  dpr: number;
}

export type QualityChange = { tier: UserTier; dpr: number; tierChanged: boolean } | null;

// 내릴 땐 DPR부터, 올린 뒤 느려지면 되돌리고 한동안 올리지 않는다. 앱은 manual 대신 Perf.choose로 막는다.
export class QualityController {
  state: QualityState;
  private readonly boot: UserTier;
  private maxDpr: number;
  private frames = 0;
  private samples: number[] = [];
  private readonly sorted = new Float64Array(MAX_SAMPLES); // 중앙값용, 매 프레임 제자리 정렬
  private sum = 0;
  private slowFor = 0;
  private fastFor = 0;
  private sinceStep = Infinity;
  private age = 0;
  private lastUp: QualityState | null = null;
  private hold = 0; // 다시 올려 보기까지 남은 시간(초)
  private nextHold: number;

  constructor(
    tier: UserTier,
    deviceDpr: number,
    readonly manual: boolean,
    private readonly t: QualityTuning = TUNING,
    private screenPx = REFERENCE_SCREEN_PX,
  ) {
    this.boot = tier;
    this.nextHold = t.holdS;
    this.maxDpr = Math.max(0.5, deviceDpr);
    this.state = { tier, dpr: this.capFor(tier) };
  }

  capFor(tier: UserTier): number {
    return Math.min(tierDprCap(tier, this.screenPx), this.maxDpr);
  }

  // ms. 평균이 아니라 중앙값이라 몇 개의 긴 프레임(탭 전환, 셰이더 컴파일)에 흔들리지 않는다.
  get medianMs(): number {
    const n = this.samples.length;
    if (n === 0) return 0;
    const window = this.sorted.subarray(0, n);
    for (let i = 0; i < n; i++) window[i] = this.samples[i] ?? Infinity;
    window.sort();
    return (window[n >> 1] ?? 0) * 1000;
  }

  // dt는 초. 0.25초를 넘는 끊김(탭 전환, GC, 컴파일)은 무시한다.
  step(dt: number): QualityChange {
    if (this.manual || !(dt > 0) || dt > 0.25) return null;
    if (++this.frames <= this.t.skipFrames) return null;
    this.age += dt;
    this.sinceStep += dt;
    this.hold = Math.max(0, this.hold - dt);
    this.samples.push(dt);
    this.sum += dt;
    while (
      this.samples.length > 1 &&
      (this.sum - (this.samples[0] ?? 0) >= this.t.windowS || this.samples.length > MAX_SAMPLES)
    ) {
      this.sum -= this.samples.shift() ?? 0;
    }
    const med = this.medianMs;
    const probing = this.age <= this.t.probeS;
    if (probing && this.sum >= this.t.probeS * 0.5 && med > this.t.probeMs) {
      return this.down();
    }
    if (this.sum < this.t.windowS * 0.95) return null;
    this.slowFor = med > this.t.slowMs ? this.slowFor + dt : 0;
    this.fastFor = med < this.t.fastMs ? this.fastFor + dt : 0;
    if (this.lastUp && this.sinceStep > this.t.undoWindowS) this.lastUp = null;
    if (this.lastUp && med > this.t.slowMs) {
      const back = this.lastUp;
      this.lastUp = null;
      this.hold = this.nextHold;
      this.nextHold *= 2;
      return this.apply(back);
    }
    if (this.sinceStep < this.t.minGapS) return null;
    if (this.slowFor >= this.t.slowForS) return this.down();
    if (this.fastFor >= this.t.fastForS && this.hold === 0) return this.up();
    return null;
  }

  reset(tier: UserTier = this.boot): QualityChange {
    this.hold = 0;
    this.nextHold = this.t.holdS;
    this.lastUp = null;
    const change = this.apply({ tier, dpr: this.capFor(tier) });
    this.clearWindow();
    return change;
  }

  // 창을 다른 모니터로 옮기거나 브라우저 확대를 바꿨을 때. 단계와 자동으로 낮춘 해상도는 그대로 둔다
  setDevice(deviceDpr: number, screenPx: number): QualityChange {
    const { tier, dpr } = this.state;
    const atCap = dpr > this.capFor(tier) - 0.01; // state.dpr은 소수 둘째 자리로 반올림돼 있다
    this.maxDpr = Math.max(0.5, deviceDpr);
    this.screenPx = screenPx;
    const cap = this.capFor(tier);
    return this.apply({ tier, dpr: atCap ? cap : Math.min(dpr, cap) }, false);
  }

  clearWindow(): void {
    this.samples = [];
    this.sum = 0;
    this.slowFor = 0;
    this.fastFor = 0;
    this.sinceStep = 0;
  }

  private down(): QualityChange {
    const { tier, dpr } = this.state;
    const floor =
      tier === 'low' ? TIER_DPR.low : this.capFor(TIERS[TIERS.indexOf(tier) - 1] ?? tier);
    if (dpr - DPR_STEP >= floor - 1e-6) return this.apply({ tier, dpr: dpr - DPR_STEP }, false);
    const lower = TIERS[TIERS.indexOf(tier) - 1];
    if (!lower) return null;
    return this.apply({ tier: lower, dpr: this.capFor(lower) }, false);
  }

  private up(): QualityChange {
    const { tier, dpr } = this.state;
    const prev = { ...this.state };
    let next: QualityState | null = null;
    if (dpr + DPR_STEP <= this.capFor(tier) + 1e-6) next = { tier, dpr: dpr + DPR_STEP };
    else if (TIERS.indexOf(tier) < TIERS.indexOf('high')) {
      const higher = TIERS[TIERS.indexOf(tier) + 1];
      if (higher) next = { tier: higher, dpr: this.capFor(tier) };
    }
    if (!next) return null;
    const change = this.apply(next, false);
    this.lastUp = prev;
    return change;
  }

  private apply(next: QualityState, keepLastUp = true): QualityChange {
    const tierChanged = next.tier !== this.state.tier;
    const dpr = Math.round(next.dpr * 100) / 100;
    if (!tierChanged && dpr === this.state.dpr) return null;
    this.state = { tier: next.tier, dpr };
    if (!keepLastUp) this.lastUp = null;
    this.clearWindow();
    return { tier: next.tier, dpr, tierChanged };
  }
}

export const QUALITY_STORAGE_KEY = 'hangang.quality'; // 'auto' 또는 단계

export function storedTier(value: string | null): UserTier | null {
  return value === 'high' || value === 'medium' || value === 'low' ? value : null;
}
