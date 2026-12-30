import type { FutureModel } from './build';
import type { Rect } from './siting';
import { toWorld } from './siting';
import { sectionRing, type Section, type Shape } from './shape';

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
          y0: frame.ground + a.y,
          y1: frame.ground + b.y,
        });
      }
      return out;
    });
}

// id는 OSM 번호와 겹치지 않게 음수다. 한 타워의 덩어리는 같은 id를 쓴다
export function futureSolids(m: FutureModel): FutureSolid[] {
  const { towers, arcs } = m.plan;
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
  ];
}
