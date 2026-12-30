import type { DistrictKind } from '../city/types';
import {
  buildingContaining,
  buildingFaces,
  districtAt,
  terrainHeight,
  type Layout,
} from '../city/layout';
import { mixHex } from '../core/color';
import { MATERIAL, NEON } from '../core/palette';
import { createRng } from '../core/random';
import { AirKind, RobotMode, robotAccent, type Robot } from './robots';

const LIGHT = MATERIAL.dongNumber;
const SHELL: Record<AirKind, number> = {
  [AirKind.fixer]: mixHex(MATERIAL.laneYellow, NEON.neonOrange.hex, 0.35),
  [AirKind.flock]: mixHex(LIGHT, MATERIAL.laneWhite, 0.5),
  [AirKind.adDrone]: mixHex(MATERIAL.archSteel, LIGHT, 0.35),
};

const SIGNS: Partial<Record<DistrictKind, number>> = {
  nightlife: 0.3,
  corridor: 0.3,
  megacore: 0.3,
  sangga: 0.16,
  midtown: 0.14,
  core: 0.12,
  oldtown: 0.08,
};
const FLOCKS: Partial<Record<DistrictKind, number>> = {
  nightlife: 0.7,
  corridor: 0.6,
  megacore: 0.6,
  sangga: 0.4,
  midtown: 0.35,
  core: 0.35,
  apartment: 0.25,
};
const ADS: ReadonlySet<DistrictKind> = new Set(['nightlife', 'corridor', 'megacore', 'core']);

// 간판이 달린 외벽에 붙어 고치는 로봇. 큰길 쪽 면의 2층에서 옥상 아래까지 조금씩 오르내린다
function fixers(L: Layout, seed: number): Robot[] {
  const rng = createRng(seed);
  const out: Robot[] = [];
  for (const b of L.buildings) {
    const chance = SIGNS[b.district] ?? 0;
    if (chance === 0 || b.tags.landmark || b.h < 14 || !rng.chance(chance)) continue;
    const faces = buildingFaces(b).filter(
      (f) => f.street && f.tier === 0 && f.width >= 8 && f.y1 - f.y0 >= 11,
    );
    if (faces.length === 0) continue;
    const f = rng.pick(faces);
    const u = rng.pick([-1, 1]) * (f.width / 2 - rng.range(1.6, 2.6)); // 간판이 드문 모서리 쪽
    const y0 = f.y0 + rng.range(5, 6.5);
    const x = f.center.x + f.tangent.x * u;
    const z = f.center.z + f.tangent.z * u;
    const y1 = Math.min(f.y1 - 2, y0 + rng.range(5, 14));
    const solid = (y: number, out: number): boolean =>
      buildingContaining(L, x + f.normal.x * out, y, z + f.normal.z * out) !== null;
    if ([y0 - 1, (y0 + y1) / 2, y1 + 1].some((y) => !solid(y, -0.6) || solid(y, 1))) continue; // 벽이 끊기거나 앞이 막힌 면
    out.push({
      ...REST,
      kind: AirKind.fixer,
      mode: RobotMode.climb,
      a: [x, y0, z],
      b: [x, y1, z],
      speed: 0.35,
      yaw: Math.atan2(f.normal.x, f.normal.z),
      seed: rng.next(),
      shell: SHELL[AirKind.fixer],
      accent: robotAccent(b.district, rng.next()),
    });
  }
  return out;
}

const REST = { phase: 0, side: 1, shift: 0, yaw: 0, road: -1, s: 0 } as const;

// 거리 위를 한 줄로 나는 것: 배송 떼와 광고 드론. 고가와 구름다리에 막히면 띄우지 않는다
function flights(L: Layout, seed: number): Robot[] {
  const rng = createRng(seed);
  const out: Robot[] = [];
  for (const r of L.roads) {
    if (r.kind === 'stair') continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < 90) continue;
    const d = districtAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2);
    const [dx, dz] = [(r.b.x - r.a.x) / len, (r.b.z - r.a.z) / len];
    const fly = (
      kind: AirKind,
      y0: number,
      l: number,
      half: number,
      speed: number,
      n: number,
    ): void => {
      let ground = 0;
      const at = (s: number, y: number, k: number): [number, number, number] => [
        r.a.x + dx * s - dz * k,
        y,
        r.a.z + dz * s + dx * k,
      ];
      for (let s = 0; s <= len; s += 6) {
        const [x, , z] = at(s, 0, l);
        ground = Math.max(ground, terrainHeight(x, z));
      }
      const y = ground + y0;
      for (let s = 0; s <= len; s += 4)
        for (const o of [-half, 0, half])
          for (const h of [-2, 2])
            if (buildingContaining(L, ...at(s, y + h, l + o)) !== null) return;
      const [p, q] = l > 0 ? [at(0, y, l), at(len, y, l)] : [at(len, y, l), at(0, y, l)];
      const p0 = rng.next();
      for (let i = 0; i < n; i++)
        out.push({
          ...REST,
          kind,
          mode: RobotMode.sweep,
          a: p,
          b: q,
          speed,
          phase: (p0 + i / n) % 1,
          seed: rng.next(),
          shell: SHELL[kind],
          accent: robotAccent(d, rng.next()),
        });
    };
    if (rng.chance(FLOCKS[d] ?? 0))
      fly(
        AirKind.flock,
        rng.range(15, 21),
        r.width * (rng.chance(0.5) ? 0.2 : -0.2),
        2,
        5.5,
        Math.max(1, Math.round(len / 160)),
      );
    if (ADS.has(d) && len >= 120 && rng.chance(0.45))
      fly(AirKind.adDrone, rng.range(27, 34), rng.chance(0.5) ? 0.5 : -0.5, 4.2, 1.8, 1);
  }
  return out;
}

export function planAirLife(L: Layout, seed = 0xa1f7): Robot[] {
  return [...fixers(L, seed), ...flights(L, seed ^ 0x51)];
}
