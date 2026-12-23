import { NEON } from '../core/palette';
import { createRng } from '../core/random';
import { buildingsInAabb, surfaceHeight, zoneAt } from '../city/layout';
import { closestSegmentPoint } from '../city/math';
import { GridHash, segmentBounds } from '../city/spatial';
import type { Layout, Road } from '../city/types';
import type { V3 } from './builder';
import { SIDEWALK_H } from './roads';
import { Kit, METAL, glow, plain } from './streetKit';
import type { NearItem } from './streetNear';
import { SIZE, planStreetProps } from './streetProps';

export interface UtilityPole {
  x: number;
  y: number;
  z: number;
  yaw: number; // 로컬 +x가 전선이 가는 방향, 로컬 -z가 차도 쪽
  h: number;
  seed: number;
  smart: boolean; // 중계기와 카메라를 단 기둥
  next: number; // 전선으로 이어진 다음 기둥의 인덱스, 없으면 -1
}

// 전선이 남은 오래된 구역. 새 업무 지구는 전선을 묻었다
const OLD: ReadonlySet<string> = new Set([
  'hongdae',
  'jongno',
  'dongdaemun',
  'gwanak',
  'yeongdeungpo',
]);
const MAX_WIDTH = 12; // m, 이보다 넓은 길에는 세우지 않는다
const APART = 24; // m, 옆 길의 기둥과 떨어뜨림
const GAP = 32; // m, 기둥 사이
const MAX_SPAN = 40; // m, 이보다 멀면 전선을 잇지 않는다
const JUNCTION = 9; // m, 다른 길의 가장자리에서 이만큼은 비운다(신호등 기둥과 횡단보도)
const OFFSET = 0.7; // m, 차도 가장자리에서 보도 안쪽으로

const planCache = new WeakMap<Layout, UtilityPole[]>();

export function planUtility(L: Layout): UtilityPole[] {
  let out = planCache.get(L);
  if (!out) {
    out = computeUtility(L);
    planCache.set(L, out);
  }
  return out;
}

function computeUtility(L: Layout): UtilityPole[] {
  const roads = L.roads.filter((r) => r.kind !== 'stair');
  const grid = new GridHash(32);
  roads.forEach((r, id) => grid.insert(id, segmentBounds(r.a, r.b, r.width / 2 + JUNCTION)));
  const taken = new GridHash(16);
  const discs: { x: number; z: number; r: number }[] = [];
  const claim = (x: number, z: number, r: number): void => {
    taken.insert(discs.length, { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r });
    discs.push({ x, z, r });
  };
  for (const s of L.slots)
    claim(s.x, s.z, s.kind === 'busStop' ? 3 : s.kind === 'pojangmacha' ? 2.4 : 1);
  for (const p of planStreetProps(L)) claim(p.x, p.z, Math.hypot(...SIZE[p.kind]) / 2 + 0.3);
  const free = (x: number, z: number, own: Road): boolean => {
    const r = 0.4;
    const box = { minX: x - r, minZ: z - r, maxX: x + r, maxZ: z + r };
    if (buildingsInAabb(L, box.minX, box.minZ, box.maxX, box.maxZ).length > 0) return false;
    for (const id of taken.query(box)) {
      const d = discs[id];
      if (d && Math.hypot(d.x - x, d.z - z) < d.r + r) return false;
    }
    return grid.query({ minX: x, minZ: z, maxX: x, maxZ: z }).every((id) => {
      const o = roads[id] as Road;
      return closestSegmentPoint({ x, z }, o.a, o.b).d > o.width / 2 + (o === own ? 0.3 : JUNCTION);
    });
  };
  const out: UtilityPole[] = [];
  for (const r of roads) {
    if (r.width > MAX_WIDTH || !OLD.has(zoneAt((r.a.x + r.b.x) / 2, (r.a.z + r.b.z) / 2).id))
      continue;
    const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
    if (len < GAP) continue;
    const ux = (r.b.x - r.a.x) / len;
    const uz = (r.b.z - r.a.z) / len;
    const rng = createRng((r.id * 2654435761) >>> 0);
    const side = rng.chance(0.5) ? 1 : -1;
    const off = (r.width / 2 + OFFSET) * side;
    const n = Math.floor(len / GAP);
    let prev = -1;
    for (let k = 0; k < n; k++) {
      const base = ((k + 0.5) * len) / n;
      const seed = rng.int(0, 1e9);
      const smart = rng.chance(0.5);
      const h = rng.range(8, 9.5);
      const at = [0, 3, -3, 6, -6]
        .map((d) => ({
          x: r.a.x + ux * (base + d) - uz * off,
          z: r.a.z + uz * (base + d) + ux * off,
        }))
        .find((q) => free(q.x, q.z, r));
      if (!at || out.some((q) => Math.hypot(q.x - at.x, q.z - at.z) < APART)) {
        prev = -1;
        continue;
      }
      claim(at.x, at.z, 0.6);
      const last = out[prev];
      if (last && Math.hypot(last.x - at.x, last.z - at.z) <= MAX_SPAN) last.next = out.length;
      prev = out.length;
      const yaw = side > 0 ? Math.atan2(-uz, ux) : Math.atan2(uz, -ux);
      out.push({ ...at, y: surfaceHeight(at.x, at.z) + SIDEWALK_H, yaw, h, seed, smart, next: -1 });
    }
  }
  return out;
}

