import { toWorld, type Obb } from '../math';
import { terrainHeight } from '../river';
import type { Lake, LandmarkId, Vec2 } from '../types';

const LAKE_ID: LandmarkId = 'seokchon-lake';
const LAKE_GAP = 32; // m, 두 호수 사이로 송파대로(잠실 격자 x=1650, 24 m)가 지나간다
const SHORE_W = 12; // m, 산책로 띠. 이 띠까지 부지 안이라 도로, 건물, 슬롯이 들어오지 않는다
const WATER_DROP = 1.2; // m, 지면 아래 수면

function halves(site: Obb): Obb[] {
  const hw = (site.hw * 2 - LAKE_GAP) / 4;
  return [-1, 1].map((s) => {
    const o = toWorld(s * (LAKE_GAP / 2 + hw), 0, site.rotY);
    return { x: site.x + o.x, z: site.z + o.z, hw, hd: site.hd, rotY: site.rotY };
  });
}

// 호수 부지를 두 반쪽 사각형으로 바꿔 가운데 틈으로 도로가 지나가게 한다
export function splitLakeKeepout(sites: ReadonlyMap<LandmarkId, Obb>): Obb[] {
  const out: Obb[] = [];
  for (const [id, o] of sites) {
    if (id === LAKE_ID) out.push(...halves(o));
    else out.push(o);
  }
  return out;
}

function blob(o: Obb, hw: number, hd: number, phase: number, n: number): Vec2[] {
  const pts: Vec2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const c = Math.cos(a);
    const s = Math.sin(a);
    const r = 1 - 0.07 * (1 + Math.cos(3 * a + phase)) - 0.04 * (1 + Math.cos(5 * a - phase)); // 0.78..1
    const k = Math.pow(Math.abs(c) ** 3 + Math.abs(s) ** 3, -1 / 3) * r; // 둥근 사각형
    const l = toWorld(c * k * hw, s * k * hd, o.rotY);
    pts.push({ x: o.x + l.x, z: o.z + l.z });
  }
  return pts.reverse(); // 반시계(위에서 볼 때, 북쪽 -Z)
}

export function makeLakes(sites: ReadonlyMap<LandmarkId, Obb>): Lake[] {
  const site = sites.get(LAKE_ID);
  if (!site) return [];
  const [west, east] = halves(site) as [Obb, Obb];
  const waterY = terrainHeight(site.x, site.z) - WATER_DROP;
  const water = (o: Obb, phase: number): Vec2[] =>
    blob(o, o.hw - SHORE_W, o.hd - SHORE_W, phase, 20);
  const isl = toWorld(-3, -3, site.rotY); // 매직아일랜드: 서호 가운데에서 북서로 조금, 물가까지 약 25 m
  const islandAt: Obb = { ...west, x: west.x + isl.x, z: west.z + isl.z };
  return [
    {
      id: 'seokchon-west',
      name: '석촌호수 서호',
      poly: water(west, 0.6),
      waterY,
      shoreW: SHORE_W,
      island: blob(islandAt, 10, 7, 1.9, 12),
    },
    { id: 'seokchon-east', name: '석촌호수 동호', poly: water(east, 2.4), waterY, shoreW: SHORE_W },
  ];
}
