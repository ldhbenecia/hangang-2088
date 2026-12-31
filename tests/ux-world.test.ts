import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Site, SiteBuilding } from '../src/core/site';
import { SITE_KIND_KO, siteCard } from '../src/ux/cardInfo';
import { farFlight, planFlight, type Pose } from '../src/ux/motion';
import { landFloor, siteReach, siteShift } from '../src/ux/siteLimits';
import { frameSiteBuilding, roofUnder } from '../src/ux/siteView';
import {
  areaAt,
  areaPose,
  districtAlpha,
  dongAlpha,
  indexPlaces,
  labelSpot,
  mapWindow,
  placeTitle,
} from '../src/ux/world/places';
import { CREDITS } from '../src/ux/world/credits';
import { worldOf } from '../src/core/worldFlag';
import { otherWorld } from '../src/ux/query';
import { VIEWS } from '../src/world/views';
import { BuildingKind } from '../src/world/format/kinds';
import type { WorldPlaces } from '../src/world/format/places';

const places = indexPlaces(
  JSON.parse(
    readFileSync(new URL('../public/world/v0/places.json', import.meta.url), 'utf8'),
  ) as WorldPlaces,
);
const pilot = { minX: -2048, maxX: 2048, minZ: -2048, maxZ: 2048 };

describe('place names of the real map', () => {
  it('finds the district and dong under a point', () => {
    expect(areaAt(places.districts, 0, 0)?.name).toBe('중구'); // 시청
    expect(areaAt(places.districts, -100, -1300)?.name).toBe('종로구'); // 경복궁
    expect(areaAt(places.dongs, 700, 300)?.name).toBe('명동');
    expect(areaAt(places.districts, 90000, 0)).toBeNull();
  });

  it('every label stands inside its own border', () => {
    for (const d of places.districts) expect(areaAt([d], d.x, d.z)?.name).toBe(d.name);
  });

  it('names wider areas from higher up and the road down in the street', () => {
    const road = (): string => '남대문로';
    expect(placeTitle(places, 700, 300, 5000, road)).toBe('중구');
    expect(placeTitle(places, 700, 300, 800, road)).toBe('중구 명동');
    expect(placeTitle(places, 700, 300, 5, road)).toBe('명동 남대문로');
    expect(placeTitle(places, 700, 300, 5, () => '')).toBe('명동');
  });

  it('hands labels over from dongs to districts with height', () => {
    expect(dongAlpha(100)).toBe(0);
    expect(dongAlpha(1000)).toBe(1);
    expect(dongAlpha(4000)).toBe(0);
    expect(districtAlpha(1000)).toBe(0);
    expect(districtAlpha(4000)).toBe(1);
  });

  it('shows the covered part while the tiles are a pilot, all of Seoul later', () => {
    const near = mapWindow(places, pilot);
    expect(near.minX).toBeLessThan(pilot.minX);
    expect(near.maxX - near.minX).toBeLessThan(9000);
    const all = mapWindow(places, { minX: -18000, maxX: 18000, minZ: -15000, maxZ: 15000 });
    expect(all.maxX - all.minX).toBeGreaterThan(30000);
  });

  it('keeps the name of a district whose middle is off the map', () => {
    const map = mapWindow(places, { minX: -4608, maxX: 3072, minZ: -2048, maxZ: 7680 });
    const of = (name: string) => {
      const d = places.districts.find((v) => v.name === name)!;
      return { d, at: labelSpot(d, map) };
    };
    const jongno = of('종로구');
    expect(jongno.d.z).toBeLessThan(map.minZ);
    expect(areaAt(places.districts, jongno.at!.x, jongno.at!.z)?.name).toBe('종로구');
    expect(of('중구').at).toEqual({ x: of('중구').d.x, z: of('중구').d.z });
    expect(of('도봉구').at).toBeNull();
  });

  it('flies to an area keeping the bearing', () => {
    const from: Pose = { position: { x: 500, y: 100, z: 0 }, target: { x: 0, y: 0, z: 0 } };
    const p = areaPose({ x: 1000, z: 2000, radius: 600 }, 30, from);
    expect(p.position.x).toBeGreaterThan(1000);
    expect(p.position.z).toBeCloseTo(2000);
    expect(p.position.y).toBeGreaterThan(p.target.y);
  });
});

