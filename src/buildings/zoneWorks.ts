import { NEON } from '../core/palette';
import { pointSegmentDistance, toLocal } from '../city/math';
import { terrainHeight } from '../city/mountains';
import type { Block, BuildingSpec, Layout } from '../city/types';
import { UNIT_CYL8, type GeoBuilder, type Style, type V3 } from './builder';
import { PROP } from './colors';
import { seeded01 } from './params';
import { face, frame } from './seoul';
import { glow, plain } from './shapes';

// 같은 상자가 되풀이되는 구역(구로 데이터센터, 영등포 공장)의 필지마다 다른 설비.
// 필지는 2×2 칸이고 건물이 빠진 칸을 야드로 쓴다. skyworks 청크에서 붙는다
export type YardKind = 'cooling' | 'tanks' | 'substation' | 'containers' | 'pipes';

export interface Yard {
  kind: YardKind;
  x: number;
  z: number;
  rotY: number;
  seed: number;
}

export interface Link {
  kind: 'hall' | 'bridge'; // 같은 필지의 두 동을 잇는 홀, 길을 건너는 배관 다리
  ax: number; // 양 끝, 벽 안으로 0.5 m
  az: number;
  bx: number;
  bz: number;
  y0: number;
  y1: number;
  width: number;
}

export interface ZoneWorks {
  yards: Yard[];
  links: Link[];
  posts: { x: number; z: number; rotY: number }[]; // 경비 초소
}

const HALL_SHARE = 0.45;
const BRIDGE_Y = 8; // m, 차와 버스 위
const MAX_BRIDGES = 26;

const zoneKind = (b: Block): 'data' | 'factory' | null =>
  b.zoneId === 'guro' ? 'data' : b.zoneId === 'yeongdeungpo' ? 'factory' : null;

function linkOf(
  A: BuildingSpec,
  B: BuildingSpec,
  kind: Link['kind'],
  y0: number,
  y1: number,
  width: number,
): Link {
  const dx = B.x - A.x;
  const dz = B.z - A.z;
  const len = Math.hypot(dx, dz);
  const ra = A.w / 2 - 0.5;
  const rb = B.w / 2 - 0.5;
  return {
    kind,
    ax: A.x + (dx / len) * ra,
    az: A.z + (dz / len) * ra,
    bx: B.x - (dx / len) * rb,
    bz: B.z - (dz / len) * rb,
    y0,
    y1,
    width,
  };
}

export function planZoneWorks(L: Layout): ZoneWorks {
  const out: ZoneWorks = { yards: [], links: [], posts: [] };
  const servers: BuildingSpec[] = [];
  let bridges = 0;
  for (const b of L.blocks) {
    const zone = zoneKind(b);
    if (!zone || b.open) continue;
    const homes = b.buildingIds.flatMap((id) => {
      const s = L.buildings[id];
      return s ? [{ s, l: toLocal(s.x - b.x, s.z - b.z, b.rotY) }] : [];
    });
    if (homes.length === 0) continue;
    const P = frame(b.x, b.z, b.rotY);
    const roll = (n: number): number => seeded01(b.id * 977 + n);
    if (b.w > 40 && b.d > 40)
      for (const [i, [sx, sz]] of [
        [-1, -1],
        [1, -1],
        [-1, 1],
        [1, 1],
      ].entries() as Iterable<[number, [number, number]]>) {
        const u = (sx * b.w) / 4;
        const v = (sz * b.d) / 4;
        if (
          homes.some(
            (h) => Math.abs(h.l.x - u) < h.s.w / 2 + 8 && Math.abs(h.l.z - v) < h.s.d / 2 + 8,
          )
        )
          continue;
        const r = roll(i + 1);
        const c = P(u, 0, v);
        const kind: YardKind =
          zone === 'data'
            ? r < 0.45
              ? 'cooling'
              : r < 0.72
                ? 'substation'
                : 'tanks'
            : r < 0.6
              ? 'containers'
              : r < 0.85
                ? 'pipes'
                : 'tanks';
        out.yards.push({ kind, x: c[0], z: c[2], rotY: b.rotY, seed: roll(i + 11) });
      }
    if (zone === 'data') {
      servers.push(...homes.map((h) => h.s));
      if (roll(21) < HALL_SHARE)
        for (const p of homes)
          for (const q of homes) {
            if (p.l.x >= q.l.x || Math.abs(p.l.z - q.l.z) > 3) continue;
            const y0 = Math.max(p.s.baseY, q.s.baseY);
            const top = Math.min(p.s.baseY + p.s.h, q.s.baseY + q.s.h);
            out.links.push(linkOf(p.s, q.s, 'hall', y0, top - 2.5, Math.min(p.s.d, q.s.d) * 0.8));
          }
      if (roll(22) < 0.45) {
        const c = P(b.w / 2 - 1.8, 0, 0);
        out.posts.push({ x: c[0], z: c[2], rotY: b.rotY });
      }
    }
  }
  for (const [i, A] of servers.entries()) {
    if (bridges >= MAX_BRIDGES) break;
    if (seeded01(A.id * 389 + 5) > 0.16) continue;
    for (const B of servers.slice(i + 1)) {
      if (B.blockId === A.blockId) continue;
      const l = toLocal(B.x - A.x, B.z - A.z, A.rotY);
      if (Math.abs(l.z) > 3 || Math.abs(l.x) > 60) continue;
      const mid = { x: (A.x + B.x) / 2, z: (A.z + B.z) / 2 };
      const clear = L.highways.every((h) =>
        h.points.every((p, k) => {
          const q = h.points[k + 1];
          return !q || pointSegmentDistance(mid, p, q) > 40;
        }),
      );
      if (!clear) continue;
      const y = Math.max(A.baseY, B.baseY) + BRIDGE_Y;
      out.links.push(linkOf(A, B, 'bridge', y, y + 0.4, 2.6));
      bridges++;
      break;
    }
  }
  return out;
}

