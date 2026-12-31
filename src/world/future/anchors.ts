import type { FutureModel } from './build';
import type { PlanPier, PlanTower } from './plan';
import { segmentDistance, toLocal, toWorld, type Rect } from './siting';
import { sectionAt, type Section, type Shape } from './shape';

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
  // tower: 꼭대기 위, void: 아크의 빈 가운데, gap: 타워 사이의 허공, plaza: 덱 광장 위
  place: 'tower' | 'void' | 'gap' | 'plaza';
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

const GAP_R = 14; // m, 이보다 좁은 틈에는 띄우지 않는다
const GAP_APART = 220; // m
const PLAZA_R = 7; // m
const PLAZA_APART = 130; // m

const rectGap = (r: Rect, x: number, z: number): number => {
  const [u, v] = toLocal(r, x, z);
  return Math.hypot(Math.max(0, Math.abs(u) - r.w / 2), Math.max(0, Math.abs(v) - r.d / 2));
};

// y0..y1 사이에서 (x, z)를 둘러싼 빈 원통의 반지름
function clearAt(
  { plan, links }: FutureModel,
  x: number,
  z: number,
  y0: number,
  y1: number,
): number {
  const p = { x, z };
  let r = 90;
  for (const t of plan.towers)
    if (t.ground + t.height > y0 && Math.hypot(t.x - x, t.z - z) < 240)
      r = Math.min(r, rectGap(t, x, z));
  for (const a of plan.arcs)
    for (const q of a.form === 'ring' || a.form === 'bridge' ? [a, ...a.feet] : [a])
      r = Math.min(r, rectGap(q, x, z));
  for (const l of links) {
    if (
      Math.max(l.from[1], l.to[1]) + l.height < y0 ||
      Math.min(l.from[1], l.to[1]) - l.height > y1
    )
      continue;
    const d = segmentDistance(p, { x: l.from[0], z: l.from[2] }, { x: l.to[0], z: l.to[2] });
    r = Math.min(r, d - l.width / 2);
  }
  for (const { pts } of plan.tubes)
    for (let i = 0; i < pts.length; i += 3) {
      const y = pts[i + 1] as number;
      if (y + 8 > y0 && y - 8 < y1)
        r = Math.min(r, Math.hypot((pts[i] as number) - x, (pts[i + 2] as number) - z) - 14);
    }
  return r;
}

const apart = (list: readonly HoloAnchor[], x: number, z: number, d: number): boolean =>
  list.every((h) => Math.hypot(h.x - x, h.z - z) > d);

// 높은 타워 둘의 가운데. 큰 틈부터 고른다
function gapHolos(model: FutureModel): HoloAnchor[] {
  const tall = model.plan.towers.filter((t) => t.height > 150);
  const all: HoloAnchor[] = [];
  tall.forEach((a, i) => {
    for (const b of tall.slice(i + 1)) {
      if (Math.hypot(a.x - b.x, a.z - b.z) > 210) continue;
      const [x, z] = [(a.x + b.x) / 2, (a.z + b.z) / 2];
      const low = Math.max(a.ground, b.ground);
      const y = low + 95; // 튜브와 덱보다 위
      const room = low + Math.min(a.height, b.height) - y;
      const r = clearAt(model, x, z, y, y + Math.min(room, 90)) * 0.85;
      if (r < GAP_R || room < 40) continue;
      all.push({ x, y, z, r, h: Math.min(room, 90), place: 'gap', seed: a.seed ^ b.seed });
    }
  });
  all.sort((p, q) => q.r * q.h - p.r * p.h);
  const out: HoloAnchor[] = [];
  for (const h of all) if (apart(out, h.x, h.z, GAP_APART)) out.push(h);
  return out;
}

function plazaHolos(model: FutureModel): HoloAnchor[] {
  const out: HoloAnchor[] = [];
  for (const d of model.plan.decks) {
    if (!d.plaza || !apart(out, d.x, d.z, PLAZA_APART)) continue;
    const y = d.y + 18; // 온실은 16 m까지 자란다
    const r = Math.min(16, clearAt(model, d.x, d.z, y, y + 34) * 0.85);
    if (r >= PLAZA_R) out.push({ x: d.x, y, z: d.z, r, h: 34, place: 'plaza', seed: d.seed });
  }
  return out;
}

export function anchorsOf(model: FutureModel): FutureAnchors {
  const { plan, towers, arcs } = model;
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
  holos.push(...gapHolos(model), ...plazaHolos(model));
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
