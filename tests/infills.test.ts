import { describe, expect, it } from 'vitest';
import {
  LAYOUT,
  buildingContaining,
  districtAt,
  onBridge,
  terrainHeight,
  waterSignedDistance,
} from '../src/city/layout';
import { highwaySamples } from '../src/city/highways';
import { pointInPolygon, pointSegmentDistance, toLocal } from '../src/city/math';
import { CAMERA_FOV, cameraPreset, type CameraPreset } from '../src/core/cameraPoses';
import { lakeParks } from '../src/terrain/lake';
import { SIDEWALK_H } from '../src/buildings/roads';
import { buildRoads, buildSidewalks } from '../src/buildings/roadGeo';
import { subtract } from '../src/buildings/infills';
import { polyBounds } from '../src/buildings/verges';
import { GridHash } from '../src/city/spatial';
import type { Vec2 } from '../src/city/types';
import { SurfaceGrid } from './surfaceAudit';

const area = (p: readonly Vec2[]): number =>
  p.reduce((n, a, i) => {
    const b = p[(i + 1) % p.length]!;
    return n + (a.x * b.z - b.x * a.z) / 2;
  }, 0);

const F = LAYOUT.infills;
const at = (x: number, z: number) =>
  F.find((f) => f.pieces.some((p) => pointInPolygon({ x, z }, p)));

describe('블록 안쪽 맨땅을 채운 바닥', () => {
  it('볼록 뺄셈은 넓이를 지키고 겹치지 않는다', () => {
    const sq = (x: number, z: number, r: number): Vec2[] => [
      { x: x - r, z: z - r },
      { x: x + r, z: z - r },
      { x: x + r, z: z + r },
      { x: x - r, z: z + r },
    ];
    const rest = subtract(sq(0, 0, 5), sq(4, 0, 2));
    expect(rest.reduce((n, p) => n + area(p), 0)).toBeCloseTo(100 - 12, 6);
    expect(rest.some((p) => pointInPolygon({ x: 4, z: 0 }, p))).toBe(false);
    const a = sq(0, 0, 5);
    expect(subtract(a, sq(20, 0, 2))).toEqual([a]);
  });

  it('홍대 교차로 삼각형 블록은 사람이 서는 광장이고, 테헤란로 안쪽 공터도 바닥이 있다', () => {
    expect(at(-1225, -640)).toMatchObject({ kind: 'plaza', stand: true });
    expect(at(700, 605)?.area).toBeGreaterThan(1000);
  });

  it('조각은 시계 방향 볼록이고 가운데 점, 높이, 변이 약속대로다', () => {
    F.forEach((f, i) => {
      expect(f.id).toBe(i);
      expect(f.y).toBe(SIDEWALK_H);
      expect(f.pieces.some((p) => pointInPolygon(f, p))).toBe(true);
      for (const p of f.pieces) {
        expect(area(p)).toBeGreaterThan(0);
        p.forEach((a, k) => {
          const b = p[(k + 1) % p.length]!;
          const c = p[(k + 2) % p.length]!;
          const turn = (b.x - a.x) * (c.z - b.z) - (b.z - a.z) * (c.x - b.x);
          expect(turn).toBeGreaterThan(-1e-2);
        });
      }
      if (f.stand) expect(f.fronts.length).toBeGreaterThan(0);
      expect(f.bays.length > 0).toBe(f.kind === 'parking');
      for (const b of f.bays) expect(f.pieces.some((p) => pointInPolygon(b, p))).toBe(true);
    });
  });

  it('보도 띠와 겹치지 않는다(뾰족한 띠는 길이 0인 변이 있다)', () => {
    const grid = new GridHash();
    const pieces = F.flatMap((f) => f.pieces);
    pieces.forEach((p, i) => grid.insert(i, polyBounds(p)));
    const hits = LAYOUT.verges.filter(({ poly }) => {
      const c = { x: 0, z: 0 };
      for (const q of poly) {
        c.x += q.x / poly.length;
        c.z += q.z / poly.length;
      }
      return grid
        .query({ minX: c.x, minZ: c.z, maxX: c.x, maxZ: c.z })
        .some((i) => pointInPolygon(c, pieces[i]!));
    });
    expect(hits).toEqual([]);
  });

  it('보도 띠도 infills와 같은 방향의 볼록 사각형으로 낸다', () => {
    expect(LAYOUT.verges.length).toBeGreaterThan(2000);
    for (const v of LAYOUT.verges) {
      expect(v.poly).toHaveLength(4);
      expect(v.y).toBe(SIDEWALK_H);
      expect(area(v.poly)).toBeGreaterThan(0);
    }
    const corner = LAYOUT.verges.some((v) => pointInPolygon({ x: -1203, z: -649 }, v.poly));
    expect(corner).toBe(true);
  });

  it('차도와 건물을 덮지 않는다', () => {
    const roads = new SurfaceGrid();
    roads.addGeometry(buildRoads(LAYOUT), 'road');
    let bad = 0;
    for (const f of F)
      for (const p of f.pieces) {
        const c = {
          x: p.reduce((n, q) => n + q.x, 0) / p.length,
          z: p.reduce((n, q) => n + q.z, 0) / p.length,
        };
        for (const q of [
          c,
          ...p.map((v) => ({ x: v.x + (c.x - v.x) * 0.2, z: v.z + (c.z - v.z) * 0.2 })),
        ]) {
          if (roads.heightsAt(q.x, q.z).length) bad++;
          if (buildingContaining(LAYOUT, q.x, 1, q.z) !== null) bad++;
        }
      }
    expect(bad).toBe(0);
  });
});

