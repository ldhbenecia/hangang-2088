// 경복궁: 실제 이름과 상대 배치를 따르고 크기는 PALACE_RECT에 맞춰 줄였다(측량값 아님)
import { PALACE_RECT } from './river';
import type { PalaceId, PalaceWall, Vec2 } from './types';

export interface PalaceBuilding {
  id: PalaceId;
  name: string;
  part: 'gate' | 'hall' | 'annex' | 'pavilion';
  dx: number; // m, 축 동쪽(+)
  k: number; // m, 남쪽 담에서 북쪽으로
  w: number;
  d: number;
  h: number;
}

export const PALACE_AXIS_X = (PALACE_RECT.x0 + PALACE_RECT.x1) / 2;
const HALF_W = (PALACE_RECT.x1 - PALACE_RECT.x0) / 2;

export const PALACE_BUILDINGS: readonly PalaceBuilding[] = [
  { id: 'gwanghwamun', name: '광화문', part: 'gate', dx: 0, k: 15, w: 30, d: 9, h: 12 },
  { id: 'heungnyemun', name: '흥례문', part: 'gate', dx: 0, k: 30, w: 24, d: 8, h: 9 },
  { id: 'geunjeongmun', name: '근정문', part: 'gate', dx: 0, k: 44, w: 20, d: 7, h: 9 },
  { id: 'geunjeongjeon', name: '근정전', part: 'hall', dx: 0, k: 70, w: 40, d: 20, h: 18 },
  { id: 'sajeongjeon', name: '사정전', part: 'hall', dx: 0, k: 100, w: 28, d: 12, h: 12 },
  { id: 'gangnyeongjeon', name: '강녕전', part: 'hall', dx: 0, k: 122, w: 30, d: 12, h: 11 },
  { id: 'gyotaejeon', name: '교태전', part: 'hall', dx: 0, k: 139, w: 26, d: 12, h: 10 },
  { id: 'cheonchujeon', name: '천추전', part: 'annex', dx: -30, k: 100, w: 16, d: 9, h: 8 },
  { id: 'manchunjeon', name: '만춘전', part: 'annex', dx: 30, k: 100, w: 16, d: 9, h: 8 },
  { id: 'sujeongjeon', name: '수정전', part: 'annex', dx: -85, k: 90, w: 28, d: 10, h: 9 },
  { id: 'jagyeongjeon', name: '자경전', part: 'annex', dx: 85, k: 122, w: 26, d: 14, h: 9 },
  { id: 'gyeonghoeru', name: '경회루', part: 'pavilion', dx: -85, k: 128, w: 28, d: 22, h: 14 },
  { id: 'hyangwonjeong', name: '향원정', part: 'pavilion', dx: 45, k: 151, w: 7, d: 7, h: 6 },
  { id: 'geonchunmun', name: '건춘문', part: 'gate', dx: HALF_W - 5.5, k: 40, w: 8, d: 16, h: 8 },
  {
    id: 'yeongchumun',
    name: '영추문',
    part: 'gate',
    dx: -(HALF_W - 5.5),
    k: 40,
    w: 8,
    d: 16,
    h: 8,
  },
  { id: 'sinmumun', name: '신무문', part: 'gate', dx: 0, k: 152, w: 16, d: 8, h: 8 },
];

export const PALACE_AXIS: readonly PalaceId[] = [
  'gwanghwamun',
  'heungnyemun',
  'geunjeongmun',
  'geunjeongjeon',
  'sajeongjeon',
  'gangnyeongjeon',
  'gyotaejeon',
];

const by = (id: PalaceId): PalaceBuilding =>
  PALACE_BUILDINGS.find((b) => b.id === id) as PalaceBuilding;

export function palaceCenter(b: PalaceBuilding): Vec2 {
  return { x: PALACE_AXIS_X + b.dx, z: PALACE_RECT.z1 - b.k };
}

