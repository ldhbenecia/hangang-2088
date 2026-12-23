import { describe, expect, it } from 'vitest';
import { LAYOUT } from '../src/city/layout';
import { emitPlazaFar, emitPlazaNear, planPlazas } from '../src/buildings/plazas';
import { GeoBuilder } from '../src/buildings/builder';
import { buildSidewalks } from '../src/buildings/roadGeo';
import { windingAgreement } from './buildings-helpers';

const plazas = planPlazas(LAYOUT);

describe('open-lot plazas', () => {
  it('fills every open block with a plaza that fits its district', () => {
    const open = LAYOUT.blocks.filter((b) => b.open && Math.min(b.w, b.d) >= 8);
    expect(plazas.map((p) => p.block)).toEqual(open.map((b) => b.id));
    expect(planPlazas(LAYOUT)).toEqual(plazas);
    for (const p of plazas) {
      const b = LAYOUT.blocks[p.block]!;
      const d = b.district;
      const thin = Math.max(b.w, b.d) / Math.min(b.w, b.d) >= 2.5;
      if (d === 'apartment') expect(p.kind).toBe(thin ? 'linear' : 'park');
      if (d === 'midtown') expect(['sunken', 'media']).toContain(p.kind);
    }
    expect(new Set(plazas.map((p) => p.kind)).size).toBeGreaterThanOrEqual(3);
  });

  it('keeps the far layer light and puts props in the near layer', () => {
    let far = 0;
    let near = 0;
    for (const p of plazas) {
      const b = LAYOUT.blocks[p.block]!;
      for (const [emit, add] of [
        [emitPlazaFar, (n: number) => (far += n)],
        [emitPlazaNear, (n: number) => (near += n)],
      ] as const) {
        const g = new GeoBuilder(b.x, b.z);
        emit(g, b, p);
        add(g.vertexCount);
        const geo = g.build();
        if (geo) expect(windingAgreement(geo), p.kind).toBeGreaterThan(0.99);
      }
    }
    expect(far).toBeLessThan(40_000); // 먼 칸 메시에 남는 광장은 삼각형 2만 아래
    expect(near).toBeGreaterThan(far);
    expect(near / plazas.length).toBeLessThan(8000); // 근경은 청크마다 늦게 만들어 빈터 하나 몫으로 잰다
  });

  it('paves open blocks with the sidewalk slab', () => {
    const geo = buildSidewalks(LAYOUT);
    const pos = geo.getAttribute('position');
    const b = LAYOUT.blocks.find((x) => x.open && x.district === 'midtown')!;
    const c = Math.cos(b.rotY);
    const sn = Math.sin(b.rotY);
    const corner = {
      x: b.x + (c * b.w) / 2 + (sn * b.d) / 2,
      z: b.z - (sn * b.w) / 2 + (c * b.d) / 2,
    };
    let hit = false;
    for (let i = 0; i < pos.count && !hit; i++)
      hit = Math.hypot(pos.getX(i) - corner.x, pos.getZ(i) - corner.z) < 0.05;
    expect(hit).toBe(true);
  });
});
