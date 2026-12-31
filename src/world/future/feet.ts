import type { Plan } from './plan';
import { pillarsOf } from './posts';
import { corners, toWorld, type Rect } from './siting';

// 구조물이 땅을 딛는 자리
export interface Foot {
  ring: Float32Array; // 세계 좌표 [x, z, …]
  door: boolean; // 사람이 드나드는 코어와 승강기
}

const foot = (r: Rect, door = false): Foot => ({
  ring: Float32Array.from(corners(r).flatMap((p) => [p.x, p.z])),
  door,
});

export function feetOf(plan: Pick<Plan, 'towers' | 'tubes' | 'stations'>): Foot[] {
  return [
    ...pillarsOf(plan).map((p) =>
      foot({ x: p.x, z: p.z, w: p.r * 2, d: p.r * 2, rot: 0 }, p.kind === 'lift'),
    ),
    ...plan.towers.flatMap((t) => [
      foot({ x: t.x, z: t.z, w: t.w * 0.34 + 1, d: t.d * 0.42 + 3.4, rot: t.rot }, true), // 코어와 그 배관(towers.ts undercroft)
      ...[-1, 1].flatMap((su) =>
        [-1, 1].map((sv) => {
          const at = toWorld(t, su * (t.w / 2 - 2), sv * (t.d / 2 - 2));
          return foot({ ...at, w: 5.6, d: 5.6, rot: t.rot }); // 다리의 받침
        }),
      ),
    ]),
  ];
}