const CONCRETE = plain(0x6a6862, 0.9);
const CABLE = plain(0x0c0d0f, 0.6);
const GREY = plain(0x7c8284, 0.5);

const ARM = { top: 0.35, low: 1.1 }; // m, 꼭대기에서 내려온 완철 높이

export function poleBody(K: Kit, p: UtilityPole): void {
  K.post(0, -0.3, 0, 0.17, 0.1, p.h + 0.3, 6, CONCRETE);
  K.box(0, p.h - ARM.top, 0, 0.08, 0.08, 1.7, METAL);
}

export function poleNear(K: Kit, p: UtilityPole): void {
  const rng = createRng(p.seed);
  K.box(0, p.h - ARM.low, 0, 0.08, 0.08, 1.2, METAL);
  for (const z of [-0.75, 0.3, 0.75])
    K.post(0, p.h - 0.27, z, 0.045, 0.03, 0.16, 4, plain(0x9a8a7a, 0.4)); // 애자
  K.post(0, 0.35, 0, 0.18, 0.18, 1, 6, plain(0x9a7412, 0.7));
  K.post(0, 0.68, 0, 0.185, 0.185, 0.34, 6, plain(0x15171a, 0.7)); // 부착 방지판
  for (let k = 0; k < 3; k++)
    K.box(k % 2 ? 0.17 : -0.17, 2.3 + k * 0.7, 0, 0.2, 0.025, 0.025, METAL); // 발판 못
  if (rng.chance(0.45)) {
    for (const z of p.smart ? [0.4] : [-0.42, 0.42]) {
      K.post(0, p.h - 2.75, z, 0.27, 0.27, 0.85, 8, GREY); // 변압기
      K.box(0, p.h - 1.9, z, 0.1, 0.12, 0.1, METAL);
    }
    K.box(0, p.h - 2.85, 0, 0.1, 0.08, 1.3, METAL);
  }
  K.box(0.02, 1.7, 0.24, 0.36, 0.55, 0.2, GREY); // 통신함
  K.box(0, 5.1, 0.2, 0.5, 0.42, 0.1, CABLE); // 감아 둔 케이블 뭉치
  if (p.smart) {
    K.post(0, 4.2, 0, 0.17, 0.17, 0.5, 8, plain(0xa8b0b4, 0.35));
    K.post(0, 4.42, 0, 0.175, 0.175, 0.05, 8, glow(NEON.neonTeal.hex, 0.9));
    K.box(0, 3.95, -0.3, 0.06, 0.06, 0.45, METAL);
    K.post(0, 3.74, -0.48, 0.1, 0.1, 0.2, 8, plain(0xa8b0b4, 0.35)); // 카메라
    K.panel(0, 1.55, -0.185, 0.16, 0.34, plain(0x14181b, 0.4));
    K.panel(0, 1.68, -0.189, 0.11, 0.15, glow(NEON.neonCyan.hex, 0.6)); // 충전 단자 화면
  }
}

const SEGMENTS = 4;

const LINES: readonly { z: number; drop: number; sag: number; w: number }[] = [
  { z: -0.75, drop: 0.1, sag: 0.5, w: 0.022 },
  { z: 0.3, drop: 0.1, sag: 0.55, w: 0.022 },
  { z: 0.75, drop: 0.1, sag: 0.48, w: 0.022 },
  { z: 0.12, drop: 3.1, sag: 0.9, w: 0.06 }, // 통신선 다발
  { z: 0.2, drop: 3.4, sag: 1.25, w: 0.035 },
];

// 얇은 선은 두께가 안 보이니 앞뒤 두 면의 띠로 그린다
function ribbon(K: Kit, a: V3, b: V3, w: number): void {
  const len = Math.hypot(b[0] - a[0], b[2] - a[2]) || 1;
  const n: V3 = [-(b[2] - a[2]) / len, 0, (b[0] - a[0]) / len];
  const up = (q: V3): V3 => [q[0], q[1] + w, q[2]];
  K.g.quad(a, b, up(b), up(a), n, [0, 1, 1, 0], CABLE);
  K.g.quad(b, a, up(a), up(b), [-n[0], 0, -n[2]], [0, 1, 1, 0], CABLE);
}

export function wires(K: Kit, p: UtilityPole, q: UtilityPole): void {
  const Q = new Kit(K.g, { ...q, yaw: p.yaw });
  for (const l of LINES) {
    const a = K.at(0, p.h - l.drop, l.z);
    const b = Q.at(0, q.h - l.drop, l.z);
    let prev: V3 = a;
    for (let i = 1; i <= SEGMENTS; i++) {
      const t = i / SEGMENTS;
      const sag = 4 * l.sag * t * (1 - t);
      const next: V3 = [
        a[0] + (b[0] - a[0]) * t,
        a[1] + (b[1] - a[1]) * t - sag,
        a[2] + (b[2] - a[2]) * t,
      ];
      ribbon(K, prev, next, l.w);
      prev = next;
    }
  }
}

export function utilityDetails(poles: readonly UtilityPole[]): NearItem[] {
  return poles.map((p) => ({
    x: p.x,
    y: p.y,
    z: p.z,
    yaw: p.yaw,
    emit: (g) => {
      const K = new Kit(g, p);
      poleNear(K, p);
      const q = poles[p.next];
      if (q) wires(K, p, q);
    },
  }));
}
