import type { FutureModel } from './build';
import type { PlanPier, PlanTower } from './plan';
import { sectionAt, type Section, type Shape } from './shape';
import { toWorld } from './siting';

// 간판과 홀로그램이 설 자리. 좌표는 모두 세계 기준점에서 잰 m이고 y는 해발이다
export interface MediaFace {
  x: number; // 면 아래 가운데
  y: number;
  z: number;
  nx: number; // 면이 보는 쪽
  nz: number;
  w: number;
  h: number;
  seed: number;
}

export interface HoloAnchor {
  x: number; // 아래 가운데
  y: number;
  z: number;
  r: number; // m, 다른 구조물에 닿지 않는 반지름
  h: number;
  place: 'tower' | 'void';
  seed: number;
}

export interface FutureAnchors {
  faces: MediaFace[];
  holos: HoloAnchor[];
  water: readonly PlanPier[]; // 한강 위
}

const OPEN = 26; // m, 면 앞에 비어 있어야 하는 거리
const MIN_W = 16; // m
const MIN_H = 22; // m
const HOLO_TOWER = 200; // m, 이보다 높은 타워의 꼭대기에만 띄운다

export function anchorsOf({ plan, towers, arcs }: FutureModel): FutureAnchors {
  const faces = plan.towers.flatMap((t, i) => {
    const best = facesOf(t, towers[i] as Shape).filter((f) => isOpen(f, i, plan.towers));
    best.sort((a, b) => b.w * b.h - a.w * a.h);
    const first = best[0];
    if (!first) return [];
    const other = best.find((f) => f.nx * first.nx + f.nz * first.nz < 0.5);
    return other ? [first, other] : [first];
  });
  const holos: HoloAnchor[] = plan.towers
    .filter((t) => t.height > HOLO_TOWER && t.seed % 5 === 0)
    .map((t) => {
      const top = Math.max(
        ...(towers[plan.towers.indexOf(t)] as Shape).volumes.flatMap((v) => v.secs.map((s) => s.y)),
      );
      const r = Math.min(t.w, t.d) * 0.5;
      return { x: t.x, y: t.ground + top + 6, z: t.z, r, h: r * 2.4, place: 'tower', seed: t.seed };
    });
  plan.arcs.forEach((a, i) => {
    if (a.form !== 'ring' && a.form !== 'terrace') return;
    const top = Math.max(...(arcs[i] as Shape).volumes.flatMap((v) => v.secs.map((s) => s.y)));
    const ring = a.form === 'ring';
    holos.push({
      x: a.x,
      y: a.ground + (ring ? a.height * 0.62 : top * 0.72),
      z: a.z,
      r: ring ? a.w * 0.34 : a.w * 0.1,
      h: ring ? 170 : 120,
      place: 'void',
      seed: i,
    });
  });
  return { faces, holos, water: plan.piers };
}

// 비틀리거나 기울지 않은 덩어리의 네 옆면 가운데 화면을 걸 만큼 넓은 것
function facesOf(t: PlanTower, shape: Shape): MediaFace[] {
  const out: MediaFace[] = [];
  const c = Math.cos(t.rot);
  const s = Math.sin(t.rot);
  for (const v of shape.volumes) {
    if (!v.solid) continue;
    for (let i = 1; i < v.secs.length; i++) {
      const a = v.secs[i - 1] as Section;
      const b = v.secs[i] as Section;
      const still = [a.u - b.u, a.v - b.v, a.w - b.w, a.d - b.d].every((q) => Math.abs(q) < 0.3);
      if (!still || a.turn !== 0 || b.turn !== 0) continue;
      const r = Math.max(a.r, b.r);
      for (const [nu, nv] of [
        [1, 0],
        [-1, 0],
        [0, 1],
        [0, -1],
      ] as const) {
        const w = (nu ? a.d : a.w) - 2 * r - 2;
        const h = Math.min(b.y - a.y - 6, w * 1.9);
        if (w < MIN_W || h < MIN_H) continue;
        const u = a.u + (nu * a.w) / 2;
        const q = a.v + (nv * a.d) / 2;
        const y = b.y - 3 - h;
        const clear = [-0.45, 0, 0.45].every((e) =>
          [0.05, 0.5, 0.95].every(
            (g) =>
              !inside(
                shape,
                u + nu * 1.2 + (nv ? e * w : 0),
                y + g * h,
                q + nv * 1.2 + (nu ? e * w : 0),
              ),
          ),
        );
        if (!clear) continue;
        const p = toWorld(t, u, q);
        out.push({
          ...p,
          y: t.ground + y,
          nx: c * nu + s * nv,
          nz: -s * nu + c * nv,
          w,
          h,
          seed: t.seed,
        });
      }
    }
  }
  return out;
}

const inside = (shape: Shape, u: number, y: number, v: number): boolean =>
  shape.volumes.some((q) => {
    const s = sectionAt(q, y);
    if (!s) return false;
    const c = Math.cos(s.turn);
    const n = Math.sin(s.turn);
    const [du, dv] = [u - s.u, v - s.v];
    return Math.abs(c * du - n * dv) < s.w / 2 && Math.abs(n * du + c * dv) < s.d / 2;
  });

const isOpen = (f: MediaFace, own: number, towers: readonly PlanTower[]): boolean =>
  towers.every((t, i) => {
    if (i === own || t.ground + t.height < f.y) return true;
    return [0.3, 1].every((k) => {
      const dx = f.x + f.nx * OPEN * k - t.x;
      const dz = f.z + f.nz * OPEN * k - t.z;
      const c = Math.cos(t.rot);
      const s = Math.sin(t.rot);
      return Math.abs(c * dx - s * dz) > t.w / 2 || Math.abs(s * dx + c * dz) > t.d / 2;
    });
  });
