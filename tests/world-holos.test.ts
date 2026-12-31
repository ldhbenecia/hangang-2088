import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parsePlan } from '../src/world/future/plan';
import { pillarsOf } from '../src/world/future/posts';
import { curveAt } from '../src/world/holo/cloud';
import { HOLO_PLACES, poseAt } from '../src/world/holo/places';

describe('world holograms', () => {
  const built = HOLO_PLACES.map((p) => ({ p, d: p.build() }));

  it('builds each figure from finite points within its budget', () => {
    for (const { p, d } of built) {
      expect(d.count, p.id).toBeGreaterThan(5000);
      expect(d.count, p.id).toBeLessThan(30000);
      expect(d.position.every(Number.isFinite), p.id).toBe(true);
      expect(d.normal.every(Number.isFinite), p.id).toBe(true);
      expect(d.move.length).toBe(d.count * 4);
    }
    expect(built.reduce((n, { d }) => n + d.count, 0)).toBeLessThan(150000);
  });

  it('is the same every time', () => {
    for (const { p, d } of built) expect(p.build(), p.id).toEqual(d);
  });

  it('keeps figures on the ground above it', () => {
    for (const id of ['tiger', 'lotus']) {
      const { d } = built.find((q) => q.p.id === id) ?? {};
      let low = Infinity;
      for (let i = 1; i < (d?.position.length ?? 0); i += 3)
        low = Math.min(low, d?.position[i] ?? 0);
      expect(low, id).toBeGreaterThan(-0.2);
    }
  });

  it('moves along its path head first and fades at the ends', () => {
    for (const p of HOLO_PLACES.filter((q) => q.path)) {
      const a = poseAt(p, 40);
      const b = poseAt(p, 40.1);
      const step = Math.hypot(b.x - a.x, b.z - a.z);
      const ahead = ((b.x - a.x) * Math.cos(a.turn) - (b.z - a.z) * Math.sin(a.turn)) / step;
      expect(ahead, p.id).toBeGreaterThan(0.99);
    }
    for (const p of HOLO_PLACES) {
      if (!p.path) continue;
      const loop = p.path.length / p.path.speed;
      const fades = Array.from({ length: 200 }, (_, i) => poseAt(p, (i / 200) * loop).fade);
      expect(Math.min(...fades), p.id).toBeLessThan(0.1);
      expect(fades[0], p.id).toBe(1);
    }
  });

  it('stays clear of the planned towers and arches wherever it moves', () => {
    const plan = parsePlan(JSON.parse(readFileSync('public/world/v0/plan.json', 'utf8')));
    const solid = [...plan.towers, ...plan.arcs].map((t) => ({ ...t, top: t.ground + t.height }));
    for (const { p, d } of built) {
      const hits = new Set<string>();
      const loop = p.path ? p.path.length / p.path.speed : 0;
      for (let s = 0; s < (p.path ? 100 : 1); s++) {
        const at = poseAt(p, (s / 100) * loop);
        const boxes = solid.filter((b) => Math.hypot(b.x - at.x, b.z - at.z) < 600);
        for (let i = 0; i < d.count; i += 23) {
          const [x = 0, y = 0, z = 0] = d.position.subarray(i * 3, i * 3 + 3);
          const c = Math.cos(at.turn) * p.size;
          const n = Math.sin(at.turn) * p.size;
          const wx = at.x + x * c + z * n;
          const wz = at.z - x * n + z * c;
          const wy = 25 + p.lift + y * p.size; // 이 동네 땅은 해발 25 m 위다
          for (const b of boxes) {
            const [dx, dz] = [wx - b.x, wz - b.z];
            const u = dx * Math.cos(b.rot) - dz * Math.sin(b.rot);
            const v = dx * Math.sin(b.rot) + dz * Math.cos(b.rot);
            if (wy < b.top && Math.abs(u) < b.w / 2 && Math.abs(v) < b.d / 2) hits.add(b.name);
          }
        }
      }
      expect([...hits], p.id).toEqual([]);
    }
  });

  it('keeps pillars out of the view in front of the figures on the ground', () => {
    const plan = parsePlan(JSON.parse(readFileSync('public/world/v0/plan.json', 'utf8')));
    const pillars = pillarsOf(plan);
    for (const p of HOLO_PLACES.filter((q) => q.beam > 0)) {
      const block = pillars.filter((b) => {
        const [dx, dz] = [b.x - p.at.x, b.z - p.at.z];
        const side = dx * Math.cos(p.turn) - dz * Math.sin(p.turn);
        const front = dx * Math.sin(p.turn) + dz * Math.cos(p.turn);
        const ring = Math.hypot(dx, dz) < p.beam + b.r;
        return ring || (Math.abs(side) < 12 && front > 0 && front < 100);
      });
      expect(block, p.id).toEqual([]);
    }
  });

  it('passes a curve through its points', () => {
    const path = [
      [0, 0, 0],
      [1, 2, 0],
      [3, 1, 4],
    ] as const;
    expect(curveAt(path, 0)).toEqual([0, 0, 0]);
    expect(curveAt(path, 0.5)).toEqual([1, 2, 0]);
    expect(curveAt(path, 1)).toEqual([3, 1, 4]);
  });
});
