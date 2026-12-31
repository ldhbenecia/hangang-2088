import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTile } from '../scripts/world/bundle';
import { At, FLOATS, mergeLives, packPeople } from '../src/neon/streetLifeData';
import { RouteEnd, loopAt, loopLength, type Loop } from '../src/neon/sidewalks';
import { RobotMode } from '../src/neon/robots';
import { STAND, WAIT, WALK } from '../src/neon/walkerMotion';
import {
  BuildingFlag,
  BuildingKind,
  RoadFlag,
  RoadKind,
  TILE_SIZE,
  groundAt,
  type WorldTile,
} from '../src/world/format';
import { isWalkway, walkWidth } from '../src/world/ground/build';
import { feetOf } from '../src/world/future/feet';
import { parsePlan } from '../src/world/future/plan';
import { planTile, type TileLife } from '../src/world/life/plan';
import { chords, roadLine, segmentDistance } from '../src/world/life/streets';
import { pointInRings } from '../src/world/polygon';
import { ringsOf } from '../src/world/store';

const load = (key: string): Promise<WorldTile> => {
  const [tx = 0, tz = 0] = key.split('_').map(Number);
  return readTile('public/world/v0', tx, tz);
};

const plan = parsePlan(JSON.parse(readFileSync('public/world/v0/plan.json', 'utf8')));
const underfoot = feetOf(plan);

function run(tile: WorldTile, around: readonly WorldTile[]): TileLife {
  const g = planTile(tile, around, [], undefined, underfoot);
  for (;;) {
    const r = g.next();
    if (r.done) return r.value;
  }
}

const crosses = (w: Pick<Loop, 'bow'>): boolean => (w.bow ?? 0) >= RouteEnd.crossing;

