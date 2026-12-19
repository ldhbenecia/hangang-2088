import { CatmullRomCurve3, Vector3 } from 'three';
import { roadSurfaceY, type Vec3 } from '../src/city/layout';
import type { Layout } from '../src/city/types';
import { hwPath, visiblePoints } from '../src/infra/highwayPath';
import {
  bridgePaths,
  endFade,
  groundPaths,
  highwayPath,
  laneSlots,
  resample,
  type Path,
} from '../src/neon/lanes';
import { PATH_TEX_WIDTH } from '../src/neon/traffic';
import type { SurfaceGrid, SurfaceKind } from './surfaceAudit';

const CURVE_SAMPLES = 400; // neonCore.ts와 같은 수

// neonCore.ts가 차에 주는 경로(비행·철도 제외) 그대로
export function vehiclePaths(L: Layout): Path[] {
  const out = groundPaths(L.roads, roadSurfaceY);
  out.push(...bridgePaths(L.bridges));
  for (const hw of L.highways) {
    const pts = visiblePoints(hwPath(hw));
    if (pts.length < 2) continue;
    const curve = new CatmullRomCurve3(
      pts.map((p) => new Vector3(p[0], p[1], p[2])),
      hw.closed,
      'centripetal',
    );
    const s: Vec3[] = curve.getSpacedPoints(CURVE_SAMPLES).map((v) => ({ x: v.x, y: v.y, z: v.z }));
    out.push(highwayPath(hw.id, s, hw.closed));
  }
  return out;
}

export type HeightDefect = 'buried' | 'floating';

export interface HeightSample {
  kind: HeightDefect;
  path: string;
  x: number;
  y: number;
  z: number;
  gap: number; // m, buried는 차 바닥 위로 올라온 면 높이, floating은 바닥 아래 빈 높이
  surface?: SurfaceKind;
}

export const BURY_TOL = 0.05; // m
export const FLOAT_TOL = 0.3; // m
export const CAR_ROOF = 2.0; // m, 이보다 위의 면은 차 위를 덮는 상판(고가 밑 지면 차는 정상)

// 차 바닥 한 점(x, y, z)을 그 자리의 그려진 면과 비교한다. 보행자·로봇도 같은 기준으로 쓸 수 있다
export function checkPoint(
  s: SurfaceGrid,
  x: number,
  y: number,
  z: number,
  roof = CAR_ROOF,
): { kind: HeightDefect | 'ok' | 'under'; gap: number; surface?: SurfaceKind } {
  const hs = s.heightsAt(x, z);
  let bury: { y: number; kind: SurfaceKind } | null = null;
  let below = -Infinity;
  let over = false;
  for (const h of hs) {
    if (h.y > y + BURY_TOL && h.y < y + roof) {
      if (!bury || h.y > bury.y) bury = h;
    } else if (h.y >= y + roof) over = true;
    else below = Math.max(below, h.y);
  }
  if (bury) return { kind: 'buried', gap: bury.y - y, surface: bury.kind };
  if (y - below > FLOAT_TOL) return { kind: 'floating', gap: y - below };
  return { kind: over ? 'under' : 'ok', gap: 0 };
}

const at = (pts: readonly Vec3[], u: number): Vec3 => {
  const n = pts.length;
  const f = Math.min(Math.max(u, 0), 1) * (n - 1);
  const i = Math.min(Math.floor(f), n - 2);
  const a = pts[i] as Vec3;
  const b = pts[i + 1] as Vec3;
  const t = f - i;
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t };
};

export interface AuditOptions {
  step?: number; // m
  halfLen?: number; // m, 차 앞뒤 끝
  halfWid?: number; // m, 차 옆
}

// 차로마다 step 간격으로 차 바닥 다섯 점(가운데와 네 모서리)을 셰이더와 같은 식으로 놓고 검사한다
export function auditVehicleHeights(
  L: Layout,
  paths: readonly Path[],
  s: SurfaceGrid,
  o: AuditOptions = {},
): { samples: number; under: number; defects: HeightSample[] } {
  const step = o.step ?? 2;
  const hl = o.halfLen ?? 2.2;
  const hwd = o.halfWid ?? 0.95;
  const hw = new Map(L.highways.map((h) => [h.id, h]));
  const defects: HeightSample[] = [];
  let samples = 0;
  let under = 0;
  for (const p of paths) {
    const pts =
      p.points.length > PATH_TEX_WIDTH ? resample(p.points, PATH_TEX_WIDTH).points : p.points;
    const du = 1 / Math.max(pts.length - 1, 1);
    const n = Math.max(2, Math.ceil(p.length / step));
    for (const slot of laneSlots(p, hw)) {
      for (let k = 0; k <= n; k++) {
        const u = k / n;
        if (endFade(u, p) < 0.5) continue; // 끝에서는 차가 한 점으로 줄어든다
        const uu = slot.dir > 0 ? u : 1 - u;
        const a = at(pts, p.closed ? (uu - du + 1) % 1 : Math.max(0, uu - du));
        const b = at(pts, p.closed ? (uu + du) % 1 : Math.min(1, uu + du));
        let fx = (b.x - a.x) * slot.dir;
        let fy = (b.y - a.y) * slot.dir;
        let fz = (b.z - a.z) * slot.dir;
        const fl = Math.hypot(fx, fy, fz) || 1;
        fx /= fl;
        fy /= fl;
        fz /= fl;
        const rl = Math.hypot(fx, fz) || 1;
        const rx = -fz / rl;
        const rz = fx / rl;
        const c = at(pts, uu);
        const cx = c.x + rx * slot.lane;
        const cz = c.z + rz * slot.lane;
        let worst: HeightSample | null = null;
        let isUnder = false;
        for (const [lx, lz] of [
          [0, 0],
          [hl, hwd],
          [hl, -hwd],
          [-hl, hwd],
          [-hl, -hwd],
        ] as const) {
          const x = cx + fx * lx + rx * lz;
          const y = c.y + fy * lx;
          const z = cz + fz * lx + rz * lz;
          const r = checkPoint(s, x, y, z);
          if (r.kind === 'under') isUnder = true;
          if (r.kind !== 'buried' && r.kind !== 'floating') continue;
          // 묻힘을 뜸보다 먼저 센다: 묻히면 화면에서 차가 사라진다
          const rank = (d: HeightSample | null): number =>
            !d ? -1 : (d.kind === 'buried' ? 100 : 0) + d.gap;
          const cand: HeightSample = {
            kind: r.kind,
            path: p.id,
            x,
            y,
            z,
            gap: r.gap,
            ...(r.surface ? { surface: r.surface } : {}),
          };
          if (rank(cand) > rank(worst)) worst = cand;
        }
        samples++;
        if (isUnder) under++;
        if (worst) defects.push(worst);
      }
    }
  }
  return { samples, under, defects };
}