export function emitLink(g: GeoBuilder, k: Link): void {
  const len = Math.hypot(k.bx - k.ax, k.bz - k.az);
  if (len < 0.5) return;
  const x = (k.ax + k.bx) / 2;
  const z = (k.az + k.bz) / 2;
  const yaw = Math.atan2(-(k.bz - k.az), k.bx - k.ax);
  if (k.kind === 'hall') {
    g.box(x, k.y0, z, len, k.y1 - k.y0, k.width, yaw, plain(PROP.serverWall, 0.7));
    return;
  }
  const P = frame(x, z, yaw);
  g.box(x, k.y0, z, len, 0.4, k.width, yaw, plain(PROP.greyMetal, 0.6), true);
  for (const [v, hex] of [
    [-0.7, PROP.pipeHot],
    [0.5, PROP.pipeCold],
  ] as const) {
    const c = P(0, 0, v);
    g.box(c[0], k.y0 + 0.5, c[2], len, 0.8, 0.8, yaw, plain(hex, 0.45), true);
  }
}

// 허리가 잘록한 냉각탑. 위 구멍은 어두운 뚜껑으로 읽힌다
function coolingTower(g: GeoBuilder, x: number, y: number, z: number, r: number, h: number): void {
  const s = plain(PROP.coolingTower, 0.9);
  const rings = [
    [r, 0],
    [r * 0.68, h * 0.62],
    [r * 0.76, h],
  ] as const;
  const at = ([rr, yy]: readonly [number, number], i: number): V3 => {
    const a = (i * Math.PI) / 4;
    return [x + Math.cos(a) * rr, y + yy, z + Math.sin(a) * rr];
  };
  for (let k = 0; k < 2; k++)
    for (let i = 0; i < 8; i++) {
      const lo = rings[k] as readonly [number, number];
      const hi = rings[k + 1] as readonly [number, number];
      face(g, [at(lo, i), at(lo, i + 1), at(hi, i + 1), at(hi, i)], s, [x, y + h * 0.5, z]);
    }
  const lid = Array.from({ length: 8 }, (_, i) => at([r * 0.72, h - 0.6], 8 - i));
  g.fan(
    lid.map((p) => ({ x: p[0], y: p[1], z: p[2] })),
    plain(PROP.serverFan, 0.9),
  );
}