describe('planTile', () => {
  let tile: WorldTile;
  let around: WorldTile[];
  let life: TileLife;
  let points: Float32Array;
  const feet: [number, number, number][] = []; // 절대 좌표 x, y, z

  beforeAll(async () => {
    tile = await load('1_0');
    around = await Promise.all(
      ['0_-1', '1_-1', '2_-1', '0_0', '2_0', '0_1', '1_1', '2_1'].map((k) => load(k)),
    );
    life = run(tile, around);
    points = life.routes.data();
    for (const w of life.walkers) {
      if (w.kind === STAND) feet.push([...w.a]);
      if (w.kind !== WALK) continue;
      for (const f of [0, 0.2, 0.4, 0.6, 0.8]) {
        const p = loopAt(w, crosses(w) ? f * 96 : f, 0, 0, points);
        feet.push([p.x, p.y, p.z]);
      }
    }
  });

  // 횡단보도 앞에서 기다리는 자리
  const kerbOf = (w: Loop): [number, number, number] => {
    const hold = points[w.side * 4 + 3] ?? 0;
    const { x, y, z } = loopAt({ ...w, bow: 0 }, hold / loopLength(w), 0, 0, points);
    return [x, y, z];
  };

  it('gives the same street for the same tiles, whatever order they came in', () => {
    expect(run(tile, [...around].reverse())).toEqual(life);
  });

  it('fills a shopping district with walkers, standers, crossers and robots', () => {
    const count = (kind: number): number => life.walkers.filter((w) => w.kind === kind).length;
    expect(count(WALK)).toBeGreaterThan(800);
    expect(count(STAND)).toBeGreaterThan(60);
    expect(life.walkers.filter(crosses).length).toBeGreaterThan(20);
    expect(life.street.length).toBeGreaterThan(200);
    expect(life.big.length).toBeGreaterThan(4);
    expect(life.walkers.length).toBeLessThan(2600);
    expect(life.kinds).toHaveLength(life.walkers.length);
  });

  it('leaves few bodies standing still, and never more than six together', () => {
    const still = [
      ...life.walkers.filter((w) => w.kind === STAND),
      ...life.street.filter((q) => q.mode === RobotMode.stay),
    ].map((w) => w.a);
    expect(still.length).toBeLessThan(230);
    const routes = new Map(life.walkers.filter(crosses).map((w) => [w.side, w])); // 한 길을 둘이 번갈아 쓴다
    for (const w of routes.values()) still.push(kerbOf(w));
    const most = still.map(
      (p) => still.filter((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 2.5).length,
    );
    expect(Math.max(...most)).toBeLessThanOrEqual(6);
  });

  it('keeps whoever stands or waits to cross out of the carriageway', () => {
    const spots = [
      ...life.walkers.filter((w) => w.kind === STAND).map((w) => w.a),
      ...life.walkers.filter(crosses).map(kerbOf),
    ];
    const R = tile.roads;
    const on: string[] = [];
    for (let i = 0; i < R.count; i++) {
      const kind = R.kind[i] ?? 0;
      if (kind > RoadKind.tertiary || (R.flags[i] ?? 0) & (RoadFlag.tunnel | RoadFlag.bridge))
        continue;
      const line = roadLine(tile, i);
      for (let k = 1; k < line.length; k++) {
        const [a, b] = [line[k - 1]!, line[k]!];
        const seg = { ax: a[0], az: a[1], bx: b[0], bz: b[1] };
        for (const [x, , z] of spots)
          if (
            segmentDistance(x - tile.tx * TILE_SIZE, z - tile.tz * TILE_SIZE, seg) <
            (R.width[i] ?? 0) / 8
          )
            on.push(`${x.toFixed(1)},${z.toFixed(1)}`);
      }
    }
    expect(on).toEqual([]);
  });

  it('keeps everyone out of the pillars and tower feet', () => {
    const hit = underfoot.filter(({ ring }) => feet.some(([x, , z]) => pointInRings([ring], x, z)));
    expect(hit).toHaveLength(0);
  });

  it('sends everyone one way along a route, and few of them fade out in the open', () => {
    const tracks = [
      ...life.walkers.filter((w) => w.kind === WALK),
      ...life.street.filter((q) => q.mode === RobotMode.track),
    ];
    let open = 0;
    for (const w of tracks) {
      expect(w.shift).toBeLessThan(0);
      const ends = (w.bow ?? 0) % RouteEnd.crossing;
      if (ends && ends !== RouteEnd.closed) open++;
    }
    expect(open / tracks.length).toBeLessThan(0.15);
  });

  it('walks a crosser over once a cycle and on along the far side', () => {
    const w = life.walkers.find(crosses)!;
    const [hold, pause, period] = [3, 7, 11].map((k) => points[w.side * 4 + k]!) as [number, number, number]; // prettier-ignore
    const at = (t: number): [number, number] => {
      const p = loopAt(w, 0, w.speed, t, points);
      return [p.x, p.z];
    };
    const kerb = at(period - pause / 2);
    expect(at(period - 0.01)[0]).toBeCloseTo(kerb[0], 1);
    const end = at((loopLength(w) - hold) / w.speed - 0.05);
    expect(Math.hypot(end[0] - kerb[0], end[1] - kerb[1])).toBeGreaterThan(5);
    expect(at(period + 3)[0]).toBeCloseTo(at(3)[0], 3);
  });

  it('keeps feet on the ground and inside the tile', () => {
    for (const [x, y, z] of feet) {
      const [lx, lz] = [x - tile.tx * TILE_SIZE, z - tile.tz * TILE_SIZE];
      expect(Math.min(lx, lz)).toBeGreaterThanOrEqual(-40); // 건넌 사람은 이웃 타일까지 걸어간다
      expect(Math.max(lx, lz)).toBeLessThanOrEqual(TILE_SIZE + 40);
      if (Math.min(lx, lz) < 0 || Math.max(lx, lz) > TILE_SIZE) continue;
      const lift = y - groundAt(tile.ground, lx, lz);
      expect(lift).toBeGreaterThan(-0.15);
      expect(lift).toBeLessThan(0.5);
    }
  });

  it('puts nobody inside a building', () => {
    const inside: string[] = [];
    for (const t of [tile, ...around]) {
      const B = t.buildings;
      for (let i = 0; i < B.count; i++) {
        if ((B.flags[i] ?? 0) & BuildingFlag.part || B.kind[i] === BuildingKind.canopy) continue;
        if ((B.minHeight[i] ?? 0) > 30) continue;
        const rings = ringsOf(t, i, t.tx * TILE_SIZE, t.tz * TILE_SIZE);
        for (const [x, , z] of feet) if (pointInRings(rings, x, z)) inside.push(`${B.id[i]}`);
      }
    }
    expect(inside).toEqual([]);
  });

  it('leaves the ground under a new tower empty, but not under a raised one', () => {
    const [cx, cz] = [tile.tx * TILE_SIZE + 250, tile.tz * TILE_SIZE + 250];
    const ring = new Float32Array([-60, -60, -60, 60, 60, 60, 60, -60].map((v, i) => v + (i % 2 ? cz : cx))); // prettier-ignore
    const ground = groundAt(tile.ground, 250, 250);
    const count = (y0: number): number => {
      const g = planTile(tile, around, [{ id: -1, name: '', kind: '', rings: [ring], y0, y1: y0 + 200 }]); // prettier-ignore
      let r = g.next();
      while (!r.done) r = g.next();
      const line = r.value.routes.data();
      return r.value.walkers.filter((w) =>
        [0, 0.25, 0.5, 0.75].some((f) => {
          const p = w.kind === WALK ? loopAt({ ...w, bow: 0 }, f, 0, 0, line) : { x: w.a[0], z: w.a[2] }; // prettier-ignore
          return Math.abs(p.x - cx) < 60 && Math.abs(p.z - cz) < 60;
        }),
      ).length;
    };
    expect(count(ground)).toBe(0);
    expect(count(ground + 40)).toBeGreaterThan(20);
  });

  it('keeps walkers off roads that have a sidewalk', () => {
    const R = tile.roads;
    let least = Infinity;
    for (let i = 0; i < R.count; i++) {
      const kind = R.kind[i] ?? 0;
      if (isWalkway(kind) || (R.flags[i] ?? 0) & (RoadFlag.tunnel | RoadFlag.bridge)) continue;
      if (walkWidth(kind, R.sidewalk[i] ?? 0) === 0) continue;
      const line = roadLine(tile, i);
      for (let k = 1; k < line.length; k++) {
        const [a, b] = [line[k - 1]!, line[k]!];
        const seg = { ax: a[0], az: a[1], bx: b[0], bz: b[1] };
        for (const [x, , z] of feet) {
          const d = segmentDistance(x - tile.tx * TILE_SIZE, z - tile.tz * TILE_SIZE, seg);
          least = Math.min(least, d - (R.width[i] ?? 0) / 8);
        }
      }
    }
    expect(least).toBeGreaterThan(0);
  });
});

describe('chords', () => {
  it('keeps straight roads whole and splits bends', () => {
    expect(chords([[0, 0], [10, 0.1], [40, 0]])).toHaveLength(1); // prettier-ignore
    expect(chords([[0, 0], [20, 0], [20, 20]])).toHaveLength(2); // prettier-ignore
  });
});

describe('mergeLives', () => {
  it('keeps every look, sorts by x and renumbers the crossers and the routes', async () => {
    const lives = ['0_0', '2_0'].map(async (k) => run(await load(k), []));
    const [one, two] = (await Promise.all(lives)) as [TileLife, TileLife];
    one.walkers.forEach((w, i) => {
      if (w.kind === STAND && i % 2) w.kind = WAIT;
    });
    const waits = one.walkers.filter((w) => w.kind === WAIT).length;
    const parts = [one, two].map((l) => ({
      people: packPeople(l.walkers, () => 'core'),
      robots: { street: l.street, yard: [], big: l.big, sky: l.sky },
      routes: l.routes.data(),
    }));
    const { people, routes } = mergeLives(parts);
    const n = people.spot.length / 4;
    expect(n).toBe(one.walkers.length + two.walkers.length);
    for (let i = 1; i < n; i++)
      expect(people.spot[i * 4]!).toBeGreaterThanOrEqual(people.spot[i * 4 - 4]!);
    expect(waits).toBeGreaterThan(5);
    expect(people.waits).toHaveLength(waits * 3);
    for (let i = 0; i < people.waits.length; i += 3)
      expect(people.data[people.waits[i]! * FLOATS + At.kind]).toBe(WAIT);
    for (let i = 0; i < n; i++) {
      const o = i * FLOATS;
      if (people.data[o + At.kind] !== WALK) continue;
      const first = people.data[o + At.x]! * 4;
      expect(Math.abs(routes![first]! - people.spot[i * 4]!)).toBeLessThan(200);
    }
  });
});
