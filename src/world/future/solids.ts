import type { FutureModel } from './build';
import type { Rect } from './siting';
import { corners, toWorld } from './siting';
import { riseOf, sectionRing, type Section, type Shape } from './shape';

export interface FutureSolid {
  id: number;
  name: string;
  kind: string;
  rings: Float32Array[]; // 세계 좌표 [x, z, …]
  y0: number; // m, 해발
  y1: number;
}

// 기울거나 비틀린 덩어리는 마디마다 아래위 단면을 함께 감싸는 상자로 나눈다
function solidsOf(
  shape: Shape,
  frame: Rect & { ground: number },
): Omit<FutureSolid, 'id' | 'name' | 'kind'>[] {
  return shape.volumes
    .filter((v) => v.solid)
    .flatMap((v) => {
      const step = v.secs.length > 6 ? 2 : 1;
      const out = [];
      for (let i = 0; i + 1 < v.secs.length; i += step) {
        const a = v.secs[i] as Section;
        const b = v.secs[Math.min(v.secs.length - 1, i + step)] as Section;
        const big = Math.max(a.w, a.d) >= Math.max(b.w, b.d) ? a : b;
        const s: Section = {
          ...big,
          u: (a.u + b.u) / 2,
          v: (a.v + b.v) / 2,
          w: Math.max(a.w, b.w) + Math.abs(a.u - b.u),
          d: Math.max(a.d, b.d) + Math.abs(a.v - b.v),
        };
        const ring = sectionRing(s, 1).flatMap(([u, w]) => {
          const p = toWorld(frame, u, w);
          return [p.x, p.z];
        });
        out.push({
          rings: [Float32Array.from(ring)],
          y0: frame.ground + a.y + riseOf(a, a.u, a.v),
          y1: frame.ground + b.y + riseOf(b, b.u, b.v),
        });
      }
      return out;
    });
}

// id는 OSM 번호와 겹치지 않게 음수다. 한 타워의 덩어리는 같은 id를 쓴다
export function futureSolids(m: FutureModel): FutureSolid[] {
  const { towers, arcs, decks, tubes, stations, blocks } = m.plan;
  const waist = -1 - towers.length - arcs.length;
  return [
    ...towers.flatMap((t, i) =>
      solidsOf(m.towers[i] as Shape, t).map((s) => ({
        ...s,
        id: -1 - i,
        name: t.name,
        kind: 'tower',
      })),
    ),
    ...arcs.flatMap((a, i) =>
      a.form === 'spire'
        ? []
        : solidsOf(m.arcs[i] as Shape, a).map((s) => ({
            ...s,
            id: -1 - towers.length - i,
            name: a.name,
            kind: 'arc',
          })),
    ),
    ...decks.map((d) => ({
      id: waist - 1 - d.block,
      name: '공중 덱',
      kind: 'deck',
      rings: [ringOf(d)],
      y0: d.y - 4,
      y1: d.y,
    })),
    ...tubes.flatMap((t, i) =>
      Array.from({ length: t.pts.length / 3 - 1 }, (_, k) => {
        const [x, y, z, nx, ny, nz] = t.pts.slice(k * 3, k * 3 + 6) as Six;
        const rot = Math.atan2(-(nz - z), nx - x);
        const box: Rect = {
          x: (x + nx) / 2,
          z: (z + nz) / 2,
          w: Math.hypot(nx - x, nz - z),
          d: 9,
          rot,
        };
        return {
          id: waist - 1 - blocks.length - i,
          name: `${t.name} 자기부상선`,
          kind: 'tube',
          rings: [ringOf(box)],
          y0: Math.min(y, ny) - 5,
          y1: Math.max(y, ny) + 4,
        };
      }),
    ),
    ...m.links.map((l, i) => {
      const [dx, dz] = [l.to[0] - l.from[0], l.to[2] - l.from[2]];
      const box: Rect = {
        x: (l.from[0] + l.to[0]) / 2,
        z: (l.from[2] + l.to[2]) / 2,
        w: Math.hypot(dx, dz),
        d: l.width + 1,
        rot: Math.atan2(-dz, dx),
      };
      return {
        id: waist - 1 - blocks.length - tubes.length - stations.length - i,
        name: '스카이브리지',
        kind: 'skybridge',
        rings: [ringOf(box)],
        y0: l.from[1] - l.height / 2 - 1,
        y1: l.from[1] + l.height / 2 + 2,
      };
    }),
    ...stations.map((s, i) => ({
      id: waist - 1 - blocks.length - tubes.length - i,
      name: `${s.name.replace(/역$/, '')}역 (${s.line} 자기부상)`,
      kind: 'station',
      rings: [ringOf({ x: s.x, z: s.z, w: 104, d: 30, rot: s.rot })],
      y0: s.y - 6,
      y1: s.y + 10,
    })),
  ];
}

// 고르거나 부딪히지 않지만 카메라의 near는 알아야 하는 것. 남산 스파이어의 상자는 안의 N서울타워를 가린다
export const spireSolids = (m: FutureModel): Omit<FutureSolid, 'id' | 'name' | 'kind'>[] =>
  m.plan.arcs.flatMap((a, i) => (a.form === 'spire' ? solidsOf(m.arcs[i] as Shape, a) : []));

type Six = [number, number, number, number, number, number];

const ringOf = (r: Rect): Float32Array => Float32Array.from(corners(r).flatMap((p) => [p.x, p.z]));
