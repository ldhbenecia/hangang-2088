import { readFileSync } from 'node:fs';
import { beforeAll, describe, expect, it } from 'vitest';
import { readTile } from '../scripts/world/bundle';
import { FLOATS, mergePeople, packPeople } from '../src/neon/streetLifeData';
import { OPEN_END, loopAt } from '../src/neon/sidewalks';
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

describe('planTile', () => {
  let tile: WorldTile;
  let around: WorldTile[];
  let life: TileLife;
  const feet: [number, number, number][] = []; // 절대 좌표 x, y, z

  beforeAll(async () => {
    tile = await load('1_0');
    around = await Promise.all(
      ['0_-1', '1_-1', '2_-1', '0_0', '2_0', '0_1', '1_1', '2_1'].map((k) => load(k)),
    );
    life = run(tile, around);
    for (const w of life.walkers) {
      if (w.kind === STAND) feet.push([...w.a]);
      if (w.kind !== WALK) continue;
      for (const f of [0, 0.2, 0.4, 0.6, 0.8]) {
        const p = loopAt(w, f, 0, 0);
        feet.push([p.x, p.y, p.z]);
      }
    }
  });

  it('gives the same street for the same tiles, whatever order they came in', () => {
    expect(run(tile, [...around].reverse())).toEqual(life);
  });

  it('fills a shopping district with walkers, standers, crossers and robots', () => {
    const count = (kind: number): number => life.walkers.filter((w) => w.kind === kind).length;
    expect(count(WALK)).toBeGreaterThan(800);
    expect(count(STAND)).toBeGreaterThan(60);
    expect(count(WAIT)).toBeGreaterThan(20);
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
    for (const w of life.walkers) if (w.kind === WAIT) still.push(w.a);
    const most = still.map(
      (p) => still.filter((q) => Math.hypot(p[0] - q[0], p[2] - q[2]) < 2.5).length,
    );
    expect(Math.max(...most)).toBeLessThanOrEqual(6);
  });

  it('keeps whoever stands or waits to cross out of the carriageway', () => {
    const still = life.walkers.filter((w) => w.kind === STAND || w.kind === WAIT);
    const spots = still.flatMap((w) => (w.kind === WAIT ? [w.a, w.b] : [w.a]));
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
    const hit = underfoot.filter((ring) => feet.some(([x, , z]) => pointInRings([ring], x, z)));
    expect(hit).toHaveLength(0);
  });

  it('sends everyone one way, from one door to another, instead of back and forth', () => {
    const tracks = [
      ...life.walkers.filter((w) => w.kind === WALK),
      ...life.street.filter((q) => q.mode === RobotMode.track),
    ];
    for (const w of tracks) {
      expect(w.door ?? 0).toBeGreaterThan(0);
      expect(Math.hypot(w.a[0] - w.b[0], w.a[2] - w.b[2])).toBeGreaterThan(
        Math.min(w.shift, w.door ?? 0) > OPEN_END ? 14.9 : 29.9,
      );
      let last = loopAt(w, 0, 0, 0);
      const ahead = [w.b[0] - w.a[0], w.b[2] - w.a[2]] as const;
      for (let f = 0.02; f < 1; f += 0.02) {
        const p = loopAt(w, f, 0, 0);
        const on = (p.x - last.x) * ahead[0] + (p.z - last.z) * ahead[1];
        expect(on).toBeGreaterThan(-1e-6 * (ahead[0] ** 2 + ahead[1] ** 2));
        last = p;
      }
    }
  });

  it('keeps feet on the ground and inside the tile', () => {
    for (const [x, y, z] of feet) {
      const [lx, lz] = [x - tile.tx * TILE_SIZE, z - tile.tz * TILE_SIZE];
      expect(Math.min(lx, lz)).toBeGreaterThanOrEqual(0);
      expect(Math.max(lx, lz)).toBeLessThanOrEqual(TILE_SIZE);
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
      return r.value.walkers.filter(
        ({ kind, a }) => kind !== WAIT && Math.abs(a[0] - cx) < 60 && Math.abs(a[2] - cz) < 60,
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

describe('mergePeople', () => {
  it('keeps every look, sorts by x and renumbers the crossers', async () => {
    const life = run(await load('0_0'), []);
    const half = life.walkers.length >> 1;
    const parts = [life.walkers.slice(half), life.walkers.slice(0, half)].map((w) =>
      packPeople(w, () => 'core'),
    );
    const all = mergePeople(parts);
    const n = all.spot.length / 4;
    expect(n).toBe(life.walkers.length);
    for (let i = 1; i < n; i++)
      expect(all.spot[i * 4]!).toBeGreaterThanOrEqual(all.spot[i * 4 - 4]!);
    const waits = life.walkers.filter((w) => w.kind === WAIT).length;
    expect(all.waits).toHaveLength(waits * 3);
    for (let i = 0; i < all.waits.length; i += 3)
      expect(all.data[all.waits[i]! * FLOATS + 3]).toBe(WAIT);
  });
});
