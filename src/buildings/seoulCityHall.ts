// 서울시청: 앞의 옛 청사(석조, 가운데 시계탑)와 그 뒤에서 앞으로 기울어 넘실대는 유리 파도 모양 신청사, 앞의 타원 잔디 서울광장. 첫 프레임 뒤 동적 import (초기 묶음 밖)
// 부지 로컬 +z가 꺾인 세종대로 쪽이다. 밤 조명은 wash와 창 발광뿐이라 실제 PointLight를 늘리지 않는다
import * as THREE from 'three';
import { CITYHALL_APRON } from '../city/mountains';
import { toWorld } from '../city/math';
import type { Layout } from '../city/types';
import { GeoBuilder, UNIT_CYL8, type Style, type V3 } from './builder';
import { FACADE } from './params';
import { glow, plain, style } from './shapes';
import { tree } from './trees';

const STONE = 0xa39886; // 옛 청사 화강석
const TRIM = 0xc9bfae;
const GLASS = 0x5f7d8c; // 신청사 유리
const ROOF = 0x4a5156;
const PAVE = 0x5c5a55;
const LAWN = 0x3a6030;
const STEEL = 0x24282c;
const WARM = 0xffd6a0;
const CLOCK = 0xfff4dc;
const OVAL = { u: 4, v: 11, a: 24, b: 8.5 }; // 서울광장 잔디(로컬 m)
const OLD = { u: 4, v: -4, w: 34, d: 10, h: 12 };
const NEW = { u0: -30, u1: 34 };
// 신청사 단면(v, y): 뒤 벽 → 지붕 → 앞으로 기운 마루 → 아래로 파고드는 유리 앞면
const PROFILE: readonly (readonly [number, number])[] = [
  [-23, 0],
  [-23, 22],
  [-15, 27],
  [-6, 30],
  [-2.5, 27.5],
  [-7.5, 17],
  [-10.5, 0],
];
const FRONT_FROM = 3; // PROFILE의 이 점부터가 유리 앞면

export interface CityHallPlan {
  x: number;
  z: number;
  rotY: number;
  hw: number;
  hd: number;
  lamps: [number, number][]; // 로컬 (u, v)
  trees: [number, number][];
}

type PlanInput = Pick<Layout, 'landmarks'>;

export function planCityHall(L: PlanInput): CityHallPlan | null {
  const lm = L.landmarks.find((l) => l.id === 'seoul-cityhall');
  if (!lm) return null;
  const lamps: [number, number][] = [];
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2;
    lamps.push([OVAL.u + Math.cos(a) * (OVAL.a + 3), OVAL.v + Math.sin(a) * (OVAL.b + 3)]);
  }
  const hw = lm.w / 2;
  const hd = lm.d / 2;
  const trees: [number, number][] = [];
  for (let v = -hd + 2; v < hd; v += 9) trees.push([-hw - CITYHALL_APRON / 2, v]);
  return { x: lm.x, z: lm.z, rotY: lm.rotY, hw, hd, lamps, trees };
}

const wash = (hex: number, y0: number, gain: number, reach: number): Style =>
  style(FACADE.emissive, hex, { param: -gain, windowY: y0, cellH: reach });

// 법선이 inside 반대쪽을 향하는 볼록 다각형(seoul.ts를 가져오면 초기 묶음이 쪼개져 커진다)
function face(g: GeoBuilder, pts: readonly V3[], s: Style, inside: V3): void {
  const [a, b, c] = pts as [V3, V3, V3];
  const u: V3 = [b[0] - a[0], b[1] - a[1], b[2] - a[2]];
  const v: V3 = [c[0] - a[0], c[1] - a[1], c[2] - a[2]];
  let n: V3 = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
  const len = Math.hypot(...n);
  if (len < 1e-9) return;
  n = [n[0] / len, n[1] / len, n[2] / len];
  const flip =
    (inside[0] - a[0]) * n[0] + (inside[1] - a[1]) * n[1] + (inside[2] - a[2]) * n[2] > 0;
  const list = flip ? [...pts].reverse() : pts;
  if (flip) n = [-n[0], -n[1], -n[2]];
  const base = g.vertexCount;
  for (const p of list) g.vertex(p, n, p[0] + p[2], s);
  for (let i = 1; i < list.length - 1; i++) g.tri(base, base + i, base + i + 1);
}

