import { describe, expect, it } from 'vitest';
import { LAYOUT, districtAt, terrainHeight, waterSignedDistance } from '../src/city/layout';
import type { Road, Vec2 } from '../src/city/types';
import { SIDEWALK_H } from '../src/buildings/roads';
import { buildSidewalks } from '../src/buildings/roadGeo';
import { planVerges, vergeCorners } from '../src/buildings/verges';
import { SurfaceGrid } from './surfaceAudit';

// 끝이 둥근 pointSegmentDistance 대신 차도 사각형 그대로 잰다
function onRoad(r: Road, p: Vec2): boolean {
  const len = Math.hypot(r.b.x - r.a.x, r.b.z - r.a.z);
  const ux = (r.b.x - r.a.x) / len;
  const uz = (r.b.z - r.a.z) / len;
  const s = (p.x - r.a.x) * ux + (p.z - r.a.z) * uz;
  const l = -(p.x - r.a.x) * uz + (p.z - r.a.z) * ux;
  return s > 0.05 && s < len - 0.05 && Math.abs(l) < r.width / 2 - 0.05;
}

const NO_WALK = new Set(['riverside', 'palace', 'park', 'hillside']);

describe('도로 옆 보도 띠', () => {
  const walks = new SurfaceGrid();
  walks.addGeometry(buildSidewalks(LAYOUT), 'sidewalk');
  const verges = planVerges(LAYOUT);

  it('가로등, 가로수, 간판 기둥, 정류장이 맨땅이 아니라 보도 위에 선다', () => {
    const flat = LAYOUT.slots.filter(
      (s) =>
        s.kind !== 'pojangmacha' &&
        s.kind !== 'stairLamp' &&
        !NO_WALK.has(districtAt(s.x, s.z)) &&
        terrainHeight(s.x, s.z) === 0 &&
        waterSignedDistance(s.x, s.z) > 8,
    );
    const bare = flat.filter((s) => walks.heightsAt(s.x, s.z).length === 0);
    expect(flat.length).toBeGreaterThan(2500);
    expect(bare.length / flat.length).toBeLessThan(0.02); // 띠가 없던 때는 0.27
  });

  it('띠는 차도를 덮지 않는다', () => {
    const roads = LAYOUT.roads.filter((r) => r.kind === 'arterial' || r.kind === 'street');
    let bad = 0;
    for (const v of verges) {
      const q = vergeCorners(v);
      const x = q.reduce((n, p) => n + p.x, 0) / 4;
      const z = q.reduce((n, p) => n + p.z, 0) / 4;
      for (const [k, p] of [...q, { x, z }].entries()) {
        const w = k < 4 ? 0.05 : 0; // 모서리는 가운데로 조금 당겨 본다
        const at = { x: p.x + (x - p.x) * w, z: p.z + (z - p.z) * w };
        if (roads.some((r) => onRoad(r, at))) bad++;
      }
    }
    expect(bad).toBe(0);
  });

  it('보도 윗면은 겹쳐도 같은 높이고, 턱은 가까운 칸에만 있다', () => {
    for (const v of verges.filter((_, i) => i % 11 === 0)) {
      const q = vergeCorners(v);
      const x = q.reduce((n, p) => n + p.x, 0) / 4;
      const z = q.reduce((n, p) => n + p.z, 0) / 4;
      for (const h of walks.heightsAt(x, z)) expect(h.y).toBeCloseTo(SIDEWALK_H, 6);
    }
    const g = buildSidewalks(LAYOUT);
    const n = g.getAttribute('normal');
    const base = g.groups.find((q) => q.materialIndex === 0)!;
    for (let i = base.start; i < base.start + base.count; i += 3)
      expect(n.getY(g.index!.getX(i))).toBeGreaterThan(0.5);
  });

  it('띠에 붙은 판의 변에는 경계석이 다시 나오지 않는다', () => {
    const g = buildSidewalks(LAYOUT);
    const pos = g.getAttribute('position');
    const edge = g.getAttribute('edge');
    const strips = verges.filter((v) => !v.back && v.w0 > 0.5 && v.w1 > 0.5);
    const mids = strips.map((v) => {
      const [, , c, d] = vergeCorners(v) as [Vec2, Vec2, Vec2, Vec2];
      return { x: (c.x + d.x) / 2, z: (c.z + d.z) / 2 };
    });
    let seen = 0;
    let doubled = 0;
    for (let i = 0; i + 3 < pos.count; i += 4) {
      if (edge.getX(i) < 0) continue;
      const [ax, az, bx, bz, dx, dz] = [
        pos.getX(i),
        pos.getZ(i),
        pos.getX(i + 1),
        pos.getZ(i + 1),
        pos.getX(i + 3),
        pos.getZ(i + 3),
      ];
      const [ux, uz, vx, vz] = [bx - ax, bz - az, dx - ax, dz - az];
      const [uu, vv] = [ux * ux + uz * uz, vx * vx + vz * vz];
      if (uu < 100 || vv < 100) continue; // 판만 본다
      for (const m of mids) {
        const s = ((m.x - ax) * ux + (m.z - az) * uz) / uu;
        const t = ((m.x - ax) * vx + (m.z - az) * vz) / vv;
        const near = Math.min(Math.abs(t), Math.abs(1 - t)) * Math.sqrt(vv);
        if (s < 0.2 || s > 0.8 || near > 0.05) continue;
        const k = Math.abs(t) < 0.5 ? 0 : 3; // 붙은 변의 꼭짓점
        seen++;
        if (Math.min(edge.getZ(i + k), edge.getW(i + k)) < 0.2) doubled++;
      }
    }
    expect(seen).toBeGreaterThan(50);
    expect(doubled / seen).toBeLessThan(0.1); // 띠가 변의 절반도 못 덮는 판은 연석이 남는다
  });
});