describe('프리셋 화면의 맨땅', () => {
  const ground = new SurfaceGrid();
  ground.addGeometry(buildSidewalks(LAYOUT), 'sidewalk');
  ground.addGeometry(buildRoads(LAYOUT), 'road');
  const other = new Set(['riverside', 'palace', 'park', 'hillside', 'apartment']); // 저마다 다른 코드가 바닥을 깐다
  const parks = lakeParks(LAYOUT.lakes, LAYOUT.roads, LAYOUT.blocks);
  const corridors = LAYOUT.highways.map((h) => ({ h: h.corridorHalf, s: highwaySamples(h, 8) }));

  const bare = (x: number, z: number): boolean =>
    ground.heightsAt(x, z).length === 0 &&
    !other.has(districtAt(x, z)) &&
    terrainHeight(x, z) <= 0 &&
    waterSignedDistance(x, z) > 12 &&
    buildingContaining(LAYOUT, x, 1, z) === null &&
    !onBridge(LAYOUT.bridges, { x, z }, 4) &&
    !parks.some((p) => x > p.x0 && x < p.x1 && z > p.z0 && z < p.z1) &&
    !LAYOUT.landmarks.some((m) => {
      const l = toLocal(x - m.x, z - m.z, m.rotY);
      return Math.abs(l.x) <= m.w / 2 && Math.abs(l.z) <= m.d / 2;
    }) &&
    !corridors.some(({ h, s }) =>
      s.some((p, i) => i > 0 && pointSegmentDistance({ x, z }, s[i - 1]!, p) < h + 1),
    );

  it.each(['hongdae', 'teheran', 'street', 'yeouido', 'jamsil', 'seongsu'] as CameraPreset[])(
    '%s 화면 450 m 안에 60 ㎡가 넘는 맨땅 조각이 없다',
    (name) => {
      const { position: p, target: t } = cameraPreset(name);
      const half = Math.atan(Math.tan((CAMERA_FOV * Math.PI) / 360) * (16 / 9));
      const dir = Math.atan2(t[2] - p[2], t[0] - p[0]);
      const C = 3;
      const cells = new Set<string>();
      for (let i = -150; i <= 150; i++)
        for (let j = -150; j <= 150; j++) {
          const [x, z] = [p[0] + i * C, p[2] + j * C];
          const a = Math.atan2(j, i) - dir;
          if (Math.hypot(i, j) > 150 || Math.cos(a) < Math.cos(half)) continue;
          if (bare(x, z)) cells.add(`${i},${j}`);
        }
      const patches: string[] = [];
      for (const start of cells) {
        cells.delete(start);
        const stack = [start];
        let n = 0;
        while (stack.length) {
          const [i, j] = stack.pop()!.split(',').map(Number) as [number, number];
          n++;
          for (const k of [`${i + 1},${j}`, `${i - 1},${j}`, `${i},${j + 1}`, `${i},${j - 1}`])
            if (cells.delete(k)) stack.push(k);
        }
        const [i, j] = start.split(',').map(Number) as [number, number];
        if (n * C * C > 60)
          patches.push(
            `${n * C * C} m2 at ${Math.round(p[0] + i * C)},${Math.round(p[2] + j * C)}`,
          );
      }
      expect(patches).toEqual([]);
    },
  );
});
