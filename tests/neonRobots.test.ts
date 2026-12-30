import { describe, expect, it } from 'vitest';
import { LAYOUT, buildingContaining, districtAt, terrainHeight } from '../src/city/layout';
import { SIZE, planStreetProps } from '../src/buildings/streetProps';
import { BODY_KINDS, robotBody, robotTemplates } from '../src/neon/robotBodies';
import { Joint, TPL_ROW } from '../src/neon/robotBuilder';
import {
  BIG_PICK,
  FAR_BIG,
  FAR_PICK,
  FAR_STREET,
  SKY_PICK,
  SLOTS,
  STREET_PICK,
  YARD_PICK,
  type RobotPick,
} from '../src/neon/robotMesh';
import {
  AirKind,
  BigKind,
  ROBOT_KINDS,
  RideKind,
  RobotKind,
  RobotMode,
  ShopKind,
  YardKind,
} from '../src/neon/robots';
import { loopAt, type Loop } from '../src/neon/sidewalks';
import { packRobots, unpackRobots } from '../src/neon/streetLifeData';
import { planPortLife } from '../src/neon/vertiport';
import { STAND, WALK, planStreetLife } from '../src/neon/walkers';

const { walkers, robots } = planStreetLife(LAYOUT);
const roads = LAYOUT.roads.filter((r) => r.kind !== 'stair');

type Agent = Loop & { speed: number; phase: number; r: number; tag: string };
const agents: Agent[] = [
  ...walkers
    .filter((w) => w.kind === WALK)
    .map((w) => ({ ...w, r: 0.22, tag: w.stairs ? 'stairs' : 'ped' })),
  ...robots
    .filter((r) => r.mode === RobotMode.track)
    .map((r) => ({ ...r, r: r.kind === RobotKind.biped ? 0.22 : 0.28, tag: `robot${r.kind}` })),
];
const stays = [
  ...robots.filter((r) => r.mode === RobotMode.stay),
  ...walkers.filter((w) => w.kind === STAND && w.sit === 0),
];

function roadGap(x: number, z: number): number {
  let best = Infinity;
  for (const r of roads) {
    if (Math.min(Math.abs(x - r.a.x), Math.abs(x - r.b.x)) > 400) continue;
    const dx = r.b.x - r.a.x;
    const dz = r.b.z - r.a.z;
    const t = Math.max(
      0,
      Math.min(1, ((x - r.a.x) * dx + (z - r.a.z) * dz) / (dx * dx + dz * dz || 1)),
    );
    best = Math.min(best, Math.hypot(x - r.a.x - dx * t, z - r.a.z - dz * t) - r.width / 2);
  }
  return best;
}

