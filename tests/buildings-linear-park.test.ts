import { describe, expect, it } from 'vitest';
import { GeoBuilder } from '../src/buildings/builder';
import { emitPlazaFar, emitPlazaNear, planPlazas } from '../src/buildings/plazas';
import { LAYOUT } from '../src/city/layout';
import { toLocal } from '../src/city/math';

describe('선형 공원', () => {
  it('마당, 길, 벤치, 가로등, 나무 밑동이 부지 안에 선다', () => {
    const parks = planPlazas(LAYOUT).filter((p) => p.kind === 'linear');
    expect(parks.length).toBeGreaterThan(20);
    const out: string[] = [];
    for (const p of parks) {
      const b = LAYOUT.blocks[p.block]!;
      for (const emit of [emitPlazaFar, emitPlazaNear]) {
        const g = new GeoBuilder(b.x, b.z);
        emit(g, b, p);
        const pos = g.build()?.getAttribute('position');
        if (!pos) continue;
        let low = Infinity;
        for (let i = 0; i < pos.count; i++) low = Math.min(low, pos.getY(i));
        for (let i = 0; i < pos.count; i++) {
          if (pos.getY(i) > low + 0.7) continue; // 나무갓은 길 위로 조금 넘어도 된다
          const q = toLocal(pos.getX(i), pos.getZ(i), b.rotY);
          if (Math.abs(q.x) > b.w / 2 || Math.abs(q.z) > b.d / 2)
            out.push(`${b.id} ${q.x.toFixed(1)},${q.z.toFixed(1)}`);
        }
      }
    }
    expect(out).toEqual([]);
  });
});