describe('far flights', () => {
  const at = (x: number, y: number): Pose => ({
    position: { x, y, z: 0 },
    target: { x: x + 100, y: 0, z: 0 },
  });

  it('leave short hops and the old city as they were', () => {
    expect(farFlight(200, 100, 800)).toEqual({ lift: 0, minDuration: 0 });
    expect(farFlight(4000, 100, -Infinity)).toEqual({ lift: 0, minDuration: 0 });
  });

  it('clear the roofs on the way and take longer across the city', () => {
    expect(farFlight(2000, 100, 800).lift).toBeCloseTo(760);
    const far = farFlight(20000, 200, 800);
    expect(far.lift).toBeGreaterThan(3000);
    expect(far.minDuration).toBeGreaterThan(3);
    expect(planFlight(at(0, 200), at(20000, 200), far.lift, far.minDuration).duration).toBe(
      far.minDuration,
    );
  });
});

describe('buildings of the real map', () => {
  const b: SiteBuilding = {
    id: 7,
    name: '',
    kind: 'office',
    height: 72,
    baseY: 30,
    x: 0,
    z: 0,
    synthetic: false,
    w: 40,
    d: 30,
  };

  it('has a Korean label for every kind in the tiles', () => {
    for (const kind of Object.keys(BuildingKind)) {
      if (kind !== 'unknown') expect(SITE_KIND_KO[kind], kind).toBeDefined();
    }
  });

  it('cards show the real name, or the kind when the map has none', () => {
    expect(siteCard({ site: b, zone: '명동' })).toMatchObject({
      name: '업무 빌딩',
      zone: '명동',
      height: '72 m',
      floors: '약 20층',
    });
    expect(siteCard({ site: { ...b, name: '서울시청' }, zone: '' }).name).toBe('서울시청');
    for (const kind of ['deck', 'tube', 'skybridge'])
      expect(siteCard({ site: { ...b, kind }, zone: '' }).floors).toBe('없음');
    const station = { ...b, kind: 'station' };
    expect(siteCard({ site: { ...station, id: -900 }, zone: '' }).floors).toBe('없음');
    expect(siteCard({ site: station, zone: '' }).floors).toBe('약 20층');
    expect(siteCard({ site: { ...b, kind: 'deck' }, zone: '' }).archetype).toBe('보행 덱');
    expect(siteCard({ site: { ...b, kind: 'mast' }, zone: '' })).toMatchObject({
      name: '철탑',
      floors: '없음',
    });
  });

  it('backs away from a wide building and knows the roof under the camera', () => {
    const open = { groundHeight: () => 30, resolve: () => null, raycast: () => null } as unknown;
    const dist = (w: number): number => {
      const p = frameSiteBuilding(open as Site, { ...b, w }, { x: 0, y: 200, z: 400 });
      return Math.hypot(p.position.x, p.position.z);
    };
    expect(dist(200)).toBeGreaterThan(300);
    expect(dist(200)).toBeGreaterThan(dist(40) * 2);
    const roof = {
      raycast: () => ({ kind: 'building', id: 1, point: { x: 0, y: 47, z: 0 }, t: 2 }),
    };
    expect(roofUnder(roof as unknown as Site, { x: 0, y: 49, z: 0 })).toBe(47);
    expect(roofUnder(open as Site, { x: 0, y: 49, z: 0 })).toBe(-Infinity);
  });

  it('frames from a side where nothing stands in between', () => {
    const site = {
      groundHeight: () => 30,
      resolve: () => null,
      // 남쪽에서 오는 시선만 다른 건물이 막는다
      raycast: (o: { z: number }) =>
        o.z > 20 ? { kind: 'building', id: 9, point: b, t: 10 } : null,
    } as unknown as Site;
    const p = frameSiteBuilding(site, b, { x: 0, y: 200, z: 400 });
    expect(p.position.z).toBeLessThanOrEqual(20);
  });
});