export function emitCityHall(g: GeoBuilder, p: CityHallPlan): void {
  const W = (u: number, y: number, v: number): V3 => {
    const o = toWorld(u, v, p.rotY);
    return [p.x + o.x, y, p.z + o.z];
  };
  const box = (u: number, v: number, y: number, w: number, h: number, d: number, s: Style) => {
    const c = W(u, y, v);
    g.box(c[0], y, c[2], w, h, d, p.rotY, s);
  };
  const ap = CITYHALL_APRON;
  const front = p.hd + 3.5; // 대로 차도 가장자리까지
  box(
    (-p.hw - ap + p.hw) / 2,
    (-p.hd - ap + front) / 2,
    0,
    p.hw * 2 + ap,
    0.06,
    p.hd + ap + front,
    plain(PAVE, 0.85),
  );

  const ring = 32;
  const lawn = plain(LAWN, 0.95);
  const rim = glow(WARM, 0.25);
  const c0 = g.vertex(W(OVAL.u, 0.1, OVAL.v), [0, 1, 0], 0, lawn);
  const edge: number[] = [];
  const pt = (k: number, r: number, y: number): V3 => {
    const a = (k / ring) * Math.PI * 2;
    return W(OVAL.u + Math.cos(a) * (OVAL.a + r), y, OVAL.v + Math.sin(a) * (OVAL.b + r));
  };
  for (let k = 0; k < ring; k++) edge.push(g.vertex(pt(k, 0, 0.1), [0, 1, 0], k, lawn));
  for (let k = 0; k < ring; k++) g.tri(c0, edge[(k + 1) % ring] as number, edge[k] as number);
  for (let k = 0; k < ring; k++) {
    const a = pt(k, 0, 0.11);
    face(g, [a, pt(k + 1, 0, 0.11), pt(k + 1, 0.35, 0.11), pt(k, 0.35, 0.11)], rim, [
      a[0],
      -1,
      a[2],
    ]); // 잔디 가장자리 빛줄
  }

  const o = OLD;
  box(o.u, o.v, 0, o.w + 1.2, 1.2, o.d + 1.2, plain(TRIM, 0.8));
  const stone = style(FACADE.punched, STONE, {
    cellW: 2.6,
    cellH: (o.h - 1.2) / 3,
    winW: 1.1,
    winH: 1.9,
    windowY: 1.2,
    seed: 0x5c17,
    lit: 0.7,
  });
  box(o.u, o.v, 1.2, o.w, o.h - 1.2, o.d, stone);
  box(o.u, o.v, 1.2, o.w + 0.2, 0.8, o.d + 0.2, wash(STONE, 1.2, 1.6, o.h * 0.7));
  box(o.u, o.v, o.h, o.w + 0.6, 0.6, o.d + 0.6, plain(TRIM, 0.7)); // 처마 돌림띠
  box(o.u, o.v + o.d / 2 + 1, 0, 10, o.h + 1.5, 2, wash(TRIM, 0, 0.45, o.h * 0.4)); // 현관
  const tower = wash(TRIM, o.h, 0.35, 5);
  box(o.u, o.v + 1, o.h + 0.6, 6, 6.4, 5, tower);
  const top = o.h + 7;
  const [tx, , tz] = W(o.u, 0, o.v + 1);
  face(
    g,
    [W(o.u - 3.3, top, o.v + 3.8), W(o.u + 3.3, top, o.v + 3.8), [tx, top + 3.2, tz]],
    plain(ROOF, 0.6),
    [tx, top, tz],
  );
  face(
    g,
    [W(o.u + 3.3, top, o.v - 1.8), W(o.u - 3.3, top, o.v - 1.8), [tx, top + 3.2, tz]],
    plain(ROOF, 0.6),
    [tx, top, tz],
  );
  face(
    g,
    [W(o.u - 3.3, top, o.v - 1.8), W(o.u - 3.3, top, o.v + 3.8), [tx, top + 3.2, tz]],
    plain(ROOF, 0.6),
    [tx, top, tz],
  );
  face(
    g,
    [W(o.u + 3.3, top, o.v + 3.8), W(o.u + 3.3, top, o.v - 1.8), [tx, top + 3.2, tz]],
    plain(ROOF, 0.6),
    [tx, top, tz],
  );
  const clock: V3[] = [];
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2;
    clock.push(W(o.u + Math.cos(a) * 1.5, o.h + 4 + Math.sin(a) * 1.5, o.v + 3.56));
  }
  face(g, clock, glow(CLOCK, 0.9), W(o.u, o.h + 4, o.v)); // 시계판

  // 신청사: 단면을 u 방향으로 밀어내고, 마루가 u를 따라 앞뒤로 넘실댄다
  const n = 16;
  const glass = style(FACADE.curtain, GLASS, {
    cellW: 1.6,
    cellH: 3.2,
    winW: 1.5,
    winH: 3,
    seed: 0x3a11,
    lit: 0.6,
  });
  const back = style(FACADE.punched, ROOF, {
    cellW: 3,
    cellH: 3.2,
    winW: 1.6,
    winH: 1.6,
    seed: 0x3a12,
    lit: 0.5,
  });
  const roof = plain(ROOF, 0.6);
  const sect = (i: number): V3[] => {
    const u = NEW.u0 + ((NEW.u1 - NEW.u0) * i) / n;
    const wave = Math.sin((i / n) * Math.PI * 2.2 + 0.6);
    return PROFILE.map(([v, y], k) => {
      const f = k >= 2 && k <= 5 ? 1 : 0;
      return W(u, y + f * wave * 1.2, v + f * wave * 1.6);
    });
  };
  const mid = (s: readonly V3[]): V3 => {
    const m = s.reduce<V3>((a, q) => [a[0] + q[0], a[1] + q[1], a[2] + q[2]], [0, 0, 0]);
    return [m[0] / s.length, 12, m[2] / s.length];
  };
  const cap = (sec: V3[], inside: V3): void => {
    const m = mid(sec);
    for (let k = 0; k < sec.length; k++) {
      face(g, [m, sec[k] as V3, sec[(k + 1) % sec.length] as V3], back, inside);
    }
  };
  cap(sect(0), mid(sect(1)));
  cap(sect(n), mid(sect(n - 1)));
  let prev = sect(0);
  for (let i = 1; i <= n; i++) {
    const cur = sect(i);
    const inside = mid([...prev, ...cur]);
    for (let k = 0; k < PROFILE.length - 1; k++) {
      const s = k >= FRONT_FROM ? glass : k === 0 ? back : roof;
      face(g, [prev[k] as V3, prev[k + 1] as V3, cur[k + 1] as V3, cur[k] as V3], s, inside);
    }
    prev = cur;
  }

  const pole = plain(STEEL, 0.5);
  const bulb = glow(WARM, 2.4);
  for (const [u, v] of p.lamps) {
    const q = W(u, 0, v);
    g.place(UNIT_CYL8, q[0], 0, q[2], 0.09, 4.5, 0.09, 0, pole);
    g.box(q[0], 4.5, q[2], 0.45, 0.3, 0.45, p.rotY, bulb);
  }
  p.trees.forEach(([u, v], i) => {
    const q = W(u, 0, v);
    tree(
      g,
      { kind: 'tree', x: q[0], y: 0, z: q[2], rotY: 0, seed: 0x51c4 + i * 7919 },
      { base: false },
    );
  });
}

export function createCityHall(
  L: PlanInput,
  parent: THREE.Group,
  material: THREE.Material,
): { dispose(): void } | null {
  const plan = planCityHall(L);
  if (!plan) return null;
  const g = new GeoBuilder(plan.x, plan.z);
  emitCityHall(g, plan);
  const geo = g.build();
  if (!geo) return null;
  const mesh = new THREE.Mesh(geo, material);
  mesh.name = 'seoul-cityhall';
  mesh.position.set(plan.x, 0, plan.z);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.updateMatrix();
  mesh.matrixAutoUpdate = false;
  parent.add(mesh);
  return {
    dispose(): void {
      mesh.removeFromParent();
      geo.dispose();
    },
  };
}