describe('인도 로봇', () => {
  it('같은 layout은 같은 로봇을 내고 열세 종류가 모두 있다', () => {
    const again = planStreetLife({ ...LAYOUT });
    expect(again.robots).toEqual(robots);
    const kinds = new Set<number>(robots.map((r) => r.kind));
    expect(Object.values(RobotKind).filter((k) => kinds.has(k)).length).toBe(ROBOT_KINDS);
    expect(robots.some((r) => r.mode === RobotMode.cross)).toBe(true);
    expect(robots.length).toBeGreaterThan(6000);
  });

  it('워커에서 넘겨받은 로봇은 배치한 로봇과 같다', () => {
    const some = robots.filter((_, i) => i % 50 === 0);
    expect(unpackRobots(packRobots(some))).toEqual(some.map((r) => ({ ...r, size: r.size ?? 1 })));
  });

  it('번화가 트랙에는 열에 셋 이상이 로봇이고 그 셋에 하나가 이족이며, 궁궐에는 안내 로봇만 있다', () => {
    const hot = new Set(['nightlife', 'megacore', 'corridor']);
    const busy = agents.filter((a) => hot.has(districtAt(a.a[0], a.a[2])));
    const biped = busy.filter((a) =>
      [RobotKind.biped, RobotKind.ballbot].some((k) => a.tag === `robot${k}`),
    ).length;
    const bots = busy.filter((a) => a.tag !== 'ped').length;
    expect(bots / busy.length).toBeGreaterThan(0.3);
    expect(bots / busy.length).toBeLessThan(0.55);
    expect(biped / bots).toBeGreaterThan(0.25);
    expect(biped / bots).toBeLessThan(0.4);
    const palace = robots.filter((r) => districtAt(r.a[0], r.a[2]) === 'palace');
    for (const r of palace)
      expect([RobotKind.guide, RobotKind.dock, RobotKind.delivery]).toContain(r.kind);
  });

  it('몸은 종류마다 다듬은 것과 먼 것이 있고, 먼 몸은 가볍다', () => {
    const T = robotTemplates();
    expect(new Set(BODY_KINDS)).toEqual(
      new Set([
        ...Object.values(RobotKind),
        ...Object.values(YardKind),
        ...Object.values(BigKind),
        ...Object.values(ShopKind),
        ...Object.values(RideKind),
        ...Object.values(AirKind),
      ]),
    );
    expect(T.rows).toBeLessThanOrEqual(2048); // 기기가 보장하는 텍스처 한 변
    expect(T.data.length).toBe(T.rows * TPL_ROW * 12);
    const slots = (...picks: RobotPick[]): number =>
      picks.reduce((n, p) => n + p.max + (p.dots ?? 0), 0);
    expect(slots(STREET_PICK, YARD_PICK, BIG_PICK, SKY_PICK)).toBeLessThanOrEqual(SLOTS);
    expect(slots(FAR_STREET, FAR_PICK, FAR_BIG, SKY_PICK)).toBeLessThanOrEqual(SLOTS);
    for (const [k, [, count]] of T.dot) expect(count / 3, `dot ${k}`).toBeLessThanOrEqual(26);
    for (const k of BODY_KINDS) {
      const near = (T.near.get(k)?.[1] ?? 0) / 3;
      const far = (T.far.get(k)?.[1] ?? 0) / 3;
      expect(near, `near ${k}`).toBeGreaterThan(0);
      expect(near, `near ${k}`).toBeLessThanOrEqual(k >= BigKind.sweeper ? 900 : 620);
      expect(far, `far ${k}`).toBeGreaterThan(0);
      expect(far, `far ${k}`).toBeLessThanOrEqual(k >= BigKind.sweeper ? 230 : 190);
    }
  });

  it('몸의 좌표와 법선은 유한하고, 땅 로봇의 발과 바퀴는 바닥에 닿는다', () => {
    const FLOAT: readonly number[] = [
      RobotKind.hover,
      RobotKind.dock,
      YardKind.skimmer,
      YardKind.inspector,
      YardKind.mower,
      BigKind.spider,
      BigKind.cargoDrone,
      ...Object.values(AirKind),
    ];
    for (const k of BODY_KINDS) {
      const B = robotBody(k, true);
      expect([...B.pos, ...B.nrm, ...B.pivot, ...B.len].every(Number.isFinite), `${k}`).toBe(true);
      if (FLOAT.includes(k)) continue;
      let low = Infinity;
      for (let i = 0; i < B.part.length; i++) {
        const code = B.pivot[i * 4 + 3] as number;
        if (code >= Joint.reach) continue; // 일하는 팔은 셰이더가 자세를 잡는다
        const sag = code >= 0 && code < Joint.swing ? Math.abs(B.len[i] as number) * 0.04 : 0; // 두 마디를 곧게 편 자세는 골반 높이보다 4% 길다
        low = Math.min(low, (B.pos[i * 3 + 1] as number) + sag);
      }
      expect(Math.abs(low), `kind ${k}`).toBeLessThan(0.07);
    }
  });

  it('인도 로봇은 두 차선 사이(0.65 m)에 맞는 폭이고, 사람보다 큰 종류가 있다', () => {
    const size = (k: number): { w: number; h: number } => {
      const B = robotBody(k, true);
      let w = 0;
      let h = 0;
      for (let i = 0; i < B.pos.length; i += 3) {
        w = Math.max(w, Math.abs(B.pos[i] as number) * 2);
        h = Math.max(h, B.pos[i + 1] as number);
      }
      return { w, h };
    };
    for (const k of Object.values(RobotKind)) {
      if (k === RobotKind.hover || k === RobotKind.dock || k === RobotKind.guide) continue; // 드론은 머리 위, 나머지는 서 있기만 한다
      expect(size(k).w, `kind ${k}`).toBeLessThanOrEqual(0.76);
    }
    for (const k of [RobotKind.patrol, RobotKind.guide, RobotKind.biped]) {
      expect(size(k).h).toBeGreaterThanOrEqual(2);
      expect(size(k).h).toBeLessThanOrEqual(2.4);
    }
  });

  it('트랙 위 사람과 로봇, 서 있는 사람은 차로, 건물, 거리 소품을 뚫지 않는다', () => {
    const props = planStreetProps(LAYOUT);
    const poles = LAYOUT.slots.filter((s) => s.kind !== 'busStop' && s.kind !== 'pojangmacha');
    const ramp = planPortLife(LAYOUT).walk; // 수상 승강장으로 내려가는 경사 다리
    const [rx, rz] = [ramp.b[0] - ramp.a[0], ramp.b[2] - ramp.a[2]];
    const bad: string[] = [];
    for (const a of agents.filter((_, i) => i % 17 === 0)) {
      for (const t of [0, 7.3, 19.1, 33.7, 52.9]) {
        const p = loopAt(a, a.phase, a.speed, t);
        const at = `${a.tag}@${p.x.toFixed(1)},${p.z.toFixed(1)}`;
        if (roadGap(p.x, p.z) < a.r) bad.push(`road ${at}`);
        if (buildingContaining(LAYOUT, p.x, p.y + 0.5, p.z) !== null) bad.push(`building ${at}`);
        for (const s of poles) {
          if (Math.abs(s.x - p.x) < 1 && Math.hypot(s.x - p.x, s.z - p.z) < 0.15 + a.r)
            bad.push(`${s.kind} ${at}`);
        }
        for (const q of props) {
          if (a.tag === 'stairs' && q.kind === 'subway') continue; // 입구 안 계단을 오르내린다
          const half = Math.max(...SIZE[q.kind]) / 2;
          if (Math.abs(q.x - p.x) < 4 && Math.hypot(q.x - p.x, q.z - p.z) < half * 0.7)
            bad.push(`${q.kind} ${at}`);
        }
        const park = Math.abs(p.y - LAYOUT.river.parkY) < 0.01; // 둔치 산책로 배달 로봇
        const s = ((p.x - ramp.a[0]) * rx + (p.z - ramp.a[2]) * rz) / (rx * rx + rz * rz);
        const onRamp = a.a.every((v, i) => v === ramp.a[i]) && a.b.every((v, i) => v === ramp.b[i]);
        const floor = onRamp
          ? ramp.a[1] + (ramp.b[1] - ramp.a[1]) * Math.min(Math.max(s, 0), 1)
          : terrainHeight(p.x, p.z) + 0.15;
        if (!park && Math.abs(p.y - floor) > 0.25) bad.push(`height ${at}`);
      }
    }
    for (const w of walkers.filter((q) => q.kind === STAND)) {
      const at = `stand@${w.a[0].toFixed(1)},${w.a[2].toFixed(1)}`;
      if (roadGap(w.a[0], w.a[2]) < 0.2) bad.push(`road ${at}`);
      if (buildingContaining(LAYOUT, w.a[0], w.a[1] + 0.5, w.a[2]) !== null)
        bad.push(`building ${at}`);
    }
    expect(bad).toEqual([]);
  });

  it('트랙 위에서 서로, 그리고 서 있는 로봇과 몸이 겹치지 않는다', () => {
    const cell = 8;
    let pairs = 0;
    const bad: string[] = [];
    for (const t of [0, 11.3, 27.7, 41.9]) {
      const grid = new Map<string, { x: number; z: number; r: number; id: number }[]>();
      const put = (x: number, z: number, r: number, id: number): void => {
        const k = `${Math.floor(x / cell)},${Math.floor(z / cell)}`;
        const list = grid.get(k);
        if (list) list.push({ x, z, r, id });
        else grid.set(k, [{ x, z, r, id }]);
      };
      agents.forEach((a, id) => {
        const p = loopAt(a, a.phase, a.speed, t);
        put(p.x, p.z, a.r, id);
      });
      stays.forEach((s, i) => put(s.a[0], s.a[2], 0.3, -1 - i));
      for (const [k, list] of grid) {
        const [cx, cz] = k.split(',').map(Number) as [number, number];
        const near = [];
        for (let i = -1; i <= 1; i++)
          for (let j = -1; j <= 1; j++) near.push(...(grid.get(`${cx + i},${cz + j}`) ?? []));
        for (const p of list) {
          for (const q of near) {
            if (q.id <= p.id || (p.id < 0 && q.id < 0)) continue;
            pairs++;
            const d = Math.hypot(p.x - q.x, p.z - q.z);
            if (d < (p.r + q.r) * 0.95)
              bad.push(`${p.x.toFixed(1)},${p.z.toFixed(1)} d=${d.toFixed(2)}`);
          }
        }
      }
    }
    expect(pairs).toBeGreaterThan(1000);
    expect(bad).toEqual([]);
  });
});