describe('credits, views and the world switch', () => {
  const read = (p: string): string =>
    readFileSync(new URL(`../public/${p}`, import.meta.url), 'utf8');

  it('credits carry every attribution line of the tiles', () => {
    const { attribution } = JSON.parse(read('world/v0/index.json')) as { attribution: string[] };
    const shown = CREDITS.map((c) => c.text);
    for (const line of attribution) expect(shown).toContain(line);
  });

  it('credits name every author and source site in LICENSES.md', () => {
    const shown = CREDITS.map((c) => c.text).join(' ');
    for (const row of read('assets/LICENSES.md').split('\n')) {
      const cells = row.split('|').map((c) => c.trim());
      const at = cells.findIndex((c) => c.startsWith('https://'));
      if (at < 0) continue;
      const author = (cells[at + 1] ?? '').replace(' (Poly Haven)', '');
      for (const name of author.split(/, (?!Ltd)/)) expect(shown).toContain(name);
    }
  });

  it('keeps every view inside the pilot tiles, all with their own name', () => {
    expect(new Set(VIEWS.map((v) => v.name)).size).toBe(VIEWS.length);
    expect(VIEWS.length).toBeLessThanOrEqual(9); // 숫자 키 1~9
    for (const v of VIEWS) {
      expect(Math.abs(v.target.x)).toBeLessThan(2048);
      expect(Math.abs(v.target.z)).toBeLessThan(2048);
    }
  });

  it('switches worlds and drops places that mean nothing in the other one', () => {
    expect(otherWorld('?quality=high&pose=1,2,3,4,5,6', null, 'old')).toBe(
      'quality=high&world=real',
    );
    expect(otherWorld('?world=real&time=0.5&preset=3', null, 'old')).toBe('time=0.5');
    expect(otherWorld('', 0.92, 'old')).toBe('world=real&time=0.9200');
    expect(otherWorld('?world=real&time=0.5', 0.25, 'old')).toBe('time=0.2500');
  });

  it('opens the world the address names, and the default one otherwise', () => {
    for (const w of ['old', 'real'] as const) {
      expect(worldOf('', w)).toBe(w);
      expect(worldOf('?world=nope', w)).toBe(w);
      expect(worldOf('?world=old', w)).toBe('old');
      expect(worldOf('?world=real', w)).toBe('real');
      expect(worldOf('?cam=street&time=0.5', w)).toBe('old');
      expect(worldOf('?district=jongno', w)).toBe('old');
      expect(worldOf('?world=real&cam=street', w)).toBe('real');
    }
  });

  it('switches both ways when the real map is the default', () => {
    expect(otherWorld('', null, 'real')).toBe('world=old');
    expect(otherWorld('?world=old&time=0.5&cam=street', null, 'real')).toBe('time=0.5');
    expect(otherWorld('?world=real&time=0.5', null, 'real')).toBe('world=old&time=0.5');
  });
});

describe('limits of the pilot area', () => {
  const site = { bounds: pilot, maxDistance: 6000, farLand: () => false };
  const seoul = {
    bounds: { minX: -18000, maxX: 18000, minZ: -15000, maxZ: 15000 },
    maxDistance: 6000,
    farLand: () => false,
  };

  it('cannot back away far enough to see the cut edge, but can over all of Seoul', () => {
    expect(siteReach(site)).toBeLessThan(2048);
    expect(siteReach(seoul)).toBe(6000);
  });

  it('pulls the view to the middle the farther out it is', () => {
    const at = { x: 1700, z: 0 };
    expect(siteShift(site, at, at, 100)).toEqual({ dx: 0, dz: 0 });
    expect(siteShift(site, at, at, 1500).dx).toBeCloseTo(2048 - 1500 * 1.06 - 1700);
    expect(siteShift(seoul, at, at, 6000)).toEqual({ dx: 0, dz: 0 });
  });

  it('keeps a free flight inside the tiles', () => {
    expect(siteShift(site, { x: 5000, z: -5000 }, null, 0)).toEqual({
      dx: 1798 - 5000,
      dz: 5000 - 1798,
    });
  });

  it('leaves every view where it is', () => {
    for (const v of VIEWS) {
      const { position: p, target: t } = v;
      const d = Math.hypot(p.x - t.x, p.y - t.y, p.z - t.z);
      expect(d, v.id).toBeLessThan(siteReach(site));
      expect(siteShift(site, p, t, d), v.id).toEqual({ dx: 0, dz: 0 });
    }
  });

  describe('once the far land is up', () => {
    const wide = { ...site, farLand: () => true };

    it('backs away as far as over all of Seoul', () => {
      expect(siteReach(wide)).toBe(6000);
      const at = { x: 1700, z: 3500 };
      expect(siteShift(wide, at, { x: 1700, z: 1000 }, 3000)).toEqual({ dx: 0, dz: 0 });
    });

    it('rises over the coarse land outside the tiles', () => {
      const ground = { groundHeight: () => 30 };
      expect(landFloor({ ...wide, ...ground }, 0, 0)).toBe(-Infinity);
      expect(landFloor({ ...wide, ...ground }, 2048 + 650, 0)).toBeCloseTo(30 + 900 / 1.5);
      expect(landFloor({ ...site, ...ground }, 5000, 0)).toBe(-Infinity);
    });

    it('keeps what it looks at on the tiles', () => {
      expect(siteShift(wide, { x: 2500, z: 0 }, { x: 2500, z: 0 }, 2000).dx).toBe(-702);
    });

    it('leaves every view where it is', () => {
      for (const v of VIEWS) {
        const { position: p, target: t } = v;
        expect(siteShift(wide, p, t, 1000), v.id).toEqual({ dx: 0, dz: 0 });
      }
    });
  });
});