export const PALACE_GATE_HALF = by('gwanghwamun').w / 2 + 1;
const zk = (k: number): number => PALACE_RECT.z1 - k;
const WALL_A = by('heungnyemun').k;
const COURT = { south: by('geunjeongmun').k, north: 90, half: 46 };
const WALL_B = 112;

interface PalaceRoad {
  a: Vec2;
  b: Vec2;
  width: number;
}

function cutWall(
  a: Vec2,
  b: Vec2,
  cuts: [number, number][],
  kind: 'wall',
  height: number,
  width: number,
): PalaceWall[] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const at = (t: number): Vec2 => ({ x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t });
  const sorted = [...cuts].sort((p, q) => p[0] - q[0]);
  const out: PalaceWall[] = [];
  let t = 0;
  for (const [c0, c1] of sorted) {
    if (c0 > t && (c0 - t) * len >= 1) out.push({ a: at(t), b: at(c0), kind, height, width });
    t = Math.max(t, c1);
  }
  if (t < 1 && (1 - t) * len >= 1) out.push({ a: at(t), b: at(1), kind, height, width });
  return out;
}

function roadCuts(
  a: Vec2,
  b: Vec2,
  roads: readonly PalaceRoad[],
  wallWidth: number,
): [number, number][] {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const ux = (b.x - a.x) / len;
  const uz = (b.z - a.z) / len;
  const along = (p: Vec2): number => (p.x - a.x) * ux + (p.z - a.z) * uz;
  const off = (p: Vec2): number => (p.x - a.x) * -uz + (p.z - a.z) * ux;
  const cuts: [number, number][] = [];
  for (const r of roads) {
    const da = off(r.a);
    const db = off(r.b);
    // 담선을 가로지르거나 담 앞 1.5 m 안에서 끝나는 길만 담을 연다
    if (da * db > 0 && Math.min(Math.abs(da), Math.abs(db)) > wallWidth / 2 + 1.5) continue;
    const s =
      da * db < 0
        ? along(r.a) + ((along(r.b) - along(r.a)) * da) / (da - db)
        : Math.abs(da) <= Math.abs(db)
          ? along(r.a)
          : along(r.b);
    // 비스듬한 길은 width / sin(각)만큼 담을 덮고, 30° 미만은 담 옆으로 지나간다
    const rl = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z) || 1;
    const sin = Math.abs(db - da) / rl;
    if (sin < 0.5) continue;
    const half = r.width / 2 / sin + 1;
    if (s < -half || s > len + half) continue;
    cuts.push([Math.max(0, (s - half) / len), Math.min(1, (s + half) / len)]);
  }
  return cuts;
}