export function emitYardWorks(g: GeoBuilder, Y: Yard): void {
  const P = frame(Y.x, Y.z, Y.rotY);
  const y = terrainHeight(Y.x, Y.z);
  const box = (
    u: number,
    v: number,
    w: number,
    h: number,
    d: number,
    s: Style,
    dy = 0,
    yaw = 0,
  ) => {
    const c = P(u, 0, v);
    g.box(c[0], y + dy, c[2], w, h, d, Y.rotY + yaw, s);
  };
  const cyl = (u: number, v: number, r: number, h: number, s: Style) => {
    const c = P(u, 0, v);
    g.place(UNIT_CYL8, c[0], y, c[2], r, h, r, 0, s);
  };
  if (Y.kind === 'cooling') {
    const two = Y.seed < 0.5;
    for (const u of two ? [-5, 5] : [0]) {
      const c = P(u, 0, 0);
      coolingTower(g, c[0], y, c[2], two ? 4.6 : 7.5, two ? 17 : 25);
    }
  } else if (Y.kind === 'tanks') {
    const s = plain(PROP.tankGrey, 0.5);
    for (const [u, v] of [
      [-5, -4],
      [4.5, -4.5],
      [-1, 5],
    ] as const)
      cyl(u, v, 3.4, 6 + Y.seed * 6, s);
  } else if (Y.kind === 'substation') {
    for (const u of [-6, 0, 6]) box(u, -3, 3.4, 3.2, 4.6, plain(PROP.transformer, 0.6));
    box(0, 6, 14, 3.4, 3.6, plain(PROP.serverWall, 0.7));
  } else if (Y.kind === 'containers') {
    const n = 4 + Math.floor(Y.seed * 3);
    for (let i = 0; i < n; i++) {
      const hex =
        PROP.containers[Math.floor(seeded01(Y.seed * 991 + i) * PROP.containers.length)] ??
        PROP.containers[0];
      box(
        -3.4 + (i % 2) * 6.4,
        -6 + (Math.floor(i / 2) % 3) * 3,
        6.1,
        2.6,
        2.44,
        plain(hex, 0.6),
        i >= 4 ? 2.6 : 0,
      );
    }
  } else {
    for (let i = 0; i < 3; i++)
      box(0, -5 + i * 4.5, 12, 1.4 + i * 0.4, 2.6, plain(PROP.rust[i] ?? PROP.rust[0], 0.8));
  }
}

// 가까이서만: 철제 틀, 난간, 배관, 불빛
export function emitYardNear(g: GeoBuilder, Y: Yard): void {
  const P = frame(Y.x, Y.z, Y.rotY);
  const y = terrainHeight(Y.x, Y.z);
  const steel = plain(PROP.greyMetal, 0.5);
  const beam = (a: V3, b: V3, s = 0.25): void => {
    g.beam(P(...a), P(...b), s, s, [0, 1, 0], steel);
  };
  if (Y.kind === 'substation') {
    for (const v of [-6, 1]) {
      for (const u of [-9, 9]) beam([u, y, v], [u, y + 7, v]);
      beam([-9, y + 7, v], [9, y + 7, v]);
    }
    for (const u of [-6, 0, 6]) beam([u, y + 7, -6], [u, y + 7, 1], 0.08);
  } else if (Y.kind === 'cooling') {
    beam([-9, y + 1, 8], [9, y + 1, 8], 0.9);
    beam([-9, y + 2.2, 8], [9, y + 2.2, 8], 0.9);
  } else if (Y.kind === 'tanks') {
    beam([-5, y + 5, -4], [4.5, y + 5, -4.5], 0.4);
    beam([-5, y + 5, -4], [-1, y + 5, 5], 0.4);
  } else {
    const c = P(8.5, 0, 8);
    g.beam([c[0], y, c[2]], [c[0], y + 7, c[2]], 0.18, 0.18, [1, 0, 0], steel);
    g.box(c[0], y + 6.9, c[2], 0.9, 0.18, 0.4, Y.rotY, glow(NEON.windowWarm.hex, 1.8)); // 야적장 조명
  }
}

export function emitPost(g: GeoBuilder, p: { x: number; z: number; rotY: number }): void {
  const P = frame(p.x, p.z, p.rotY);
  const y = terrainHeight(p.x, p.z) + 0.15;
  g.box(p.x, y, p.z, 2, 2.5, 2.6, p.rotY, plain(PROP.acUnit, 0.6));
  g.box(p.x, y + 1.1, p.z, 2.06, 0.9, 2.2, p.rotY, plain(0x101418, 0.15));
  g.box(p.x, y + 2.5, p.z, 2.6, 0.16, 3.2, p.rotY, plain(PROP.greyMetal, 0.6));
  g.beam(
    P(0.8, y + 1, 1.6),
    P(0.8, y + 1, 6.6),
    0.12,
    0.12,
    [0, 1, 0],
    plain(PROP.chimneyBand, 0.5),
  ); // 차단기
}
