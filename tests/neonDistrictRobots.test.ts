import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, districtAt } from '../src/city/layout';
import { waterSignedDistance } from '../src/city/river';
import { roadGapIndex } from '../src/neon/roadIndex';
import { PerspectiveCamera, Vector3 } from 'three';
import { lookPoint } from '../src/neon/robotMesh';
import {
  YARD_FAR_MAX,
  YARD_FAR_Y,
  YARD_MAX,
  yardFarGeometry,
  yardGeometry,
} from '../src/neon/robotsDistrict';
import { districtViewById } from '../src/ux/presets';
import { RobotKind, RobotMode, YardKind } from '../src/neon/robots';
import { loopAt } from '../src/neon/sidewalks';
import { planStreetLife } from '../src/neon/walkers';

const { robots, yard } = planStreetLife(LAYOUT);
const gap = roadGapIndex(LAYOUT, 12);
const R: Record<number, number> = {
  [YardKind.arm]: 1.6,
  [YardKind.agv]: 0.8,
  [YardKind.cargo]: 0.85,
  [YardKind.mower]: 0.5,
  [YardKind.loader]: 1.0,
  [YardKind.tank]: 0.8,
};

function positions(r: (typeof yard)[number]): [number, number, number][] {
  if (r.mode === RobotMode.stay) return [[r.a[0], r.a[1], r.a[2]]];
  if (r.mode === RobotMode.cross)
    return [0, 0.5, 1].map((t) => [
      r.a[0] + (r.b[0] - r.a[0]) * t,
      r.a[1] + (r.b[1] - r.a[1]) * t,
      r.a[2] + (r.b[2] - r.a[2]) * t,
    ]);
  return [0, 9.1, 23.7, 41.3, 66.9].map((t) => {
    const p = loopAt(r, r.phase, r.speed, t);
    return [p.x, p.y, p.z];
  });
}

describe('구역 로봇', () => {
  it('같은 layout은 같은 배치를 내고 여덟 종류가 모두 있다', () => {
    expect(planStreetLife({ ...LAYOUT }).yard).toEqual(yard);
    const kinds = new Set(yard.map((r) => r.kind));
    for (const k of Object.values(YardKind)) expect(kinds.has(k)).toBe(true);
    expect(yard.filter((r) => r.kind === YardKind.arm).length).toBeGreaterThan(40);
    expect(yard.filter((r) => r.kind === YardKind.mower).length).toBeGreaterThan(15);
  });

  it('공장 팔은 영등포, 운반차는 구로, 하역 로봇은 노량진 시장 둘레에 있다', () => {
    for (const r of yard.filter((q) => q.kind === YardKind.arm || q.kind === YardKind.cargo))
      expect(districtAt(r.a[0], r.a[2])).toBe('industrial');
    for (const r of yard.filter((q) => q.kind === YardKind.agv))
      expect(districtAt(r.a[0], r.a[2])).toBe('datacenter');
    const m = LAYOUT.landmarks.find((q) => q.id === 'noryangjin-market');
    if (!m) throw new Error('노량진수산시장 없음');
    for (const r of yard.filter((q) => q.kind === YardKind.loader || q.kind === YardKind.tank))
      expect(Math.hypot(r.a[0] - m.x, r.a[2] - m.z)).toBeLessThan(Math.hypot(m.w, m.d) / 2 + 8);
  });

  it('땅 위 로봇은 건물과 차로, 인도를 뚫지 않고 서로 겹치지 않는다', () => {
    const bad: string[] = [];
    const placed: { x: number; z: number; r: number; id: number }[] = [];
    yard.forEach((r, id) => {
      const rad = R[r.kind];
      if (rad === undefined) return;
      for (const [x, y, z] of positions(r)) {
        const at = `${r.kind}@${x.toFixed(1)},${z.toFixed(1)}`;
        if (buildingContaining(LAYOUT, x, y + 0.5, z) !== null) bad.push(`building ${at}`);
        if (r.kind !== YardKind.mower && gap(x, z) < rad + 1) bad.push(`road ${at}`);
      }
      if (r.mode === RobotMode.stay) placed.push({ x: r.a[0], z: r.a[2], r: rad, id });
    });
    for (const p of placed)
      for (const q of placed)
        if (q.id > p.id && Math.hypot(p.x - q.x, p.z - q.z) < p.r + q.r)
          bad.push(`overlap ${p.id}`);
    expect(bad).toEqual([]);
  });

  it('점검 드론은 옥상 위 빈 공중에, 청소 드론은 강 위에 뜬다', () => {
    for (const r of yard.filter((q) => q.kind === YardKind.inspector)) {
      for (const dy of [-0.8, 0, 0.8])
        expect(buildingContaining(LAYOUT, r.a[0], r.a[1] + dy, r.a[2])).toBeNull();
    }
    for (const r of yard.filter((q) => q.kind === YardKind.skimmer))
      expect(waterSignedDistance(r.a[0], r.a[2])).toBeLessThan(-10);
  });

  it('업무 지구 타워 로비 앞에 안내 로봇이 서 있다', () => {
    const lobby = robots.filter(
      (r) =>
        r.mode === RobotMode.stay &&
        r.kind === RobotKind.guide &&
        ['core', 'megacore', 'corridor', 'midtown'].includes(districtAt(r.a[0], r.a[2])),
    );
    expect(lobby.length).toBeGreaterThan(30);
  });

  it('지오메트리는 480삼각형 안쪽이고 한 장면 구역 로봇 삼각형은 4.5만 안쪽이다', () => {
    const tris = yardGeometry().getAttribute('position').count / 3;
    expect(tris).toBeLessThanOrEqual(480);
    expect(tris * YARD_MAX).toBeLessThanOrEqual(45000);
  });

  it('먼 거리용 몸은 여덟 종류를 모두 갖고, 가까운 세트보다 삼각형이 많지 않다', () => {
    const far = yardFarGeometry();
    const kinds = new Set(far.getAttribute('aKind').array);
    for (const k of Object.values(YardKind)) expect(kinds.has(k)).toBe(true);
    const tris = far.getAttribute('position').count / 3;
    expect(tris * YARD_FAR_MAX).toBeLessThanOrEqual(45000);
  });

  it('영등포와 구로 구역 화면은 가운데 지면 둘레에 구역 로봇이 있다', () => {
    for (const id of ['yeongdeungpo', 'guro']) {
      const v = districtViewById(id);
      if (!v) throw new Error(id);
      expect(v.position.y).toBeGreaterThan(YARD_FAR_Y);
      const cam = new PerspectiveCamera();
      cam.position.copy(v.position);
      cam.lookAt(v.target.x, v.target.y, v.target.z);
      cam.updateMatrixWorld();
      const p = lookPoint(cam, new Vector3());
      const n = yard.filter((r) => Math.hypot(r.a[0] - p.x, r.a[2] - p.z) < 600).length;
      expect(n).toBeGreaterThan(80);
    }
  });
});