export function palaceWalls(roads: readonly PalaceRoad[] = []): PalaceWall[] {
  const { x0, x1, z0, z1 } = PALACE_RECT;
  const ax = PALACE_AXIS_X;
  const open = (a: Vec2, b: Vec2, at: Vec2, half: number): [number, number] => {
    const len = Math.hypot(b.x - a.x, b.z - a.z);
    const s = ((at.x - a.x) * (b.x - a.x) + (at.z - a.z) * (b.z - a.z)) / len;
    return [(s - half) / len, (s + half) / len];
  };
  const sw = { x: x0, z: z1 };
  const se = { x: x1, z: z1 };
  const ne = { x: x1, z: z0 };
  const nw = { x: x0, z: z0 };
  const gateAt = (id: PalaceId): Vec2 => palaceCenter(by(id));
  const outer = (a: Vec2, b: Vec2, gates: [Vec2, number][]): PalaceWall[] =>
    cutWall(
      a,
      b,
      [...gates.map(([g, h]) => open(a, b, g, h)), ...roadCuts(a, b, roads, 1.6)],
      'wall',
      4,
      1.6,
    );
  const out: PalaceWall[] = [
    ...outer(sw, se, [[gateAt('gwanghwamun'), PALACE_GATE_HALF]]),
    ...outer(se, ne, [[gateAt('geonchunmun'), by('geonchunmun').d / 2 + 1]]),
    ...outer(ne, nw, [[gateAt('sinmumun'), by('sinmumun').w / 2 + 1]]),
    ...outer(nw, sw, [[gateAt('yeongchumun'), by('yeongchumun').d / 2 + 1]]),
  ];
  const a1 = { x: x0, z: zk(WALL_A) };
  const b1 = { x: x1, z: zk(WALL_A) };
  out.push(
    ...cutWall(
      a1,
      b1,
      [open(a1, b1, gateAt('heungnyemun'), by('heungnyemun').w / 2 + 2)],
      'wall',
      3.2,
      1.2,
    ),
  );
  const xl = ax - COURT.half;
  const xr = ax + COURT.half;
  const s = zk(COURT.south);
  const n = zk(COURT.north);
  const corridor = (a: Vec2, b: Vec2, cuts: [number, number][] = []): PalaceWall[] =>
    cutWall(a, b, cuts, 'wall', 3.6, 5).map((w) => ({ ...w, kind: 'corridor' as const }));
  const sa = { x: xl, z: s };
  const sb = { x: xr, z: s };
  const na = { x: xl, z: n };
  const nb = { x: xr, z: n };
  out.push(
    ...corridor(sa, sb, [open(sa, sb, gateAt('geunjeongmun'), by('geunjeongmun').w / 2 + 3)]),
    ...corridor(na, nb, [open(na, nb, { x: ax, z: n }, 7)]),
    ...corridor(sa, na),
    ...corridor(sb, nb),
  );
  const a2 = { x: xl, z: zk(WALL_B) };
  const b2 = { x: xr, z: zk(WALL_B) };
  out.push(...cutWall(a2, b2, [open(a2, b2, { x: ax, z: a2.z }, 7)], 'wall', 3.2, 1.2));
  // 월대 두 단은 전각 기단(≥ 1.5 m)보다 낮고, 윗단은 전각보다 0.5 m 짧아 면이 겹치지 않는다
  const hall = by('geunjeongjeon');
  const face = hall.k - hall.d / 2;
  out.push(
    {
      a: { x: ax, z: zk(COURT.south + 6) },
      b: { x: ax, z: zk(face) },
      kind: 'terrace',
      height: 0.8,
      width: hall.w + 8,
    },
    {
      a: { x: ax, z: zk(COURT.south + 11) },
      b: { x: ax, z: zk(face - 0.5) },
      kind: 'terrace',
      height: 1.4,
      width: hall.w - 6,
    },
  );
  return out;
}

function pondAround(id: PalaceId, mx: number, mz: number): Vec2[] {
  const b = by(id);
  const c = palaceCenter(b);
  const hx = b.w / 2 + mx;
  const hz = b.d / 2 + mz;
  return [
    { x: c.x - hx, z: c.z - hz },
    { x: c.x + hx, z: c.z - hz },
    { x: c.x + hx, z: c.z + hz },
    { x: c.x - hx, z: c.z + hz },
  ];
}

export function palacePonds(): Vec2[][] {
  return [pondAround('gyeonghoeru', 16, 11.5), pondAround('hyangwonjeong', 16.5, 3)];
}

export function palaceWallDistance(w: PalaceWall, x: number, z: number): number {
  const dx = w.b.x - w.a.x;
  const dz = w.b.z - w.a.z;
  const len = Math.hypot(dx, dz) || 1;
  const u = ((x - w.a.x) * dx + (z - w.a.z) * dz) / len;
  const v = Math.abs((x - w.a.x) * -dz + (z - w.a.z) * dx) / len;
  const du = Math.max(-u, u - len);
  const dv = v - w.width / 2;
  if (du <= 0 && dv <= 0) return Math.max(du, dv);
  return Math.hypot(Math.max(du, 0), Math.max(dv, 0));
}

export function palaceWallAt(
  layout: { palaceWalls: readonly PalaceWall[] },
  x: number,
  z: number,
): PalaceWall | null {
  for (const w of layout.palaceWalls) if (palaceWallDistance(w, x, z) <= 0) return w;
  return null;
}
