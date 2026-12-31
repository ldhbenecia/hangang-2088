import { CAMERA_LIMITS } from '../core/query';
import { SITE } from '../core/site';
import { DEFAULT_WORLD, worldOf, type WorldName } from '../core/worldFlag';
import type { Pose } from './motion';
import { siteReach } from './siteLimits';

export interface UxQuery {
  preset?: number;
  district?: string;
  pose?: Pose;
  hud: boolean;
  stats: boolean;
  debug: boolean;
  idleFps?: number; // 20초 동안 입력이 없을 때의 프레임 수. 없으면 늦추지 않는다
  nan: boolean; // NaN/Inf HDR 픽셀 표시, ctx.debug.nan으로 넘어간다
}

export const maxDistance = (): number => (SITE ? siteReach(SITE) : CAMERA_LIMITS.maxDistance);

// 범위 밖 자세는 OrbitControls가 첫 update에서 말없이 옮긴다.
export function poseInLimits({ position: p, target: t }: Pose): boolean {
  const d = Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);
  return d >= CAMERA_LIMITS.minDistance && d <= maxDistance();
}

const OFF = new Set(['0', 'false', 'off', 'no']);

export function parseUxQuery(search: string, presetCount = 8): UxQuery {
  const params = new URLSearchParams(search);
  const flag = (name: string, fallback: boolean): boolean => {
    const v = params.get(name);
    if (v === null) return fallback;
    return !OFF.has(v.trim().toLowerCase());
  };
  const out: UxQuery = {
    hud: flag('hud', true),
    stats: flag('stats', false),
    debug: flag('debug', false),
    nan: false,
  };
  out.nan = out.debug && flag('nan', false);
  const district = params.get('district')?.trim().toLowerCase();
  if (district && /^[a-z0-9-]{1,40}$/.test(district)) out.district = district;
  const idle = Number(params.get('idlefps'));
  if (idle >= 10 && idle < 60) out.idleFps = idle;
  const raw = params.get('preset');
  if (raw !== null && /^\d+$/.test(raw.trim())) {
    const n = Number(raw);
    if (n >= 1 && n <= presetCount) out.preset = n;
  }
  const pose = params
    .get('pose')
    ?.split(',')
    .map((v) => (v.trim() === '' ? NaN : Number(v)));
  if (pose?.length === 6 && pose.every(Number.isFinite)) {
    const [px, py, pz, tx, ty, tz] = pose as [number, number, number, number, number, number];
    const p = { position: { x: px, y: py, z: pz }, target: { x: tx, y: ty, z: tz } };
    if (poseInLimits(p)) out.pose = p;
  }
  return out;
}

// 두 세계는 좌표가 달라 자리를 가리키는 값은 넘기지 않는다
export function otherWorld(
  search: string,
  pausedAt: number | null = null,
  fallback: WorldName = DEFAULT_WORLD,
): string {
  const q = new URLSearchParams(search);
  const next = worldOf(search, fallback) === 'real' ? 'old' : 'real';
  if (next === fallback) q.delete('world');
  else q.set('world', next);
  for (const k of ['pose', 'preset', 'district', 'cam']) q.delete(k);
  if (pausedAt !== null) q.set('time', pausedAt.toFixed(4)); // 맞춰 둔 시각을 이어 간다
  return q.toString();
}
