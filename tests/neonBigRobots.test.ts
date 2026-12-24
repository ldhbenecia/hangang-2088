import { describe, expect, it } from 'vitest';
import { PerspectiveCamera, Vector3 } from 'three';
import { LAYOUT, buildingContaining, raycastBuildings } from '../src/city/layout';
import { CAMERA_FOV } from '../src/core/cameraPoses';
import { crossingHalf } from '../src/buildings/roads';
import { serviceLane } from '../src/neon/lanes';
import { robotTemplates } from '../src/neon/robotBodies';
import {
  BIG_PICK,
  DRONE_GROW,
  SKY_PICK,
  SLOTS,
  STREET_PICK,
  YARD_PICK,
} from '../src/neon/robotMesh';
import { BigKind, RobotKind, RobotMode, type Robot } from '../src/neon/robots';
import { loopAt } from '../src/neon/sidewalks';
import { STAND, WALK, planStreetLife } from '../src/neon/walkers';
import { camPose } from '../src/ux/presets';
import type { CameraPreset } from '../src/core/query';

const life = planStreetLife(LAYOUT);

const HEIGHT: Record<number, number> = {
  [BigKind.sweeper]: 2.4,
  [BigKind.collector]: 2.9,
  [BigKind.hauler]: 3.5,
  [BigKind.pruner]: 4.5,
  [BigKind.paver]: 4.5,
  [BigKind.sentinel]: 3.1,
  [BigKind.spider]: 4,
  [BigKind.cargoDrone]: 4,
  [RobotKind.dock]: 0,
};

function at(r: Robot, t: number): [number, number, number] {
  if (r.mode === RobotMode.track) {
    const p = loopAt(r, r.phase, r.speed, t);
    return [p.x, p.y, p.z];
  }
  if (r.mode !== RobotMode.sweep) return [...r.a];
  const len = Math.hypot(r.b[0] - r.a[0], r.b[2] - r.a[2]);
  const f = (r.phase + (r.speed * t) / len) % 1;
  return [0, 1, 2].map(
    (k) => (r.a[k] as number) + ((r.b[k] as number) - (r.a[k] as number)) * f,
  ) as [number, number, number];
}

// 화면 안에서 건물에 가리지 않고 minPx보다 크게 보이는 것(1600×900)
function seen(
  cam: CameraPreset,
  list: readonly Robot[],
  t: number,
  minPx: number,
  grow: number,
): Robot[] {
  const pose = camPose(cam);
  const c = new PerspectiveCamera(CAMERA_FOV, 16 / 9, 0.5, 6000);
  c.position.copy(pose.position);
  c.lookAt(pose.target.x, pose.target.y, pose.target.z);
  c.updateMatrixWorld();
  const f = 450 / Math.tan((CAMERA_FOV * Math.PI) / 360);
  return list.filter((r) => {
    const h = HEIGHT[r.kind] ?? 1.4;
    const p = at(r, t);
    const v = new Vector3(p[0], p[1] + h / 2, p[2]);
    const dist = v.distanceTo(c.position);
    if ((h * f * Math.min(grow, Math.max(1, dist / 200))) / dist < minPx) return false;
    const q = v.clone().project(c);
    if (q.z > 1 || Math.abs(q.x) > 1 || Math.abs(q.y) > 1) return false;
    const d = v.sub(c.position).normalize();
    const hit = raycastBuildings(LAYOUT, pose.position, { x: d.x, y: d.y, z: d.z });
    return !hit || hit.t > dist - 3;
  });
}

