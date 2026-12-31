import type { Plan } from './plan';
import { pillarsOf } from './posts';
import { corners, toWorld, type Rect } from './siting';

const ring = (r: Rect): Float32Array => Float32Array.from(corners(r).flatMap((p) => [p.x, p.z]));

// 구조물이 땅을 딛는 자리. 세계 좌표의 고리 [x, z, …]
export function feetOf(plan: Pick<Plan, 'towers' | 'tubes' | 'stations'>): Float32Array[] {
  return [
    ...pillarsOf(plan).map((p) => ring({ x: p.x, z: p.z, w: p.r * 2, d: p.r * 2, rot: 0 })),
    ...plan.towers.flatMap((t) => [
      ring({ x: t.x, z: t.z, w: t.w * 0.34 + 1, d: t.d * 0.42 + 3.4, rot: t.rot }), // 코어와 그 배관(towers.ts undercroft)
      ...[-1, 1].flatMap((su) =>
        [-1, 1].map((sv) => {
          const at = toWorld(t, su * (t.w / 2 - 2), sv * (t.d / 2 - 2));
          return ring({ ...at, w: 5.6, d: 5.6, rot: t.rot }); // 다리의 받침
        }),
      ),
    ]),
  ];
}