describe('큰 로봇', () => {
  it('여덟 종류가 모두 있고, 화면 칸 수 안에 들어간다', () => {
    const all = [...life.big, ...life.sky];
    for (const k of Object.values(BigKind)) {
      expect(all.filter((r) => r.kind === k).length, `kind ${k}`).toBeGreaterThan(5);
      expect(robotTemplates().near.has(k)).toBe(true);
    }
    expect(STREET_PICK.max + YARD_PICK.max + BIG_PICK.max + SKY_PICK.max).toBeLessThanOrEqual(
      SLOTS,
    );
  });

  it('차도 로봇은 비워 둔 바깥 차로에서 오른쪽으로만 가고 교차로에 들어가지 않는다', () => {
    const lane = life.big.filter((r) => r.mode === RobotMode.sweep);
    expect(lane.length).toBeGreaterThan(20);
    const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');
    for (const r of lane) {
      const road = LAYOUT.roads.find((q) => q.id === r.road);
      if (!road) throw new Error(`road ${r.road}`);
      const len = Math.hypot(road.b.x - road.a.x, road.b.z - road.a.z);
      const dx = (road.b.x - road.a.x) / len;
      const dz = (road.b.z - road.a.z) / len;
      const l = -(r.a[0] - road.a.x) * dz + (r.a[2] - road.a.z) * dx;
      expect(Math.abs(l)).toBeCloseTo(serviceLane(road) ?? -1, 3);
      const along = (r.b[0] - r.a[0]) * dx + (r.b[2] - r.a[2]) * dz;
      expect(Math.sign(along)).toBe(Math.sign(l));
      for (const o of roads) {
        if (o === road) continue;
        const [ox, oz] = [o.b.x - o.a.x, o.b.z - o.a.z];
        const den = dx * oz - dz * ox;
        if (Math.abs(den) < 1e-9) continue;
        const s = ((o.a.x - road.a.x) * oz - (o.a.z - road.a.z) * ox) / den;
        const u = ((o.a.x - road.a.x) * dz - (o.a.z - road.a.z) * dx) / den;
        if (s < 0 || s > len || u < 0 || u > 1) continue;
        const s0 = (r.a[0] - road.a.x) * dx + (r.a[2] - road.a.z) * dz;
        const s1 = s0 + along;
        const gap = crossingHalf(road, o) + 9.9;
        expect(Math.min(s0, s1) > s + gap || Math.max(s0, s1) < s - gap).toBe(true);
      }
    }
  });

  it('택시 승강장 자리와 그 방향 바깥 차로에는 로봇과 사람이 서지 않는다', () => {
    expect(LAYOUT.taxiStands.length).toBeGreaterThan(0);
    const still = [
      ...life.robots.filter((r) => r.mode === RobotMode.stay),
      ...life.big.filter((r) => r.mode === RobotMode.stay),
      ...life.walkers.filter((w) => w.kind === STAND),
    ];
    for (const t of LAYOUT.taxiStands) {
      const road = LAYOUT.roads[t.roadId];
      if (!road) throw new Error(`road ${t.roadId}`);
      const len = Math.hypot(road.b.x - road.a.x, road.b.z - road.a.z);
      const dx = (road.b.x - road.a.x) / len;
      const dz = (road.b.z - road.a.z) / len;
      const inside = still.filter((r) => {
        const s = (r.a[0] - road.a.x) * dx + (r.a[2] - road.a.z) * dz;
        const l = (-(r.a[0] - road.a.x) * dz + (r.a[2] - road.a.z) * dx) * t.dir;
        return (
          Math.abs(s - t.s) < t.length / 2 && l > road.width / 2 && l < road.width / 2 + t.depth
        );
      });
      expect(
        inside.map((r) => [r.kind, ...r.a]),
        `stand ${t.id}`,
      ).toEqual([]);
      const lane = life.big.filter((r) => r.mode === RobotMode.sweep && r.road === road.id);
      for (const r of lane)
        expect(Math.sign((r.b[0] - r.a[0]) * dx + (r.b[2] - r.a[2]) * dz)).toBe(-t.dir);
    }
  });

  it('외벽 로봇은 면 안에, 화물 드론은 빈 하늘에 있다', () => {
    for (const r of life.sky) {
      if (r.kind === BigKind.spider) {
        expect(r.b[1]).toBeGreaterThan(r.a[1]);
        continue;
      }
      for (let k = 0; k <= 20; k++) {
        const p = [0, 1, 2].map(
          (i) => (r.a[i] as number) + (((r.b[i] as number) - (r.a[i] as number)) * k) / 20,
        );
        expect(
          buildingContaining(LAYOUT, p[0] as number, p[1] as number, p[2] as number),
        ).toBeNull();
      }
    }
  });

  it('번화가 프리셋에는 종류가 섞인 로봇과 큰 로봇이 보이고 사람이 더 많다', () => {
    const people = life.walkers
      .filter((w) => w.kind === WALK || w.kind === STAND)
      .map((w) => ({ ...w, mode: w.kind === WALK ? RobotMode.track : RobotMode.stay }));
    // 홍대는 카메라 앞 모서리가 맨땅이라 아직 적다. 그 자리에 보도 띠가 깔리면 10, 4로 올린다
    for (const [cam, all, large] of [
      ['hongdae', 8, 2],
      ['teheran', 10, 4],
    ] as const) {
      for (const t of [30, 140]) {
        const street = seen(cam, life.robots, t, 16, 1);
        const big = seen(cam, life.big, t, 26, BIG_PICK.grow ?? 1);
        const ped = seen(cam, people as unknown as Robot[], t, 16, 1);
        expect(street.length + big.length, cam).toBeGreaterThanOrEqual(all);
        expect(big.length, cam).toBeGreaterThanOrEqual(large);
        expect(new Set([...street, ...big].map((r) => r.kind)).size, cam).toBeGreaterThanOrEqual(6);
        expect(ped.length, cam).toBeGreaterThan((street.length + big.length) * 1.5);
      }
    }
  });

  it('기본 화면에는 강 위 화물 드론과 외벽 로봇이 보인다', () => {
    for (const t of [30, 140]) {
      const sky = seen('banpo', life.sky, t, 7, SKY_PICK.grow ?? 1);
      const drones = seen('banpo', life.sky, t, 7, DRONE_GROW);
      expect(drones.filter((r) => r.kind === BigKind.cargoDrone).length).toBeGreaterThanOrEqual(4);
      expect(sky.filter((r) => r.kind === BigKind.spider).length).toBeGreaterThanOrEqual(3);
    }
  });
});
